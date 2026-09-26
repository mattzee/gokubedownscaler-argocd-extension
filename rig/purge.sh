#!/usr/bin/env bash
# Remove everything the rig installs, back to a clean slate, then prove it.
# Run it with `make -C rig purge`.
#
# Only the rig's own objects go, named exactly: its namespaces, its Helm
# releases, the data-tier and Argo CD API groups, and objects labelled with the
# rig's release names. Everything else in the cluster stays.
#
# Delete takes precedence over start: automation is frozen first, and the
# data-tier resources go while their operators still run, so nothing is left
# for an operator or a sync to restart.
set -uo pipefail

KCTX=${KCTX:-docker-desktop}
ARGO_NS=${ARGO_NS:-argocd}
HERE=$(cd "$(dirname "$0")" && pwd)
k() { kubectl --context "$KCTX" "$@"; }
step() { printf '\n%s\n' "$*"; }

DEMO_NS="parking-demo-upstream parking-demo-fork parking-demo-optout"
DOWNSCALER_NS="rig-downscaler-upstream rig-downscaler-fork"
OPERATOR_NS="cnpg-system rabbitmq-system mongodb-operator elastic-system redis-operator"
# Helm release names the rig installs (directly or through Argo CD).
RELEASES="argocd rig-downscaler-upstream rig-downscaler-fork cnpg rabbitmq-operator community-operator eck-operator redis-operator"
# Name prefixes of the cluster-wide objects those charts create. Not every
# chart labels them with its release (the MongoDB operator's carry no labels).
CLUSTER_NAMES="$RELEASES elastic-operator mongodb-kubernetes-operator"
# Cluster-wide objects that belong to Kubernetes, the node, or other installs.
KEEP='^(system:|admin$|edit$|view$|cluster-admin$|kindnet|kubeadm:|local-path|gitea)'
# API groups of the CRDs the rig brings: Argo CD and the data-tier operators.
CRD_GROUPS="argoproj.io postgresql.cnpg.io rabbitmq.com mongodbcommunity.mongodb.com elasticsearch.k8s.elastic.co \
kibana.k8s.elastic.co apm.k8s.elastic.co enterprisesearch.k8s.elastic.co beat.k8s.elastic.co agent.k8s.elastic.co \
maps.k8s.elastic.co stackconfigpolicy.k8s.elastic.co autoops.k8s.elastic.co logstash.k8s.elastic.co redis.redis.opstreelabs.in"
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

step "2. data-tier resources (their operators still running)"
for r in $DATATIER; do
  k get "$r" -A --no-headers 2>/dev/null | while read -r ns name _; do
    k -n "$ns" delete "$r" "$name" --wait --timeout=300s >/dev/null 2>&1 && echo "   $r $ns/$name" || {
      k -n "$ns" patch "$r" "$name" --type json -p '[{"op":"remove","path":"/metadata/finalizers"}]' >/dev/null 2>&1
      echo "   $r $ns/$name (finalizer removed)"; }
  done
done

step "3. downscalers, demos, operators: Applications, then namespaces"
if have_argo; then
  for a in downscaler-upstream downscaler-fork parking-demo-upstream parking-demo-fork parking-demo-optout \
           operator-cnpg operator-rabbitmq operator-mongodb operator-eck operator-redis; do
    delete_app "$a" && echo "   application $a"
  done
fi
for rel in rig-downscaler-upstream rig-downscaler-fork; do
  helm --kube-context "$KCTX" -n "$rel" uninstall "$rel" --wait >/dev/null 2>&1 && echo "   helm release $rel"
done
k delete namespace $DOWNSCALER_NS $DEMO_NS $OPERATOR_NS --ignore-not-found --wait --timeout=600s 2>/dev/null | sed 's/^/   /'

step "4. argo cd"
if have_argo; then
  for a in $(k -n "$ARGO_NS" get applications -o name 2>/dev/null); do delete_app "${a#*/}"; done
  k -n "$ARGO_NS" delete appproject dev platform --ignore-not-found 2>/dev/null | sed 's/^/   /'
fi
helm --kube-context "$KCTX" -n "$ARGO_NS" uninstall argocd --wait >/dev/null 2>&1 && echo "   helm release argocd"
k delete namespace "$ARGO_NS" --ignore-not-found --wait --timeout=300s 2>/dev/null | sed 's/^/   /'

step "5. cluster-wide leftovers: CRDs, webhooks, cluster roles and bindings"
# CRDs by API group, and by release label: charts add groups over time (ECK's
# autoscaling and packageregistry groups, for instance).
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
if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx parking-rig-registry; then
  docker rm -f parking-rig-registry >/dev/null && echo "   registry container parking-rig-registry"
fi
rm -rf "$HERE/.build" && echo "   rig/.build"

step "7. inventory"
fail=0
check() { # label, list
  if [ -n "$2" ]; then echo "   LEFT  $1: $(echo $2)"; fail=1; else echo "   clean $1"; fi
}
ns_left=$(k get ns --no-headers 2>/dev/null | awk '{print $1}' | grep -x -E "$(echo $ARGO_NS $DEMO_NS $DOWNSCALER_NS $OPERATOR_NS | tr ' ' '|')" || true)
check "namespaces" "$ns_left"
rel_left=$(k get secret -A -l owner=helm -o jsonpath='{range .items[*]}{.metadata.labels.name}{"\n"}{end}' 2>/dev/null | sort -u | grep -x -E "$(echo $RELEASES | tr ' ' '|')" || true)
check "helm releases" "$rel_left"
check "CRDs" "$(rig_crds | sort -u | tr '\n' ' ')"
rbac_left=$(k get clusterrole,clusterrolebinding,validatingwebhookconfiguration,mutatingwebhookconfiguration -o name 2>/dev/null | grep -E "$names_re" | tr '\n' ' ')
check "cluster roles, bindings, webhooks" "$(echo $rbac_left)"
# Every other non-system cluster-wide object, so nothing hides behind "clean".
others=$(k get clusterrole,clusterrolebinding,validatingwebhookconfiguration,mutatingwebhookconfiguration -o name 2>/dev/null | sed 's#.*/##' | grep -v -E "$KEEP" || true)
if [ -n "$others" ]; then echo "   note  other non-system cluster roles, bindings and webhooks (check they are not the rig's):"; echo "$others" | sed 's/^/           /'; fi
# Service accounts, roles and bindings can only live in the namespaces above,
# which are gone; list anything outside the system namespaces for review.
other=$(for r in serviceaccount role rolebinding; do k get "$r" -A --no-headers 2>/dev/null | awk -v r=$r '$1!~/^kube-/ && $2!="default" {print r"/"$1"/"$2}'; done)
if [ -n "$other" ]; then echo "   note  other service accounts, roles and bindings in the cluster (not the rig's):"; echo "$other" | sed 's/^/           /'; fi
echo
if [ $fail = 0 ]; then echo "purge: clean"; else echo "purge: something of the rig's is left (see LEFT above)"; fi
exit $fail
