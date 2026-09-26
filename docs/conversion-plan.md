# TypeScript conversion plan

This plan converts the extension to the standard Argo CD extension layout. It
covers:

- how Argo CD UI extensions are usually built, and where this repository
  differs;
- what the conversion changes;
- the bugs that get fixed along the way;
- the local rig a new contributor needs to develop and test end to end.

The work happens on the `feat/typescript-conversion` branch, one step at a
time. Every step ends with the tests passing and a commit.

`docs/review.md` is the full review this plan draws on. It gives the evidence
and line references for every finding cited here as S*, N* or T*.

## 1. What we are trying to do

The extension works today, but it has several problems:

- **One hand-written file.** `src/extension-parking.js` is 1,483 lines. It
  calls `React.createElement` directly and runs as an IIFE, with no build
  step.
- **No types.** Argo's `Application` and resource-tree shapes are only
  described in comments, and so is our status object. Nothing checks them.
- **Everything in one closure.** The rules (schedule parsing, status, park
  plan), the API client, the data hook and the three components share one
  closure. You cannot test one part without loading all of it.
- **Tests on the wrong React.** The test harness loads React 18 from a CDN.
  Argo CD 3.3–3.4 ships React 16, and 3.5 ships React 19.
- **Unlike every other extension.** People who have seen other extensions
  expect `ui/`, TypeScript and webpack. So will anyone reviewing it for an
  argoproj-labs submission later.
- **No way to try it end to end from these repositories.** The rig only
  installs the downscaler, and only from a private registry. There is no
  Argo CD, no extension, no demo environment, and no way to compare stock
  GoKubeDownscaler with the fork.

The goal is the same extension, built the way other Argo CD extensions are:

- typed, and split into modules;
- tested on both React versions Argo ships;
- runnable from a fresh clone against either downscaler.

The bugs get fixed along the way, each with a test that fails before the fix.

These stay as they are:

- the Lua action layout;
- the annotation contract with GoKubeDownscaler;
- the release process, where a `v*` tag builds `extension.tar` and
  `extension_checksums.txt`.

## 2. The standards, and where they come from

The standards below come from three kinds of source:

- the official Argo CD docs;
- the Argo CD source at v3.0.0, v3.1.0, v3.2.0, v3.3.0, v3.4.0 and v3.5.2;
- these extensions:

| Short name | Repository | Kind |
| --- | --- | --- |
| rollout | argoproj-labs/rollout-extension | argoproj-labs |
| ephemeral-access | argoproj-labs/argocd-ephemeral-access | argoproj-labs |
| metrics | argoproj-labs/argocd-extension-metrics | argoproj-labs |
| installer | argoproj-labs/argocd-extension-installer | argoproj-labs |
| example | the argo-cd example extension | Argo CD project |
| applicationset | speedfl/argocd-applicationset-extension | community |
| argoplane | argoplane | community |
| trivy | argocd-trivy-extension | community |
| trivy-insights | Argo-Trivy-Insights | community |

### 2.1 What Argo CD requires (hard rules)

| Rule | Source |
| --- | --- |
| The extension is JavaScript under `/tmp/extensions/**` in argocd-server. Its file name must match `^extension(.*)\.js$`. The server enforces this, not the installer: it walks the directory, matches base names, and skips symlinks. | `docs/developer-guide/extensions/ui-extensions.md`; `server/server.go` `serveExtensions` |
| It registers itself through `window.extensionsAPI` when it loads. | ui-extensions.md |
| It must not bundle React. It uses the `React` global (webpack `externals: { react: "React" }`). | ui-extensions.md |
| The installer's tarball has a top-level `resources/`. The installer fetches it from `EXTENSION_URL`, and checks it against `EXTENSION_CHECKSUM_URL` if that is set. The checksum line must name the tarball's exact file name. | argocd-extension-installer README and `install.sh` |
| The server serves every extension file concatenated as one `/extensions.js`. From 3.5 each file is wrapped in `try { … } catch`. On 3.3–3.4 the files are joined raw, so a throw or syntax error at load time in any extension stops every extension after it. | `server/server.go` at v3.4.0 and v3.5.2 |
| Argo wraps only resource-tab extensions in an ErrorBoundary. A render error in a status-panel or app-view extension takes down the Application page. | `resource-details.tsx:169`, `application-status-panel.tsx:411`, `application-details.tsx:1583` at v3.5.2 |

Globals Argo sets in `ui/src/app/index.tsx`:

