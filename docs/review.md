# Review before the TypeScript conversion

This review covers the whole repository on `feat/typescript-conversion` as it stood before the conversion started.

## What was run

The review used the agents from the `pr-review-toolkit` plugin:

- `code-reviewer`
- `silent-failure-hunter`
- `comment-analyzer`
- `pr-test-analyzer`

Two more passes ran alongside them:

- a security review in the style of `/security-review`;
- a standards review against published Argo CD extensions and the Argo CD source at v3.0 to v3.5.2.

The plugin's `/code-review` command reviews a pull request diff, and there is no diff yet, so the agents were pointed at every file. Findings were cross-checked between agents, and the claims about Argo CD's behaviour were checked in its source.

The bug IDs B1–B12 refer to `docs/conversion-plan.md` §5. New findings are numbered N1 onwards and are proposed as additions to that plan.

## Test results

All suites pass on the current code. Several of them pass *because* they assert today's buggy behaviour; see "Tests" below.

| Suite | How | Result |
| --- | --- | --- |
| Lua actions | `make test-actions` (argocd CLI v3.5.2 offline evaluator) | 47 passed, 0 failed |
| Lua `utc()` | `lua5.1 actions/test/utc_test.lua` | 25 cases ok (skipped on the Mac: no `lua` installed) |
| Core rules and UI logic, headless | `npx playwright test` | 58 passed (10.4 s) |
| Core rules and UI logic, headed | `npx playwright test --headed --workers=1` | 58 passed (1.2 min) |
| Release on the GitHub runner | pushed tag `v0.1.0-rc.2` on main → `release.yaml` (CI tests, then build and publish) | passed. Pre-release has `extension.tar` (71,680 bytes) and `extension_checksums.txt`; the checksum verifies; the tar holds only `resources/parking/extension-parking.js`, with root owner and epoch mtimes; the content matches `src/` apart from the version header. The runner warns that `actions/checkout` and `actions/setup-node` v4 target the deprecated Node 20, so bump them to their Node 24 majors (Dependabot will raise that). |

There is no test that runs against a real Argo CD API. The "API" coverage comes from two places:

- the argocd CLI's offline Lua evaluator, which runs the same Lua as the server;
- a hand-written fake of the Argo API, `test/specs/fake-argo.js`.

The fake is more lenient than Argo: see T3.

## Security

| # | Severity | Finding | Fix |
| --- | --- | --- | --- |
| S1 (= B2) | High | The opt-in (`environment-parking/enabled`) is only a UI hint. `discovery.lua` marks the actions `disabled`, but `RunResourceActionV2` in Argo CD v3.5.2 never checks `disabled`. Anyone with the RBAC grant can therefore run start, park or clear, from the API or CLI, on any Namespace in an Application's tree. That includes parking a production namespace for 14 days, renewably. | Add a guard in a new `_guard.lua`, prepended to **all three** actions. `render.sh` prepends `_window.lua` to start and park only, so putting the guard there would leave `clear` open. Add `run.sh` cases that expect all three actions to fail on `not-enabled`, `enabled-false` and `no-annotations`. |
| S2 | Medium | The checksum is published on the same mutable GitHub release as the tar. The installer downloads both again on every argocd-server pod start. Whoever can replace the asset can replace the checksum too, and the replaced JS would run on the Argo CD origin in every user's session. | Turn on immutable releases for the repo. Add build provenance (`actions/attest-build-provenance`). In the README, tell consumers to mirror the tar and to keep the checksum in their own Git. |
| S3 | Low | `examples/values-rbac.yaml` grants `get` and the actions on `*/*`: every Application in every project. | Scope it to a project pattern, e.g. `dev/*`, and add a commented `g,` binding line. |

Checked and fine:

- **XSS.** Everything reaches the DOM as React text. There is no `innerHTML` and no URL built from data.
- **Requests.** All requests are same-origin `/api/v1/...`, with names encoded. There are no third-party hosts.
- **CSRF.** Argo's protections are not weakened.
- **Lua parameters.**
  - `duration` must be one of the presets.
  - `until` must be a whole number, more than 60 s ahead, and at most 26 h (start) or 14 d (park).
  - The output always matches the downscaler's absolute-span grammar.
