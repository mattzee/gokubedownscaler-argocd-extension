# Wording

Every string the user sees. "Before" is the old wording from when the extension said "park".

## Style rules

- Plain words, no jargon: services, not workloads, apps or pods; settings, not force keys or windows.
- No em-dashes. Short sentences that end with a full stop.
- Times always carry their zone: "Starts again Fri, 08:00 NZDT."
- Counts in services: "Stopping 2 services.", "1 of 3 services ready."
- When someone needs an admin, say "ask your platform team".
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
| Flyout link | Park it now instead › | Put it back on its normal schedule › (not built yet: the code says "Pause it now instead ›") |
| Conflict box | BOTH FORCE KEYS ARE SET · CLEAR BOTH WINDOWS | TWO SETTINGS CONFLICT · CLEAR BOTH SETTINGS |
| Locked button | CLEAR FORCE VALUE | CLEAR THE SETTING |
| Schedule row | Uptime · on demand only · — | Running hours · None |
| App view headline | Parked by schedule | Paused by schedule |
| App view button, running | EXTEND | KEEP IT RUNNING FOR 2H |
| App view list | WORKLOADS IN `<NS>` | SERVICES IN `<NAMESPACE>` |
| Not turned on | Environment parking is not enabled for … | Pause is not turned on for namespace `<ns>`. Ask your platform team to turn it on. |
| Argo CD Actions menu | Park now · Start (on demand) · Clear on-demand window | Pause now · Resume now · Back to normal schedule |

## Who paused it (not built yet)

| Where | Before | Now |
| --- | --- | --- |
| Status value, schedule | Paused by schedule | Caption: Starts again Mon 07:00 NZDT. |
| Status caption, person | Paused | By `<user>` 25 min ago. Starts again Mon 07:00 NZDT. |
| Locked caption | Paused until someone resumes it. | Paused by `<user>` until someone resumes it. |
| Flyout, paused (first hour) | (none) | PAUSED: By `<user>`, 25 minutes ago |
| Flyout, paused (after an hour) | (none) | PAUSED: Fri 19:35 NZDT. Argo CD shows who for about an hour. After that, ask your platform team. |
| App view schedule | (none) | LAST CHANGE: Paused by schedule, Fri 19:00 NZDT |

## Names behind the UI

| What | Before | Now | Status |
| --- | --- | --- | --- |
| Argo action ids | park, start, clear | pause, resume, clear (RBAC action//Namespace/pause, /resume) | In code |
| Opt-in annotation | environment-parking/enabled | namespace-pause/enabled; old key still read for one release | In code |
| Colours | Argo exact (fail AA in places) | Accessible shades of the same hues (see design-system.md) | Agreed, not built yet |
| Repo, registration id and extension name | Repo argocd-extension-parking, registration id environment-parking, extension name parking (installer and X-Argo-Extension header) | Unchanged for now. Planned: one breaking release that changes the registration id and renames the repo (for example argocd-extension-pause) | Later |
| Downscaler annotations | downscaler/force-uptime, force-downtime, uptime | unchanged (upstream API) | Keep |
| Who paused it | none | Argo CD's own ResourceActionRan event (name + time, kept about 1h; also in its audit log). When: start of the force-downtime window, already written. Nothing new stored. Longer-term audit: later | Agreed, not built yet |
| GoKubeDownscaler | (n/a) | No change. GoKubeDownscaler knows nothing about this extension, so it never mentions pause or parking. It stays on its own uptime and downtime terms | Keep |
