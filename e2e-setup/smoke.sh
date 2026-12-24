#!/usr/bin/env bash
# Live test of the pause actions through the e2e setup's Argo CD API. Run it with
# `make -C e2e-setup smoke` after `make -C e2e-setup up`.
#
# Everything goes through Argo CD's API as the anonymous user (role:namespace-pause),
# the same calls the extension makes, and then checks what the downscaler did.
# Both demos have an always-up schedule, so the expected state depends only on
# the actions. They run side by side:
#
#   pause 1h           -> workloads at zero
#   resume 1h          -> workloads back
#   pause until +120s  -> zero; when the window ends, the schedule takes back
#                         over (up again). Both downscalers do this: an expired
#                         window is only honoured when no schedule is set.
#   clear              -> back to the schedule (up)
#
# Then: an action on the demo that has not opted in is refused, and with
# DATATIER=1 the fork demo's data tier pauses (every pod gone) and resumes.
#
# --record-only saves real API responses to RECORD_DIR for the e2e fake instead.
set -uo pipefail

# The e2e setup serves Argo CD with its self-signed certificate, hence curl -k.
ARGO_URL=${ARGO_URL:?run this with make -C e2e-setup smoke}
ARGO_NS=${ARGO_NS:-argocd}
KUBE_CONTEXT=${KUBE_CONTEXT:?run this with make -C e2e-setup}
DATATIER=${DATATIER:-1}
RECORD_DIR=${RECORD_DIR:-}
CONVERGE=${CONVERGE:-150}     # seconds for a downscaler scan (30s) to take effect
UP="2/1/2"                    # web / worker / data replicas when up
DOWN="0/0/0"