- **Lua sandbox.** Only safe libraries are used.
- **Workflows.**
  - Workflows use `pull_request`, not `pull_request_target`.
  - Permissions are read-only by default, and `contents: write` is granted to the release job only.
  - Actions are pinned by SHA.
  - The tag is passed through `env`, never interpolated into a script.
  - The release checkout sets `persist-credentials: false`.
- **Secrets.** No secrets or organisation hosts are committed.

## Correctness: new findings (add to the plan)

| # | Severity | Where | Finding | Fix |
| --- | --- | --- | --- | --- |
| N1 | High | `src:395` | A failed resource-tree read is turned into an empty tree. The panel then reports "Parked" while pods are still running, or "Running" while a start is still in progress. | Mark the status incomplete and render "can't confirm". Don't swallow the error. |
| N2 | High | `src:398` | A workload whose manifest read fails is silently dropped, so a start looks finished ("2 of 2" instead of "2 of 3"). | Ignore only not-found. Surface every other failure. |
| N3 | High | `src:413-419, 803` | When the action succeeds but the status refresh after it fails, the user sees a red "failed" banner. They retry, which restarts the window. | Handle the write and the read separately: "Applied, but refreshing failed". |
| N4 | High | `src:727, 342` | Two faults in the stale cue: <ul><li>Every poll clears `error` before its request settles.</li><li>`fetch` has no timeout, so against a hanging argocd-server the last state keeps showing as current.</li></ul> | Clear the error only on success. Add an `AbortController` timeout. |
| N5 | High | `src:269, 273` | "Parks at" and "wakes at" show the end of the force window, not what the schedule does next. For example, a start from 07:00 to 11:00 inside 08:00–20:00 hours says it parks at 11:00. | Use `nextScheduledDown(ws, fu.to)` and `nextUptimeStart(ws, fd.to)`. |
| N6 | High | `src:257-291, 231` | An enabled namespace with no `downscaler/uptime` shows as "Parked", and as "Parking" forever while its pods run. The downscaler does nothing in that case (no scope, so no scaling). | Add a "not scheduled" state. Don't infer "parking" from pods. |
| N7 | High | Argo `application-status-panel.tsx:411`, `application-details.tsx:1583` | Argo wraps only resource-tab extensions in an ErrorBoundary. A render error in our status panel or app view would take down the whole Application page. | Wrap all three components in a small ErrorBoundary. |
| N8 | Medium | Argo `server/server.go:1326` (v3.4) | Argo CD 3.3–3.4 concatenate extension files raw. 3.5 wraps each one in `try/catch`. On 3.3–3.4, a throw at load time, or a missing `;`, breaks every extension loaded after ours. | Never throw at load time. Add a leading and trailing `;` in `make dist`. Load the bundle through both framings in the e2e harness. |
| N9 | Medium | `src:965` | Every error, including a 401 (expired login) and a 403, is shown as "Cannot reach Argo CD". | Pick the message from the status code. Send unexpected errors to the console. |
| N10 | Medium | `src:378, 388` | Every 404 is read as "Namespace not declared in Git". An ingress 404 therefore hides the panel and gives the wrong advice. Argo itself returns 400 with "not found as part of application". | Match on Argo's message only. |
| N11 | Medium | `src:166-169` | A force value that looks like RFC3339 but is an impossible date (e.g. `T25:00`) parses to NaN and is silently ignored. The downscaler rejects it. | Treat NaN, or `to <= from`, as unreadable (the `other` case). |
| N12 | Medium | `src:348, 361` | A 200 response that isn't JSON (a login page from an auth proxy) is swallowed. It later surfaces as "Cannot read properties of null". | Treat a 2xx response that isn't JSON as an error with a clear message. |
| N13 | Medium | `src:409-412`, `_window.lua:53` | "End of day" clicked in the last minute before midnight is rejected by the Lua with a raw UTC error. With no schedule zone it silently uses the viewer's zone. | Roll over to the next day, or disable the option. Show the zone on the pill. |
| N14 | Medium | `src:1392` | The AppView calls a pinned namespace "misconfigured". | Branch on `phase`, not on `primary`. |
| N15 | Medium | `README.md:48,52` | The README claims "Argo CD 3.x". 3.0 has no `actions/v2`, and 3.0–3.2 show the view on every app. | Set the minimum to 3.3 now. |
| N16 | Medium | README | There is no guidance for Applications with auto-sync and self-heal. Argo reverts the downscaler's `replicas: 0`, so parking never holds. | Document `ignoreDifferences` on `/spec/replicas` with `RespectIgnoreDifferences=true`. |
| N17 | Low | `src:422-428, 476-498` | `SHAPES` and `icon()` are never called. The comment says they are. | Delete them. |
| N18 | Low | `actions/test/run.sh:23` | A `render.sh` failure is ignored (there is no `-e`), so a stale local `argocd-cm.yaml` gets tested. | `bash ../render.sh >/dev/null \|\| exit 1`. |

