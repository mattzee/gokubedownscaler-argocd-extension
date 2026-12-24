# Decisions

What we decided, and why.

## "Pause", not "park"

The extension used to say "park". It now says "pause" and "resume".

- Argo CD already shows Suspended health as a purple pause-circle, so "Paused" reads as native Argo.
- Kubernetes Deployments and Argo Rollouts already use "paused".
- It's short and works as a button, a state and a caption.

We also looked at Sleep, Downtime and Hibernate. Sleep reads as informal in an ops tool, and Argo has no matching glyph. Downtime matches GoKubeDownscaler's annotations, but it sounds like an outage and is awkward on buttons. Hibernate says the data is kept, but it's the longest label and clashes with CloudNativePG's `cnpg.io/hibernation`.

GoKubeDownscaler upstream says uptime and downtime. Those stay as the annotation names, because they are its API. GoKubeDownscaler itself knows nothing about this extension and never mentions pause or parking. Only the words in the extension have changed.

![Naming options](images/naming-options.png)

## "Namespace", not "environment"

The extension acts on a Kubernetes Namespace, so it says so. Each screen names the namespace once.

## "Services", not "apps" or "workloads"

"Apps" gets confused with Argo Applications, and "workloads" and "pods" are jargon. "Services" means the things that are running.

## Accessible colours

Argo's exact palette fails WCAG AA in several places. We kept Argo's hues and picked a darker or lighter shade per theme so that all text reaches 4.5:1. Status icons keep Argo's exact colours, with plain text beside them. This is the one place where we knowingly differ from Argo. The values are in [design-system.md](design-system.md).

## The Pause view is an icon, not a tab

Argo CD 3.5 shows app-view extensions as an icon in the view-type switcher. We follow that instead of adding a tab.

## What pausing does to each service

The extension only writes annotations on the Namespace. GoKubeDownscaler scales each service down and back up, and the UI calls all of them "services", whatever they are underneath.

- Deployments and StatefulSets are scaled to zero and restored afterwards.
- Operator-managed services that have their own way to suspend are described by workload definitions. A suspend-type definition lists the annotations to set when pausing (`suspend.setAnnotations`) and when resuming (`resume.setAnnotations`).
- Redis from the Opstree operator is paused by setting `redisreplication.opstreelabs.in/skip-reconcile` or `redissentinel.opstreelabs.in/skip-reconcile`, so the operator stops fighting the change. Then its child StatefulSets are scaled to zero. `clusterSize` is never changed.
- A CloudNativePG database shows as "Paused" like every other service, even though CNPG itself calls this hibernation. People should only have to learn one word.

## Services list in the flyout

We drew four ways to show services changing: status rows, progress bars, rows grouped by state, and one square per copy like Argo's Pods view. We chose status rows. They're the easiest for testers, new developers and product owners to read, and they use Argo's detail-row style. A rotating arrow marks a service that is changing, and every other row shows its current status icon.

![Services list ideas](images/services-list-ideas-light.png)

## Who paused it

People will ask "who paused my namespace?". We use only what Argo CD already provides:

- Every time someone runs a resource action, the Argo CD server writes a Kubernetes event with reason `ResourceActionRan`. Its message reads "`<user>` ran action pause on resource /Namespace/`<ns>`". The server also writes a line to its audit log. Both are on by default (`--enable-k8s-event=all`).
- The extension reads the Application's events (`GET /api/v1/applications/<app>/events`), which is the same source as Argo's Events tab, and shows "By `<user>`, 25 minutes ago". It doesn't read the resource events, because Argo keeps those in the argocd namespace and they can't be found that way for a remote cluster.
- Kubernetes deletes events after about an hour. After that, the extension shows when the pause started, which it takes from the start of the force-downtime window that the pause action already writes, and says nothing about who.
- We don't store the name, a reason or anything else on the namespace. Lua resource actions can't see who called them, so any name we saved would come from the browser and couldn't be trusted.

A longer-term audit trail will be a separate pull request. This could be a proxy-extension backend that reads Argo's `Argocd-Username` header, or shipping Argo's audit log to a log store. We haven't started on either.

## Still open

- The repo is now `gokubedownscaler-argocd-extension`, to match how the GoKubeDownscaler project names its parts. The registration id in the code (`environment-parking`) and the extension name used by the installer and the `X-Argo-Extension` header (`parking`) keep their names for now. The plan is to change both in one breaking release.

## Counts for services run by an operator

When the downscaler pauses a service, it records how many replicas it had in `downscaler/original-replicas`. For RabbitMQ that is on the operator's own resource. For Elasticsearch and Redis it is on the StatefulSets the operator runs. To show "0 of 3" for a paused service, the extension reads the operator's resource first, using the same Argo CD call it uses for Deployments, and uses the StatefulSet's count if there is none. It does this only while the operator's workloads are at zero, so a running namespace makes no extra calls. It needs no list of operators: any owner of a StatefulSet that carries the annotation works.

## Running hours the panel can't read

GoKubeDownscaler can take its hours from more places than the namespace: its own defaults, each service, and other annotations such as `downscaler/downtime`. The panel only reads `downscaler/uptime` on the namespace, in the full form with days and a timezone, or `always` or `never`. For anything else it says it can't read them, and shows Running or Paused by what is running. It never guesses that a namespace is pausing.

A namespace that only runs on demand uses `downscaler/uptime: "never"`. GoKubeDownscaler then pauses it by itself when a resume runs out. We tried having the resume action write the pause that follows instead, and dropped it: the action can't see the downscaler's own defaults, so it could have kept a namespace paused through its running hours.

## Where the schedule is defined

The DEFINED IN row is worked out, not fixed text. The extension asks Argo CD for the namespace's manifest from Git (the managed-resources call, with the same permission as reading the namespace) and compares its running hours with the live ones. If they match, it shows "Git (read only here)". If Git has different running hours, or none, it shows "The cluster, not Git". If Argo CD won't show the Git copy, the row is left out rather than guessed. The answer is kept for a minute, and read again as soon as the running hours change.
