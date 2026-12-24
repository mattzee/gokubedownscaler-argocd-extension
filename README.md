# gokubedownscaler-argocd-extension

Pause and resume a namespace from Argo CD. This UI extension shows whether a namespace is
running or paused, says when that next changes, and lets people pause it or start it again
without touching Git or kubectl.

[GoKubeDownscaler](https://github.com/caas-team/GoKubeDownscaler) does the scaling. This is a
separate project that works with it, and isn't part of it.

![The Pause panel: running on schedule, with the choices for how long to pause](ui/test/screens/approved/flyout-on-schedule-light.png)

> [!NOTE]
> This is an early version. Try it on namespaces you can afford to have paused, and please
> [open an issue](https://github.com/mattzee/gokubedownscaler-argocd-extension/issues) with
> anything that looks wrong.

## What you get

- A **Pause** item at the top of the Application page. Click it to pause, resume, or go back
  to the schedule.
- A **Pause** view on the Application, which lists every service and what is really running.

Argo CD's own permissions decide who can pause and resume, and Argo CD records each one as
an event on the Application. The extension has no backend of its own.

## Compatibility

| Extension | Argo CD | GoKubeDownscaler |
| --- | --- | --- |
| v0.2.x | 3.3 to 3.5 | 1.4.0 or later |

The end-to-end tests run on Argo CD 3.5 and the standard GoKubeDownscaler 1.4.0. For Argo CD
3.3 and 3.4, only the UI is tested, on the version of React they use.

## Install

You need Argo CD installed with its
[Helm chart](https://github.com/argoproj/argo-helm/tree/main/charts/argo-cd), and
GoKubeDownscaler watching the namespaces you want to pause.

### 1. Add the extension to Argo CD

Copy these three files, and change the last one to your own project and group:

| File | What it does |
| --- | --- |
| [`values-extension.yaml`](examples/values-extension.yaml) | Downloads the extension and checks its checksum |
| [`values-pause-actions.yaml`](examples/values-pause-actions.yaml) | Adds the `resume`, `pause` and `clear` actions |
| [`values-rbac.yaml`](examples/values-rbac.yaml) | Says who may use them |

Then add them after your own values:

```bash
helm upgrade argocd argo/argo-cd -n argocd -f your-values.yaml \
  -f values-extension.yaml -f values-pause-actions.yaml -f values-rbac.yaml
```

Helm replaces `policy.csv` and `extensionList` rather than merging them. If you already set
either one, add these lines to yours instead.

### 2. Turn it on for a namespace

The namespace has to be in the Application's Git source, because that is what the actions
run on:

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: my-namespace
  annotations:
    namespace-pause/enabled: "true"
    downscaler/uptime: "Mon-Fri 07:00-19:00 Europe/London"
    # Removing it from Git never deletes the namespace.
    argocd.argoproj.io/sync-options: Prune=false,Delete=false
```

The Application's project has to allow it too:

```yaml
spec:
  clusterResourceWhitelist:
    - group: ""
      kind: Namespace
```

### 3. Stop Argo CD undoing a pause

If the Application has `selfHeal` on, Argo CD starts paused services straight back up unless
you tell it to leave these fields alone:

```yaml
spec:
  syncPolicy:
    syncOptions:
      - RespectIgnoreDifferences=true
  ignoreDifferences:
    - group: ""
      kind: Namespace
      jqPathExpressions:
        - .metadata.annotations["downscaler/force-uptime"]
        - .metadata.annotations["downscaler/force-downtime"]
    - group: apps
      kind: Deployment
      jsonPointers:
        - /spec/replicas
    - group: apps
      kind: StatefulSet
      jsonPointers:
        - /spec/replicas
```

Databases run by an operator need their own entries. The
[demo Application](e2e-setup/argocd/demo-app.yaml) has one for each kind we test.

## Running hours

Set them with `downscaler/uptime` on the namespace:

| Value | What the panel shows |
| --- | --- |
| `Mon-Fri 07:00-19:00 Europe/London` | When it next pauses or starts. Overnight hours such as `22:00-06:00` work too. |
| `always` | Always running, until someone pauses it |
| `never` | Only runs when someone resumes it, and pauses again when the time is up |

GoKubeDownscaler accepts other forms that the panel can't read: hours without the days or
the timezone, `downscaler/downtime`, the upscale and downscale periods, and hours set
somewhere other than the namespace. The downscaler still follows them, and you can still
pause and resume. The panel just can't say when it next changes.

If nothing sets any hours, a resumed namespace keeps running when its time is up. Use
`never` if it should pause again.

## How it works

Pausing and resuming set annotations on the namespace, which GoKubeDownscaler reads:

| Action | What it does |
| --- | --- |
| `resume` | Sets `downscaler/force-uptime` from now until the time you pick, up to 26 hours ahead, and removes any pause |
| `pause` | Sets `downscaler/force-downtime` from now until the time you pick, up to 14 days ahead, or with no end, and removes any resume |
| `clear` | Removes both, so the namespace goes back to its schedule |

A pause or resume with an end needs no clean-up. When the time is up, GoKubeDownscaler goes
back to the schedule.

Some names in the code still say "parking", which is what this was first called.

## Contributing

Bug reports, questions and ideas are welcome as
[issues](https://github.com/mattzee/gokubedownscaler-argocd-extension/issues).
[CONTRIBUTING.md](CONTRIBUTING.md) explains how to build and test it. To report a security
problem, see [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE)
