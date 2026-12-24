# Changelog

Each release's notes on GitHub are its section below. A release candidate
(`v0.2.0-rc.1`) uses the section of the version it leads to (`v0.2.0`).

## v0.2.0

The first full release. The extension is rebuilt in TypeScript, and what used to be called
parking an environment is now called pausing a namespace.

### Breaking

- **The actions have new names.** `park` is now `pause`, and `start` is now `resume`.
  `clear` keeps its name. Update your Argo CD permissions to `action//Namespace/pause` and
  `action//Namespace/resume`, and the actions themselves, at the same time.
- **A namespace has to opt in.** The actions refuse to run unless the namespace has
  `namespace-pause/enabled: "true"`. Before, only the buttons were greyed out, so anyone with
  the permission could still run them through Argo CD's API.
- **The opt-in annotation has a new name.** It was `environment-parking/enabled`. The old
  name still works in this release, but not in the next one.
- **A namespace that only runs on demand needs `downscaler/uptime: "never"`.** Leaving the
  hours out isn't enough: nothing would pause it again after a resume.
- **The file inside `extension.tar` moved** to
  `resources/extension-parking.js/extensions-parking.js`. Argo CD's extension installer
  handles both. Anything that mounts the file by its path has to change.
- **The permissions example covers one project**, `dev/*`, instead of all of them.
- **Argo CD 3.3 is the oldest version supported.** The UI is tested on the React versions in
  3.3 to 3.5.

### New

- **Choose how long to pause for**: until the schedule next starts it, 1, 2 or 4 hours, the
  end of the day, or indefinitely.
- **Go back to the schedule** with one link, after pausing or resuming by hand.
- **See who changed it.** While someone has paused or resumed a namespace by hand, a card
  under the schedule says who, and until when. Argo CD keeps the name for about an hour.
- **See it happen.** While a namespace pauses or resumes, the panel lists each service and
  what it is doing.
- **Times are in your own timezone.** Only the running hours stay in the schedule's.
- **It looks like Argo CD**, in light and dark, with the same icons and colours.

### Fixed

- **More kinds of running hours are read correctly.** Overnight hours such as `22:00-06:00`,
  `always` and `never` now work. For hours the panel can't read, it says so and goes by what
  is running, instead of showing "Pausing" while nothing is.
- **One service that never gets ready no longer stops you pausing the rest**, and one that
  never stops no longer stops you resuming. Pods that pausing doesn't stop, such as a
  DaemonSet's, no longer leave it saying "Pausing".
- **A pause or resume planned for later no longer shows as "Locked".** The panel follows the
  schedule until then, says when it begins, and lets you cancel it.
- **It says "Unknown" when it can't tell.** If there are no running hours to go by and Argo CD
  won't show the services, it no longer guesses "Paused".
- **It says the right time when a pause or resume ends.** If a pause ends outside running
  hours, it shows when they next begin. If a resume ends inside them, it no longer says it
  will pause then.
- **Starting services show how many copies they are coming back to**, instead of "0 of 0".
- **A pause that was saved no longer looks as if it failed** when only the refresh after it
  did, or when an older refresh arrives late.
- **It works when Argo CD runs under a path**, such as `/argocd`.
- **Pause always pauses.** It could clear the settings instead, and change nothing.
- **The buttons are visible.** Argo CD's panel used to push them off the screen.
- **No more endless "Applying…".** Requests stop after 15 seconds, and the panel says the
  change may still have gone through.

### Upgrading from v0.1.x

1. Apply the new [`values-pause-actions.yaml`](examples/values-pause-actions.yaml), and check
   your permissions against [`values-rbac.yaml`](examples/values-rbac.yaml).
2. Point the extension installer at this release.
3. Change `environment-parking/enabled` to `namespace-pause/enabled` on your namespaces.
4. Set `downscaler/uptime: "never"` on any namespace that only runs on demand.
5. If an Application has `selfHeal` on, check it has the settings in the
   [README](README.md#3-stop-argo-cd-undoing-a-pause).

## v0.1.0

Released as pre-releases only (`v0.1.0-rc.1`, `v0.1.0-rc.2`).

- A hand-written extension for Argo CD 3.5: a status-panel item with a flyout,
  and a Parking app view.
- Start, park and clear as Argo CD resource actions on the Namespace, written
  in Lua.
- Released as `extension.tar` with `extension_checksums.txt`, for
  argocd-extension-installer.
