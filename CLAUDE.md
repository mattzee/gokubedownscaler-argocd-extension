# argocd-extension-parking

An Argo CD UI extension (status panel, flyout and app view) plus three Lua
resource actions on the Namespace: start, park and clear. It parks
environments with GoKubeDownscaler. There is no backend: it reads through
Argo CD's API and writes through the actions.

## Current work

Branch `feat/typescript-conversion` does three things:

- converts the extension to the standard `ui/` + TypeScript + webpack layout;
- fixes the known bugs;
- builds a local rig that works with both stock GoKubeDownscaler and the
  fork.

**`docs/conversion-plan.md` is the spec. Read it first and follow its steps
in order.** It covers:

- the standards and why;
- the target layout;
- the rig (§4);
- the bug list;
- the definition of done.

`docs/review.md` has the evidence and line references behind each bug.

## Rules

- **Behaviour parity first.** Steps 2 and 3 port without changing behaviour.
  Fix bugs only after that.
  - One bug per commit, with a test that fails before the fix.
  - Some existing tests assert today's bugs (`docs/review.md` T1). Change
    them on purpose in the fix commit, never just to make them pass.
- **React compatibility.** The extension runs on React 16 (Argo CD 3.3–3.4)
  and React 19 (3.5).
  - Use the classic JSX transform (`"jsx": "react"`). The bundle must contain
    no `react/jsx-runtime` import.
  - Hooks from React 16.8 only: no `useId`, `useSyncExternalStore`,
    `useTransition`, `useDeferredValue` or `use`.
  - Don't use:
    - `defaultProps` on function components;
    - `propTypes`;
    - string refs;
    - `ReactDOM.render`, `hydrate`, `unmountComponentAtNode` or `findDOMNode`.
  - Never bundle React. It is a webpack external (`React`, `ReactDOM`).
- **Load safety.** Argo CD 3.3–3.4 concatenate extensions raw.
  - Never throw at load time, and guard `window.extensionsAPI`.
  - Wrap every registered component in the ErrorBoundary.
- **No argo-ui dependency.** Declare the few Argo types we read in
  `ui/src/types/argo.ts`.
- **Code style.**
  - Prettier with Argo CD's `ui/.prettierrc`, with `bracketSameLine` in place
    of the deprecated `jsxBracketSameLine`.
  - ESLint with typescript-eslint and react-hooks.
- **Comments** say what the code does and why. No review or plan IDs
  (F1, V4, N3, B3, "finding 7"…) and no ticket numbers.
- **No organisation-specific content.** No company names, internal hosts,
  registries or ticket IDs in code, docs, examples or commit messages. The
  repository is intended to go public.
- **The rig needs no credentials.**
  - Stock downscaler: the public `ghcr.io/caas-team` chart and image.
  - Fork: built into the rig's local registry.
  - A private registry is only ever an optional override.
- **Commits.**
  - The identity is already set in the repo config
    (`1810733+mattzee@users.noreply.github.com`). Do not change it.
  - Commit at the end of each plan step, following the commit skill: a
    conventional message (`type(scope): subject`, e.g. `feat:`, `fix:`,
    `test:`, `chore:`, `docs:`).
  - Propose the commit message and wait for approval before committing.
  - Never add `Co-Authored-By` or any other AI attribution.
  - Push only when asked.
- **Never delete a file without asking first.** That includes the old `src/`
  and `test/`. Name the files and wait for a yes.
- **The Lua is the source.** Edit `actions/`, then run `make render`. Never
  hand-edit `examples/values-parking-actions.yaml`.
- **Local cluster.** Every `kubectl` uses `--context docker-desktop`, and
  rig targets refuse any other context.
- **Secrets.** Don't create or print them. The user runs anything that
  handles credentials.

## Commands

Available today:

```bash
make test            # Lua actions + Playwright UI logic (CI also checks render drift and builds the tar)
make test-actions    # Lua actions via the argocd CLI (3.5.x); utc_test needs lua (brew install lua)
make test-ui         # Playwright harness (old suite, until step 10)
make render          # regenerate examples/values-parking-actions.yaml
make dist VERSION=v0.2.0-rc.1   # dist/extension.tar + dist/extension_checksums.txt
```

The TypeScript build in `ui/`, from a clean checkout:

```bash
cd ui && npm ci
npm run build        # webpack → ui/dist/resources/extension-parking.js/extensions-parking.js
npm run lint         # eslint + prettier --check
npm run typecheck    # tsc --noEmit
npm test             # vitest (core rules, API, components' view model)

# e2e, one-time setup: the React 16 and 19 harness hosts, and the browser
npm run e2e:setup
npx playwright install chromium
npm run test:e2e     # builds the bundle and hosts; playwright on React 16 and 19
```

Target state, added by the plan:

```bash
make -C rig up DOWNSCALER=upstream|fork ARGOCD=3.5|3.4 EXT=local|release
make -C rig smoke    # live API test through Argo CD
```

Until step 10 lands, keep the old `make test-ui` (in `test/`) passing, so the
two implementations can be compared.

## Where things are

- `ui/src/core/`: pure rules, no React and no fetch. It holds:
  - the schedule grammar;
  - force windows;
  - status and the park plan;
  - the workload kinds.

  These must match GoKubeDownscaler's semantics:
  `internal/pkg/values/timespan.go` and `scope.go`, and
  `internal/pkg/scalable/*.go`.
  - Stock (github.com/caas-team/GoKubeDownscaler) and the fork differ on
    expired force windows. See B25 in the plan.
  - The data-tier scalers exist in the fork only.
- `ui/src/api/`: Argo CD API calls, made as the signed-in user.
- `ui/src/state/useParking.ts`: the single shared poller per Application.
- `ui/src/components/`: StatusPanel, Flyout, AppView, ErrorBoundary.
- `actions/`: the Lua.
  - `discovery.lua`, plus start, park and clear.
  - `_window.lua` and `_guard.lua` are shared and prepended by `render.sh`.
  - The offline tests are in `actions/test/`.
- `rig/`: docker-desktop only. It runs Argo CD, the extension, the actions,
  a local registry, either downscaler, a demo environment and the smoke test.
