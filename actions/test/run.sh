#!/usr/bin/env bash
# Offline tests for the Namespace pause actions (resume / pause / clear).
#
# Runs the same Lua that argocd-server runs, through the argocd CLI's offline
# evaluator, against the fixture namespaces in fixtures/. No cluster, no kube
# context: only the `argocd` binary (the CLI's version must match the server's
# Lua sandbox, 3.5.x). Runs every case and exits non-zero if any failed.
#
#   make test-actions
#
# What is covered:
#   discovery  - which actions show, and whether they are greyed out, per fixture
#   resume/pause - absolute UTC window "<now> - <now+duration>", the other force
#                key removed in the same patch, presets only
#   until      - an explicit end in whole Unix seconds, bounded (26h resume, 14d pause)
#   clear      - both force keys removed, pinned "true" included
#   open       - pause duration=open writes force-downtime "true" (an open-ended
#                pause); resume rejects it
#   opt-in     - every action refuses a namespace without namespace-pause/enabled: "true"
#                (or the old environment-parking/enabled, still read for one release)
#   utc()      - fixed-epoch formatting, run when a lua interpreter is present
#                (brew install lua); the run-action cases only see "now"
set -uo pipefail
cd "$(dirname "$0")"
RESULTS=../../reports/actions.xml

# Regenerate the ConfigMap from the .lua sources so the test never runs stale Lua.
bash ../render.sh >/dev/null || { echo "render.sh failed"; exit 1; }
CM=argocd-cm.yaml

pass=0; fail=0; cases=""
xml()  { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g'; }
ok()   { pass=$((pass+1)); printf '  ok   %s\n' "$1"; cases+="<testcase classname=\"actions\" name=\"$(xml "$1")\"/>"$'\n'; }
bad()  { fail=$((fail+1)); printf '  FAIL %s\n       %s\n' "$1" "$2"; cases+="<testcase classname=\"actions\" name=\"$(xml "$1")\"><failure message=\"$(xml "$2")\"/></testcase>"$'\n'; }

# argocd prints JSON info logs on stderr; keep only the payload.
list_actions() { argocd admin settings resource-overrides list-actions "fixtures/$1.yaml" --argocd-cm-path "$CM" 2>&1 | grep -v '"level":"info"'; }
run_action()   { argocd admin settings resource-overrides run-action "fixtures/$1.yaml" "$2" "${@:3}" --argocd-cm-path "$CM" 2>&1 | grep -v '"level":"info"'; }

# RFC3339 UTC -> epoch seconds, macOS and GNU date.
epoch() { date -u -j -f '%Y-%m-%dT%H:%M:%SZ' "$1" +%s 2>/dev/null || date -u -d "$1" +%s; }

# --- discovery ---------------------------------------------------------------
echo "discovery"
expect_actions() { # fixture, expected "name disabled" lines (sorted)
  local got; got=$(list_actions "$1" | tail -n +2 | awk '{print $1, $2}' | sort)
  if [ "$got" = "$2" ]; then ok "$1: $(echo "$2" | tr '\n' ';')"; else bad "$1" "got: $(echo "$got" | tr '\n' ';')"; fi
}
expect_actions enabled-clean          $'clear true\npause false\nresume false'   # nothing to clear yet
expect_actions enabled-force-uptime   $'clear false\npause false\nresume false'
expect_actions enabled-force-downtime $'clear false\npause false\nresume false'
expect_actions enabled-pinned         $'clear false\npause false\nresume false'  # break-glass for a pinned "true"
expect_actions not-enabled            $'clear true\npause true\nresume true'
expect_actions enabled-false          $'clear true\npause true\nresume true'
expect_actions enabled-legacy         $'clear true\npause false\nresume false'  # old opt-in name, read for one release
expect_actions no-annotations         $'clear true\npause true\nresume true'     # nil annotations must not error

# --- resume / pause windows ----------------------------------------------------
# The diff prints "> <key>: <from> - <to>" for the added line and "< <key>: ..." for a removed one.
window_of() { echo "$1" | sed -n "s/^>  *downscaler\/$2: \(.*\)$/\1/p"; }
removed()   { echo "$1" | grep -q "^<  *downscaler/$2:"; }

check_window() { # action, key it sets, key it must remove, fixture, duration, seconds
  local action=$1 sets=$2 removes=$3 fixture=$4 dur=$5 secs=$6
  local before after out win from to
  before=$(date -u +%s)
  out=$(run_action "$fixture" "$action" --param "duration=$dur")
  after=$(date -u +%s)
  win=$(window_of "$out" "$sets")
  local re='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z - [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
  if ! [[ "$win" =~ $re ]]; then bad "$action $dur on $fixture: absolute UTC window" "got '$win' in: $out"; return; fi
  from=$(epoch "${win%% - *}"); to=$(epoch "${win##* - }")
  if [ "$from" -lt "$before" ] || [ "$from" -gt "$after" ]; then bad "$action $dur: window starts now (UTC)" "from=$from not in [$before,$after]"; return; fi
  if [ $((to - from)) -ne "$secs" ]; then bad "$action $dur: window length" "$((to - from))s, want ${secs}s"; return; fi
  ok "$action $dur on $fixture -> $sets = $win"
  # the opposite key is removed in the same patch only when the fixture had it
  case "$fixture" in
    *"$removes"*) if removed "$out" "$removes"; then ok "$action on $fixture removes $removes"; else bad "$action on $fixture removes $removes" "$out"; fi ;;
  esac
}

