#!/usr/bin/env bash
# The data-tier operators the fork demo needs. The e2e setup never installs or
# removes them itself: it uses the ones already on the cluster, and when any is
# missing it runs GoKubeDownscaler's own setup to install them, so both
# projects share one set of operators and one way of installing them.
#
#   bash e2e-setup/operators.sh check     report each operator; exit 1 if any is missing
#   bash e2e-setup/operators.sh ensure    check, install through GoKubeDownscaler if
#                                   needed, then check again
#
# Needs KUBE_CONTEXT and, for ensure, DOWNSCALER_DIR (a
# GoKubeDownscaler checkout) and DEMO_NS (the namespace MongoDB must watch).
set -uo pipefail

KUBE_CONTEXT=${KUBE_CONTEXT:?run this with make -C e2e-setup}
DEMO_NS=${DEMO_NS:-pause-demo-fork}
k() { kubectl --context "$KUBE_CONTEXT" "$@"; }

# namespace|CRD the operator brings
OPERATORS="rabbitmq-system|rabbitmqclusters.rabbitmq.com
elastic-system|elasticsearches.elasticsearch.k8s.elastic.co
redis-operator|redisreplications.redis.redis.opstreelabs.in
cnpg-system|clusters.postgresql.cnpg.io
mongodb-operator|mongodbcommunity.mongodbcommunity.mongodb.com"

# One operator is ready when its CRD exists and every Deployment and
# StatefulSet in its namespace has all its replicas ready.
ready() { # namespace crd
  k get crd "$2" >/dev/null 2>&1 || { echo "no CRD $2"; return 1; }
  local rows
  rows=$(k -n "$1" get deploy,sts -o jsonpath='{range .items[*]}{.kind}/{.metadata.name} {.status.readyReplicas}/{.spec.replicas}{"\n"}{end}' 2>/dev/null)
  [ -n "$rows" ] || { echo "nothing running in namespace $1"; return 1; }
  local bad
  bad=$(echo "$rows" | awk '{split($2, r, "/"); if (r[1] == "" || r[1] + 0 < r[2] + 0) print $1 " " $2}')
  [ -z "$bad" ] || { echo "not ready: $bad"; return 1; }
}

# The MongoDB operator only runs databases in the namespaces it watches.
mongo_watches_demo() {
  local watch
  watch=$(k -n mongodb-operator get deploy mongodb-kubernetes-operator \
    -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="WATCH_NAMESPACE")].value}' 2>/dev/null)
  case ",$watch," in *",*,"*|*",$DEMO_NS,"*) return 0;; esac
  echo "it watches \"$watch\", not $DEMO_NS"
  return 1
}

check() {
  local fail=0 line ns crd why
  while IFS='|' read -r ns crd; do
    if why=$(ready "$ns" "$crd"); then
      if [ "$ns" = mongodb-operator ] && ! why=$(mongo_watches_demo); then
        echo "  operator in $ns: present, but $why"; fail=1
      else
        echo "  operator in $ns: ready"
      fi
    else
      echo "  operator in $ns: $why"; fail=1
    fi
  done <<< "$OPERATORS"
  return $fail
}

install() {
  local dir=${DOWNSCALER_DIR:?DOWNSCALER_DIR must name a GoKubeDownscaler checkout}
  grep -q 'E2E_SETUP_ONLY' "$dir/test/e2e/main_test.go" 2>/dev/null || {
    echo "operators: $dir has no operators-only setup (E2E_SETUP_ONLY). Use a GoKubeDownscaler branch that has it."
    return 1
  }
  command -v go >/dev/null || { echo "operators: installing them needs Go, to run GoKubeDownscaler's setup"; return 1; }
  # GoKubeDownscaler's setup uses the current context, so it must be ours.
  local current
  current=$(kubectl config current-context 2>/dev/null)
  [ "$current" = "$KUBE_CONTEXT" ] || { echo "operators: the current kube context is $current; switch to $KUBE_CONTEXT first (kubectl config use-context $KUBE_CONTEXT)"; return 1; }
  # The RabbitMQ operator needs cert-manager, which that setup leaves out.
  if ! k get crd certificates.cert-manager.io >/dev/null 2>&1; then
    echo "operators: installing cert-manager"
    helm --kube-context "$KUBE_CONTEXT" upgrade --install cert-manager cert-manager --repo https://charts.jetstack.io \
      --version v1.21.3 -n cert-manager --create-namespace --set crds.enabled=true --wait --timeout 5m >/dev/null || return 1
  fi
  echo "operators: installing through GoKubeDownscaler's setup in $dir"
  (cd "$dir" && E2E_SETUP_ONLY=operators E2E_LOG_FILE="$dir/test/e2e/operators-setup.log" \
    go test -tags e2e -count=1 -timeout 30m ./test/e2e/) || return 1
}

case "${1:-check}" in
  check) echo "operators:"; check ;;
  ensure)
    echo "operators:"
    if check; then echo "operators: using the ones already on the cluster"; exit 0; fi
    install || exit 1
    echo "operators: after GoKubeDownscaler's setup:"
    check ;;
  *) echo "usage: $0 check|ensure"; exit 2 ;;
esac
