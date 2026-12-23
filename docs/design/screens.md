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
| Pausing | Pausing (rotating arrow) | Stopping 2 services. |
| Resuming | Resuming (rotating arrow) | 1 of 3 services ready. |
| Resuming, but stuck | Resuming | Waiting for cluster space. |
| Locked | Locked | Paused by sam.lee until someone resumes it. |
| Needs attention | Needs attention | Two settings conflict. Nothing will change. |
| Unknown (grey question mark) | Unknown | This panel can't read its current state. |
| Can't reach Argo CD | Last known state, dimmed | Can't reach Argo CD, so this may be out of date. (in red) |

## Flyout

The flyout is Argo's sliding panel. The first box names the namespace, which is the only place the name appears, and shows the state. The second box holds the one action that makes sense right now. The right column shows the schedule and a bar for today.

The TODAY bar shows the viewer's own day in their own zone, so someone in Canada sees when the namespace runs during their day, not New Zealand's. Whether it runs is still worked out from the schedule's zone. When the two zones differ, a line under the label says "Times in your zone, EST. The schedule is set in Pacific/Auckland." On a daylight-saving day the bar is 23 or 25 hours long. Running hours and next change keep the schedule's zone, with its label.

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

Kubernetes has deleted Argo's event by now, so the flyout shows only when the pause started, with nothing about who. The same happens when someone paused it outside Argo CD, for example with kubectl.

| Light | Dark |
| --- | --- |
| ![](images/flyout-pausedOld-light.png) | ![](images/flyout-pausedOld-dark.png) |

### Paused by the schedule

| Light | Dark |
| --- | --- |
| ![](images/flyout-schedPaused-light.png) | ![](images/flyout-schedPaused-dark.png) |

### Services list while pausing or resuming (not built yet)

Pausing or resuming a namespace takes a couple of minutes. A spinner and one line weren't enough to show that anything was happening, so while it changes the flyout lists every service:

- Each row shows the state, the service name with its type in brackets, and a count of copies ready, such as "2 of 2".
- A service that is stopping or starting has a blue rotating arrow. Otherwise the row shows its current status icon: a green tick for Running, purple pause for Paused, and a red hourglass for Waiting.
- Changing and stuck services sort to the top. After six rows the list ends with a line such as "28 more services, all running. Show all".
- A service that is waiting much longer than usual, for example for room in the cluster, says how long it has waited and that its events in Argo CD say why.
- Services run by an operator show as one row, such as "search (Elasticsearch)". When the original count isn't known, as with a paused PostgreSQL database, the row shows the state with no count.
- "Stopping" stays on a row until its copies reach zero.
- When nothing is changing, the list folds into one line in the status box, such as "All 5 services are running. Show services".
- The data is what the extension already fetches every 5 seconds. The one exception is a paused service run by an operator: its original count is kept only on the operator's own resource (such as the RedisReplication), so the extension reads that resource while the service is at zero. Kinds that pause with a setting rather than a count keep no original, so their rows show no count.

Pausing:

| Light | Dark |
| --- | --- |
| ![](images/flyout-pausing-light.png) | ![](images/flyout-pausing-dark.png) |

Resuming:

| Light | Dark |
| --- | --- |
| ![](images/flyout-resuming-light.png) | ![](images/flyout-resuming-dark.png) |

Resuming, with one service stuck:

| Light | Dark |
| --- | --- |
| ![](images/flyout-stuck-light.png) | ![](images/flyout-stuck-dark.png) |

### Unknown

Shown when the extension can't work out the state. It offers no actions and points to the namespace in Argo CD. This is different from Argo's own APP HEALTH showing Unknown, which the PAUSE item doesn't control.

| Light | Dark |
| --- | --- |
| ![](images/flyout-unknown-light.png) | ![](images/flyout-unknown-dark.png) |

### Needs attention

Pause and keep-running are both set. Nothing changes until one of them is cleared, and the flyout names both settings.

| Light | Dark |
| --- | --- |
| ![](images/flyout-bad-light.png) | ![](images/flyout-bad-dark.png) |

## Schedule rows

The DEFINED IN row comes from Argo CD. It says "Git (read only here)" when the running hours match the namespace's manifest in Git, and "The cluster, not Git" when they don't. The row is left out when Argo can't show the Git copy.

## Pause view on the Application

The Pause view is an icon in Argo's view-type switcher. It shows the state, the schedule, a resume control and every service in the namespace with what is really running. Argo still reports a paused Application as Healthy, so this list is the place to check what is actually running.

| Light | Dark |
| --- | --- |
| ![](images/app-view-light.png) | ![](images/app-view-dark.png) |