## Corrections to the known bugs

- **B8.** America/Asuncion has had no DST since 2024 (permanent UTC−3). Use America/Santiago and America/Havana, which both reproduce the bug: end of day comes an hour early.
- **B9.** The workload kinds have more shapes than the plan lists:

  | Kind | How it is parked |
  | --- | --- |
  | Elasticsearch | Suspend-shaped: annotation `eck.k8s.elastic.co/pause-orchestration`, with its child StatefulSets scaled to 0 |
  | RedisSentinel | `clusterSize` is clamped to 1 or more, and its child StatefulSet is scaled |
  | DaemonSet | nodeSelector-scaled; it has no `replicas` field |
  | Kafka kinds | Replica-shaped; these are upstream, not fork-only |

- **B11.** There are more leftovers than listed:
  - review IDs in the Lua comments (copied into the generated values file), the test titles and fixtures;
  - "Tier 2" and "P-number" labels;
  - stale references:
    - `/api/v1/status`
    - "park call" in the clear path
    - `/extensions/parking` in `playwright.config.js`
    - `make deploy-published`
    - `transition_test.go`
- **B12.** The harness also calls `ReactDOM.createRoot`, which React 16 doesn't have. The React 16 host must use `ReactDOM.render`, and must not set `ReactJSXRuntime`.

## Comments that describe the code wrongly

- `discovery.lua:1-2` says actions are hidden on namespaces that have not opted in. In fact they are always listed, and greyed out.
- `parkPlan`'s comment (`src:303`) doesn't match its conditions. The whole function changes with B1.
- `src:90-92` says the schedule parse is "display only". It also computes the `until` that gets written.
- `src:153-157` says the downscaler treats expired windows as unset. Only the fork does that; upstream does not.
- The font comments at `src:21-26`, `877-879` and `913-915` contradict each other.
- `rig/` comments:
  - They say the chart version equals the image tag. `publish-chart.sh` only makes that true if both are set.
  - The data-tier comment is wrong about Elasticsearch and RedisSentinel.

## Tests

- **T1. Tests that assert today's bugs.** These must be changed on purpose when each fix lands:
  - B1: `core.spec.js:169-172` and `ui-logic.spec.js:130`;
  - B2: `run.sh` "clear tolerates nil annotations";
  - B7: `core.spec.js:29` and `:159`;
  - B10: `ui-logic.spec.js:37, 43`.
- **T2. Assertions that cannot fail:**
  - `ui-logic.spec.js:80` checks for "START FOR", which is never rendered;
  - `:297` matches `/^START$/`, which matches nothing;
  - `:69` checks for a string that doesn't exist anywhere;
  - `:210` "does not multiply polls" creates six separate roots and has a limit of 8;
  - the double-click test never exercises the ref guard;
  - `:98` uses a regex that accepts the wrong message.
