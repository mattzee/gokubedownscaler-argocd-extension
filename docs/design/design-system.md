# Design system

Everything here comes from Argo CD v3.5.9 and argo-ui `c089d1d`. The SCSS variable names are given so you can find each value in Argo's source.

## Themes

Argo has a light theme and a dark theme. Argo wraps the app in `.theme-light` or `.theme-dark` (Auto picks one of them), and the status panel and flyout render inside that wrapper, so the extension follows Argo's class.

Standing rule: in dark mode, backgrounds, text and borders use only Argo's themed tokens below, and status colours use only the accessible shades in the next section. Every new screen gets checked against this rule in both themes before it's built.

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| background-1 | `#DEE6EB` | `#100F0F` | Page |
| background-2 | `#FFFFFF` | `#303237` | White boxes, status panel, sliding panel |
| text-1 | `#495763` | `#DEE6EB` | Status panel text, table rows |
| text-2 | `#363C4A` | `#FFFFFF` | Sliding panel text, detail rows |
| panel-ground | `#EFF3F5` | `#28292A` | Sliding panel header and body |
| border | `#DEE6EB` | `#495763` | Status panel dividers, detail-row rules |

## Status colours, with accessible shades (agreed, not built yet)

Argo's status colours fail WCAG AA in places: for example, its green is 2.4:1 on white. We kept the hues and change the shade per theme so that each one passes 4.5:1. Where Argo's own colour already passes, we keep it.

| Meaning | Argo colour | Light (on `#FFFFFF`) | Dark (on `#303237`) |
| --- | --- | --- | --- |
| Running (success) | `#18BE94` | `#118366`, 4.7:1 (Argo 2.4:1) | `#18BE94`, 5.4:1 |
| Pausing, Resuming (running) | `#0DADEA` | `#097DA9`, 4.7:1 (Argo 2.6:1) | `#0DADEA`, 5.0:1 |
| Paused (suspended) | `#766F94` | `#766F94`, 4.7:1 | `#9D98B2`, 4.6:1 (Argo 2.7:1) |
| Locked, Needs attention (failed) | `#E96D76` | `#DF2B38`, 4.6:1 (Argo 3.0:1) | `#EB7880`, 4.6:1 (Argo 4.2:1) |
| Links, outline buttons (teal-6) | `#00A2B3` | `#007F8D`, 4.8:1 (Argo 3.1:1) | `#00ABBD`, 4.6:1 (Argo 4.2:1) |
| Section labels (gray-6) | `#6D7F8B` | `#667782`, 4.6:1 (Argo 4.2:1) | `#8E9DA7`, 4.6:1 (Argo 3.1:1) |
| Primary button fill | `#6D7F8B` | `#5B6A75` under `#F8FBFB` text, 5.4:1 (Argo 4.0:1) | same |

![Contrast check](images/contrast-check.png)

Status never relies on colour alone. Each state has its own glyph and a word.

## Buttons

Argo's buttons have no dark variant, and Argo's hover (gray-5 `#8FA4B1`) fails contrast, so we set our own states. They're the same in both themes.

| State | Fill | Label | Notes |
| --- | --- | --- | --- |
| Default | `#5B6A75` | `#F8FBFB`, 5.4:1 | On the dark box (`#303237`) the fill is only 2.3:1. That's fine because the label is what identifies the button, and a lighter fill can't keep a white label above 4.5:1. |
| Hover | `#4A5761` | `#F8FBFB`, 7.1:1 | Darker, not lighter, so the label stays readable |
| Focus | Default fill | Same | 2px outline with a 2px offset, in teal: `#007F8D` in light (4.8:1 on white), `#00ABBD` in dark (4.6:1 on `#303237`) |
| Disabled | Light `#DEE6EB`, dark `#495763` | Light `#8FA4B1`, dark `#8E9DA7` | Contrast rules don't apply to disabled controls. Also set `aria-disabled` and a not-allowed cursor |

Duration pills use the same focus outline. A selected pill is filled with teal `#007F8D` in both themes, with a `#F8FBFB` label. The dark-theme teal `#00ABBD` is too light to carry a white label.

## Colours in the Today bar and the services list

| Part | Light | Dark |
| --- | --- | --- |
| Today bar track (paused time) | border `#DEE6EB` | border `#495763` |
| On schedule segment | `#118366` | `#18BE94` |
| On demand segment | `#097DA9` | `#0DADEA` |
| Now marker | text-2 `#363C4A`, 2px wide, with a 1px background-2 halo on each side so it stands out on a green segment | text-2 `#FFFFFF`, same halo |
| Hour labels and legend text | label `#667782` | label `#8E9DA7` |
| Paused legend swatch | track colour with a 1px gray-4 outline | track colour with a 1px gray-5 outline |
| Row: Stopping, Starting | running `#097DA9` | `#0DADEA` |
| Row: Running | success `#118366` | `#18BE94` |
| Row: Paused | suspended `#766F94` | `#9D98B2` |
| Row: Waiting | failed `#DF2B38` | `#EB7880` |
| Row: Unknown | label `#667782` | `#8E9DA7` |
| Row name | text-2 | text-2 |
| Row type in brackets, count | label, text-1 | label, text-1 |

## Glyphs

Font Awesome 6 solid, the same set Argo uses.

| State | Glyph |
| --- | --- |
| Paused | `circle-pause` (Argo's Suspended health glyph) |
| Running on schedule | `calendar-check` |
| Running on demand | `clock` |
| Pausing, Resuming, and a service that is stopping or starting | `arrows-rotate`, spinning (not built yet: the code uses `circle-notch`). It spins slower if the user has asked for reduced motion |
| A service that is running | `circle-check` |
| Waiting for cluster space | `hourglass-half` |
| Locked | `thumbtack` |
| Needs attention | `triangle-exclamation` |

## Type

Heebo, which is Argo's font.

| Style | Size | Weight | Where |
| --- | --- | --- | --- |
| Status value | 22.4px | 500 | "Paused" in the status panel |
| Section label | 12px, uppercase | 600 | PAUSE, SCHEDULE |
| Status caption | 11.2px | 400 | Line under the status value |
| Body | 13px | 400 | Flyout text |
| Button | 13px, uppercase | 500 | All buttons |
| Table head | 12px, uppercase | 500 | SERVICES IN list |

## Spacing and shape

- White boxes have 30px padding, a 4px radius and the shadow `1px 2px 3px rgba(0,0,0,.1)`.
- Status panel items have 5px top margin and 20px side padding, with a 1px border between items.
- Buttons are pills (24px radius) with 8px by 18px padding. Duration choices are 32px pills in a radio group.
- Table rows are 52px high with 8px between rows.

## Components

| Component | Argo source | Notes |
| --- | --- | --- |
| Status panel item | `application-status-panel` | Label row with help icon and "more" button, value with glyph, caption |
| Sliding panel (flyout) | argo-ui `SlidingPanel` | Opens from the right, header with close button |
| White box | `.white-box` | Every group of content in the flyout and the Pause view |
| Button | `.argo-button` base, outline, link | Primary actions use base |
| Detail rows | `.columns` rows | Label on the left, value on the right |
