# Pause extension: design

This folder records how the Pause extension for Argo CD should look, read and behave. Read it before changing the UI. If you change the design, update these files in the same pull request.

The extension lets people pause a namespace outside its running hours and resume it on demand. It shows up in three places inside Argo CD:

1. A PAUSE item in the Application status panel.
2. A flyout, which opens from that item.
3. A Pause view on the Application. Argo shows app-view extensions as an icon in the view-type switcher, next to Tree, Pods, Network and List.

## The rules

- It must look like Argo CD. Use Argo's own markup, spacing, type and glyphs, so nobody can tell it's an extension. Where Argo already has a pattern, copy it.
- Every screen has to work in both of Argo's themes, light and dark, and in Auto, which follows the system setting.
- Status icons use Argo's own colours, and the word beside an icon is plain text, as in Argo. The word carries the meaning, so nobody has to rely on the colour.
- Text needs WCAG AA contrast, 4.5:1 against its background. Links, labels and error messages use darker or lighter shades of Argo's hues to reach it. See [design-system.md](design-system.md).
- Use plain words: "namespace" and "services", never "environment", "workloads" or "force keys". See [wording.md](wording.md).

## How it's wired

A namespace opts in with the annotation `namespace-pause/enabled`. The extension runs three Argo resource actions on the Namespace: `pause`, `resume` and `clear`. Argo RBAC controls who may run them through `action//Namespace/pause` and `action//Namespace/resume`. The action definitions for `argocd-cm` are in `examples/values-pause-actions.yaml`. GoKubeDownscaler does the actual pausing, driven by its `downscaler/force-downtime` and `downscaler/force-uptime` annotations.

Parts marked "not built yet" are agreed designs that the code doesn't have yet.

## Files

| File | What's in it |
| --- | --- |
| [design-system.md](design-system.md) | Colours, type, spacing and components, taken from Argo CD 3.5.9's source |
| [screens.md](screens.md) | Every state of the status panel item, the flyout and the Pause view, in light and dark |
| [wording.md](wording.md) | Every string the user sees, plus the style rules |
| [decisions.md](decisions.md) | What we decided and why: the word "pause", namespace, colours, who paused it |
| `images/` | Light and dark exports of every screen |

## Where this came from

The design was drawn in Claude Design and signed off on 20 December 2026. The source of truth is Argo CD v3.5.9 (`ui/src/app`) and argo-ui at commit `c089d1d` (`src/styles/config.scss`, `theme.scss`). When Argo changes its look, check these files against the new release.
