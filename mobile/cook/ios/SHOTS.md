# Native screen boards

Read the canvases in each image from left to right. Phone targets share application content. R09, R11, R15 and R20 establish Android navigation and integration. R10 establishes the expanded iPad workspace. Use the [flow and interaction handoff](../../../docs/native-design/README.md) when implementing transitions.

| Board | Canvases | Screen | Design decision |
| --- | ---: | --- | --- |
| [R01](../../../docs/native-design/cook/refs/R01-editor.png) | 2 | Compact editor and source range | Main transport, selected clip, two source handles, overview and precise readouts. |
| [R02](../../../docs/native-design/cook/refs/R02-projects.png) | 2 | First launch and Projects | New project, demo, search, resume and per-project menu. |
| [R03](../../../docs/native-design/cook/refs/R03-library.png) | 3 | Import, source library and sampler menu | Files, videos, portable project, per-source progress, retry, audition and quick export. |
| [R04](../../../docs/native-design/cook/refs/R04-precision.png) | 3 | Placement, inspector and trim | Choose track and playhead, inspect the resulting clip, adjust either edge by a known step. |
| [R05](../../../docs/native-design/cook/refs/R05-mix.png) | 2 | Mix and multiselect | Track and master gain, meters, independent mute and solo, selected clip commands and exit. |
| [R06](../../../docs/native-design/cook/refs/R06-export.png) | 3 | Arrangement export | Settings, render progress, completed file, Share, Save to Files and Done. |
| [R07](../../../docs/native-design/cook/refs/R07-storage.png) | 3 | Settings, Storage and Trash | Background playback, motion, storage categories, cache removal, recovery and targeted deletion. |
| [R08](../../../docs/native-design/cook/refs/R08-transfer.png) | 3 | Incoming audio, import project and resume WAV | Choose a project, create an independent project from a bundle, recover a checkpoint. |
| [R09](../../../docs/native-design/cook/refs/R09-android.png) | 2 | Android Arrange and Add audio | Up, working area, transport, labeled destinations, sheet dismissal and system insets. |
| [R10](../../../docs/native-design/cook/refs/R10-expanded.png) | 1 | iPad expanded workspace | Keep sources visible while selecting a range and viewing its destination. |
| [R11](../../../docs/native-design/cook/refs/R11-adaptive.png) | 1 | Android foldable workspace | Sources and editor on separate panes with reachable sampler and safe hinge gutter. |
| [R12](../../../docs/native-design/cook/refs/R12-project-actions.png) | 3 | Project actions, portable backup and missing source | Use the project menu, show what travels, locate the original or restore a backup. |
| [R13](../../../docs/native-design/cook/refs/R13-help.png) | 2 | Help and Privacy | Teach both handle and numeric editing. Explain local processing, sharing and a manual report. |
| [R14](../../../docs/native-design/cook/refs/R14-states.png) | 3 | Empty Arrange and accessible text | Disabled empty transport, alternative boundary controls and wrapped Settings rows. |
| [R15](../../../docs/native-design/cook/refs/R15-quick-cut.png) | 2 | Android sampler and direct export | Carry the 3–6 second source interval into WAV export without adding a track. |
| [R16](../../../docs/native-design/cook/refs/R16-clip-tools.png) | 3 | Position, fades and clip gain | Change timeline start and track, adjust fade lengths, set gain and reset to unity. |
| [R17](../../../docs/native-design/cook/refs/R17-recovery.png) | 3 | Unsaved work, interrupted MP3 and low storage | Persistent state, retry or backup, restart encoding, recover space. |
| [R18](../../../docs/native-design/cook/refs/R18-source-actions.png) | 3 | Source actions and loss confirmation | Show clip impact, undoable removal and explicit permanent deletion scope. |
| [R19](../../../docs/native-design/cook/refs/R19-landscape.png) | 1 | Compact landscape Arrange | Keep tracks, transport, editing actions and workspace changes reachable in shallow height. |
| [R20](../../../docs/native-design/cook/refs/R20-android-share.png) | 3 | Android Mix, export ready and save failure | Paused meters, system sharing, destination retry and a retained completed file. |
| [R21](../../../docs/native-design/cook/refs/R21-utilities.png) | 3 | Track options, rename and diagnostics | Named colors, editable project name, preview before sharing a report. |
| [R22](../../../docs/native-design/cook/refs/R22-placement-result.png) | 2 | Post-placement and accessible move | A 3-second clip at 6 seconds occupies 6–9 on the ruler. Move changes its timeline position. |


