#!/usr/bin/env bash
# Remove everything the e2e setup installs, back to a clean slate, then prove it.
# Run it with `make -C e2e-setup purge`.
#
# Careful: this deletes EVERY Argo CD Application on the cluster, with what they
# deployed, and every CRD in the argoproj.io group, so Argo Rollouts and Workflows
# too. Only use it on a cluster where the e2e setup is the only thing using Argo.
#
# Apart from that, only the setup's own namespaces, Helm releases and labelled
# objects go. Everything else in the cluster stays, including the data-tier
# operators, their CRDs and the databases they run in other namespaces: the e2e setup
# uses those but never installs or removes them (see operators.sh).
#
# Delete takes precedence over start: automation is frozen first, and the
# data-tier resources go while their operators still run, so nothing is left
# for an operator or a sync to restart.
set -uo pipefail

KUBE_CONTEXT=${KUBE_CONTEXT:?run this with make -C e2e-setup}
ARGO_NS=${ARGO_NS:-argocd}
HERE=$(cd "$(dirname "$0")" && pwd)
k() { kubectl --context "$KUBE_CONTEXT" "$@"; }
step() { printf '\n%s\n' "$*"; }

DEMO_NS=${DEMO_NS:?run this with make -C e2e-setup}
DOWNSCALER_NS="rig-downscaler-upstream rig-downscaler-fork"
# Helm release names the e2e setup installs (directly or through Argo CD).
RELEASES="argocd rig-downscaler-upstream rig-downscaler-fork"
# Name prefixes of the cluster-wide objects those charts create.
CLUSTER_NAMES="$RELEASES"
# Cluster-wide objects that belong to Kubernetes, the node, or other installs.
KEEP='^(system:|admin$|edit$|view$|cluster-admin$|kindnet|kubeadm:|local-path|gitea)'
# API group of the CRDs the e2e setup brings: Argo CD's.
CRD_GROUPS="argoproj.io"
DATATIER="clusters.postgresql.cnpg.io rabbitmqclusters.rabbitmq.com mongodbcommunity.mongodbcommunity.mongodb.com \
elasticsearches.elasticsearch.k8s.elastic.co redisreplications.redis.redis.opstreelabs.in redissentinels.redis.redis.opstreelabs.in"

have_argo() { k get crd applications.argoproj.io >/dev/null 2>&1; }

# Delete an Application and what it deployed; if Argo CD cannot finish (its
# resources are already gone, or Argo CD itself is), drop its finalizer.
delete_app() {
  k -n "$ARGO_NS" get application "$1" >/dev/null 2>&1 || return 0
  k -n "$ARGO_NS" delete application "$1" --wait --timeout=180s >/dev/null 2>&1 && return 0
  k -n "$ARGO_NS" patch application "$1" --type json -p '[{"op":"remove","path":"/metadata/finalizers"}]' >/dev/null 2>&1
  k -n "$ARGO_NS" delete application "$1" --ignore-not-found --wait --timeout=60s >/dev/null 2>&1
}

step "1. freeze automation: no auto-sync, no running syncs"
if have_argo; then
  for a in $(k -n "$ARGO_NS" get applications -o name 2>/dev/null); do
    k -n "$ARGO_NS" patch "$a" --type json -p '[{"op":"remove","path":"/spec/syncPolicy/automated"}]' >/dev/null 2>&1
    k -n "$ARGO_NS" patch "$a" --type merge -p '{"operation":null}' >/dev/null 2>&1
    echo "   ${a#*/}"
  done
fi

step "2. data-tier resources in the demo namespaces (their operators still running)"
for ns in $DEMO_NS; do
  for r in $DATATIER; do
    k -n "$ns" get "$r" --no-headers 2>/dev/null | while read -r name _; do
      k -n "$ns" delete "$r" "$name" --wait --timeout=300s >/dev/null 2>&1 && echo "   $r $ns/$name" || {
        k -n "$ns" patch "$r" "$name" --type json -p '[{"op":"remove","path":"/metadata/finalizers"}]' >/dev/null 2>&1
        echo "   $r $ns/$name (finalizer removed)"; }
    done
  done
done

step "3. downscalers and demos: Applications, then namespaces"
if have_argo; then
  for a in downscaler-upstream downscaler-fork $DEMO_NS; do
    delete_app "$a" && echo "   application $a"
  done
fi
for rel in rig-downscaler-upstream rig-downscaler-fork; do
  helm --kube-context "$KUBE_CONTEXT" -n "$rel" uninstall "$rel" --wait >/dev/null 2>&1 && echo "   helm release $rel"
