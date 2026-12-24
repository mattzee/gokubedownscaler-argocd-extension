# Screens

Each screen is shown in light and dark. The pictures are from before the status colours changed: icons now use Argo's own colours, and the words beside them are plain text (see [design-system.md](design-system.md)). The screens as they really look are in `ui/test/screens/approved`. The example namespace is `team-a-dev`, with running hours of Mon to Fri, 07:00 to 19:00, Pacific/Auckland.

## Status panel item

The PAUSE item sits at the end of Argo's Application status panel, after APP HEALTH, SYNC STATUS and LAST SYNC. It uses the same markup as Argo's own items. Clicking it opens the flyout.

| Light | Dark |
| --- | --- |
| ![Status panel, light](images/status-panel-light.png) | ![Status panel, dark](images/status-panel-dark.png) |

| State | Value | Caption |
| --- | --- | --- |
| Running on schedule | Running | On schedule · pauses at 19:00 NZDT |
| Running, with hours the panel can't read | Running | This panel can't read its running hours. |
| Running on demand | Running on demand | Until 21:30 NZDT, then pauses |
| Running on demand, ending inside its running hours | Running on demand | Until 13:00 NZDT, then back on schedule |
| Paused by the schedule | Paused by schedule | Starts again Mon 07:00 NZDT. |
| Paused by a person | Paused | By sam.lee 25 min ago. Starts again Mon 07:00 NZDT. |
| Pausing | Pausing (rotating arrow) | Stopping 2 services. |
| Resuming | Resuming (rotating arrow) | 1 of 3 services ready. |
| Resuming, but stuck | Resuming | Waiting for cluster space. |
| Locked | Locked | Paused by sam.lee until someone resumes it. |
| Needs attention | Needs attention | Two settings conflict. Nothing will change. |
| Unknown (grey question mark) | Unknown | This panel can't read its current state. |
| Can't reach Argo CD | Last known state, dimmed | Can't reach Argo CD, so this may be out of date. (in red) |

## Flyout

The flyout is Argo's sliding panel. The first box names the namespace, which is the only place the name appears, and shows the state. The second box holds the one action that makes sense right now. The right column shows the schedule and, while someone has paused or started it by hand, the exception to it.

### Schedule card and exception card

| Light | Dark |
| --- | --- |
| ![Schedule and exception cards, light](images/schedule-and-exception-light.png) | ![Schedule and exception cards, dark](images/schedule-and-exception-dark.png) |

The schedule card only changes when the schedule does. Pausing or starting a namespace by hand doesn't alter it: NEXT CHANGE is always what the schedule itself does next. Running hours are in plain words, such as "Every day, all day" or "Mon-Fri 07:00-19:00". They stay in the schedule's own zone, which the TIMEZONE row names. Running hours of `never` show as "None, only on demand", with no timezone. When the namespace doesn't set any, or sets them in a form the panel can't read, the card says so and NEXT CHANGE is "Not known". The state then goes by what is running.

The exception card is there only while someone has paused or started the namespace by hand. It says who and until when, and has the link that ends it. With running hours of never, or none, there is no schedule to go back to, so a started namespace offers "Pause it now ›" and a paused one has no link.

Every other time in the panel is in the viewer's own zone, with its label, so someone in Canada sees Canadian times.

The flyout pictures below are from before these cards. They still show the TODAY bar, which is gone, and the PAUSED row and schedule link in the left column, which moved to the exception card.

### Running on schedule

The user picks how long to pause for. "Until `<next start>`" is preselected because that's what people usually want.

| Light | Dark |
| --- | --- |
| ![Running on schedule, light](images/flyout-sched-light.png) | ![Running on schedule, dark](images/flyout-sched-dark.png) |

### Running on demand

The time counts from now, not from the current end time.

| Light | Dark |
| --- | --- |
| ![Running on demand, light](images/flyout-demand-light.png) | ![Running on demand, dark](images/flyout-demand-dark.png) |

### Paused by a person, within the last hour

The name comes from Argo CD's own record of the action, and shows on the exception card. See [decisions.md](decisions.md#who-paused-it).

| Light | Dark |
| --- | --- |
| ![Paused by a person, light](images/flyout-paused-light.png) | ![Paused by a person, dark](images/flyout-paused-dark.png) |

### Paused by a person, more than an hour ago

Kubernetes has deleted Argo's event by now, so the card says "Paused by hand", with nothing about who. The same happens when someone paused it outside Argo CD, for example with kubectl.