k() { kubectl --context "$KUBE_CONTEXT" "$@"; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Ctrl-C: stop both demos, and take off any pause this run set.
stop() {
  trap '' INT TERM
  echo; echo "smoke: stopping, and taking off any pause this run set"
  for job in $(jobs -p); do kill -- "-$job" 2>/dev/null; done
  for d in upstream fork; do k annotate namespace "pause-demo-$d" downscaler/force-downtime- downscaler/force-uptime- >/dev/null; done
  echo "smoke: done, the services start again within a minute or so"
  exit 130
}

ok()  { printf '  ok   %s\n' "$1"; }
bad() { printf '  FAIL %s\n       %s\n' "$1" "$2"; }

# POST a resource action on the demo's Namespace. Prints the HTTP status; the
# body is left in $tmp/body.$app.
run_action() { # app action [name=value ...]
  local app=$1 action=$2 params="" sep="" p
  shift 2
  for p in "$@"; do params+="$sep{\"name\":\"${p%%=*}\",\"value\":\"${p#*=}\"}"; sep=","; done
  curl -k -sS -m 30 -o "$tmp/body.$app" -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    "$ARGO_URL/api/v1/applications/$app/resource/actions/v2" \
    -d "{\"name\":\"$app\",\"appNamespace\":\"$ARGO_NS\",\"namespace\":\"\",\"resourceName\":\"$app\",\"version\":\"v1\",\"kind\":\"Namespace\",\"group\":\"\",\"action\":\"$action\",\"resourceActionParameters\":[$params]}"
}

act() { # app label action [params...]: the action must be accepted
  local app=$1 label=$2 code
  shift 2
  code=$(run_action "$app" "$@")
  if [ "$code" = 200 ]; then ok "$label: accepted"; else bad "$label: accepted" "HTTP $code: $(cat "$tmp/body.$app")"; return 1; fi
}

state_of() { # ns -> "web/worker/data" desired replicas
  printf '%s/%s/%s' \
    "$(k -n "$1" get deploy web -o jsonpath='{.spec.replicas}' 2>/dev/null)" \
    "$(k -n "$1" get deploy worker -o jsonpath='{.spec.replicas}' 2>/dev/null)" \
    "$(k -n "$1" get sts data -o jsonpath='{.spec.replicas}' 2>/dev/null)"
}

wait_state() { # ns want label [seconds]
  local ns=$1 want=$2 label=$3 limit=${4:-$CONVERGE} s end=$((SECONDS + ${4:-$CONVERGE}))
  while [ $SECONDS -lt $end ]; do
    s=$(state_of "$ns")
    if [ "$s" = "$want" ]; then ok "$label ($s)"; return 0; fi
    sleep 5
  done
  bad "$label" "replicas $s after ${limit}s, want $want"
  return 1
}

# The whole sequence for one demo (upstream or fork).
run_demo() {
  local app=pause-demo-$1 until
  echo "$app"
  # Start clean: drop any window a previous run or a manual test left behind.
  act "$app" "clear (reset)" clear || return
  wait_state "$app" "$UP" "starts up on its always-up schedule" 300 || return
  act "$app" "pause 1h" pause duration=1h && wait_state "$app" "$DOWN" "pause 1h pauses it"
  act "$app" "resume 1h" resume duration=1h && wait_state "$app" "$UP" "resume 1h resumes it"
  until=$(($(date +%s) + 120))
  act "$app" "pause until +120s" pause "until=$until" && wait_state "$app" "$DOWN" "pause until +120s pauses it"
  while [ "$(date +%s)" -lt "$until" ]; do sleep 5; done
  wait_state "$app" "$UP" "after the window ends, the schedule takes back over"
  act "$app" "clear" clear && wait_state "$app" "$UP" "clear hands it back to the schedule"
}

ready_pods() { # ns -> pods whose Ready condition is True
  k -n "$1" get pods -o jsonpath='{range .items[*]}{range .status.conditions[?(@.type=="Ready")]}{.status}{"\n"}{end}{end}' 2>/dev/null | grep -c True || true
}
pod_count() { k -n "$1" get pods --no-headers 2>/dev/null | grep -c . || true; }

run_datatier() {
  local app=pause-demo-fork want=12 n end # 5 pause pods + GoKubeDownscaler's sample data services, one pod each: postgres, rabbitmq, elastic, mongodb, redis, redis replication, redis sentinel
  echo "$app data tier"
  end=$((SECONDS + 900))
  while [ $SECONDS -lt $end ]; do n=$(ready_pods "$app"); [ "$n" -ge $want ] && break; sleep 10; done
  if [ "$n" -ge $want ]; then ok "every data-tier pod is ready ($n pods)"; else bad "every data-tier pod is ready" "$n of $want ready after 900s"; return; fi
  act "$app" "pause 1h (data tier)" pause duration=1h || return
  end=$((SECONDS + 600))
  while [ $SECONDS -lt $end ]; do n=$(pod_count "$app"); [ "$n" -eq 0 ] && break; sleep 10; done
  if [ "$n" -eq 0 ]; then ok "pause drains every pod, data tier included"; else bad "pause drains every pod" "$n pods left after 600s: $(k -n $app get pods --no-headers | awk '{print $1}' | tr '\n' ' ')"; fi
  act "$app" "resume 1h (data tier)" resume duration=1h || return
  end=$((SECONDS + 900))
  while [ $SECONDS -lt $end ]; do n=$(ready_pods "$app"); [ "$n" -ge $want ] && break; sleep 10; done
  if [ "$n" -ge $want ]; then ok "resume brings every pod back ($n ready)"; else bad "resume brings every pod back" "$n of $want ready after 900s"; fi
  act "$app" "clear (data tier)" clear
}

check_optout() {
  local app=pause-demo-optout code
  echo "$app"
  code=$(run_action "$app" resume duration=1h)
  if [ "$code" != 200 ] && grep -q "Pause is not turned on for this namespace" "$tmp/body.$app"; then
    ok "resume is refused on a namespace that has not opted in (HTTP $code)"
  else
    bad "resume is refused on a namespace that has not opted in" "HTTP $code: $(cat "$tmp/body.$app")"
  fi
}

check_served() {
  echo "argo cd"
  # Match the registration call: the opt-in annotation environment-parking/enabled
  # is in the bundle too, so a bare "environment-parking" would match without it.
  if curl -k -fsS -m 10 "$ARGO_URL/extensions.js" | grep -qE "[\"']environment-parking[\"']"; then ok "serves the pause extension (registration id environment-parking)"; else bad "serves the pause extension" "$ARGO_URL/extensions.js has no environment-parking"; fi
  if curl -k -fsS -m 10 "$ARGO_URL/api/v1/applications?appNamespace=$ARGO_NS" | grep -q '"pause-demo-fork"'; then ok "anonymous users see the dev Applications"; else bad "anonymous users see the dev Applications" "list did not include pause-demo-fork"; fi
}

# Real responses for ui/test/integration/fake-argo.ts.
record() {
  local app=pause-demo-fork q="appNamespace=$ARGO_NS"
  mkdir -p "$RECORD_DIR"
  save() { # file url [curl args...]
    local f=$1 url=$2 code; shift 2
    code=$(curl -k -sS -m 30 -o "$RECORD_DIR/$f.json" -w '%{http_code}' "$@" "$url")
    printf '{"status": %s}\n' "$code" > "$RECORD_DIR/$f.status.json"
    echo "  recorded $f ($code)"
  }
  save namespace "$ARGO_URL/api/v1/applications/$app/resource?$q&namespace=&resourceName=$app&version=v1&kind=Namespace&group="
  save deployment "$ARGO_URL/api/v1/applications/$app/resource?$q&namespace=$app&resourceName=web&version=v1&kind=Deployment&group=apps"
  save resource-tree "$ARGO_URL/api/v1/applications/$app/resource-tree?$q"
  save not-in-app "$ARGO_URL/api/v1/applications/$app/resource?$q&namespace=&resourceName=not-in-this-app&version=v1&kind=Namespace&group="
  save action-refused "$ARGO_URL/api/v1/applications/pause-demo-optout/resource/actions/v2" -X POST -H 'Content-Type: application/json' \
    -d "{\"name\":\"pause-demo-optout\",\"appNamespace\":\"$ARGO_NS\",\"namespace\":\"\",\"resourceName\":\"pause-demo-optout\",\"version\":\"v1\",\"kind\":\"Namespace\",\"group\":\"\",\"action\":\"resume\",\"resourceActionParameters\":[{\"name\":\"duration\",\"value\":\"1h\"}]}"
  save action-bad-param "$ARGO_URL/api/v1/applications/$app/resource/actions/v2" -X POST -H 'Content-Type: application/json' \
    -d "{\"name\":\"$app\",\"appNamespace\":\"$ARGO_NS\",\"namespace\":\"\",\"resourceName\":\"$app\",\"version\":\"v1\",\"kind\":\"Namespace\",\"group\":\"\",\"action\":\"resume\",\"resourceActionParameters\":[{\"name\":\"duration\",\"value\":\"9h\"}]}"
}

if [ "${1:-}" = --record-only ]; then
  [ -n "$RECORD_DIR" ] || { echo "RECORD_DIR is not set"; exit 1; }
  record
  exit 0
fi

# Show a phase's results as they happen, each line stamped and tagged, and keep
# a plain copy for the totals. The two demos run side by side.
live() { # tag file command...
  local tag=$1 file=$2; shift 2
  "$@" 2>&1 | tee "$tmp/$file" | while IFS= read -r line; do printf '%s %s %s\n' "$(date +%H:%M:%S)" "$tag" "$line"; done
}

# Fail fast when there is nothing to test.
if ! curl -k -fsS -m 10 -o /dev/null "$ARGO_URL/"; then
  echo "smoke: Argo CD does not answer on $ARGO_URL. Run make -C e2e-setup up first."; exit 1
fi
for d in upstream fork optout; do
  if ! k get namespace "pause-demo-$d" >/dev/null 2>&1; then
    echo "smoke: the demo pause-demo-$d is missing. Run make -C e2e-setup up first."; exit 1
  fi
done

echo "smoke: the upstream and fork demos side by side (about 6 minutes), then the"
echo "opt-out refusal$([ "$DATATIER" = 1 ] && echo ", then the fork's data tier (10 to 20 minutes more)"). Results print as they happen."
echo
live "[argo]    " served check_served
trap stop INT TERM
set -m # gives each demo its own process group, so stop can end all of it
live "[upstream]" upstream run_demo upstream &
live "[fork]    " fork run_demo fork &
set +m
wait
live "[optout]  " optout check_optout
: > "$tmp/datatier"
if [ "$DATATIER" = 1 ]; then live "[datatier]" datatier run_datatier; fi

all=$(cat "$tmp"/{served,upstream,fork,optout,datatier})
passed=$(echo "$all" | grep -c '^  ok' || true)
failed=$(echo "$all" | grep -c '^  FAIL' || true)
echo
echo "$passed passed, $failed failed"
if [ "$failed" -gt 0 ]; then echo "$all" | grep -A1 '^  FAIL'; fi
[ "$failed" -eq 0 ]