done
k delete namespace $DOWNSCALER_NS $DEMO_NS --ignore-not-found --wait --timeout=600s 2>/dev/null | sed 's/^/   /'

step "4. argo cd"
if have_argo; then
  for a in $(k -n "$ARGO_NS" get applications -o name 2>/dev/null); do delete_app "${a#*/}"; done
  k -n "$ARGO_NS" delete appproject dev platform --ignore-not-found 2>/dev/null | sed 's/^/   /'
fi
helm --kube-context "$KUBE_CONTEXT" -n "$ARGO_NS" uninstall argocd --wait >/dev/null 2>&1 && echo "   helm release argocd"
k delete namespace "$ARGO_NS" --ignore-not-found --wait --timeout=300s 2>/dev/null | sed 's/^/   /'

step "5. cluster-wide leftovers: CRDs, webhooks, cluster roles and bindings"
# CRDs by API group, and by release label.
rig_crds() {
  for g in $CRD_GROUPS; do k get crd -o jsonpath="{range .items[?(@.spec.group==\"$g\")]}{.metadata.name}{\"\\n\"}{end}"; done
  for rel in $RELEASES; do k get crd -l "app.kubernetes.io/instance=$rel" -o jsonpath='{range .items[*]}{.metadata.name}{"\n"}{end}' 2>/dev/null; done
}
for c in $(rig_crds | sort -u); do
  k delete crd "$c" --wait --timeout=300s >/dev/null 2>&1 && echo "   crd $c"
done
names_re="/($(echo $CLUSTER_NAMES | tr ' ' '|'))(-|\.|$)"
for kind in validatingwebhookconfiguration mutatingwebhookconfiguration clusterrole clusterrolebinding; do
  { for rel in $RELEASES; do k get "$kind" -l "app.kubernetes.io/instance=$rel" -o name 2>/dev/null; done
    k get "$kind" -o name 2>/dev/null | grep -E "$names_re"; } | sort -u | while read -r o; do
    k delete "$o" --ignore-not-found >/dev/null 2>&1 && echo "   $o"
  done
done

step "6. local"
for c in pause-rig-registry pause-rig-argocd; do
  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "$c"; then
    docker rm -f "$c" >/dev/null && echo "   container $c"
  fi
done
rm -rf "$HERE/.build" && echo "   e2e-setup/.build"

step "7. inventory"
fail=0
check() { # label, list
  if [ -n "$2" ]; then echo "   LEFT  $1: $(echo $2)"; fail=1; else echo "   clean $1"; fi
}
ns_left=$(k get ns --no-headers 2>/dev/null | awk '{print $1}' | grep -x -E "$(echo $ARGO_NS $DEMO_NS $DOWNSCALER_NS | tr ' ' '|')" || true)
check "namespaces" "$ns_left"
rel_left=$(k get secret -A -l owner=helm -o jsonpath='{range .items[*]}{.metadata.labels.name}{"\n"}{end}' 2>/dev/null | sort -u | grep -x -E "$(echo $RELEASES | tr ' ' '|')" || true)
check "helm releases" "$rel_left"
check "CRDs" "$(rig_crds | sort -u | tr '\n' ' ')"
rbac_left=$(k get clusterrole,clusterrolebinding,validatingwebhookconfiguration,mutatingwebhookconfiguration -o name 2>/dev/null | grep -E "$names_re" | tr '\n' ' ')
check "cluster roles, bindings, webhooks" "$(echo $rbac_left)"
# Every other non-system cluster-wide object, so nothing hides behind "clean".
others=$(k get clusterrole,clusterrolebinding,validatingwebhookconfiguration,mutatingwebhookconfiguration -o name 2>/dev/null | sed 's#.*/##' | grep -v -E "$KEEP" || true)
if [ -n "$others" ]; then echo "   note  other non-system cluster roles, bindings and webhooks (check they are not the e2e setup's):"; echo "$others" | sed 's/^/           /'; fi
# Service accounts, roles and bindings can only live in the namespaces above,
# which are gone; list anything outside the system namespaces for review.
other=$(for r in serviceaccount role rolebinding; do k get "$r" -A --no-headers 2>/dev/null | awk -v r=$r '$1!~/^kube-/ && $2!="default" {print r"/"$1"/"$2}'; done)
if [ -n "$other" ]; then echo "   note  other service accounts, roles and bindings in the cluster (not the e2e setup's):"; echo "$other" | sed 's/^/           /'; fi
echo
if [ $fail = 0 ]; then echo "purge: clean"; else echo "purge: something of the e2e setup's is left (see LEFT above)"; fi
exit $fail
