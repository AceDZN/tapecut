# TapeCut native design handoff

22 ImageGen boards show 53 screen states for the iOS and Android teams. Open the [board index](cook/SHOTS.md) for full-resolution references. The [native design document](../mobile-app-design.md) defines the audio, project and lifecycle contracts. The [original design brief](../../Tapecut%20%E2%80%94%20Design%20Brief.md) establishes the visual identity and editing vocabulary.

## Walk through the two main jobs

| Task | Open these boards in order | What should happen |
| --- | --- | --- |
| Make the first cut | [Projects](cook/refs/R02-projects.png) → [Add audio](cook/refs/R03-library.png) → [Sampler](cook/refs/R01-editor.png) → [Placement](cook/refs/R04-precision.png) → [Result](cook/refs/R22-placement-result.png) | New project creates a durable document. Files or Videos returns to the project. The first finished source opens in Sampler. Preview the range, choose a track, confirm once and reveal the selected clip. Playback stays paused. |
| Make a file from one range | [Sampler menu](cook/refs/R03-library.png) → [Source selection](cook/refs/R15-quick-cut.png) → [Ready](cook/refs/R06-export.png) | The sample uses the source range at unity gain before export normalization. It can be shared without adding a clip. Closing the system share sheet returns to the ready file. |
| Balance and export a project | [Arrange](cook/refs/R09-android.png) → [Mix](cook/refs/R05-mix.png) → [Render](cook/refs/R06-export.png) → [Local output](cook/refs/R20-android-share.png) | Maintain one playhead and transport. The range selector offers Whole project and, when valid, Loop range. Snapshot the revision when the user confirms. Keep the completed file after cancellation or a destination failure. |
| Exchange a project | [Project actions](cook/refs/R12-project-actions.png) → system destination → [Import project](cook/refs/R08-transfer.png) | Explain that original assets travel with the bundle. Validate before creating an independent project. A cancelled import leaves existing projects intact. |
| Recover work | [Save or export failure](cook/refs/R17-recovery.png) · [Missing source](cook/refs/R12-project-actions.png) · [Restore from Trash](cook/refs/R07-storage.png) | Preserve edits and media references. Offer a specific next action. Restore a WAV checkpoint when valid. Restart interrupted MP3 encoding against the captured revision. |

## Layout and interaction decisions

- **Identity.** Use the shipped lowercase wordmark and cut-bracket waveform from `src/components/shell/Logo.tsx`. Port its geometry. Use the system body face, tabular time values, restrained hairlines and the explicit color tokens in native design §7. The structural rhythm is project → timeline → tools → transport. Track identity uses a name and a color. Selection adds a contrasting outline, handles or a checkmark.
- **Screen size.** Treat panel boundaries as the viewport. Native code draws system bars, system keyboard and pickers. Size to available space after insets, 48 pt/dp minimum interactive targets and scalable 16-unit body type. Arrange is one pane below 600 units, allows a drawer at 600–839, and supports simultaneous sources, sampler and timeline from 840 if height allows. A hinge splits usable regions. Text size may reduce the number of visible panes.
- **Touch.** Tap a clip to select. A drag on its move grip or a deliberate long press picks it up. Empty lanes pan. Two fingers zoom around their centroid. A provisional drag shows destination, guide and exact time. Cancel restores the old position. Give Start and End separate accessibility actions, numeric inputs and 1, 10, 100 ms steps. At crowded zooms, Edit opens precision controls. Each confirmed placement or gesture is one undo step.
- **Transport and selection.** Starting a source preview stops arrangement playback. Show Pause while playing and Play when stopped. A missing ready range disables the corresponding action. Meters show current signal independently of fader position. Track and master max gain are 1.5×, clip max gain is 2×. Numeric input and the audio engine share the 48 kHz project clock. Re-entering a workspace restores selection, scroll and zoom.
- **Sheets and Back.** A modal captures focus and covers or disables all underlying controls. Cancel restores the invoking screen, viewport and focused item. On Android use system Back, horizontally pointing Up and the OS Sharesheet/document provider. On iOS use navigation-stack Back, appropriate sheets, activity view, Files and Photos pickers. A person who declines a picker stays in the current project. OS surfaces follow the device's own appearance and localization.
- **Scope.** Standalone source selection, loop range and full arrangement use distinct scope labels. Output is 48 kHz stereo. WAV is PCM16. MP3 defaults to 192 kbps with 128, 256 and 320 alternatives. Show Saved only after destination confirmation. In Settings, originals, exports, trash and regenerable cache have distinct meanings. Show seven-day trash retention, item-specific restore, then count-aware confirmation for permanent loss.
- **Inclusive use.** Reflow the two boundary controls at 200% text. Allow scrolling above a reachable action. Expose a semantic clip list and track, position, duration, source and selection state. Offer a button path for every gesture. Move focus into and back out of sheets. Speak meaningful state changes and respect reduced motion. Waveform peaks, time display and range handles must agree when zoomed. Verify with VoiceOver and TalkBack.

