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

## Accessible colours (agreed, not built yet)

Argo's exact palette fails WCAG AA in several places. We kept Argo's hues and picked a darker or lighter shade per theme so that each one reaches 4.5:1. This is the one place where we knowingly differ from Argo. The values are in [design-system.md](design-system.md).

## The Pause view is an icon, not a tab

Argo CD 3.5 shows app-view extensions as an icon in the view-type switcher. We follow that instead of adding a tab.

## What pausing does to each service

The extension only writes annotations on the Namespace. GoKubeDownscaler scales each service down and back up, and the UI calls all of them "services", whatever they are underneath.

- Deployments and StatefulSets are scaled to zero and restored afterwards.
- Operator-managed services that have their own way to suspend are described by workload definitions. A suspend-type definition lists the annotations to set when pausing (`suspend.setAnnotations`) and when resuming (`resume.setAnnotations`).
- Redis from the Opstree operator is paused by setting `redisreplication.opstreelabs.in/skip-reconcile` or `redissentinel.opstreelabs.in/skip-reconcile`, so the operator stops fighting the change. Then its child StatefulSets are scaled to zero. `clusterSize` is never changed.
- CloudNativePG shows up as "Hibernated" in the services list, because that's the term CNPG itself uses.

## Who paused it (agreed, not built yet)

People will ask "who paused my namespace?". We use only what Argo CD already provides:

- Every time someone runs a resource action, the Argo CD server writes a Kubernetes event with reason `ResourceActionRan`. Its message reads "`<user>` ran action pause on resource /Namespace/`<ns>`". The server also writes a line to its audit log. Both are on by default (`--enable-k8s-event=all`).
- The extension reads the Application's events (`GET /api/v1/applications/<app>/events`), which is the same source as Argo's Events tab, and shows "By `<user>`, 25 minutes ago". It doesn't read the resource events, because Argo keeps those in the argocd namespace and they can't be found that way for a remote cluster.
- Kubernetes deletes events after about an hour. After that, the extension shows when the pause started, which it takes from the start of the force-downtime window that the pause action already writes. It then says "ask your platform team", who can look in Argo CD's audit log.
- We don't store the name, a reason or anything else on the namespace. Lua resource actions can't see who called them, so any name we saved would come from the browser and couldn't be trusted.

A longer-term audit trail may come later. This could be a proxy-extension backend that reads Argo's `Argocd-Username` header, or shipping Argo's audit log to a log store. We haven't started on either.

## Still open

- The repo (`argocd-extension-parking`), the registration id in the code (`environment-parking`) and the extension name used by the installer and the `X-Argo-Extension` header (`parking`) keep their names for now. The plan is one breaking release that changes the registration id and renames the repo, for example to `argocd-extension-pause`.
