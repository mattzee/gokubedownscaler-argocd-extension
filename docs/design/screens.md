# Screens

Each screen is shown in light and dark, using the accessible colour shades. The code still uses Argo's exact colours until that change is built. The example namespace is `team-a-dev`, with running hours of Mon to Fri, 07:00 to 19:00, Pacific/Auckland.

## Status panel item

The PAUSE item sits at the end of Argo's Application status panel, after APP HEALTH, SYNC STATUS and LAST SYNC. It uses the same markup as Argo's own items. Clicking it opens the flyout.

| Light | Dark |
| --- | --- |
| ![Status panel, light](images/status-panel-light.png) | ![Status panel, dark](images/status-panel-dark.png) |

| State | Value | Caption |
| --- | --- | --- |
| Running on schedule | Running | On schedule · pauses at 19:00 NZDT |
| Running on demand | Running on demand | Until 21:30 NZDT, then pauses |
| Paused by the schedule | Paused by schedule | Starts again Mon 07:00 NZDT. |
| Paused by a person | Paused | By sam.lee 25 min ago. Starts again Mon 07:00 NZDT. (The name is not built yet.) |
| Pausing | Pausing (spinner) | Stopping 2 services. |
| Resuming | Resuming (spinner) | 1 of 3 services ready. |
| Resuming, but stuck | Resuming | Waiting for cluster space. |
| Locked | Locked | Paused by sam.lee until someone resumes it. |
| Needs attention | Needs attention | Two settings conflict. Nothing will change. |

## Flyout

The flyout is Argo's sliding panel. The first box names the namespace, which is the only place the name appears, and shows the state. The second box holds the one action that makes sense right now. The right column shows the schedule and a bar for today.

### Running on schedule

The user picks how long to pause for. "Until `<next start>`" is preselected because that's what people usually want.

| Light | Dark |
| --- | --- |
| ![](images/flyout-sched-light.png) | ![](images/flyout-sched-dark.png) |

### Running on demand

The time counts from now, not from the current end time. The link puts it back on its normal schedule. Not built yet: the code's link still says "Pause it now instead ›".

| Light | Dark |
| --- | --- |
| ![](images/flyout-demand-light.png) | ![](images/flyout-demand-dark.png) |

### Paused by a person, within the last hour (not built yet)

The name and time come from Argo CD's own record of the action. See [decisions.md](decisions.md#who-paused-it).

| Light | Dark |
| --- | --- |
| ![](images/flyout-paused-light.png) | ![](images/flyout-paused-dark.png) |

### Paused by a person, more than an hour ago (not built yet)

Kubernetes has deleted Argo's event by now, so the flyout shows only when the pause started and tells the user to ask their platform team.

| Light | Dark |
| --- | --- |
| ![](images/flyout-pausedOld-light.png) | ![](images/flyout-pausedOld-dark.png) |

### Paused by the schedule

| Light | Dark |
| --- | --- |
| ![](images/flyout-schedPaused-light.png) | ![](images/flyout-schedPaused-dark.png) |

### Needs attention

Pause and keep-running are both set. Nothing changes until one of them is cleared, and the flyout names both settings.

| Light | Dark |
| --- | --- |
| ![](images/flyout-bad-light.png) | ![](images/flyout-bad-dark.png) |

## Pause view on the Application

The Pause view is an icon in Argo's view-type switcher. It shows the state, the schedule, a resume control and every service in the namespace with what is really running. Argo still reports a paused Application as Healthy, so this list is the place to check what is actually running.

| Light | Dark |
| --- | --- |
| ![](images/app-view-light.png) | ![](images/app-view-dark.png) |
