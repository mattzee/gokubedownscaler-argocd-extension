# Changelog

Each release's notes on GitHub are its section below. A release candidate
(`v0.2.0-rc.1`) uses the section of the version it leads to (`v0.2.0`).

## v0.2.0

The extension is rebuilt in TypeScript, parking gains choices and an
indefinite option, and the actions now enforce the opt-in. Parking is now
called pause, and the thing paused is called a namespace.

### Breaking

- **The actions are renamed.** `park` is now `pause` and `start` is now
  `resume`; `clear` is unchanged. Argo CD RBAC grants change with them, to
  `action//Namespace/pause` and `action//Namespace/resume`: update your policy
  (see `examples/values-rbac.yaml`) and the actions in argocd-cm (regenerate
  from `examples/values-pause-actions.yaml`) in the same rollout.
- **The actions enforce the opt-in.** Start, park and clear now fail with
  "parking is not enabled on this namespace" unless the Namespace has
  `environment-parking/enabled: "true"`. Before, only the extension greyed
  them out, and anyone with the RBAC grant could run them through the Argo CD
  API or CLI on any Namespace in an Application.
- **The tarball layout changed.** `extension.tar` now holds a single file,
  `resources/extension-parking.js/extensions-parking.js`, instead of
  `resources/parking/extension-parking.js`. argocd-extension-installer handles
  either; anything that mounts the file by its path must change.
- **The RBAC example is scoped to one project.** `examples/values-rbac.yaml`
  grants the parking role on `dev/*` instead of every Application in every
  project. Replace `dev/*` with your own project pattern.
- **Argo CD 3.3 is the minimum.** The extension runs on Argo CD 3.3 to 3.5; its
  UI is tested on React 16 (Argo CD 3.3 and 3.4) and React 19 (3.5).

### New

- **Park choices.** Park until the schedule next wakes the namespace (the
  default when it will), for 1h, 2h, 4h or until the end of the day, or
  indefinitely. The button says which.
- **Park indefinitely.** The park action accepts `duration=open` and writes
  `downscaler/force-downtime: "true"`: the namespace stays parked until someone
  starts it or sends it back to the schedule. A namespace with that value set
  by hand now shows as parked indefinitely rather than pinned.
- **Back to the schedule.** From a park window, an indefinite park or an
  on-demand window, one link drops the window and hands the namespace back to
  its schedule.
- **Exceptions stand apart from the schedule.** While someone has paused or
  started a namespace by hand, a card under the schedule says who, until when,
  and has the link that ends it. The schedule itself never changes with it, and
  its running hours are in plain words.
- **Times are in your own zone.** Every time in the panel used to be in the
  schedule's zone. Only the running hours still are, with the zone beside them.
- **Status icons match Argo CD.** They use Argo CD's own colours, with plain text
  beside them, so they look the same as the icons around them.
- **Parking shows as it happens.** From the moment park is written, the panel
  shows Parking: first waiting for the downscaler, then the pods still
  terminating.

### Changed

- **The opt-in annotation is `namespace-pause/enabled`.** The old name,
  `environment-parking/enabled`, is still read for one release, so annotated
  namespaces keep working; move them to the new name before the next one.
- **The UI says Pause and Resume.** The status panel item is PAUSE, the app view
  is Pause, and the states read Paused, Pausing and Resuming. The flyout has no
  title bar of its own, as Argo CD's panels have none, and names the namespace
  at the top. Paused uses `fa-pause-circle`, Argo CD's own Suspended glyph.
- **Messages are written for the people who pause and resume**, such as testers,
  new developers and product owners, rather than in the downscaler's terms.
  The Argo CD Actions menu reads Pause now, Resume now and Back to normal
  schedule.
- The repository name, the extension's registration id and its
  `X-Argo-Extension: parking` header are unchanged.

### Fixed

- **Park always parks.** It used to clear the force annotations instead, and
  so change nothing, whenever the namespace was running on demand, pinned or
  misconfigured, had an expired window, or ran on an always-up schedule.
- **The action buttons are visible.** They sat in a footer that Argo CD's panel
  pushed off-screen, so Park, Start and Extend could not be seen; they now sit
  under their choices.
- **No more endless "Applying…".** Requests time out after 15 seconds. When an
  action's answer is lost, the panel says the action may still have applied
  and refreshes.

### Upgrading from v0.1.x

1. Apply the new `examples/values-pause-actions.yaml`, or render it from
   `actions/` with `make render`. It brings the opt-in guard and
   `duration=open`; on older actions, choosing Indefinitely fails.
2. Point argocd-extension-installer at this release. Update anything that
   mounts the extension file by its path.
3. Make sure every namespace you park has `environment-parking/enabled:
   "true"`; the actions now refuse the rest.
4. Review your RBAC against `examples/values-rbac.yaml`.
5. If an Application self-heals, give it `ignoreDifferences` on `/spec/replicas`
   with the `RespectIgnoreDifferences=true` sync option, or Argo CD scales
   parked workloads straight back up.

### Development

- The extension is TypeScript under `ui/`, built with webpack, tested with
  Vitest and with Playwright on React 16 and 19.
- `make -C rig up` brings up Argo CD, the data-tier operators, stock and fork
  GoKubeDownscaler and demo environments on Docker Desktop, with no
  credentials. `make -C rig smoke` tests parking end to end through the Argo CD
  API; `make -C rig purge` removes everything the rig installed.
- CI builds and tests `ui/`, and the release publishes the bundle CI tested.

## v0.1.0

Released as pre-releases only (`v0.1.0-rc.1`, `v0.1.0-rc.2`).

- A hand-written extension for Argo CD 3.5: a status-panel item with a flyout,
  and a Parking app view.
- Start, park and clear as Argo CD resource actions on the Namespace, written
  in Lua.
- Released as `extension.tar` with `extension_checksums.txt`, for
  argocd-extension-installer.
