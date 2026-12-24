# gokubedownscaler-argocd-extension

An Argo CD UI extension for pausing non-production namespaces: scaling a
namespace's workloads down when nobody is using it, and resuming it on demand, with [GoKubeDownscaler](https://github.com/caas-team/GoKubeDownscaler)
doing the scaling. It is a separate project that works with GoKubeDownscaler, not a part of it.

People see whether a namespace is running, paused, resuming or pausing, when it
next changes, and can resume or pause it from the Application page. Every change
goes through Argo CD resource actions, so Argo CD RBAC decides who may do it and
each change is recorded as an event on the Application.

## How it works

Pause is driven by annotations on the Namespace, which
GoKubeDownscaler reads:

| Annotation | Meaning |
| --- | --- |
| `namespace-pause/enabled: "true"` | Show pause for this namespace and allow the actions. The old name, `environment-parking/enabled`, is still read for one release |
| `downscaler/uptime` | The schedule, e.g. `Mon-Fri 07:00-19:00 Europe/London` |
| `downscaler/force-uptime` | Keep it up until a time (set by **Resume**) |
| `downscaler/force-downtime` | Keep it down until a time (set by **Pause**) |

The extension has no backend. It reads the Namespace, workloads and pods
through Argo CD's API and writes through three resource actions on the
Namespace, defined in Lua:

| Action | Effect |
| --- | --- |
| `resume` | Sets `force-uptime` to now until a preset (1h, 2h, 4h, 8h) or a time up to 26h ahead, and removes `force-downtime` |
| `pause` | Sets `force-downtime` to now until a preset or a time up to 14 days ahead, and removes `force-uptime` |
| `clear` | Removes both, handing the namespace back to its schedule |

Windows are absolute UTC timespans, so they end on their own: an expired window
counts as unset and the schedule applies again.

In the UI it adds:

- a **Pause** item in the Application status panel, with a flyout to resume,
  pause or hand back to the schedule;
- a **Pause** view on the Application.

The repository name, the extension's registration id and its
`X-Argo-Extension: parking` header keep the old name for now.

## Compatibility

| Extension | Argo CD | GoKubeDownscaler |
| --- | --- | --- |
| v0.1.x | 3.5 (tested); 3.x expected | a build that treats expired force windows as unset |

## Requirements

- Argo CD 3.x with UI extensions enabled; built and tested against 3.5.
- GoKubeDownscaler watching the namespace, with the workload kinds it runs in
  `includedResources`. It must treat an expired absolute force window as unset;
  that change is proposed upstream, so until it is released use a build that
  includes it.
- The Namespace declared in the Application, so it is part of the resource tree
  that resource actions act on. Give it
  `argocd.argoproj.io/sync-options: Prune=false,Delete=false` so removing it from
  Git never deletes the namespace.

## Install

