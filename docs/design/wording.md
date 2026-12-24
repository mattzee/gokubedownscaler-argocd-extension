# Wording

Every string the user sees. "Before" is the old wording from when the extension said "park".

## Style rules

- Plain words, no jargon: services, not workloads, apps or pods; settings, not force keys or windows.
- No em-dashes. Short sentences that end with a full stop.
- Times are in the viewer's own zone and always carry its label: "Starts again Fri, 08:00 NZDT." Only the running hours stay in the schedule's zone.
- Counts in services: "Stopping 2 services.", "1 of 3 services ready."
- Say what to check or change. Don't send people to someone else.
- Say namespace, never environment. Name it once per surface.

## Strings

| Where | Before | Now |
| --- | --- | --- |
| Status panel label | PARKING | PAUSE |
| App view icon | Parking (fa-power-off) | Pause (fa-pause-circle in the view switcher) |
| Flyout title | ENVIRONMENT PARKING bar | No bar. First box label: PAUSE · NAMESPACE `<ns>` (the only place the name appears) |
| State | Parked | Paused |
| State | Parking | Pausing |
| State | Starting | Resuming |
| State | Pinned | Locked |
| State | Misconfigured | Needs attention |
| Caption, paused | Wakes Mon 07:00 | Starts again Mon 07:00 NZDT. |
| Caption, scheduled | On schedule · parks at 19:00 | On schedule · pauses at 19:00 NZDT |
| Caption, pausing | Scaling to zero, 3 pods still terminating | Stopping 2 services. |
| Caption, resuming | 4 of 6 workloads ready | 1 of 3 services ready. |
| Caption, locked | force-downtime is set, so it stays parked until someone clears it | Paused until someone resumes it. |
| Flyout, running: choices | PARK NOW | PAUSE FOR: Until Fri, 08:00 NZDT · 2h · End of day · Indefinitely |
| Flyout, running: button | PARK NOW | PAUSE UNTIL FRI, 08:00 NZDT · PAUSE FOR 2H · PAUSE UNTIL END OF DAY · PAUSE INDEFINITELY |
| Flyout, paused | START IT NOW FOR · START FOR 2H | RESUME IT NOW FOR (1h · 2h · 4h · End of day) · RESUME FOR 2H |
| Flyout, on demand | EXTEND TO · EXTEND TO 2H | KEEP RUNNING FOR · KEEP RUNNING FOR 2H |
| Exception card, paused | (none) | EXCEPTION TO THE SCHEDULE · Paused by `<user>`, or Paused by hand · Until 21:47 NZDT. Then it goes back to its schedule. With no end: Until someone resumes it. |
| Exception card, started | (none) | EXCEPTION TO THE SCHEDULE · Started by `<user>`, or Started by hand · Until 21:47 NZDT. Then it goes back to its schedule. With running hours of never: Then it pauses again. With none set on the namespace: After that it may keep running, because no running hours are set on this namespace. |
| Exception card link | Park it now instead › | Put it back on its schedule › · with running hours of never, or none set, once started: Pause it now › |
| Conflict box | BOTH FORCE KEYS ARE SET · CLEAR BOTH WINDOWS | TWO SETTINGS CONFLICT · CLEAR BOTH SETTINGS. Text: Pause and keep-running are both set, so nothing will change until one is cleared. If you're not sure which to keep, clear both and it goes back to its normal schedule. |
| Locked button | CLEAR FORCE VALUE | CLEAR THE SETTING |
| Schedule row | Uptime · on demand only · — | Running hours · Every day, all day · Mon-Fri 07:00-19:00 · None, only on demand (never) · Not set on this namespace · hours the panel can't read, as they are written |
| Next change, when the panel can't read the hours | (none) | Not known |
| Caption, hours it can't read | (none) | This panel can't read its running hours. · No running hours are set on this namespace. |
| Saved, but the refresh failed | (none) | Saved, but the panel couldn't refresh: `<reason>` It tries again on its own. |
| Flyout services list | (none) | SERVICES · rows: Stopping, Starting, Running, Paused, Waiting · count "2 of 2" · "28 more services, all running. Show all ›" · "Updates every 5 seconds." |
| Flyout summary, steady | (none) | All 5 services are running. Show services › · All 5 services are paused. Show services › |
| DEFINED IN, schedule in Git | (none) | Git (read only here) |
| DEFINED IN, schedule set on the cluster | (none) | The cluster, not Git |
| DEFINED IN, Argo CD can't show the Git copy | (none) | (row left out) |
| Flyout, waiting service | (none) | Waiting 6 minutes for the cluster to start it. Its events in Argo CD say why. |
| App view headline | Parked by schedule | Paused by schedule |
| App view button, running | EXTEND | KEEP IT RUNNING FOR 2H |
| App view list | WORKLOADS IN `<NS>` | SERVICES IN `<NAMESPACE>` |
| State | Unknown | Unknown · This panel can't read its current state. Flyout: This panel can't tell whether the namespace is running or paused. Check the namespace in Argo CD. |
| Not turned on | Environment parking is not enabled for … | Pause is not turned on for namespace `<ns>`. To turn it on, add namespace-pause/enabled: "true" to the namespace in Git. |
| Argo CD Actions menu | Park now · Start (on demand) · Clear on-demand window | Pause now · Resume now · Back to normal schedule |

## Who paused it

| Where | Before | Now |
| --- | --- | --- |
| Status value, schedule | Paused by schedule | Caption: Starts again Mon 07:00 NZDT. |
| Status caption, person | Paused | By `<user>` 25 min ago. Starts again Mon 07:00 NZDT. Without a name: Starts again Mon 07:00 NZDT. |
| Locked caption | Paused until someone resumes it. | Paused by `<user>` until someone resumes it. Without a name: Paused until someone resumes it. |
| Exception card (first hour) | (none) | Paused by `<user>` · Started by `<user>` |
| Exception card (after an hour) | (none) | Paused by hand · Started by hand (no name) |
| App view schedule | (none) | LAST CHANGE: Paused by schedule, Fri 19:00 NZDT |

## Names behind the UI

| What | Before | Now | Status |
| --- | --- | --- | --- |
| Argo action ids | park, start, clear | pause, resume, clear (RBAC action//Namespace/pause, /resume) | In code |
| Opt-in annotation | environment-parking/enabled | namespace-pause/enabled; old key still read for one release | In code |
| Colours | Argo exact (fail AA in places) | Accessible shades of the same hues (see design-system.md) for text. Status icons use Argo's own | In code |
| Repo, registration id and extension name | Repo argocd-extension-parking, registration id environment-parking, extension name parking (installer and X-Argo-Extension header) | Repo gokubedownscaler-argocd-extension. The registration id and extension name are unchanged for now. Planned: one breaking release that changes both | Repo done, the rest later |
| Downscaler annotations | downscaler/force-uptime, force-downtime, uptime | unchanged (upstream API) | Keep |
| Who paused it | none | Argo CD's own ResourceActionRan event (name + time, kept about 1h; also in its audit log). When: start of the force-downtime window, already written. Nothing new stored. Longer-term audit: a separate PR | In code |
| GoKubeDownscaler | (n/a) | No change. GoKubeDownscaler knows nothing about this extension, so it never mentions pause or parking. It stays on its own uptime and downtime terms | Keep |
