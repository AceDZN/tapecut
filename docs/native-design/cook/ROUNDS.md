# Visual review rounds

## Scope

Design run on 5 December 2026. R01 established the compact editor and sampler around 09:46 UTC. R02–R15 explored the launch flow. R16–R22 covered inspectors, confirmation, recovery, landscape, Android output and precise placement. Two independent agents reviewed the images. Scores recorded below are reviewer judgments. The numerical checks use the design tokens and fixture values.

## First review

Both reviewers accepted the core Sampler, precision placement and source library direction. The first R05 showed active signal meters while transport was stopped. R07 made permanent deletion the primary action. R11 omitted a visible route into the sampler. R12 left navigation active-looking under modals. R14 dropped the End boundary at enlarged text size. R15 used an upward arrow for Android Back. Independent UX scores across the first 15 boards ranged from 6 to 9 out of 10.

Regenerated the affected boards. Added a named Restore action on the individual project, a Start/End selector and duration under large type, Android Back arrows, project-aware cancellation and a sheet that occupies the modal area. Added the Android mixer, completed export and save retry.

## Second review

Both reviewers flagged the double Loop label in the expanded transport, a fade envelope whose timing disagreed with its fields, absent clip names in landscape and iOS status graphics on an Android board. The independent functional review also checked the nominal MP3 and WAV sizes, the asset lengths, clip checkmarks and the coordinate system of the arrangement overview. The proposed source menu, Trash return path and sheet backdrop were corrected.

Regenerated ten affected boards. The expanded transport now distinguishes Set range and Loop. The three-second fade fixture uses 750 ms per edge, the landscape view names its clips, and the Android result screens use Android chrome. In R22 the loaded clip spans 6–9 s, Split is disabled at its start, and the move sheet labels both current and new position. The separate overview remains an approximate raster illustration. Its frame-to-pixel contract appears in the [implementation handoff](../README.md).

## Handoff checks

Both independent reviewers approved engineering handoff after checking all ten final revisions. The functional reviewer also checked the board index and written timing and interaction contracts. The R19 landscape illustration extends slightly past its ruler. The R22 overview reads around 51–79% on the static board. Engineering acceptance is 50–75% on the specified 0–12 s viewport, calculated from frames and the overview's own drawable width.

Verified 22 readable PNG containers, 53 indexed canvases and the relative file links in the index and handoff. Nominal color contrast from the declared sRGB tokens is 16.99:1 for primary text on panel, 7.67:1 for secondary text on raised panel, 10.79:1 for text on amber and 5.55:1 for danger on raised panel. Platform testing must measure composited text, target dimensions, accessibility focus, real audio, gestures and lifecycle behavior.

The [prompt archive](PROMPTS.md) records the built-in ImageGen prompts and subsequent corrections. Only the selected full-resolution boards are in [refs](refs/).