| Argo CD | React it ships | Globals |
| --- | --- | --- |
| 3.0 – 3.4 | 16.14.0 | `React`, `ReactDOM`, `Moment` |
| 3.5.2 | 19.2.6 | `React`, `ReactDOM`, `Moment`, `ReactJSXRuntime` |

What this means for our code:

1. **Use the classic JSX transform** (`"jsx": "react"`). It compiles to
   `React.createElement`, which works on every version, and every reference
   extension uses it. `ReactJSXRuntime` only exists from 3.5. The bundle must
   contain no `react/jsx-runtime` import, and CI checks this.
2. **Use only React APIs that exist in both 16.8 and 19.**
   - Hooks are fine: `useState`, `useEffect`, `useRef`, `useMemo`,
     `useCallback`, `useReducer`, `useContext`.
   - Class components are fine; the ErrorBoundary needs one.
   - Don't use anything added after 16.8: `useId`, `useSyncExternalStore`,
     `useTransition`, `useDeferredValue`, `use`.
   - Don't use anything React 19 removed or deprecated: `defaultProps` on
     function components, `propTypes`, string refs, legacy context,
     `ReactDOM.render`, `hydrate`, `unmountComponentAtNode`, `findDOMNode`.
   - `createRoot` is not exposed on `window.ReactDOM` at all.
3. **Safe to load.**
   - Never throw at load time, and guard `window.extensionsAPI`.
   - `make dist` puts a `;` at the start and end of the shipped file.
   - Wrap every registered component in an ErrorBoundary.

rollout-extension and ephemeral-access both raised their minimum to Argo CD
3.5. Neither says why. Their dependencies (argo-ui, and argo-rollouts for
rollout) probably emit jsx-runtime imports, but this is not documented.

Extension API by version (`ui/src/app/shared/services/extensions-service.ts`,
`server/application/application.go`):

| Feature we use | Since |
| --- | --- |
| `registerStatusPanelExtension(component, title, id, flyout)` | 3.0 or earlier |
| `registerAppViewExtension(…, shouldDisplay)` | 3.3. Earlier versions ignore `shouldDisplay` and show the view on every app. |
| `POST /api/v1/applications/{app}/resource/actions/v2` (action parameters) | 3.1 |

**Our minimum is therefore Argo CD 3.3.** We test on 3.4 (React 16) and 3.5
(React 19), in the harness and on the rig.

### 2.2 Conventions across the reference extensions

The references disagree on most points. Where they do, the table records the
choice we make and why.

| Area | What the references do | We do |
| --- | --- | --- |
| Layout | `ui/` with its own `package.json` (rollout, ephemeral-access, applicationset, example). Metrics and argoplane nest it deeper. The trivy extensions use the repository root. | `ui/` |
| Language | TypeScript, except trivy (JS) | TypeScript, `strict` (only argoplane and trivy-insights use strict) |
| Components | rollout keeps everything in `index.tsx`. ephemeral-access uses `src/component/`, metrics uses `src/Metrics/`, argoplane uses `src/components/`. | `src/index.tsx` registers only; components in `src/components/` |
| Package manager | pnpm (rollout), yarn 1 (ephemeral-access, metrics, example), npm (argoplane, trivy, trivy-insights) | npm: ships with Node, and `test/` already uses it |
| Bundler | webpack everywhere. rollout and example use webpack 4; the rest use webpack 5. | webpack 5 |
| Loader | esbuild-loader (ephemeral-access, metrics, trivy, trivy-insights); ts-loader (rollout with `transpileOnly`, applicationset, example, argoplane) | ts-loader with type checking, so `npm run build` also type-checks |
| Output | `dist/resources/extension-<n>.js/extensions-<n>.js`, `libraryTarget: "window"`, `library: ["tmp","extensions"]` (rollout, ephemeral-access, metrics). The directory name is what the installer's `EXTENSION_JS_VARS` looks for. | the same |
| Externals | `react` (all), `react-dom` (most), `react/jsx-runtime` (rollout, ephemeral-access, argoplane), `moment` (ephemeral-access, metrics, trivy) | `react`, `react-dom` |
| React types | mostly React 16 types; argoplane and trivy-insights use 19 | `@types/react` 18, plus the API rules in §2.1 |
| Lint/format | no reference lints in CI. ephemeral-access has an unused ESLint and Prettier config. Argo CD's own UI lints (typescript-eslint and Prettier). | Argo CD's practice. Copy Argo's `ui/.prettierrc` as-is, but write `bracketSameLine` for its deprecated `jsxBracketSameLine`. Use ESLint with typescript-eslint and react-hooks. |
| Static checks in CI | only trivy-insights (`tsc --noEmit`, plus a tarball content check) | lint, typecheck, and a tarball and bundle content check |
| UI tests | none | Vitest for the rules, and Playwright on React 16 and 19. We keep ours. |
| Release | tag-triggered goreleaser with `extension.tar.gz` and `extension_checksums.txt` (ephemeral-access, metrics); manual dispatch (rollout, trivy); images and a chart only (argoplane) | tag-triggered `gh release` of `extension.tar` and `extension_checksums.txt`, prerelease for `-` tags. Already done. |
| Action pinning | SHA (ephemeral-access, metrics, installer); partly (rollout); tags (argoplane, trivy) | SHA. Already done. Dependabot keeps the SHAs current. |
| Compatibility | README table (rollout, trivy-insights); prose (ephemeral-access, metrics) | README table |
| Install docs | argocd-extension-installer init container, as a Kustomize patch and as Helm values | both |
| Repo files | LICENSE in most. CONTRIBUTING (argoplane, trivy-insights), SECURITY.md (argoplane), CODEOWNERS and USERS.md (ephemeral-access), CHANGELOG (trivy), dependabot (ephemeral-access, installer, argoplane, trivy-insights) | LICENSE, `.github/dependabot.yml` (added), SECURITY.md (before going public) |
| argo-ui dependency | from a git commit (rollout, ephemeral-access, metrics); none (argoplane) | none |