With the [argo-cd Helm chart](https://github.com/argoproj/argo-helm/tree/main/charts/argo-cd),
layer these onto your values:

1. [`examples/values-extension.yaml`](examples/values-extension.yaml): the
   chart's extension installer downloads a release tarball and checks its
   checksum (`extension.tar`, `extension_checksums.txt`).
2. [`examples/values-pause-actions.yaml`](examples/values-pause-actions.yaml):
   the `resume`, `pause` and `clear` actions, generated from [`actions/`](actions).
3. [`examples/values-rbac.yaml`](examples/values-rbac.yaml): who may run them.

Then annotate a namespace:

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: my-env
  annotations:
    namespace-pause/enabled: "true"
    downscaler/uptime: "Mon-Fri 07:00-19:00 Europe/London"
    argocd.argoproj.io/sync-options: Prune=false,Delete=false
```

## Development

The tests come in four levels:

| Level | What it tests | Where | Run it |
| --- | --- | --- | --- |
| Unit | the ui code on its own | `ui/test/unit` | `make test-unit` |
| Integration | the ui in React 16 and 19 against a fake Argo CD API, and the Lua actions through the argocd CLI | `ui/test/integration`, `actions/test` | `make test-integration` |
| Screens | every screen, in both themes, against its approved picture | `ui/test/screens` | `make test-screens` |
| End to end | pause and resume with the data services, and every situation in the design (running hours, on demand, conflicts, a stuck service, Argo CD out of reach), on real Argo CD and downscalers on a local cluster | `ui/test/e2e`, `e2e-setup/smoke.sh` | `make test-e2e` |

Each level prepares what it needs before it runs, however you start it: from
VS Code's Test Explorer, a terminal or make. You never build first by hand.

| Level | Before it runs, it |
| --- | --- |
| Unit | needs nothing |
| Integration | builds the extension and the test page; installs the React 16 and 19 test hosts the first time; `make test-actions` fetches the pinned argocd CLI into `.build/bin` the first time |
| Screens | builds the extension and the test page, like integration; downloads Playwright's container the first time |
| End to end | checks the e2e setup is up, builds the extension, and loads it into Argo CD if it changed (restarting argocd-server only then) |

The end-to-end tests need the e2e setup running, which takes about 6 minutes to bring up:

```bash
make test-e2e-up      # bring up the setup, once
make test-e2e-watch   # run the browser tests, with the browsers open and a video recorded
make test-e2e-clean   # remove the demos and both downscalers when you have finished
```

Copy `e2e-setup/.env.example` to `e2e-setup/.env` first, to say which GoKubeDownscaler to
build. You can stop a test with Ctrl-C: it takes off the pause it set, but leaves the setup
running.

The tests use Docker Desktop's cluster. To use a [kind](https://kind.sigs.k8s.io) cluster
instead, set `KUBE_CONTEXT` in `e2e-setup/.env`, for example `KUBE_CONTEXT=kind-pause`.
Argo CD is then on <https://localhost:8443> rather than <https://localhost>. The cluster needs
at least two worker nodes; [`.github/kind/e2e-cluster.yaml`](.github/kind/e2e-cluster.yaml)
is the one GitHub uses.

`make test-e2e` does it all: it brings the setup up, runs a longer check and the browser
tests, and then removes everything again, Argo CD included. Add `HEADED=1` to watch the
browser, `PWSLOWMO=2000` to slow each step to two seconds, and `KEEP=1` to leave the setup
running. See [`e2e-setup/`](e2e-setup) for what it needs.

`make test` runs unit, integration and screens, the same as CI.

When a screen changes, `make test-screens` fails, and `make pictures` shows the approved
picture, the new one and the difference. If the change was meant, run `make approve-screens`,
look at the new pictures and commit them. Both run in Playwright's container, so they need Docker.

`make report` shows the last results in your browser. When a browser test fails, you also
get a screenshot and a trace of it (only the screenshot from an end-to-end test with
`HEADED=1`).
Open a trace with `npx playwright show-trace trace.zip` or on
[trace.playwright.dev](https://trace.playwright.dev). The Lua action tests only print
their results in the terminal.

`make pictures` shows every screen from the last `make test-screens`, and
`make pictures-e2e` every screen the last end-to-end run reached, under its test.

`make test-e2e-watch` records a video, for a presentation for example. With `make test-e2e`,
add `VIDEO=1`. The videos are in `reports/e2e-files/`. The next run replaces them,
so copy the ones you want to keep.

On GitHub, every run lists its tests on the summary page. The full report is attached
there as `test-report`, and the screens as `pictures-of-every-screen`: download one, unzip
it and open `index.html`.

The end-to-end tests also run on GitHub, on a new kind cluster, when a pull request changes
something they cover. Their report is attached as `pictures-of-every-live-test`. The
workflow builds GoKubeDownscaler from a fixed commit: to test against a newer one, change `DOWNSCALER_REF`
in [`.github/workflows/e2e.yaml`](.github/workflows/e2e.yaml).

```bash
(cd ui && npm ci)                       # once
(cd ui && npm run lint && npm run typecheck)
make render         # after editing actions/, regenerate examples/values-pause-actions.yaml
make dist VERSION=v0.1.0
```

- [`ui/`](ui): the extension, in TypeScript and React, built with webpack and
  using the React that Argo CD provides.
- [`actions/`](actions): the Lua actions and their offline tests.
- [`e2e-setup/`](e2e-setup): installs GoKubeDownscaler through Argo CD on a local
  cluster from a published chart, to try the extension against a
  real downscaler.

## Releasing

Push a tag: `v0.1.0` for a release, `v0.1.0-rc.1` for a pre-release. The
release workflow runs the same checks as CI, builds `extension.tar` (the
`ui/` bundle as its only entry, `resources/extension-parking.js/extensions-parking.js`,
stamped with the version) and
`extension_checksums.txt`, and attaches both to the GitHub release.

## License

[Apache License 2.0](LICENSE)