## Example data for comparisons

The approved boards use Night bus, a 12-second design fixture with three labeled tracks. Station.m4a and Underpass.wav are 12-second sources. Door.wav is three seconds. The source selection runs from 3 to 6 seconds and lasts three seconds. R01 shows an existing arrangement beside the source editor. R04 and R22 show the placement mechanics in an independent edit. In the First cut fixture, inserting at 6 seconds produces a clip from 6 to 9 seconds. Moving it to 9 seconds yields 9–12 seconds with the original source interval preserved.

In the shipping editor, **Try a demo** opens **Trust the Process**. Its five offline stems use the same [64-second arrangement](../../packages/demo/trust-the-process.json) as the web editor. The first selected clip is the vocal Verse from 8 to 24 seconds. The playhead starts at zero so playback includes the guitar and keys intro.

## Platform delivery

Both PMs read every screen in §6 and the full platform, storage, rendering and verification contracts in the native design. Keep one mobile application and one portable project format. On the shared checkout the iOS team owns the shared React Native UI, navigation, JS package manifest and iOS target. The Android team owns the Android target, shared native renderer and portable project/core fixtures. Agree on typed bridge calls and capability results early. Each team edits only its assigned files, reviews integration and builds its own target. Native conventions may change presentation, while project and audio results must agree. Keep per-team Cook state beneath `mobile/cook/ios/` and `mobile/cook/android/`.

Start with a runnable vertical slice. Verify local import → audible range preview → placement → undo → persistence → rendered file → system share/save. Then cover the remaining states, larger layouts, lifecycle interruption and assistive technology. Treat capability and media results as real runtime properties. Record exactly which device, OS, app build, test fixtures and captures were used. A PNG is a visual target. On-device touch, timing, interruption, color contrast, audio and output still require testing.


## Values to verify in the live editor

| Example | Expected result |
| --- | --- |
| Select 3.000–6.000 s at 48 kHz | Start frame 144,000, exclusive end frame 288,000, length 144,000 frames. |
| Insert that selection at project time 6.000 s | Clip occupies frames 288,000–431,999. Undo removes that single placement. Split is disabled at either clip edge. |
| Show a 0–12 s viewport or overview | Compute each marker using that surface’s own drawing bounds. 6 s maps to half its width and 9 s to three quarters. The pinned header uses separate space. |
| Fade 0.750 s at each end of a three-second clip | The envelope reaches unity at frame 36,000 and starts fading out at frame 108,000. Update the curve immediately when a field changes. |
| Render the source example as 48 kHz, stereo PCM16 WAV | 576,000 bytes of audio payload plus container metadata. Duration stays three seconds. |
| Render the 12-second project as MP3 at 192 kbps | Nominal payload estimate 288,000 bytes. Measure actual encoded duration after encoder delay and padding. |

At 360 logical units, move excess commands into a labeled menu before their hit regions collide. At 200% type, keep both range boundaries editable with a semantic value and increment/decrement. On a large screen, Set range edits the arrangement loop interval. Loop toggles arrangement playback repetition. Loop selection belongs to sampler audition. The app renders audio frames and real data values at every size. The images illustrate their visual hierarchy.
