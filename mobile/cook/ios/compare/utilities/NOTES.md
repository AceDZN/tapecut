# iOS utility workflow and board QA

Reproduce from the repository root with `node mobile/cook/ios/harness/utilities.mjs` and `python3 mobile/cook/ios/harness/utilities-compare.py`. The fixture harness launches a private server and Chrome, runs the production React Native screen tree with iOS layout selection, and removes generated media after test exit. The retained PNGs are actual browser captures and the adjacent ARIA snapshots reflect the same screens. The 21 JPGs compare to the full-resolution approved rasters, with board system bars cropped. This is not an iOS simulator or accessibility-device run.

## Verified

- Clip inspector duration and destination are backed by the arrangement. Numeric move to 4.000 seconds, 250 ms end trim, 250/500 ms edge fades, +0.5 dB and reset to unity commit to the persisted project. The gain rail is 170 CSS px after the collapse fix, with separated endpoint and unity labels.
- Two selected clips expose count, Move, Duplicate, Delete and Done. Group duplicate commits two additional clips and Undo removes them. Whole/loop export scope selection is distinct. The 2–5 second loop produces 144,000 actual frames of non-silent 48 kHz stereo PCM16 WAV through the shared C++ renderer, saved to the private host Downloads fixture.
- A generated WAV imports through the actual local file chooser. Renaming a used source preserves its ID. Remove states the exact affected clip count and undoability, removes the source and dependent clips, and Undo restores both. Photos accurately states its device dependency.
- Track options render all six named color swatches at 44 CSS px or larger. Focusing a swatch and pressing Enter persists the new color. The RN Web button does not expose selected/pressed semantics for the swatch even though production sets RN's selected accessibility state. Confirm native VoiceOver and iOS Larger Text separately.
- Settings branches to Storage, Help, Privacy, diagnostics and Trash. Help explains both handles and exact times. Diagnostic preview contains no fixture project/source names and no API request or share was sent. The 200% harness text mode leaves the bottom Settings control reachable by scroll.
- Trash reports seven days, removes a project from active listings, survives a page reload, restores through the actual repository, and shows the project after another reload. Named project-specific permanent-delete action appears. Native destructive alert and count confirmation were not actuated by this host.
- Portable project summary names the .tapecut file and reports source count and original bytes. Host errors in the storage and backup flows are deliberate limitations of this real-media web adapter, not native outcomes.

## Independent native service spot check

A scratch copy of the existing `mobile/ios/HostTests/Service/run.sh` and Swift test suite was compiled against current production UIKit, AVAudioEngine and bridge sources for Mac Catalyst, with an isolated test root and the already built encoder. The utility-specific additions called the real `storage` and `clearCache` service actions after portable import/export and playback. No changes were made to the production sources or active Catalyst app.

| Metric | Before cache clear | After cache clear | Trashed project | Restored project |
| --- | ---: | ---: | ---: | ---: |
| Originals | 2,306,048 B | 2,306,048 B | 2,306,048 B | 2,306,048 B |
| Preview cache | 770,048 B | 0 B | 0 B | 0 B |
| Exported bundle | 2,306,048 B | 2,306,048 B | 2,306,048 B | 2,306,048 B |
| Trash metadata | 0 B | 0 B | 9,068 B | 0 B |

The original source was still available after cache clear and rendered a subsequent exact 144,000-frame stereo WAV. A fresh native service process restored the SQLite project and locally owned audio. This run identified double counting from the original Trash estimate. The corrected native accounting attributes originals used exclusively by Trash to that category, keeps shared live media under Originals, and counts app metadata once. HostTests/Service/Storage.swift now verifies a trashed 2.3 MB original and a live project sharing it. Physical iOS Files/Photos providers, system save/share/alert interactions and VoiceOver remain distinct checks.

## Remaining visual deltas

- R04/R16 share the expected working controls but inspector navigation/padding differs substantially from the approved Back/Done toolbar and content placement. Actual fixture times and duration differ from illustrative board labels. System status bars and keyboards are intentionally absent in the comparisons.
- R07 Trash uses a full-width Restore button in a second row rather than the board's compact inline action. R18 destructive confirmation is a native Alert and omitted from host comparison. R07 Storage capture is the explicit host-only error state above.
- R21 Diagnostics uses actual platform/capability fields and a sanitized event rather than the board's example app/event values. RN Web cannot validate OS sharing, and this check intentionally did not initiate any share.
