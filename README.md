# argocd-extension-parking

An Argo CD UI extension for parking non-production environments: scaling a
namespace's workloads down when nobody is using it, and starting it again on
demand, with [GoKubeDownscaler](https://github.com/caas-team/GoKubeDownscaler)
doing the scaling.

People see whether an environment is up, parked, starting or parking, when it
next changes, and can start or park it from the Application page. Every change
goes through Argo CD resource actions, so Argo CD RBAC decides who may do it and
each change is recorded as an event on the Application.

## How it works

Parking is driven by annotations on the environment's Namespace, which
GoKubeDownscaler reads:

| Annotation | Meaning |
| --- | --- |
| `environment-parking/enabled: "true"` | Show parking for this namespace and allow the actions |
| `downscaler/uptime` | The schedule, e.g. `Mon-Fri 07:00-19:00 Europe/London` |
| `downscaler/force-uptime` | Keep it up until a time (set by **Start**) |
| `downscaler/force-downtime` | Keep it down until a time (set by **Park**) |

The extension has no backend. It reads the Namespace, workloads and pods
through Argo CD's API and writes through three resource actions on the
Namespace, defined in Lua:

| Action | Effect |
| --- | --- |
| `start` | Sets `force-uptime` to now until a preset (1h, 2h, 4h, 8h) or a time up to 26h ahead, and removes `force-downtime` |
| `park` | Sets `force-downtime` to now until a preset or a time up to 14 days ahead, and removes `force-uptime` |
| `clear` | Removes both, handing the namespace back to its schedule |

Windows are absolute UTC timespans, so they end on their own: an expired window
counts as unset and the schedule applies again.

In the UI it adds:

- a **Parking** item in the Application status panel, with a flyout to start,
  park or hand back to the schedule;
- a **Parking** view on the Application.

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
2. [`examples/values-parking-actions.yaml`](examples/values-parking-actions.yaml):
   the `start`, `park` and `clear` actions, generated from [`actions/`](actions).
3. [`examples/values-rbac.yaml`](examples/values-rbac.yaml): who may run them.

Then annotate a namespace:

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: my-env
  annotations:
    environment-parking/enabled: "true"
    downscaler/uptime: "Mon-Fri 07:00-19:00 Europe/London"
    argocd.argoproj.io/sync-options: Prune=false,Delete=false
```

## Development

```bash
make test           # Lua actions + UI logic
make test-actions   # needs the argocd CLI (the version whose Lua sandbox you target) and optionally lua
make test-ui        # Playwright; the extension runs in a harness with a fake Argo CD API, no cluster
make render         # after editing actions/, regenerate examples/values-parking-actions.yaml
make dist VERSION=v0.1.0
```

- [`src/extension-parking.js`](src/extension-parking.js): the extension, one
  hand-written file using the React that Argo CD provides.
- [`actions/`](actions): the Lua actions and their offline tests.
- [`test/`](test): UI-logic tests.
- [`rig/`](rig): installs GoKubeDownscaler through Argo CD on a local
  docker-desktop cluster from a published chart, to try the extension against a
  real downscaler.

## Releasing

Push a tag: `v0.1.0` for a release, `v0.1.0-rc.1` for a pre-release. The
release workflow runs the same checks as CI, builds `extension.tar` (the
`ui/` bundle as its only entry, `resources/extension-parking.js/extensions-parking.js`,
stamped with the version) and
`extension_checksums.txt`, and attaches both to the GitHub release.

## License

[Apache License 2.0](LICENSE)