**Why not argo-ui?** rollout, ephemeral-access and metrics pull `argo-ui`
from a git commit. That brings in a large, old dependency tree (React 16
types, sass, a pinned git SHA) for a few components and types.

We need neither:

- The UI already reuses Argo's CSS class names at runtime.
- The handful of Argo types we read (`Application`, `ApplicationTree`,
  `ResourceNode`) are small. We declare them ourselves in
  `src/types/argo.ts`.

### 2.3 Where this repository stands

| Area | Today | After |
| --- | --- | --- |
| Source | `src/extension-parking.js`, one IIFE | `ui/src/**/*.ts(x)`, modules, JSX |
| Build | none; the file is copied into the tar | webpack 5 + ts-loader, `npm run build` |
| Tar layout | `resources/parking/extension-parking.js` | `resources/extension-parking.js/extensions-parking.js` |
| Types | none | `strict: true`; Argo types in `src/types/argo.ts` |
| Pure-logic tests | Playwright, through `window.__parkingCore` | Vitest on the modules directly |
| UI tests | Playwright; the harness loads the source on React 18 | Playwright; the harness loads the built bundle on React 16 and 19 |
| Live tests | none | `rig/` smoke test through the real Argo CD API, on both downscalers |
| Lint/format | none | ESLint + Prettier (Argo CD's config) |
| README | compatibility says "3.x" (wrong) | minimum 3.3; installer and Kustomize examples; self-heal guidance; development and rig sections |
| Rig | downscaler only, from a private registry | Argo CD, extension, actions, RBAC, demo environment, either downscaler, no credentials |

## 3. Target layout

```
.
├── actions/                 Lua (+ _guard.lua), offline tests; render.sh prepends the shared files
├── examples/                values for the argo-cd chart; RBAC scoped to a project, not */*
├── rig/                     see §4
├── docs/                    conversion-plan.md, review.md
├── ui/
│   ├── package.json         scripts: build, lint, format, typecheck, test, test:e2e
│   ├── package-lock.json
│   ├── tsconfig.json        strict, jsx "react", target ES2019, moduleResolution bundler
│   ├── webpack.config.js
│   ├── eslint.config.mjs
│   ├── .prettierrc          Argo CD's, with bracketSameLine
│   ├── src/
│   │   ├── index.tsx        registration only, guarded; each component wrapped in ErrorBoundary
│   │   ├── types/argo.ts    Application, ApplicationTree, ResourceNode (the fields we read)
│   │   ├── config.ts        settings from EXTENSION_JS_VARS, with defaults (see B25)
│   │   ├── core/            pure rules, no React, no fetch
│   │   │   ├── annotations.ts
│   │   │   ├── time.ts          offsets, zonedTime, local, endOfDay, viewerZone
│   │   │   ├── schedule.ts      the downscaler's uptime grammar, isUp, next* searches
│   │   │   ├── force.ts         parseForce
│   │   │   ├── workloads.ts     kind table + extractors, podCounts
│   │   │   ├── status.ts        deriveStatus, deriveTransition, ParkingStatus type
│   │   │   └── plan.ts          parkPlan, startPlan
│   │   ├── api/
│   │   │   ├── client.ts        argo() with timeout and error classification; getResource, getTree, runAction
│   │   │   └── status.ts        getStatus, doStart, doPark, doClear
│   │   ├── state/useParking.ts  one shared poller per Application
│   │   └── components/
│   │       ├── ErrorBoundary.tsx
│   │       ├── StatusPanel.tsx, Flyout.tsx, AppView.tsx
│   │       ├── view.ts          phaseOf, view(status)
│   │       ├── format.ts        time and zone labels
│   │       └── parts.tsx        Glyph, Pill, NoticeBanner, PanelLabel
│   └── test/
│       ├── unit/*.test.ts       Vitest
│       └── e2e/
│           ├── host/            harness host, built once per React version
│           ├── harness.html
│           ├── fake-argo.ts     strict: matches Argo's contract (T3)
│           ├── fixtures/        including responses recorded from the rig
│           ├── ui.spec.ts
│           └── playwright.config.ts   projects: react16 (Argo 3.4), react19 (Argo 3.5)
├── .github/
│   ├── dependabot.yml       github-actions + npm (directory /ui after step 10)
│   └── workflows/           ci.yaml, release.yaml
├── Makefile                 test, lint, build, dist, render
└── SECURITY.md
```

Harness host:

- It is a small webpack entry that imports `react` and `react-dom` from npm
  aliases, pinned to what Argo ships: `react-16: npm:react@16.14.0` and
  `react-19: npm:react@19.2.6`.
- It sets the same globals Argo sets:
  - `React`, `ReactDOM` and `Moment` on both;
  - `ReactJSXRuntime` on 19 only, so a stray jsx-runtime import fails on 16.
- It mounts with `ReactDOM.render` on 16 and `createRoot` on 19, from
  `react-dom/client`.
- It loads the built `dist/resources/extension-parking.js/extensions-parking.js`
  through both of Argo's concatenation framings: raw (3.4) and try-wrapped
  (3.5).
- Each project asserts `React.version`.

Test config:

- Pin `timezoneId` and `locale`.
- Use `page.clock.install` and `runFor` rather than real waits.
- Use a pinned static server as a devDependency, not `npx --yes http-server`.
- Give each suite its own port.
- Traces: `retain-on-failure`.
- A global `afterEach` fails on console errors and React warnings.

## 4. Local rig

A new contributor clones this repository (and the downscaler fork, if testing
it). With Docker Desktop and Kubernetes enabled, they must be able to run and
test everything with no credentials.

`make -C rig up` brings up the whole stack. Every target refuses to run unless
the kube context is `docker-desktop`.

```
make -C rig up        DOWNSCALER=upstream|fork  ARGOCD=3.5|3.4  EXT=local|release
make -C rig demo      the demo environment Application
make -C rig smoke     live API test: start, park, clear through Argo CD; replicas converge
make -C rig status | logs | down
```

| Part | How |
| --- | --- |
| Local registry | `registry:2` on `localhost:5000`. The kubelet pulls from it; Argo reaches it as `host.docker.internal:5000` (plain HTTP, `insecureOCIForceHttp`). A plain `docker build` image is not visible to Docker Desktop's kubelet, which is why a registry is needed. |
| Argo CD | The argo-cd Helm chart, pinned. `ARGOCD=3.4` exercises React 16 for real. The chart is layered with `examples/values-parking-actions.yaml` and the RBAC example. |
| Extension | `EXT=local`: mount `make dist`'s output into `/tmp/extensions` (for example as a ConfigMap), for a fast loop. `EXT=release TAG=…`: argocd-extension-installer fetching a GitHub release. That needs a headers file while the repository is private. |
| Downscaler, upstream | The public chart `oci://ghcr.io/caas-team/charts/go-kube-downscaler` and the image `ghcr.io/caas-team/gokubedownscaler`, pinned. Values without the data-tier kinds. |
| Downscaler, fork | Build from `DOWNSCALER_DIR` (default `../GoKubeDownscaler`): `docker build`, push to the local registry, and `publish-chart.sh` with `REGISTRY=oci://localhost:5000/charts PLAIN_HTTP=1 CHART_VERSION=… APP_VERSION=…` (chart version and image tag set equal). Optional: a chart already published to any registry, which is today's `CHART_REGISTRY` path. |
| Demo environment | A small chart in `rig/demo/`: a Namespace with `environment-parking/enabled`, `downscaler/uptime` and `Prune=false,Delete=false`, plus lightweight Deployments and a StatefulSet (`registry.k8s.io/pause`). It is pushed to the local registry and installed by an Argo Application with `ignoreDifferences` on `/spec/replicas` and `RespectIgnoreDifferences=true`. No Git server is needed. |
| Data tier (optional) | Fork only. `make -C rig datatier` installs the CNPG and RabbitMQ operators and adds their CRs to the demo. Heavy; needs 6+ CPU and 8+ GB. |
| Smoke test | `rig/smoke.sh`. Through the Argo CD API it runs start, park and clear, and the B2 negative case (the action refused on a namespace that hasn't opted in). After each step it waits a scan cycle (`--interval=30s`) and checks `spec.replicas`. It records the API responses as fixtures for `fake-argo`. It runs with either downscaler, and the expected results differ where the downscalers differ (B25). |

The downscaler fork's PR carries a `deployments/local` rig commit. Once this
rig exists, that commit comes out of the fork, which stays downscaler-only.

## 5. Bugs fixed during the conversion

Each fix is its own commit, and each starts with a test that fails on the
ported code. Several existing tests assert today's behaviour (see T1 in
`docs/review.md`). Change those deliberately in the fix commit, never just to
go green. The IDs are only for this plan: code comments describe behaviour and
do not cite IDs.

### Security

**B2 · The actions do not enforce opt-in (high).**
`discovery.lua` only marks the actions `disabled`, and Argo CD's
`RunResourceActionV2` never checks `disabled`. So anyone with the RBAC grant
can start, park or clear any Namespace in an Application's tree, through the
API or the CLI.

- *Fix:* add a `_guard.lua` that `error()`s unless
  `environment-parking/enabled` is `"true"`, and have `render.sh` prepend it
  to **all three** actions. `_window.lua` is prepended to start and park only,
  so a guard there would miss clear.
- *Tests:* `run.sh` cases for all three actions on `not-enabled`,
  `enabled-false` and `no-annotations`. Invert the existing "clear tolerates
  nil annotations" case.

**B22 · RBAC example too broad (low).** `examples/values-rbac.yaml` grants on
`*/*`. Scope it to a project pattern, and add a commented `g,` binding.

**B23 · Release integrity (medium).** The checksum sits on the same mutable
release as the tarball.

- Turn on immutable releases.
- Add `actions/attest-build-provenance` to the release job.
- Document `gh attestation verify`.
- Tell consumers to mirror the tarball and keep the checksum in their own
  Git.

### Rules (`core/`)

**B1 · Park now does not park (high).** `parkPlan` returns `clear` whenever
`force-uptime` is present (even expired), or the state is pinned or
misconfigured. Inside scheduled hours nothing then parks.

- *Fix:* Park always writes `park` with `until` set to the next time the
  schedule brings it up after its next down. With no wake ahead, offer the
  duration presets. Never write an unbounded window unless the user chooses
  Indefinitely (B26), and never clear.
- *Tests:*
  - on demand inside scheduled hours;
  - an expired `force-uptime`;
  - misconfigured;
  - pinned;
  - always up;
  - a wake less than 2 minutes away.
  - Also agree the UI's 2-minute threshold with the Lua's 60-second bound.

**B6 · Overnight schedules never match (medium).** Mirror the downscaler's
`isTimeOfDayInRange` (it wraps, uses the weekday of the instant itself, and
treats `from == to` as never).

- *Tests:*
  - Fri 23:00 and Sat 02:00 against `Mon-Fri 22:00-06:00`;
  - a Sun→Mon wrap;
  - a `Fri-Mon` weekday wrap.

**B7 · Uptime grammar differs from the downscaler's (medium).** Implement
`timespan.go`'s grammar:

- `always`, `never`, `true`, `false`;
- absolute and directional spans;
- two-digit hours;
- a weekday range or none;
- the timezone optional.

A span that relies on the downscaler's defaults shows "uses the downscaler's
defaults" and claims neither up nor parked. Render every warning, not only
`warnings[0]`.

**B8 · End of day in zones whose DST changes at midnight (low).** End of day
is the first instant of the next local day.

- *Tests:*
  - America/Santiago and America/Havana on their spring-forward dates, where
    today's code is an hour early;
  - the NZ fall-back (this exercises `zonedTime`'s second pass);
  - Pacific/Chatham.
  - Not America/Asuncion, which has had no DST since 2024.

**B13 (N5) · "Parks at" and "wakes at" ignore the schedule after the window
(high).** Use `nextScheduledDown(ws, fu.to)` and `nextUptimeStart(ws, fd.to)`,
and word the copy by case.

**B14 (N6) · No `downscaler/uptime` is shown as Parked, and as Parking
forever (high).** Add a "not scheduled" state. Never infer parking from pods
alone.

**B15 (N11) · An impossible RFC3339 force value is silently ignored
(medium).** If either time is NaN, or `to <= from`, treat the value as
unreadable (the `other` case).

**B9 · Data-tier workloads are missing (medium).** Build a `group/kind` table
in `core/workloads.ts` with one extractor per shape. Take the fields from the
fork's `internal/pkg/scalable/*.go`.

| Shape | Kinds | Parked when |
| --- | --- | --- |
| Replica | Deployment, StatefulSet, `argoproj.io/Rollout`, MongoDBCommunity (`members`), RabbitmqCluster, RedisReplication (`clusterSize`), Strimzi KafkaConnect, KafkaBridge, KafkaMirrorMaker2 (`replicas`) | desired 0 with an original recorded |
| Suspend | CNPG Cluster (`cnpg.io/hibernation`), Elasticsearch (`eck.k8s.elastic.co/pause-orchestration`, with child StatefulSets at 0) | the annotation is on |
| Clamped | RedisSentinel (`clusterSize` ≥ 1) | its child StatefulSet is at 0 |
| Node selector | DaemonSet (no `replicas`) | the downscaler's node selector is present |

- *Tests:* one fixture per kind, parked and running. Also a `Cluster` from
  another group must not count as CNPG.

**B25 · Stock GoKubeDownscaler behaves differently when a window expires
(high).** Upstream `getForceScaling` returns `ScalingIgnore` for any force
annotation, expired or not. On stock GoKubeDownscaler, once a Start or Park
window ends, the namespace ignores its schedule until someone removes the
annotation. The fork's "treat expired absolute force timespans as unset"
change hands it back to the schedule. Today the extension assumes the fork.

- *Fix:*
  - A setting `expiredWindows: "unset" | "ignore"` in `config.ts`, read from
    the installer's `EXTENSION_JS_VARS`. The default is `ignore` (stock),
    since that is the safe assumption.
  - With `ignore`, an expired window shows as "Window ended: the downscaler
    is ignoring the schedule until it is cleared", with Clear as the primary
    action.
  - Park and Start still replace the window as today.
- *Tests:* Vitest for both settings. The rig smoke test also runs on both
  downscalers.

**B26 · Park indefinitely (feature).** Park can hold a namespace down until
someone starts it or sends it back to the schedule.

- *Fix:*
  - The park action accepts `duration=open` and writes
    `downscaler/force-downtime: "true"`, removing `force-uptime` in the same
    patch. `open` with `until` is refused. Start stays bounded and rejects
    `open`: an open-ended start would pin the namespace up.
  - `force-downtime: "true"`, however it was set, reads as **Parked
    indefinitely**, not Pinned, and offers Start and Back to the schedule.
  - The success message says "Parked indefinitely", not "Park window written".
- *Tests:*
  - Lua: park `open` writes exactly `force-downtime: "true"` and removes
    `force-uptime`; it replaces a park window; `open` with `until` is refused;
    start rejects `open`; start and park with `open` are refused on
    `not-enabled`, `enabled-false` and `no-annotations`.
  - Vitest: `force-downtime: "true"` is parked, open-ended, with no wake.
  - Playwright: choosing Indefinitely sends `duration=open`; a namespace parked
    indefinitely offers Start and Back to the schedule, never Pinned.

**B27 · Park choices (feature).** Park offers how it should end instead of one
fixed behaviour.

- *Fix:*
  - With a scheduled wake ahead: **Until it wakes** (the default), 1h, 2h, 4h,
    End of day, Indefinitely. With none (always up, unreadable, or a wake under
    2 minutes away): the presets and Indefinitely, with copy that says why.
  - The button names the choice: PARK UNTIL IT WAKES, PARK FOR 2H, PARK UNTIL
    END OF DAY, PARK INDEFINITELY.
  - The action button sits directly under its choices. A footer pinned to the
    bottom of Argo CD's panel ends up off-screen.
- *Tests:*
  - Vitest: the options and default for a schedule with a wake, and for an
    always-up schedule, with its copy.
  - Playwright: the park, start and clear buttons are placed above the
    schedule section; PARK FOR 2H on an always-up schedule parks for 2h.

### Data and polling (`api/`, `state/`)

**B3 · Status panel on unrelated Applications (medium).**

- Render nothing, and fetch nothing, unless the destination Namespace is in
  `application.status.resources`. This is one function shared with
  `shouldDisplay`.
- A 403 or 404 on the Namespace renders nothing in the panel, and a quiet
  "not available" in the view.

**B4 · Polling cost (medium).** One shared store per Application:

- `setTimeout` chaining;
- 5 s while transitioning, or for 2 minutes after an action; 30 s when
  steady; 60 s when not enabled;
- paused while `document.hidden`;
- stopped when the last subscriber unmounts;
- use the `tree` prop where the component gets one.

**B5 · A stale poll overwrites a fresh action result (medium).** Number
requests, and apply only the newest.

**B16 (N1, N2) · Read failures become confident states (high).**

- A failed tree read becomes an empty tree.
- A failed workload read drops that workload.
- *Fix:*
  - Mark the status incomplete and show "can't confirm".
  - Ignore only not-found, when the workload was deleted between the tree
    read and the manifest read.

**B17 (N3) · A successful action reads as failed when the refresh after it
fails (high).** Report "Applied, but refreshing the status failed" instead.

**B18 (N4, N9) · Stale cue and error messages (high).**

- Clear the error only on success.
- Add an `AbortController` timeout.
- Pick the message by cause: 401 (log in again), 403 (no access), other
  HTTP errors, network errors, and unexpected errors (sent to the console).

**B19 (N10, N12) · Response handling (medium).**

- Treat "not found" as not tracked only when Argo's message says so. Argo
  returns 400 with "not found as part of application", not 404.
- Treat a 2xx response that isn't JSON as an error with a clear message.

### UI (`components/`)

**B10 · Timezone labels special-case New Zealand (low).** Remove the special
case. When the short zone name is just a GMT offset, append the city:
"19:00 GMT+13 (Auckland)".

**B20 (N7, N8) · Error boundary and load safety (high).**

- Wrap each component in an ErrorBoundary.
- Guard registration.
- Put `;` framing in `make dist`.
- Run e2e through both concatenation framings.

**B21 (N13, N14) · End of day and pinned copy (medium).**

- In the last minutes before midnight, End of day rolls over or is disabled.
- The pill shows the zone it uses.
- The AppView says "pinned", not "misconfigured", for a pinned namespace.

### Housekeeping

**B11 · Leftover review IDs and stale references (low).** Remove the review
IDs everywhere:

- the JS;
- the Lua, then run `make render`;
- the test titles and fixtures;
- the "Tier 2" and "P-number" labels.

Fix the stale references (the full list is in `docs/review.md`):

- `run.sh:9`;
- `render.sh:6-7`;
- `/api/v1/status`;
- "park call";
- `/extensions/parking`;
- `deploy-published`;
- `transition_test.go`;
- the harness's "exactly the globals Argo 3.5 provides".

Also rewrite the comments review.md lists as wrong:

- `discovery.lua` "hidden";
- `parkPlan`;
- "display only";
- the upstream expiry claim;
- the font comments.

**B12 · Tests run on the wrong React (low).** Covered by the harness host in
§3.

**B24 (N15–N18, T2–T5) · Docs, dead code, test quality.**

- README: minimum Argo CD 3.3; self-heal and `ignoreDifferences` guidance.
- Delete `SHAPES` and `icon()`.
- `run.sh` fails if `render.sh` fails.
- Replace the vacuous assertions.
- Make `fake-argo` strict.
- Fill the Lua bound gaps.
- Make `utc_test`'s nil case actually run.
- Check that the argocd CLI is 3.5.x.

## 6. Steps and commits

Do these in order. Every step ends green and gets committed. Steps 2 and 3
are the parity checkpoint: the TypeScript build must behave exactly like the
JS file before any bug is fixed.

1. **Scaffold `ui/`.**
   - Add `package.json`, `tsconfig.json`, `webpack.config.js`,
     `eslint.config.mjs` and `.prettierrc`.
   - `src/index.tsx` registers nothing yet.
   - `npm run build` produces the conventional output path.
   - Extend `.gitignore`.
2. **Port the core.**
   - `src/core/*.ts`, with types and no behaviour changes.
   - Port `core.spec.js` to Vitest.
3. **Port the API, hook and components.**
   - TSX, with no behaviour changes.
   - The harness host for React 16 and 19; `ui-logic.spec.js` ported to run
     against the bundle.
   - Both projects pass the old assertions, apart from the vacuous ones,
     which are fixed here.
4. **B2, B22** (Lua and RBAC).
5. **The rig (§4)**, up to `smoke` on both downscalers. From here on, every
   fix can be checked live. Record API fixtures into `ui/test/e2e/fixtures`,
   and make `fake-argo` strict (B24).
6. **B1, B6, B7, B8, B13, B14, B15, B25** in `core/`.
7. **B9** (workload kinds).
8. **B3, B4, B5, B16, B17, B18, B19** (data and polling), with Playwright
   cases for each:
   - an unrelated app makes zero requests;
   - one poller per page;
   - no polling while the tab is hidden;
   - a late poll doesn't overwrite an action result;
   - an action that succeeds while the refresh after it fails.
9. **B10, B20, B21, B11, B24.**
10. **Switch the build over.**
    - `Makefile`: `dist` builds `ui/` and tars `ui/dist/resources`
      reproducibly, with `;` framing.
    - CI: add lint, typecheck, Vitest, both Playwright projects, the bundle
      and tar content checks, and `utc_test`.
    - `dependabot.yml`: npm directory `/ui`.
    - README: compatibility table; install through Helm values and
      Kustomize; self-heal guidance; development and rig sections.
    - Add SECURITY.md.
    - Remove the old `src/` and `test/`. **Ask before deleting**: name the
      files and wait for a yes.
11. **Release candidate.** After the PR merges:
    - Tag `v0.2.0-rc.1` and watch the GitHub run.
    - Install that release on the rig (`EXT=release`) against both
      downscalers and both Argo CD versions.
    - Then tag `v0.2.0`.

Compatibility table for the README:

| Extension | Argo CD | Notes |
| --- | --- | --- |
| `v0.2.x` | 3.3 – 3.5 | TypeScript build; tested on 3.4 (React 16) and 3.5 (React 19) |
| `v0.1.x` | 3.5 | hand-written JS; release candidates only |

## 7. Done when

**Tests:**

- `make test` passes locally and in CI:
  - the Lua actions, including B2's cases;
  - `utc_test`;
  - no render drift;
  - ESLint, Prettier and `tsc --noEmit` all clean;
  - Vitest;
  - Playwright on React 16 and React 19.
- No React warnings or console errors in Playwright on either version.
- Every B-item has a test that failed before its fix commit.

**Tarball and bundle:**

- `make dist VERSION=v0.2.0-rc.1` produces:
  - an `extension.tar` whose only entry is
    `resources/extension-parking.js/extensions-parking.js`;
  - a checksum that matches;
  - byte-identical output on two CI runs.
- The bundle is minified and under 60 KB.
- webpack stats show `react` and `react-dom` as externals, and there is no
  `jsx-runtime` reference in the bundle.

**Rig**, from a fresh clone, with no credentials:

- `make -C rig up` then `smoke` passes for:
  - `DOWNSCALER=upstream` and `DOWNSCALER=fork`;
  - `ARGOCD=3.4` and `ARGOCD=3.5`.
- The panel, flyout and view render.
- Start, park and clear converge.
- An Application whose namespace hasn't opted in shows nothing and makes no
  parking requests.
- Running an action through the API on such a namespace fails with the
  opt-in error.

**Repository:**

- No organisation-specific names, hosts or ticket IDs anywhere.

## Sources

- **Argo CD docs:** `docs/developer-guide/extensions/ui-extensions.md`;
  `docs/operator-manual/troubleshooting.md` (the `resource-overrides
  run-action` CLI).
- **Argo CD source**, at v3.0.0, v3.1.0, v3.2.0, v3.3.0, v3.4.0 and v3.5.2:
  - `ui/src/app/index.tsx`;
  - `ui/src/app/shared/services/extensions-service.ts`;
  - `ui/package.json` and the lockfiles;
  - `server/server.go` (`serveExtensions`);
  - `server/application/application.go` (`RunResourceActionV2`);
  - `util/lua/lua.go`;
  - `ui/.prettierrc`;
  - the components named in §2.1.
- **Argo CD's own action tests:** `resource_customizations/*/actions/action_test.yaml`
  with `testdata/`, run by `util/lua/custom_actions_test.go`.
- **The extensions in §2**, in particular:
  - their `webpack.config.js`, `package.json`, `tsconfig.json` and
    workflows;
  - the goreleaser configs of ephemeral-access and metrics;
  - rollout's README compatibility table;
  - the installer's `install.sh`.
- **GoKubeDownscaler:**
  - `internal/pkg/values/timespan.go` and `scope.go` (grammar, wrap and
    expiry rules);
  - `internal/pkg/scalable/*.go` (kinds and fields);
  - `.github/workflows/helm_build.yaml` and `docker_build.yaml` (the public
    ghcr chart and image).