| Light | Dark |
| --- | --- |
| ![Paused by a person, longer ago, light](images/flyout-pausedOld-light.png) | ![Paused by a person, longer ago, dark](images/flyout-pausedOld-dark.png) |

### Paused by the schedule

| Light | Dark |
| --- | --- |
| ![Paused by schedule, light](images/flyout-schedPaused-light.png) | ![Paused by schedule, dark](images/flyout-schedPaused-dark.png) |

### Services list while pausing or resuming

Pausing or resuming a namespace takes a couple of minutes. A spinner and one line weren't enough to show that anything was happening, so while it changes the flyout lists every service:

- Each row shows the state, the service name with its type in brackets, and a count of copies ready, such as "2 of 2".
- A service that is stopping or starting has a blue rotating arrow. Otherwise the row shows its current status icon: a green tick for Running, purple pause for Paused, and a red hourglass for Waiting.
- Changing and stuck services sort to the top. After six rows the list ends with a line such as "28 more services, all running. Show all".
- A service that is waiting much longer than usual, for example for room in the cluster, says how long it has waited and that its events in Argo CD say why.
- Services run by an operator show as one row, such as "search (Elasticsearch)". When the original count isn't known, as with a paused PostgreSQL database, the row shows the state with no count. Once it starts again, PostgreSQL shows the count it wakes up with.
- "Stopping" stays on a row until its copies reach zero.
- When nothing is changing, the list folds into one line in the status box, such as "All 5 services are running. Show services".
- The data is what the extension already fetches every 5 seconds. The one exception is a paused service run by an operator: its original count is kept only on the operator's own resource (such as the RedisReplication), so the extension reads that resource while the service is at zero. Kinds that pause with a setting rather than a count keep no original, so their rows show no count.

While it pauses, the RESUME IT NOW FOR box is there too, so something that never stops can't leave anyone unable to start it again. Pods that aren't part of a service, such as a DaemonSet's, don't count as pausing. Once it is paused, the state box says they are still running.

Pausing:

| Light | Dark |
| --- | --- |
| ![Pausing, light](images/flyout-pausing-light.png) | ![Pausing, dark](images/flyout-pausing-dark.png) |

Resuming:

| Light | Dark |
| --- | --- |
| ![Resuming, light](images/flyout-resuming-light.png) | ![Resuming, dark](images/flyout-resuming-dark.png) |

While it resumes, the PAUSE FOR box is there too, so one service that never gets ready can't stop anyone pausing the rest.

Resuming, with one service stuck:

| Light | Dark |
| --- | --- |
| ![One service waiting, light](images/flyout-stuck-light.png) | ![One service waiting, dark](images/flyout-stuck-dark.png) |

### Unknown

Shown when the extension can't work out the state: there are no running hours it can read, and Argo CD won't show any of the services. It offers no actions and points to the namespace in Argo CD. This is different from Argo's own APP HEALTH showing Unknown, which the PAUSE item doesn't control.

| Light | Dark |
| --- | --- |
| ![Unknown, light](images/flyout-unknown-light.png) | ![Unknown, dark](images/flyout-unknown-dark.png) |

### Needs attention

Pause and keep-running are both set. Nothing changes until one of them is cleared, and the flyout names both settings.

| Light | Dark |
| --- | --- |
| ![Needs attention, light](images/flyout-bad-light.png) | ![Needs attention, dark](images/flyout-bad-dark.png) |

### A pause or resume planned for later

Someone can set a pause or resume to begin later, for example with kubectl. GoKubeDownscaler follows the schedule until then, so the state does too. The exception card says "Pause planned" or "Resume planned", from when until when, with a link to cancel it. The state box says when it really stops or starts next, and NEXT CHANGE on the schedule card is still what the schedule itself does.

## Schedule rows

The DEFINED IN row comes from Argo CD. It says "Git (read only here)" when the running hours match the namespace's manifest in Git, and "The cluster, not Git" when they don't. The row is left out when Argo can't show the Git copy.

## Pause view on the Application

The Pause view is an icon in Argo's view-type switcher. It shows the state, the schedule, a resume control and every service in the namespace with what is really running. Argo still reports a paused Application as Healthy, so this list is the place to check what is actually running.

| Light | Dark |
| --- | --- |
| ![Pause view, light](images/app-view-light.png) | ![Pause view, dark](images/app-view-dark.png) |