- **T3. The fake Argo is too lenient:**
  - It matches only `kind` and `name`.
  - It returns 404 for not-found, where Argo returns 400.
  - It puts every workload under `apps`, so CNPG can't be tested.
  - Its 403 message isn't Argo's.
  - It accepts parameters the Lua rejects.

  Record real responses from the rig as fixtures.
- **T4. Host and network dependence:**
  - There is no pinned `timezoneId` or `locale`.
  - React is loaded from cdnjs.
  - `npx --yes http-server` is unpinned.
  - Real-clock waits of 5–15 s will break when the 30 s poll arrives.
  - Traces are never recorded, because `on-first-retry` is set with no retries.
  - Two suites share one port (5178) during the conversion.
- **T5. Lua test holes:**
  - The exact `until` bounds are untested.
  - The park-side negative cases are missing.
  - "Park beats a pinned true" never checks that the key was removed.
  - `utc_test.lua`'s `nil` case never runs, because `ipairs` stops before it.
  - `utc_test` is silently skipped without `lua`.
  - Nothing checks that the argocd CLI is 3.5.x.

## Standards: corrections to docs/conversion-plan.md §2

- **Loader.**
  - esbuild-loader is used by ephemeral-access, metrics, trivy and trivy-insights.
  - ts-loader is used by rollout, applicationset, example and argoplane.
  - rollout-extension runs ts-loader with `transpileOnly` and builds with webpack 4.
- **Output path.** argocd-extension-metrics also uses `dist/resources/extension-<n>.js/extensions-<n>.js`. The reason for the odd directory name is that argocd-extension-installer's `EXTENSION_JS_VARS` expects it.
- **Release assets.** ephemeral-access and metrics publish `extension.tar.gz`. argoplane publishes images and a chart, not a tar, and its actions are pinned by tag, not SHA.
- **Lint and format.** No reference extension actually lints in CI. Lint and format come from Argo CD's own UI, not from the extensions.
- **Prettier config.** Argo CD's `.prettierrc` also has `quoteProps: "consistent"` and `jsxBracketSameLine: true`. The latter is deprecated; use `bracketSameLine`.
- **rollout-extension's 3.5 minimum.** Its README gives no reason, so the plan's explanation is unverified. ephemeral-access made the same move.
- **applicationset-extension** is `speedfl/argocd-applicationset-extension`, not argoproj-labs. Add Argo-Trivy-Insights as a reference instead.
- **`^extension(.*)\.js$`.** The regex is enforced by Argo CD's server (`server/server.go`), not by the installer.
- **§6 bundle check.** `grep react.production` is weak. Check the webpack externals and that there is no `jsx-runtime` import.
- **Harness host globals.** The host should set `Moment` on both React versions, and `ReactJSXRuntime` on 19 only. Pin React 19.2.6, which is what Argo 3.5.2 resolves.
- **Add to the plan:**
  - an ErrorBoundary (N7);
  - the load-safety rules (N8);
  - `.github/dependabot.yml` (added);
  - `SECURITY.md` before going public;
  - optionally, Lua tests against a 3.3 or 3.4 CLI.

## On using Make and shell scripts for tests

Make as the top-level entry point is normal in the Argo ecosystem: argo-cd, ephemeral-access and metrics all use one. Keep it.

- **UI.** The standard is npm scripts (`npm test`, `npm run build`), which the plan already moves to:
  - Jest or Vitest for unit tests (Argo CD's own UI uses Jest);
  - Playwright for the browser tests.
- **Lua actions.**
  - Inside the argo-cd repo, actions are tested with an `actions/action_test.yaml` plus `testdata/` expected outputs, run by `go test` (`util/lua/custom_actions_test.go`). Our `actions/Namespace/...` layout already mirrors that directory shape.
  - Outside the repo, the documented tool is `argocd admin settings resource-overrides run-action` / `list-actions` (Argo CD troubleshooting docs). That is what `run.sh` uses.
  - Golden files don't suit start and park, whose output depends on the current time. A shell runner with range checks is a reasonable fit.
  - Keep `run.sh`. Fix T5 and N18, and add the B2 cases.