echo "resume"
check_window resume force-uptime force-downtime enabled-clean          1h 3600
check_window resume force-uptime force-downtime enabled-clean          2h 7200
check_window resume force-uptime force-downtime enabled-clean          4h 14400
check_window resume force-uptime force-downtime enabled-clean          8h 28800
check_window resume force-uptime force-downtime enabled-force-downtime 2h 7200
check_window resume force-uptime force-downtime enabled-force-uptime   1h 3600   # re-running resume extends from now

echo "pause"
check_window pause force-downtime force-uptime enabled-legacy        1h 3600   # old opt-in name still works
check_window pause force-downtime force-uptime enabled-clean         1h 3600
check_window pause force-downtime force-uptime enabled-clean         8h 28800
check_window pause force-downtime force-uptime enabled-force-uptime  2h 7200
check_window pause force-downtime force-uptime enabled-pinned        1h 3600   # pause beats a pinned "true"

# --- presets only ------------------------------------------------------------
echo "duration validation"
reject() { # action, fixture, expected message fragment, params...
  local out; out=$(run_action "$2" "$1" "${@:4}")
  if echo "$out" | grep -q '"level":"fatal"' && echo "$out" | grep -q "$3"; then ok "$1 rejects ${5:-<no duration>} ($3)"; else bad "$1 rejects ${5:-<no duration>}" "$out"; fi
}
for bad_dur in 9h 30m 1d 0h "" "2H" "2h " "1h,2h"; do
  reject resume enabled-clean "duration must be one of 1h, 2h, 4h, 8h" --param "duration=$bad_dur"
done
reject resume enabled-clean "got 'nil'"                     # no --param at all
reject pause  enabled-clean "duration must be one of" --param "duration=12h"
reject resume enabled-clean "got 'nil'" --param "durations=1h"   # misspelt param name is a missing param

# --- until: an explicit end (End of day for resume, the next resume for pause) ---
echo "until"
check_until() { # action, key it sets, fixture, seconds ahead, extra params...
  local action=$1 sets=$2 fixture=$3 ahead=$4; shift 4
  local target out win to
  target=$(( $(date -u +%s) + ahead ))
  out=$(run_action "$fixture" "$action" --param "until=$target" "$@")
  win=$(window_of "$out" "$sets")
  to=$(epoch "${win##* - }" 2>/dev/null)
  if [ "$to" = "$target" ]; then ok "$action until +${ahead}s on $fixture ends exactly there"; else bad "$action until +${ahead}s" "window '$win', want end $target: $out"; fi
}
check_until resume force-uptime   enabled-clean        7200
check_until resume force-uptime   enabled-clean        90000                    # 25h: a DST day's end of day
check_until resume force-uptime   enabled-clean        3600 --param "duration="  # Argo's form sends the empty preset too
check_until pause  force-downtime enabled-force-uptime 216000                   # Fri evening to Mon morning
check_until pause  force-downtime enabled-clean        1209000                  # just under 14 days
now=$(date -u +%s)
reject resume enabled-clean "at most 26h"           --param "until=$((now + 30 * 3600))"
reject pause  enabled-clean "at most 336h"          --param "until=$((now + 15 * 86400))"
reject resume enabled-clean "more than a minute"    --param "until=$((now - 3600))"
reject resume enabled-clean "whole Unix seconds"    --param "until=tomorrow"
reject resume enabled-clean "whole Unix seconds"    --param "until=$now.5"
reject resume enabled-clean "not both"              --param "duration=2h" --param "until=$((now + 3600))"