## Capture protocol
Use the running app with the original fixture audio. Capture Projects, Arrange, Sampler, Mix and Export at compact phone width, then an expanded workspace. Record substrate, viewport and fixture next to the images. Compare the application viewport against the corresponding board panel, including ruler/handle geometry. System bars are excluded from host comparison.

Chromium presents 390 × 780 logical pixels for phone scenes, 780 × 390 for compact landscape and a separate tablet viewport. The production Catalyst host uses the iOS RN bundle in 390 × 845 logical points with actual UIKit, Fabric and Hermes. See `stills/*/checks.txt` for exact fixtures and `compare/` for side-by-side pairs. Raw `catalyst-r01` images have a capture gamma error. Color judgments use the later sRGB native captures.

The original Window Server captures in `stills/catalyst-r03` and `stills/catalyst-final` document the native Mac Catalyst window. See `stills/catalyst-r03/README.md` for the pressable-label omission in the alternate CALayer capture path. Full-resolution Window Server originals are retained before comparison scaling.

## Current iPhone Simulator captures

The latest combined Release build shows Trust the Process on five screens and the genuine 6–9 s Station placement on the sixth.

| State | Raw simctl PNG | Approved board comparison |
| --- | --- | --- |
| Projects | [PNG](stills/iphone-simulator-trust-r05/demo-projects.png) | [R02](compare/iphone-simulator-trust-r05/demo-projects.jpg) |
| Arrange · fitted 64 s, Verse selected | [PNG](stills/iphone-simulator-trust-r05/demo-arrange.png) | [R01](compare/iphone-simulator-trust-r05/demo-arrange.jpg) |
| Sampler · lead vocal, 8–24 s | [PNG](stills/iphone-simulator-trust-r05/demo-sampler.png) | [R01](compare/iphone-simulator-trust-r05/demo-sampler.jpg) |
| Placement · Station on Voice at 6 s | [PNG](stills/iphone-simulator-trust-r05/placement-result.png) | [R22](compare/iphone-simulator-trust-r05/placement-result.jpg) |
| Mix · Trust the Process | [PNG](stills/iphone-simulator-trust-r05/demo-mix.png) | [R05](compare/iphone-simulator-trust-r05/demo-mix.jpg) |
| Export ready · full demo WAV | [PNG](stills/iphone-simulator-trust-r05/demo-export-ready.png) | [R06](compare/iphone-simulator-trust-r05/demo-export-ready.jpg) |

[Device, PCM verification and build provenance](TRUST-THE-PROCESS.md)

## Earlier Night bus fixture captures

The dedicated iPhone 16 ran iOS 18.3.1 at 393 × 852 points. Every original below is a full 1179 × 2556 simctl PNG from the final passing Release journey (r05).

| Live state | Raw iPhone frame | Approved board pair |
| --- | --- | --- |
| Projects | [PNG](stills/iphone-simulator-r05/projects.png) | [R02](compare/iphone-simulator-r05/projects.jpg) |
| Night bus Arrange at 6 s | [PNG](stills/iphone-simulator-r05/arrange-night-bus.png) | [R01](compare/iphone-simulator-r05/arrange-night-bus.jpg) |
| Station.wav Sampler paused at 3–6 s | [PNG](stills/iphone-simulator-r05/sampler-station-3s-6s.png) | [R01](compare/iphone-simulator-r05/sampler-station-3s-6s.jpg) |
| Station placed on Voice at 6 s | [PNG](stills/iphone-simulator-r05/placement-result.png) | [R22](compare/iphone-simulator-r05/placement-result.jpg) |
| Night bus Mix | [PNG](stills/iphone-simulator-r05/mix.png) | [R05](compare/iphone-simulator-r05/mix.jpg) |
| Night bus MP3 ready to share or save | [PNG](stills/iphone-simulator-r05/export-ready.png) | [R06](compare/iphone-simulator-r05/export-ready.jpg) |

The first passing run and the genuine top-of-page Export diagnostic are retained for comparison. [First-pass originals](stills/iphone-simulator-r03) · [Scroll diagnostic](stills/iphone-simulator-r04/RESULT.md) · [Final simulator verification](SIMULATOR.md)
