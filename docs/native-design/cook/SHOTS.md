# Native screen boards

Read the canvases in each image from left to right. Phone targets share application content. R09, R11, R15 and R20 establish Android navigation and integration. R10 establishes the expanded iPad workspace. Use the [flow and interaction handoff](../README.md) when implementing transitions.

| Board | Canvases | Screen | Design decision |
| --- | ---: | --- | --- |
| [R01](refs/R01-editor.png) | 2 | Compact editor and source range | Main transport, selected clip, two source handles, overview and precise readouts. |
| [R02](refs/R02-projects.png) | 2 | First launch and Projects | New project, demo, search, resume and per-project menu. |
| [R03](refs/R03-library.png) | 3 | Import, source library and sampler menu | Files, videos, portable project, per-source progress, retry, audition and quick export. |
| [R04](refs/R04-precision.png) | 3 | Placement, inspector and trim | Choose track and playhead, inspect the resulting clip, adjust either edge by a known step. |
| [R05](refs/R05-mix.png) | 2 | Mix and multiselect | Track and master gain, meters, independent mute and solo, selected clip commands and exit. |
| [R06](refs/R06-export.png) | 3 | Arrangement export | Settings, render progress, completed file, Share, Save to Files and Done. |
| [R07](refs/R07-storage.png) | 3 | Settings, Storage and Trash | Background playback, motion, storage categories, cache removal, recovery and targeted deletion. |
| [R08](refs/R08-transfer.png) | 3 | Incoming audio, import project and resume WAV | Choose a project, create an independent project from a bundle, recover a checkpoint. |
| [R09](refs/R09-android.png) | 2 | Android Arrange and Add audio | Up, working area, transport, labeled destinations, sheet dismissal and system insets. |
| [R10](refs/R10-expanded.png) | 1 | iPad expanded workspace | Keep sources visible while selecting a range and viewing its destination. |
| [R11](refs/R11-adaptive.png) | 1 | Android foldable workspace | Sources and editor on separate panes with reachable sampler and safe hinge gutter. |
| [R12](refs/R12-project-actions.png) | 3 | Project actions, portable backup and missing source | Use the project menu, show what travels, locate the original or restore a backup. |
| [R13](refs/R13-help.png) | 2 | Help and Privacy | Teach both handle and numeric editing. Explain local processing, sharing and a manual report. |
| [R14](refs/R14-states.png) | 3 | Empty Arrange and accessible text | Disabled empty transport, alternative boundary controls and wrapped Settings rows. |
| [R15](refs/R15-quick-cut.png) | 2 | Android sampler and direct export | Carry the 3–6 second source interval into WAV export without adding a track. |
| [R16](refs/R16-clip-tools.png) | 3 | Position, fades and clip gain | Change timeline start and track, adjust fade lengths, set gain and reset to unity. |
| [R17](refs/R17-recovery.png) | 3 | Unsaved work, interrupted MP3 and low storage | Persistent state, retry or backup, restart encoding, recover space. |
| [R18](refs/R18-source-actions.png) | 3 | Source actions and loss confirmation | Show clip impact, undoable removal and explicit permanent deletion scope. |
| [R19](refs/R19-landscape.png) | 1 | Compact landscape Arrange | Keep tracks, transport, editing actions and workspace changes reachable in shallow height. |
| [R20](refs/R20-android-share.png) | 3 | Android Mix, export ready and save failure | Paused meters, system sharing, destination retry and a retained completed file. |
| [R21](refs/R21-utilities.png) | 3 | Track options, rename and diagnostics | Named colors, editable project name, preview before sharing a report. |
| [R22](refs/R22-placement-result.png) | 2 | Post-placement and accessible move | A 3-second clip at 6 seconds occupies 6–9 on the ruler. Move changes its timeline position. |