# --- open-ended pause: paused until someone resumes it ----------------------------
echo "open-ended pause"
# Pause with duration=open writes exactly one thing: force-downtime "true", and
# removes force-uptime in the same patch. Resume stays bounded: an open-ended
# resume would be force-uptime "true", which pins the namespace up.
open_set() { echo "$1" | grep -q -E '^>  *downscaler/force-downtime: "?true"?$'; }
changes() { echo "$1" | grep -c -E '^[<>] ' || true; }
out=$(run_action enabled-clean pause --param "duration=open")
open_set "$out" && [ "$(changes "$out")" = 1 ] && ok "pause open writes exactly force-downtime \"true\"" || bad "pause open writes exactly force-downtime \"true\"" "$out"
out=$(run_action enabled-force-uptime pause --param "duration=open")
open_set "$out" && removed "$out" force-uptime && [ "$(changes "$out")" = 2 ] && ok "pause open on demand removes force-uptime and changes nothing else" || bad "pause open removes force-uptime, nothing else" "$out"
out=$(run_action enabled-force-downtime pause --param "duration=open")
open_set "$out" && ok "pause open replaces a pause window" || bad "pause open replaces a pause window" "$out"
reject pause  enabled-clean "not both" --param "duration=open" --param "until=$(( $(date -u +%s) + 3600 ))"
reject resume enabled-clean "duration must be one of 1h, 2h, 4h, 8h" --param "duration=open"

# --- clear -------------------------------------------------------------------
echo "clear"
out=$(run_action enabled-force-uptime clear);   removed "$out" force-uptime   && ok "clear removes force-uptime"   || bad "clear removes force-uptime" "$out"
out=$(run_action enabled-force-downtime clear); removed "$out" force-downtime && ok "clear removes force-downtime" || bad "clear removes force-downtime" "$out"
out=$(run_action enabled-pinned clear);         removed "$out" force-uptime   && ok "clear removes a pinned \"true\"" || bad "clear removes pinned" "$out"
out=$(run_action enabled-clean clear);          [ -z "$(echo "$out" | grep '^[<>]')" ] && ok "clear on a clean namespace changes nothing" || bad "clear on clean is a no-op" "$out"
out=$(run_action enabled-force-uptime clear);   echo "$out" | grep -q 'downscaler/uptime' && bad "clear leaves the schedule alone" "$out" || ok "clear leaves downscaler/uptime alone"

# --- opt-in ---------------------------------------------------------------------
# Argo CD does not check discovery's `disabled` when an action runs through the
# API or CLI, so every action must refuse a namespace that has not opted in.
echo "opt-in"
refuse() { # action, fixture, params...
  local out; out=$(run_action "$2" "$1" "${@:3}")
  local label="$1 refused on $2${3:+ (${*:3})}"
  if echo "$out" | grep -q '"level":"fatal"' && echo "$out" | grep -q "Pause is not turned on for this namespace"; then ok "$label"; else bad "$label" "$out"; fi
}
for fixture in not-enabled enabled-false no-annotations; do
  refuse resume "$fixture" --param "duration=1h"
  refuse pause  "$fixture" --param "duration=1h"
  refuse clear "$fixture"
done
# Opted out with a window still set: clear must not remove it either.
refuse clear enabled-false-force-uptime
for fixture in not-enabled enabled-false no-annotations; do
  refuse pause  "$fixture" --param "duration=open"
  refuse resume "$fixture" --param "duration=open"
done

# --- utc() on fixed epochs, when a Lua is available ---------------------------
echo "utc()"
if command -v lua >/dev/null 2>&1 || command -v lua5.1 >/dev/null 2>&1; then
  LUA=$(command -v lua5.1 || command -v lua)
  if "$LUA" utc_test.lua; then ok "utc() fixed-epoch cases"; else bad "utc() fixed-epoch cases" "see above"; fi
else
  echo "  skip utc_test.lua (no lua on PATH; brew install lua)"
fi

echo
echo "$pass passed, $fail failed"

# The same results as a file, for the test report.
mkdir -p "$(dirname "$RESULTS")"
printf '<testsuites>\n<testsuite name="actions" tests="%s" failures="%s">\n%s</testsuite>\n</testsuites>\n' "$((pass+fail))" "$fail" "$cases" > "$RESULTS"

[ "$fail" -eq 0 ]
