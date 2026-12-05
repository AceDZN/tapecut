# TapeCut Mobile App Design for iOS and Android

Status: Proposed design for implementation planning  
Version: 1.0  
Date: 5 December 2026  
Audience: Product, design, mobile engineering, audio engineering, and QA  
Existing application baseline: repository commit `0cec7e7`

TapeCut Mobile lets someone take audio from a file or video, select useful samples, arrange a small multitrack composition, and export it directly from their phone. iOS and Android have the same editing capabilities and project format, with platform conventions for navigation, file access, sharing, and audio lifecycle.

The recommended implementation uses React Native for the application interface and editing state, a shared native audio renderer, and small Swift and Kotlin platform adapters. Local editing works without an account or network connection. The first release prioritizes precise touch editing, reliable project recovery, and predictable export. Native audio feasibility and touch usability are release gates, rather than assumptions established by this design.

## 1 Product direction

### Product promise

Turn audio you already have into a finished cut or small mix, wherever you are. The primary experience is a short sequence: import, select, arrange, listen, export. Every step should work comfortably in portrait orientation with one hand for navigation and two hands when precision is useful.

TapeCut should retain its identity as a focused audio tool. Its distinguishing qualities are immediate access, visible waveforms, understandable edits, local processing, and a quick path to a usable audio file.

### Goals

- Make importing a phone video and cutting out its audio an obvious first task.
- Make selecting, trimming, splitting, moving, fading, and mixing clips practical on a small screen.
- Preserve edits through navigation, interrupted playback, process termination, and app updates.
- Keep imported local media and project content on the device unless the person explicitly shares them.
- Give both platforms the same audible results for the same decoded audio and project settings.
- Establish a versioned project format that can later support desktop exchange and synchronization.

### Success criteria

These are proposed validation targets, not measured results. In moderated testing, at least 8 of 10 first-time participants should complete the standard task without coaching: import a supplied 30-second video, select a five-second sound, place it over a second track, and share an audio export within three minutes. At least 9 of 10 should find undo and successfully recover an accidental edit.

Technical launch gates appear in Section 20. Activation is a completed local export or an export handed to the system share interface. Opening a share sheet does not establish that another app delivered the file.

### Non-goals for the first release

Recording, MIDI, instruments, beat detection, tempo grids, time stretching, pitch correction, plugins, AI processing, stem separation, video editing or video export, collaboration, cloud project sync, and subscription billing are outside launch scope. Music-service subscription downloads and protected media are not import sources.

## 2 Existing TapeCut foundations

The current web app already implements source import, waveform selection, non-destructive clips, multitrack playback, fades, per-clip and per-track gain, mute and solo, undo, local persistence, and WAV/MP3 export. These are the behavioral foundation for mobile.

| Existing area | Mobile treatment |
| --- | --- |
| `src/types.ts` clip and track model | Preserve concepts; separate media metadata from browser `AudioBuffer` and `Blob` objects |
| `src/store.ts` editing and history | Extract pure commands and invariants; put platform effects behind interfaces |
| `src/audio/schedule.ts` | Reuse scheduling rules and test fixtures; translate the render plan to native frame positions |
| `src/audio/engine.ts` and `context.ts` | Replace Web Audio playback with a native renderer and platform output adapters |
| `src/audio/import.ts` | Replace whole-file `decodeAudioData` with streaming copy, native decoding, and bounded caches |
| `src/audio/export.ts`, `wav.ts`, and MP3 worker | Preserve export semantics; implement native streaming render and encoding |
| `src/persist/index.ts` | Replace IndexedDB with transactional metadata and app-owned files |
| DOM, Canvas, mouse gestures, and shortcuts | Rebuild for native touch and accessibility; preserve useful keyboard commands on larger devices |
| `src/lib/linkImport.ts` and `src/server/saver.ts` | Keep existing server secrets on the server; evaluate link import separately from launch |
| `src/styles/tokens.css` | Reuse the dark ink, warm amber, and track-color direction with larger mobile controls |

The existing editor deliberately requires at least 1100 by 650 CSS pixels in `app/app/Editor.tsx`. Native development is a choice about product experience and platform integration; that gate is not evidence that a mobile web editor is impossible.

The current project is one auto-restored browser session. Mobile introduces a named project library, multiple projects, durable media ownership, and a portable project bundle. These are new capabilities rather than existing services to connect.

## 3 People and tasks

| Person | Situation | Required outcome |
| --- | --- | --- |
| Sample collector | Finds a useful sound in a phone video | Extract a precise range and save or reuse it |
| Casual creator | Combines a voice, music bed, and effects | Make a short arrangement with clear levels and fades |
| Social or podcast editor | Needs a small audio edit away from a computer | Trim, join, audition, and share a finished file |
| Returning desktop user | Knows TapeCut and wants the same basic tools | Recognize clip behavior without depending on mouse gestures |

The initial quality envelope is eight tracks, 128 clips, 32 simultaneously audible clip voices, sources up to two hours, and arrangements up to 30 minutes. These are proposed product limits to validate on the minimum device tier. They are visible limits with actionable explanations, and may change after profiling. A project that exceeds the envelope can be inspected and exported as a bundle; editing or playback that cannot be supported is explicitly blocked rather than silently dropping clips.

The standard test project has four tracks, 40 clips, two stereo sources, fades, a loop, and a 60-second arrangement. The stress project has eight tracks, 128 clips, a ten-minute arrangement, and a one-hour source. Duration does not justify allocating an entire source as decoded audio in RAM.

## 4 Release scope

| Capability | Launch | Next release | Later |
| --- | --- | --- | --- |
| Files and selected phone-video import | Required on both platforms | Broader tested formats | Additional providers |
| Projects, autosave, duplicate, trash, restore | Required | Search improvements | Shared libraries |
| Waveform selection, loop audition, precision controls | Required | More selection tools | Transient detection |
| Eight-track arranging and basic mixing | Required | Higher limits after profiling | Advanced automation |
| Trim, split, move, duplicate, fades, gain, mute, solo | Required | More batch commands | Effects |
| WAV and MP3 export | Required subject to encoder gate | AAC/M4A preset | Additional codecs |
| Incoming shared media | Android required; iOS Open In required | iOS Share Extension | Rich provider integrations |
| Outgoing system sharing and Save to Files | Required | Export history improvements | Publishing integrations |
| Background listening | Required with explicit user setting | More transport integrations | External control surfaces |
| Recoverable export after backgrounding or termination | Required | Broader automatic continuation | Batch exports |
| Project bundle import and export between native apps | Required | Web bundle adapter | Cloud synchronization |
| Accounts and third-party link downloading | Excluded | Separate product and policy review | Authorized integrations |
| Adaptive tablet and foldable layout | Basic adaptation required | Expanded workspace and drag and drop | Tablet-specific advanced tools |

MP3 is a launch gate because it is part of TapeCut's current value. If the selected encoder cannot pass licensing, native compatibility, and audio-quality checks, change the product scope explicitly before implementation proceeds to beta. A file with a different codec must never be labeled MP3.

## 5 Navigation and primary flows

### Application structure

Projects is the application root. Inside a project, three labeled workspace destinations are available: Arrange, Samples, and Mix. Arrange is the default. Samples contains the project's sources and sampler. Mix contains track controls. Export is a persistent project action; Settings is available from Projects and the project menu.

There is no global audio library at launch. Sources belong to a project, while physical files may be deduplicated internally. This keeps deletion, backup, and project exchange understandable.

```mermaid
flowchart TD
  P[Projects] --> A[Arrange]
  P --> S[Settings and storage]
  P --> I[Import project bundle]
  A <--> L[Samples and source library]
  L --> W[Sampler]
  W --> A
  A <--> M[Mix]
  A --> E[Export]
  E --> F[Save or system share]
  A --> B[Export project bundle]
  H[Open or share media into TapeCut] --> D[Choose new or existing project]
  D --> L
```

Switching workspaces preserves playhead, zoom, scroll position, selected clips, and active source. It does not create an undo step. One audio transport owns playback: starting sampler audition stops arrangement playback, and starting the arrangement stops audition.

### First use

Open to Projects with two actions: New project and Try a demo. A one-line description explains that local files are processed on the device. No permission prompt, account screen, mandatory tour, or network request blocks starting an edit.

New project creates a durable empty project immediately, opens Arrange, and presents Add audio with Files and Videos choices. The project initially receives a local timestamped name; tapping the name can rename it. After the first source imports, open the sampler. A single contextual hint explains dragging the selection handles. Hints are dismissible and never cover the waveform or transport.

The demo is small, licensed for redistribution, bundled with the app, and usable offline. Confirm the rights for the current Trust the Process stems before reusing them; otherwise ship an original demo.

### Import and sample

Choose a source, copy it into the project, and show preparation progress. Preview becomes available only for ranges whose audio is ready. Initially select the first min(10 seconds, source duration), visibly labeled as a selection. The person adjusts it, listens, and taps Add to arrangement.

Add to arrangement opens a compact placement sheet showing destination track, placement at the current playhead, and sample name. Remember the last track choice within the project. After confirmation, switch to Arrange, reveal and select the new clip, and leave the transport paused. Adding one sample is one undoable action.

### Quick cut and share

The sampler also exposes Export selection in its menu. It exports the source range with unity gain and short boundary ramps, independent of track and master levels. Its export summary explicitly says Source selection. This gives a single-source task a short path without requiring a timeline arrangement.

### Returning to work

Projects opens immediately from local metadata. Opening a project restores its saved arrangement and viewport, then prepares nearby audio. It does not decode every source before showing the editor. Playback always starts paused. Recovery messages are shown only when something needs attention, such as an interrupted export or unavailable media.

## 6 Screen specifications

### Projects

The header contains TapeCut, New project, and Settings. Each project row shows its name, arrangement duration, track count, last edited time, and a small arrangement preview. The first item may be a Continue editing card. Search filters names locally. The empty state offers New project and Try a demo.

The project menu contains Rename, Duplicate, Export project, and Move to trash. Duplicating creates an independent editable project and initially shares immutable media through internal references. Deleting is reversible through Trash for seven days unless the person explicitly empties it. Project deletion never deletes the original item in Photos, Files, or another app.

### Add audio

Use a platform sheet with Files, Videos, and Import project. Incoming shared media uses the same import pipeline after choosing New project or an existing project. The current project is preselected when it is already open. Show filenames, known sizes, and a per-item cancel control for batch imports.

The import row uses stages: Copying, Reading audio, Preparing preview, Ready. A percentage is shown only when meaningful. A source can be usable while remaining waveform detail is generated. Partial batch success retains successful items and explains individual failures. Cancelled copies and decodes clean up temporary files without altering existing media.

### Samples and source library

Each source row contains its name, duration, audio or video icon, readiness state, and Open sampler. A separate audition button plays a short preview and announces its state. Avoid hover-only controls. The source menu offers Rename, Add whole source, Export selection after opening the sampler, and Remove from project.

Removing a source used by clips opens a confirmation with the affected clip count. Confirming removes the source reference and those clips in one undoable transaction. Undo retains access to the original asset until its history reference expires. Files are not collected merely because a row disappears.

### Sampler

The header contains Back, source name, and a menu. The main area contains a time ruler, waveform, selection shading, and two large draggable boundary handles. Below it are a full-source minimap, selection start and end fields, duration, and Preview and Loop controls. Add to arrangement is the primary bottom action. Export selection remains available without arranging.

Selection handles show exact values while moving, with an enlarged waveform strip above the finger. A handle retains its start or end identity and stops at the opposite boundary; it never unexpectedly swaps roles. Start and end are independently adjustable through labeled controls. Cancel in the precision sheet restores the previous selection. Sampler selection changes are navigation state and do not consume arrangement undo history.

### Arrange

The header contains Projects, the project name and saved state, Undo, Redo, and Export. The middle contains a horizontally scrolling time ruler and vertically stacked track lanes. Track headers stay pinned. A thin overview strip shows the visible window for long arrangements. The bottom contains the contextual action row, transport, and workspace destinations.

With no clip selected, the action row offers Add audio, Add track, and Loop range. With one selected, it offers Split, Duplicate, Edit, and More. Edit opens a detail sheet with trim, position, destination track, fades, gain, name, and Delete. With multiple clips selected, show count, Move, Duplicate, and Delete. Use labeled actions; overflow retains a full text label for every command.

The playhead is a high-contrast line with a wide invisible hit area on the ruler. A playing project follows the playhead until the person pans or pinches. A visible Follow button restores following. Playback never forcibly recenters the viewport during an edit.

### Clip detail and precision editing

The detail sheet is an explicit editing surface, with separate Position, Trim, Fades, and Volume sections. It shows timeline start, source in and out, clip duration, and destination track. A precision step selector offers 1 ms, 10 ms, and 100 ms adjustments; frame-level input is available under Advanced. The waveform remains visible above a half-height sheet when space allows; otherwise the sheet becomes a full screen.

Each discrete step is undoable. A held stepper groups repeated steps into one history transaction. Text-field changes commit on Done, and invalid values explain the allowable range. Cancelling an uncommitted field edit restores the original value. Changes already made through an explicit slider or stepper remain ordinary undoable edits.

### Mix

Show one labeled row per track with volume in decibels, a large slider, Mute, Solo, and meters. Master volume stays visible below the tracks. Faders use the same gain limits as the existing editor: track 0 to 1.5, clip 0 to 2, and master 0 to 1.5; zero displays as minus infinity. Unity is marked 0 dB. Slider movement is logarithmic in perceptual range, while stored values remain linear.

Volume changes are audible during playback and smoothed in the engine. Any soloed track makes only soloed tracks audible, including a soloed track that is also marked muted; this preserves the existing TapeCut precedence. Mute remains visible so the state after clearing solo is predictable. The meter distinguishes signal level from control value. A clipping indicator can be reset by tapping it.

### Export

The export sheet shows a filename, scope, duration, format, estimated file size, and normalization setting. Arrangement scopes are Whole project and Loop range; the latter is available only when a nonempty range exists. Source selection is a separate scope entered from the sampler. The default format is MP3 at 192 kbps; WAV is 16-bit stereo. MP3 offers 128, 192, 256, and 320 kbps. Export sample rate is 48 kHz at launch.

After tapping Render audio, show Preparing, Rendering, Encoding, and Ready stages with Cancel. The file remains in app-owned export storage until the person chooses Share or Save to Files. Dismissing the system share sheet keeps the completed export available. Show Export ready when rendering completes; show Saved only when a destination confirms a successful write. Track the originating project revision so a later edit can display Changes since this export.

### Settings and storage

Settings contains Continue playback outside the app, reduced-motion preference inherited from the OS, audio/cache storage summary, Clear regenerable cache, Trash, Help, Privacy, and optional Send diagnostics. A storage screen separates original media, preview caches, project metadata, exports, and trash. Explain that uninstalling removes app-owned projects and that exporting a project bundle creates a portable backup.

Accounts, upgrade banners, and empty subscription controls are absent from the first-release interface. If monetization is introduced later, it requires its own entitlement and purchase design.

## 7 Layout and visual system

### Phone arrangement wireframe

The following wireframes specify hierarchy and control placement. Exact spacing is refined in device prototypes; all controls obey the minimum hit targets below.

```text
┌──────────────────────────────────┐
│ ‹ Projects  Street sounds  ↶ ↷   │
│ Saved on device        [Export]  │
├──────────────────────────────────┤
│      0:00   0:05   0:10   0:15   │
│ Voice  [clip waveform════]       │
│ Music      [waveform══════════]  │
│ FX               [hit══]         │
│ + Track                          │
│                                  │
│ ───── visible window ────────    │
├──────────────────────────────────┤
│ Split   Duplicate   Edit   More  │
│  00:07.250    |◀    ▶    Loop    │
│ Arrange       Samples       Mix  │
└──────────────────────────────────┘
```

At narrow widths, the project name truncates and Undo/Redo move to a dedicated command row. Export remains labeled. This reflow is driven by actual available width and font size, rather than squeezing icons together.

### Phone sampler wireframe

```text
┌──────────────────────────────────┐
│ ‹ Samples      Street video   ⋯  │
│  0:02      0:04      0:06        │
│         ┌─ selected range ─┐     │
│ waveform│══════════════════│wave │
│         ●                  ●     │
│ ───── source overview ──────     │
│ Start 00:03.200  End 00:06.450   │
│ Duration 3.250s                  │
│ [Preview]      [Loop selection]  │
│                                  │
│       [Add to arrangement]       │
└──────────────────────────────────┘
```

### Adaptive layouts

Layout classes use available logical width after safe areas: compact below 600, medium from 600 to 839, and expanded from 840. These are TapeCut layout proposals, not OS device categories. Height and text size can force a more compact composition.

Compact shows one workspace at a time. Landscape phone keeps transport and contextual actions accessible and allows a collapsible track header, while avoiding a permanent source sidebar. Medium can show a source drawer beside Arrange when at least two usable lanes remain. Expanded shows a source sidebar, sampler above or beside the timeline, and an optional inspector. An iPad or unfolded Android device retains the same commands and touch targets; resizing does not reset audio or project state.

```text
Expanded workspace
┌─────────────┬───────────────────────────┐
│ Sources     │ Sampler / clip inspector  │
│             ├──────────────────────────┤
│ Files       │ Timeline and track lanes  │
│ Videos      │                           │
├─────────────┴───────────────────────────┤
│ Transport                    Export     │
└─────────────────────────────────────────┘
```

### Tokens and components

| Token or component | Specification |
| --- | --- |
| Backdrop | `#100E12` |
| Panel / raised surface | `#17141A` / `#211D25` |
| Primary text / secondary text | `#FFF6E5` / `#B5AEB9` |
| Main accent / text on accent | `#FFB84D` / `#1A1204` |
| Danger / success | `#FF5D6C` / `#5FD38D` |
| Track palette | Existing violet, teal, pink, blue, green, and coral; pair with names and selection outlines |
| Body typography | Platform system font; 16 logical units by default, with OS text scaling |
| Time values | Tabular figures; use a bundled monospace only if its native rendering and license are verified |
| Brand display | Existing TapeCut wordmark; condensed display type stays out of dense editing controls |
| Spacing | 4, 8, 12, 16, 24, and 32 logical units |
| Hit targets | At least 48 by 48 pt on iOS and dp on Android for primary controls; waveform handles have equivalent non-overlapping hit areas or expand into precision mode |
| Track lane | 88 logical units initially; expands with text and controls |
| Motion | 120 to 200 ms for state transitions; no bouncing waveform, decorative glow, or animated waveform samples |
| Haptics | Light feedback on selection acquisition, snap acquisition, and completed placement; rate-limit during dragging and respect platform settings |

Waveform drawing does not imply a giant touch target over every sample. Selection and playback are communicated through position, outline, text, and accessible state as well as color. Amber is reserved for active tools, playback, and selection; track colors identify content.

## 8 Touch interaction rules

### Gesture vocabulary

| Surface and action | Result |
| --- | --- |
| Tap a clip | Select it; reveal contextual actions |
| Drag an unselected clip body | Pan the timeline; selection changes only on a completed tap |
| Drag a selected clip using its visible Move grip | Move it in time and between tracks |
| Long press a clip | Select it and enter move mode with a visible lift and haptic; accessible Move action is equivalent |
| Drag an exposed trim handle on a selected clip | Trim that boundary |
| Tap Edit then Fades | Adjust fade lengths through large handles or labeled controls |
| Drag empty lane area | Pan horizontally or vertically with directional intent locking |
| Pinch the timeline or sampler | Zoom around the gesture centroid without changing content |
| Tap or drag the ruler | Seek; a drag scrubs position silently until released |
| Tap Loop range | Enter explicit range mode with two boundary handles |
| Tap a track header | Select the insertion track; open its menu through a separate labeled button |
| Multi-select from clip menu | Enter selection mode; taps toggle clips until Done |

Avoid making a one-finger waveform drag simultaneously mean scroll, select, move, and seek. The sampler initially supports panning plus explicit boundary handles; tapping Set start here or Set end here offers an alternative to dragging. Zoom to selection and Fit source are visible menu commands.

### Recognition and conflicts

Use an initial movement threshold of 8 logical units and a long-press duration of 350 ms, then tune them through testing. These are product defaults, not guaranteed platform recognizer values. An active explicit handle takes precedence over panning. Two pointers before a move is acquired enter pinch. A second pointer after a clip move begins cancels the provisional move and transitions to zoom using the restored clip position.

The viewport converts screen coordinates to timeline positions through one tested transformation. Zoom stays anchored under the fingers and clamps to a supported range. Edge autoscroll activates only after deliberate dwell in a 24-unit edge band, accelerates gradually, and stops immediately when the gesture ends.

One gesture produces one committed edit. During a move, show a ghost and live time readout; update playback through coalesced preview commands. Commit on release. System cancellation, app deactivation, Back during a drag, or an interrupted recognizer restores the pre-gesture state and creates no history entry. A valid release outside the original lane can still commit to the last valid target, visibly indicated before release.

At wide zoom, a short clip may be narrower than a finger. Tapping selects the nearest eligible clip; overlapping hit candidates expose a short chooser with clip names. Trim handles appear only when they have usable separation. Edit always opens precision controls, regardless of clip width.

### Snapping

Snap to clip boundaries, playhead, loop boundaries, and zero. The acquisition radius is 8 logical units at current zoom, with a 12-unit release radius to avoid jitter. Exclude moving clips from their own targets. Show a guide and exact time when snapped. Snap can be toggled visibly; precision fields ignore magnetic snapping and use their entered values. A second simultaneous edit cannot modify the same clip during an acquired gesture.

## 9 Editing semantics and accessibility

### Clip rules

Edits are non-destructive. Each clip references a source and stores timeline start, source offset, duration, gain, and fade lengths. Trimming changes the referenced interval and can reveal hidden material later. A clip cannot start before zero or extend beyond its source. Fade lengths cannot exceed clip duration in total.

Split at the playhead creates two adjacent clips whose source intervals meet exactly. Preserve continuity without adding audible boundary fades at an internal split. Duplicate places the new clip after the selected clip; multi-duplicate preserves relative positions and places the group after the original group's end. Overlapping clips, including clips on the same track, sum normally. Deletion leaves a gap; ripple editing is outside launch scope.

Position changes preserve the clip's source interval. Moving a group applies the same time delta and track-index delta, clamped as a group to valid positions. Reordering a track changes visual and mix order without changing clip timing. A project range is a half-open interval: the start is included and the end is excluded. A loop wraps to its start without allocating new buffers on the audio thread.

Time uses integer frames at the project rate internally. Display milliseconds by default and allow frame-level precision in Advanced. Retain the existing 20 ms minimum clip duration for launch; at 48 kHz this is 960 frames. A split that would create a shorter piece is disabled with a brief explanation.

Undo and redo include timeline edits, mix changes, track changes, source addition/removal, and project renaming. Viewport changes, selection, playback, exporting, and Settings are outside arrangement history. A new edit clears redo. The saved current project survives relaunch; the full undo stack is session-local at launch, which Help explains.

### Accessibility and localization

Every command available through dragging has a labeled alternative: select through a clip list, set position and source range numerically, choose a destination track, adjust gain and fades, and set a loop through fields. VoiceOver and TalkBack users can complete import, selection, arrangement, playback, and export without interpreting a waveform visually.

Expose a semantic clip list synchronized with the canvas. A clip announcement includes name, track, start, duration, and selection state. Custom actions include Select, Edit, Move earlier/later, Split at playhead, Duplicate, and Delete. Transport announcements occur on state changes; do not announce every playhead tick or meter update. Restore focus to the originating action after a sheet closes and to the next logical item after a deletion.

Use a design target of at least 4.5:1 for ordinary text, and 3:1 for large text, aligned with the [WCAG contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum). Measure actual foreground/background combinations, including selected clips and disabled states. Increase-contrast settings strengthen borders and selection outlines. Reduce motion removes decorative transitions while preserving essential playhead movement.

Support text scaling to 200 percent through reflow, full-screen sheets, and alternate clip-list navigation. No task depends on haptics, color, audio feedback, a long press, or a hidden gesture. Respect safe areas, Android system gesture regions, switch controls, and external keyboards. Space, undo/redo, delete, split, duplicate, and zoom shortcuts are optional accelerators.

Prepare all strings for localization. Launch copy is English; Hebrew and Arabic require an RTL validation pass before localization is advertised. Application chrome follows locale direction, while time always increases from left to right on the waveform and timeline. Filenames retain their original Unicode text and use directional isolation where necessary.

## 10 Platform behavior

The proposed minimums are iOS 17 and Android 10, subject to the feasibility build and audience data. Build with the submission SDKs and target API required by each store at release; minimum supported OS and store target SDK are separate decisions. Test both the oldest supported release and current stable release, and availability-gate newer APIs.

| Area | iOS | Android |
| --- | --- | --- |
| Back navigation | Navigation-stack Back and system edge swipe outside editing canvases | System and predictive Back; dismiss field or sheet, leave mode, then navigate up |
| File import | Document picker with security-scoped access during copy | Storage Access Framework using content URIs |
| Phone videos | System Photos picker filtered to video | System photo picker filtered to video, with document-picker fallback |
| Incoming files | Document-type Open In at launch; Share Extension in the next release | `ACTION_SEND`, `ACTION_SEND_MULTIPLE`, and Open With |
| Outgoing audio | System activity/share interface and document export | Android Sharesheet with temporary content-URI grants and Save through document creation |
| Audio output | AVAudioEngine output with AVAudioSourceNode and AVAudioSession | Shared renderer feeding Oboe, with AudioManager focus handling |
| Background listening | Declared audio background mode and lock-screen transport when enabled | Media playback foreground service, visible media notification, and MediaSession when enabled |
| Background rendering | Continued-processing task on supported releases; recoverable foreground fallback | Media-processing foreground service on supported releases; recoverable foreground fallback |
| Lifecycle | Scene deactivation, interruption, route changes, memory pressure, and media-service reset | Activity recreation, process death, focus loss, noisy route, stream disconnection, and low memory |
| App-owned files | Application Support for originals and metadata, Caches for regenerable data | Internal app files for originals and metadata, cache directory for regenerable data |
| Large layouts | iPad resizing, split view, keyboard, and safe areas | Tablets, multi-window, foldable posture changes, insets, and keyboard |

### Files and permissions

On iOS, use the system Photos picker rather than requesting broad library access. Apple documents that its picker can supply selected media without photo-library permission. On Android, the photo picker grants access to selected items and can fall back to `ACTION_OPEN_DOCUMENT`; the Storage Access Framework allows user-selected document access without a general storage permission. [Apple Photos picker](https://developer.apple.com/documentation/photokit/selecting-photos-and-videos-in-ios), [Android photo picker](https://developer.android.com/training/data-storage/shared/photo-picker), [Android document access](https://developer.android.com/training/data-storage/shared/documents-files).

Copy selected items into app-owned storage before depending on them. Security-scoped URLs, provider file descriptors, and temporary URI grants are import handles, not permanent project identities. Release access after copying. If a provider needs to download a cloud-only item, show Waiting for provider and allow cancellation. Explain that the provider may use the network even though TapeCut does not upload the file.

Launch requests no microphone, camera, contacts, location, tracking, or broad storage permission. Android notification permission, where applicable, is explained only when enabling background listening or an applicable task notification; denial must not prevent foreground editing or exports. Do not assume notification denial removes foreground-service obligations. Native sharing uses temporary grants to the specific exported file rather than exposing the project directory. [Android secure sharing](https://developer.android.com/training/secure-file-sharing/share-file).

### Playback lifecycle

Continue playback outside the app defaults off. With it off, leaving the foreground pauses and checkpoints the transport. With it on, an already-started arrangement can continue through supported platform media mechanisms, with Play/Pause and Stop outside the app. Starting background playback is always a direct continuation of user intent. Sampler audition pauses on backgrounding even when arrangement listening is enabled.

On iOS use a playback audio session, activated when playback starts and deactivated when idle. Handle interruption notifications supported by the running OS; newer lifecycle notifications are used only behind their availability checks. On Android request audio focus before output, pause on focus loss, and abandon it when finished. Apps targeting Android 15 or higher need to be the top app or run an appropriate foreground service to request focus. [Apple audio interruptions](https://developer.apple.com/documentation/avfaudio/handling-audio-interruptions), [Android audio focus](https://developer.android.com/media/optimize/audio-focus).

After a call or other interruption, remain paused and show a resumable transport; do not automatically restart an editing audition. Disconnecting headphones pauses before sound can unexpectedly continue through the speaker. A newly connected output can continue an existing active playback after format reconfiguration succeeds. Bluetooth latency is route-dependent; it must not alter saved clip positions. When judging precise sync, offer a brief wired-output suggestion in Help. [Apple route changes](https://developer.apple.com/documentation/avfaudio/responding-to-audio-route-changes).

The platform audio adapter rebuilds output state after route or sample-rate changes and restores the logical playhead. Process restoration never auto-plays. The mixer must not rely on a React screen remaining mounted, an Activity staying alive, or a JavaScript timer continuing in the background.

### Export lifecycle

Foreground export and recovery are mandatory across the minimum supported OS range. Automatic background completion is capability-dependent. On iOS 26 and later, evaluate `BGContinuedProcessingTask` for exports initiated in the foreground. It exposes system progress and cancellation and can still be terminated. Earlier supported iOS releases get a foreground completion path and a bounded opportunity to checkpoint when backgrounded. Do not use silent audio to keep an export alive. [Apple continued-processing tasks](https://developer.apple.com/documentation/backgroundtasks/bgcontinuedprocessingtask).

On Android 15 and later, use a declared `mediaProcessing` foreground service for an eligible user-started background export, handle timeout, and stop the service on completion or failure. Android documents a shared normal allowance of six hours per 24 hours for this service type; it is not an unlimited execution entitlement. The baseline on earlier Android releases remains foreground export with recovery until an appropriate background path is verified. [Android media-processing services](https://developer.android.com/about/versions/15/changes/foreground-service-types).

If continuation is unavailable, tell the person Keep TapeCut open to finish. If the OS stops the task, restore it as Export interrupted with Resume or Restart. Section 14 defines which formats can resume. A screen lock never becomes a promise that all exports continue on every supported device.

## 11 Architecture and decisions

### Client framework decision

| Approach | Benefits | Costs and conclusion |
| --- | --- | --- |
| React Native plus shared native renderer | Reuses TypeScript concepts and product logic; one touch interface and one audio behavior across platforms | Native integration and audio expertise remain necessary; recommended after feasibility gate |
| Independent SwiftUI and Compose apps | Direct platform tooling and conventions | Duplicates editor UI and much application behavior; viable fallback if shared UI cannot meet requirements |
| React Native with independent platform mixers | Shared interface; familiar platform audio graphs | Two scheduling/export implementations can diverge; consider only with strong parity fixtures |
| WebView wrapper | Fastest initial reuse of the current UI | Retains browser audio, storage, and desktop interaction constraints; does not meet the proposed mobile architecture |
| Flutter plus native audio | Viable custom rendering and cross-platform interface | Introduces another language and UI ecosystem without the same reuse advantage for this repository |

React Native provides APIs to connect its application code to Swift, Kotlin, and C++ modules. Use the current native-module architecture, rather than designing around deprecated legacy modules. Native timing and memory ownership remain explicit. [React Native native platform integration](https://reactnative.dev/docs/native-platform).

Maintain inspectable iOS and Android native projects because the renderer, lifecycle services, file handling, and future extension are substantial. Expo tooling may provide development builds and selected modules, but Expo Go is not the execution environment for this custom engine. Choose and pin the compatible React Native, native-module, navigation, gesture, and drawing versions during the feasibility milestone. [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/).

### Components and ownership

```mermaid
flowchart TB
  UI[React Native interface] --> CMD[Commands and project model]
  CMD --> DB[SQLite projects]
  CMD --> PLAN[Frame-based render plan]
  PLAN --> CORE[Shared C++ renderer]
  IO[Native media import] --> CACHE[Assets and PCM cache]
  CACHE --> CORE
  CACHE --> DRAW[Waveform tiles]
  CORE --> OUT[Platform audio output]
  CORE --> OFF[Offline export]
  CORE --> EVENTS[Transport and meters]
```

The TypeScript domain layer owns valid project state, edit commands, history, and user-visible settings. The native repository owns durable writes and asset references. The plan compiler turns a valid project revision into immutable, frame-based events. The C++ core owns the audio clock, mixing, gain envelopes, loops, and offline output. Platform adapters own OS audio output, focus, codecs, pickers, sharing, and task lifecycle.

Use a native accelerated canvas component for waveforms and ruler tiles, with a benchmarked shared drawing library as the first candidate. Accessible controls and the semantic clip list stay in React Native. The feasibility milestone selects the drawing dependency or a thin platform drawing fallback based on measured performance, supported versions, and native binary compatibility.

### Proposed repository boundaries

Keep the existing Next.js application in place during the prototype. Add `mobile/` for the React Native application and checked-in native projects. Extract reusable code incrementally into `packages/editor-core/`, `packages/project-format/`, and `packages/audio-fixtures/`; put the shared renderer and its bindings in `packages/native-audio/`. Promote to a workspace layout only after its effect on the existing web build and deployment is checked.

Do not import browser modules into the shared core. `AudioBuffer`, `Blob`, `window`, DOM types, IndexedDB, and native file handles belong in adapters. Shared source metadata contains IDs, formats, durations, and capabilities. Each runtime keeps its own media handle registry. Existing scheduling tests become behavioral fixtures before their implementation changes.

### Native interface contract

The interface exchanges asset handles, immutable plans, commands, and small state events. It does not pass full PCM buffers through JavaScript.

```typescript
// Contract sketch for the proposed native module, not current application code.
interface NativeAudio {
  prepareAsset(assetId: string, requestId: string): Promise<AssetCapabilities>;
  installPlan(plan: RenderPlan, revision: number): Promise<PlanReceipt>;
  play(fromFrame: number, expectedRevision: number): Promise<void>;
  pause(): Promise<TransportState>;
  seek(frame: number): Promise<void>;
  audition(request: AuditionRequest): Promise<void>;
  stopAudition(): Promise<void>;
  startExport(spec: ExportSpec, jobId: string): Promise<void>;
  cancelJob(jobId: string): Promise<void>;
  subscribe(listener: (event: EngineEvent) => void): () => void;
}
```

Commands carry request IDs and project revisions. A duplicate request is idempotent. A stale plan acknowledgment cannot replace a newer revision. Playback requires an acknowledged plan and prepared audio range. Events include revision, transport state, playhead frame with monotonic timestamp, route state, meters, and recoverable errors. Progress and meters are throttled; PCM never enters application state or undo history.

Domain validation happens before a command commits. Persist a completed edit transaction, then publish the new project state and enqueue its plan. If audio preparation or plan installation fails, keep the valid saved edit, pause, and offer resynchronization; do not roll back user work because an output device disappeared. Provisional gesture changes are separate from committed revisions and can be discarded safely.

## 12 Audio engine

### Time and signal model

Use a fixed 48 kHz project clock and 32-bit floating-point processing. Keep mono assets mono in the cache and route them equally to stereo left and right at mix time. Preserve stereo channels without normalization or loudness changes during import. Resample differing source rates with a tested band-limited converter outside the real-time thread. Device output can have another rate; the output adapter handles conversion without changing project time.

Project frame positions use signed 64-bit native integers. Serialized values remain nonnegative safe integers within the supported duration envelope, so TypeScript can represent them exactly. Convert between seconds and frames only at defined UI and web-adapter boundaries, with explicit rounding. A plan identifies its rate and format version.

The renderer sums active clips, applies each clip's gain and fade envelope, applies track audibility and volume, and applies master volume. Preserve the existing equal-power fade shape and four-millisecond boundary ramp rules, including continuity across adjacent split pieces. Make these rules shared fixtures. Playback and export use the same renderer and envelope evaluation; export may add the explicitly selected final normalization or overload attenuation.

Support playback changes without abrupt discontinuities. Fade parameter updates over approximately five milliseconds and transition a moved or trimmed sounding clip through a short crossfade. Edits become audible at a defined upcoming audio-block boundary. Dropping a clip does not reset the overall transport. Replacing the entire project stops playback first.

### Output adapters

On iOS, connect a C++-backed render block through `AVAudioSourceNode` to AVAudioEngine output. Apple provides the source-node render block as a way to supply audio data. On Android, Oboe provides the native high-performance output API and device-specific workarounds. These are output adapters for the shared mixer; they are not separate mix implementations. [Apple AVAudioSourceNode](https://developer.apple.com/documentation/avfaudio/avaudiosourcenode), [Android Oboe](https://developer.android.com/games/sdk/oboe).

Request a low-latency configuration and negotiate supported device settings. Do not assume a universal hardware buffer size. Rebuild after disconnected streams or media-service reset and leave the project paused if the output cannot recover. No microphone or recording graph is created at launch.

### Threads and real-time rules

The audio callback performs no disk reads, network work, dynamic allocation, mutex waiting, JavaScript calls, or logging. It consumes immutable plans and preallocated PCM pages through bounded queues. A native control thread handles command application and plan retirement. Dedicated workers handle source decoding, disk prefetch, peaks, and export.

Use reference-counted plan ownership with deferred reclamation outside the callback. Active read pages are pinned; cache eviction never frees a page the callback might use. Missing prefetch data triggers a controlled pause and Preparing audio state at a block boundary. Never continue a nominally playing arrangement while silently omitting one of its sources. Record an underrun counter without formatting logs in the callback.

Priority order is playback prefetch, active audition, visible waveforms, then background analysis and export. Export cannot starve interactive playback; reduce export concurrency or pause it when playback needs the resources. Memory-pressure handling first drops offscreen drawing caches and unpinned decoded pages, then reduces background work. It does not discard source files or project metadata.

### Waveforms and playhead

Generate a multiresolution min/max peak pyramid incrementally, with explicit source-frame coverage, version, and checksum. Request only the level and visible tiles needed for the current zoom. Show a neutral unfinished region where detailed peaks are unavailable; missing waveform detail is not presented as silence.

Drive playhead drawing by the native playhead frame plus a monotonic timestamp, interpolated on the UI animation clock. Reconcile periodically and after seek or route changes. Do not publish a React state update for every audio sample or every drawing frame. Meter events are capped at about 20 updates per second; offscreen meters stop drawing while audio continues.

## 13 Import pipeline and supported media

### Durable import sequence

1. Receive a user-selected native URL or URI and create a cancellable import job.
2. Inspect available metadata and disk capacity, then stream to a staging file while hashing. Do not load the file into a JavaScript array buffer.
3. Validate the copied file, choose its audio stream, and atomically promote it to immutable asset storage. Register the asset and project reference transactionally.
4. Decode enough audio for the first useful preview range, convert to the project rate, and generate coarse peaks.
5. Mark prepared ranges available, then generate additional peaks and cache pages at lower priority. Seeking requests priority preparation around the new position.
6. On cancellation or failure, remove uncommitted staging data. Retain an already-committed original with a clear preparation error so retry does not require copying again.

For video with multiple audio streams, show their language or stream labels and default to the first supported stream. Store the chosen stream ID. Ignore video frames; launch exports are audio only. Account for encoder delay, edit lists, source timestamp origins, and resampler delay when constructing frame ranges. Test these with impulses at known positions, especially for AAC and variable-rate inputs.

The Apple adapter uses AVFoundation asset reading, and the Android adapter uses media extraction and codec APIs or a verified alternative for a specific format. Codec and container are separate capabilities; a `.mov` extension does not guarantee a decodable audio stream. [Apple asset reader](https://developer.apple.com/documentation/avfoundation/avassetreader), [Android supported media formats](https://developer.android.com/media/platform/supported-formats).

### Launch capability matrix

| Input | iOS launch commitment | Android launch commitment |
| --- | --- | --- |
| WAV mono/stereo PCM 16-bit, 44.1 or 48 kHz | Required | Required |
| WAV PCM 24-bit and float | Fixture gate before advertising | Fixture gate; use a small validated WAV reader if the platform path lacks support |
| MP3 CBR and VBR | Required tested corpus | Required tested corpus |
| AAC-LC in M4A | Required tested corpus | Required tested corpus |
| MP4 or MOV video containing AAC-LC | Required for tested phone exports | Required for tested phone exports |
| FLAC, AIFF, OGG, Opus, WebM, MKV, unusual MOV audio | Probe and explain capability; no broad launch promise | Probe and explain capability; no broad launch promise |
| Multichannel audio | Explain unsupported channel layout | Explain unsupported channel layout |
| No audio stream, corrupt file, or DRM-protected media | Actionable failure without project damage | Actionable failure without project damage |

The supported-format list in the app is generated from the actual tested capability set, not copied from the browser's filename allowlist. A valid but unsupported item can remain outside the project with guidance to choose another source. Do not attempt DRM circumvention. Downmixing and uncommon codecs can be added after their audio behavior is specified and tested.

### Bounded memory and disk caches

At 48 kHz, two channels, and four bytes per sample, one hour of decoded audio is 1,382,400,000 bytes, about 1.38 GB or 1.29 GiB. Keeping that in memory is unsuitable for this mobile design. Moving the whole allocation to disk alone also creates storage pressure.

Store the imported original once and use an evictable, paged PCM cache. Begin with two-second pages, about 768 kB per stereo page, and a 48 MiB maximum for pinned and resident PCM pages in the standard tier. Add native bounded read-ahead buffers and an index from project frames to decoder positions. MP3 seeking may require decoding from an earlier frame and discarding preroll; exact clip boundaries are based on decoded frame positions, not compressed-byte estimates.

Start with a 512 MiB soft disk-cache budget, adjustable down to 256 MiB on low-storage devices. Cache only useful ranges, retain a small lookahead window for active voices, and evict least-recently-used unpinned pages. Indexing and peak analysis can scan a long source sequentially without retaining all PCM. A second decode after eviction trades CPU for bounded storage; measure that tradeoff in the feasibility milestone.

Originals, committed metadata, and project backups are never cleared by Clear cache. Estimate staging copy, expected preview cache, export space, and a safety reserve before expensive work. Unknown provider sizes require counting bytes during copy and stopping cleanly before storage is exhausted. Offer a storage screen when capacity is insufficient; never delete source assets automatically to make an export fit.

## 14 Export specification

### Output and gain

Every export captures an immutable project revision, included assets, frame range, channel mapping, format, and settings. An edit made during rendering belongs to a later revision. The export's audible scheduling, fades, and gains match playback before final export-level scaling and lossy encoding.

Render stereo 48 kHz blocks through the shared mixer. WAV uses PCM 16-bit with tested dither and a correct header. MP3 uses a maintained native encoder that supports the specified bitrates; a LAME-based integration is a candidate subject to licensing and binary review. Preserve encoder delay/padding metadata when supported and compare decoded exports after alignment. Do not rely on a system MP3 encoder being present on every device.

Normalization is enabled initially and targets minus 1 dBFS sample peak for WAV and minus 1.5 dBFS sample peak before MP3 encoding. With normalization off, attenuate only as necessary to fit those ceilings. A silent mix stays silent. The summary reports applied gain so lowering an overloaded mix is visible. These are sample-peak targets, not LUFS or true-peak loudness guarantees; MP3 can create new peaks during decoding. Do not advertise that all encoded output can never clip.

Use a first pass to measure the mix peak and a second pass to render and encode with the chosen scale. Both passes stream bounded blocks; do not hold a complete mix in RAM. Size estimates are duration times bitrate for MP3 and duration times channels times bytes per sample times rate, plus header, for WAV. Display an approximation for formats with metadata overhead.

### Job persistence and recovery

```mermaid
stateDiagram-v2
  [*] --> Preparing
  Preparing --> Measuring
  Measuring --> Rendering
  Rendering --> Finalizing
  Finalizing --> Ready
  Preparing --> Cancelled
  Measuring --> Cancelled
  Rendering --> Cancelled
  Finalizing --> Failed
  Measuring --> Interrupted
  Rendering --> Interrupted
  Interrupted --> Measuring: Restart required pass
  Interrupted --> Rendering: Resume validated WAV block
  Ready --> Sharing
  Sharing --> Ready: Share sheet dismissed
  Sharing --> Saved: Destination confirms write
```

Journal job ID, revision, renderer version, asset hashes, options, phase, completed durable block, peak accumulator, and temporary paths. Flush output and job checkpoints at practical native block boundaries, with a target interval of roughly two seconds. Pin required assets until the job finishes or is cancelled.

A measuring pass can resume from its last durable block when renderer and inputs are unchanged. A WAV render can resume from a durable PCM boundary and repair its header before finalization. MP3 encoding restarts its encoding pass after process termination unless the selected encoder provides a validated serialization mechanism; appending a fresh independent MP3 stream is not the recovery strategy. Reuse the completed peak pass when its inputs match. The UI says Restart export when that is what will happen.

Use a `.partial` output until encoding, header/metadata validation, and final rename complete. A destination write failure does not destroy a valid internal export. Files shared through temporary URIs remain readable for a documented retention period; keep the latest completed export per project for at least seven days unless explicitly deleted, and show its storage usage. Cleanup must not revoke an active share operation.

Pause background encoding under serious thermal pressure and offer continuation later. Cancellation is cooperative at a block boundary, stops workers, closes files, unpins assets, and removes partial output. It never changes the project snapshot. The job list can contain pending items, but only one export runs at a time at launch.

## 15 Project data and persistence

### Local storage model

Use a single native SQLite repository with transactions and write-ahead logging for project metadata, asset references, and job state. Configure durability so Saved means the completed edit transaction has reached durable storage; choose and verify the relevant synchronous settings rather than treating a React state update as a save. Originals live in immutable app-owned files addressed by content hash. Store relative paths and IDs in the database, never provider URLs as the only source reference.

The repository owns tables for projects, tracks, clips, sources, immutable assets, project-asset references, export jobs, completed exports, view state, and trash. An ordered project revision increases on every committed edit. A native serial writer applies transactions even when the React screen navigates away. Gestures keep provisional state in memory and persist their final command at completion; UI says Saving until the commit receipt arrives.

File promotion and database commit are not one filesystem transaction. Write and verify a staging file, sync it, rename it into asset storage, then commit its references. A startup reconciler removes stale unreferenced staging files and discovers promoted but unregistered assets after a crash. Garbage collection uses committed reference counts plus active job and undo-session pins, with a quarantine period before physical deletion.

Store viewport state separately with debouncing. It is safe to lose the last few pixels of scroll after a crash; it is not acceptable to lose a confirmed completed edit. If a write fails, keep the unsaved state visible, stop presenting Saved, and offer Retry and Export project. Do not overwrite a good saved version with a broken recovery state.

### Portable project contract

A `.tapecut` file is a ZIP container with a manifest, immutable original media, and optional coarse preview data. Native iOS and Android use the same format. High-resolution peaks, PCM pages, device paths, accounts, analytics IDs, and undo history are excluded. Bundles contain the full referenced original media, including imported video, so the export summary explains size and content before sharing.

```json
{
  "format": "tapecut-project",
  "formatVersion": 1,
  "rendererVersion": 1,
  "project": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "name": "Street sounds",
    "sampleRate": 48000,
    "revision": 12,
    "masterGain": 1,
    "tracks": [
      { "id": "track-1", "name": "Voice", "gain": 1, "muted": false,
        "solo": false, "color": "violet" }
    ],
    "sources": [
      { "id": "source-1", "assetId": "asset-1", "name": "Street video",
        "streamIndex": 0, "channels": 2, "durationFrames": 1440000 }
    ],
    "clips": [
      { "id": "clip-1", "sourceId": "source-1", "trackId": "track-1",
        "name": "Door closing", "startFrames": 0, "offsetFrames": 153600,
        "durationFrames": 156000, "gain": 1, "fadeInFrames": 0,
        "fadeOutFrames": 4800 }
    ],
    "loop": null
  },
  "assets": [
    { "id": "asset-1", "path": "media/asset-1.mp4",
      "sha256": "<64 hexadecimal characters>", "bytes": 4000000,
      "mimeType": "video/mp4" }
  ]
}
```

The example uses shortened track/source IDs and a placeholder digest for readability; production uses full collision-resistant IDs and a validated digest. `durationFrames`, clip positions, offsets, and fades are all on the 48 kHz project clock. The manifest stores source codec metadata and original sample rate in the complete implementation schema so the importer can validate conversion and stream selection.

Open a bundle into a new project ID, validate before committing, and preserve an existing project with the same original ID unless the user explicitly replaces it. Validate schema, numeric bounds, finite gain values, referential integrity, source extents, checksums, and supported renderer capabilities. Reject absolute paths, path traversal, symlinks, duplicate entries, excessive nesting, and decompression bombs. Apply explicit compressed/uncompressed size and file-count limits before extraction; propose 4 GiB and 256 entries, with ZIP64 support verified if those bounds are retained.

Version migrations are explicit, transactional, and tested with older fixtures. Keep the pre-migration data until the new version opens successfully. A newer unsupported schema opens an explanatory screen and preserves the original bundle; it is never silently downgraded.

### Recovery and backup

Maintain the current committed project plus a rolling previous-good manifest snapshot; physical media is immutable and shared. On startup, validate the latest metadata, fall back only after detecting corruption, and identify the recovered revision. Missing media can be relinked through a picker; require matching content hash or explicit confirmation that audible content may change. A missing source prevents a normal export rather than silently yielding silence.

App-owned projects survive ordinary relaunch and upgrades, but uninstall removes them. Exclude originals, project databases, preview caches, and exports from automatic OS cloud backup by default to keep the local-processing promise clear. Also configure Android backup/device-transfer rules explicitly; do not assume OS defaults. The portable bundle is the launch backup and transfer mechanism. User-selected Files providers may themselves sync to a cloud service, which the save interface makes visible.

On iOS choose file-protection classes deliberately: metadata and media needed for user-enabled locked-screen playback must remain accessible after the first unlock. Explain this tradeoff in the implementation security review. Do not enable locked-screen playback while storing the required files with a protection class that makes them inaccessible at lock. Android uses app-private storage and OS file encryption; credentials, if introduced, belong in platform secure storage.

### Desktop relationship

Existing browser IndexedDB projects are not automatically visible on a phone. No current cloud project service exists. A later web adapter must export/import the same bundle, convert seconds to project frames with defined rounding, and verify native/web render fixtures. Until that adapter ships, the product must not advertise seamless desktop handoff or automatic sync. Native-to-native project bundles are the launch interoperability commitment.

## 16 Incoming shares and later online features

### Android incoming media

Handle an incoming media intent in a native import coordinator, including when the app is already open. Preserve the current project and gesture state before presenting a destination choice. Receive one or multiple readable content URIs, validate MIME claims against actual bytes, copy through bounded native streams, and acknowledge success only after durable ownership is established. De-duplicate intent deliveries with an import request ID so Activity recreation does not create repeated sources.

If the origin revokes a grant before copying finishes, explain that the file must be shared again. If the app is killed during a provider copy that cannot be resumed, keep a failed job with Retry instructions rather than a corrupt ready source. A plain text share containing a link is not treated as an audio file.

### iOS Open In and Share Extension

At launch register document types for supported audio, video, and `.tapecut` bundles and copy opened documents into an import inbox. Avoid editing provider-owned files in place. Route warm and cold launches through the same coordinator.

In the next release, add a minimal Share Extension using an App Group inbox. The extension copies selected file representations into staging storage and writes a durable handoff manifest; the main app promotes them through the ordinary import pipeline. It does not embed the editor, decode a whole video, or run the audio engine. Extensions have their own resource limits, so large inputs need cancellation, storage checks, and a clear Open TapeCut next step using only supported system mechanisms. Do not assume an extension can keep running or force-launch its container app.

### Link import and accounts

The current web downloader accepts links from YouTube, SoundCloud, X, and Facebook. Exclude that downloader from the native launch build, its incoming-link route, and store marketing. Apple guideline 5.2.3 requires authorization from third-party sources for covered media downloading/conversion, and Google Play prohibits apps that encourage infringement. A user's ownership claim alone is not a substitute for a platform authorization decision. [Apple review guidelines](https://developer.apple.com/app-store/review/guidelines/), [Google Play intellectual-property policy](https://support.google.com/googleplay/android-developer/answer/9888072?hl=en).

An authorized future integration needs a provider-specific product decision covering allowed actions, authentication, limits, retention, cancellation, and evidence of permission. The native client calls a versioned TapeCut API; it never contains `SAVER_API_KEY` or calls the owner's downloader with an embedded secret. Existing cookie-authenticated web routes are not automatically a native API. Design and test bearer-token validation, per-user job ownership, access to streamed files, rate limits, and token revocation before enabling native access.

Core local editing remains usable if an optional account service is unavailable or the person signs out. Authentication uses system-supported authorization flows, with credentials in Keychain or Android secure storage. Accounts, account deletion, cloud data lifecycle, and purchases require their own extension to this specification before release. No cloud sync is implied by optional sign-in.

## 17 Privacy and security

### Data boundary

Local import, waveform analysis, playback, editing, render, and autosave run on the device. There is no mandatory analytics, account, or content-upload endpoint. The app may use the network only for an explicitly selected provider or future online feature, optional diagnostics, or store/OS infrastructure. Distinguish these flows in privacy copy; avoid claiming the entire phone never communicates with a provider.

Optional diagnostics may contain app/renderer versions, coarse device tier, OS version, codec category, stage duration, memory high-water mark, underrun count, and error code. They exclude media bytes, waveforms, filenames, source URLs, project names, full project manifests, free-form file paths, and persistent advertising identifiers. Scrub exception strings and breadcrumbs before transmission. Disable automatic session replay, screenshots, audio attachments, and memory capture by diagnostics SDKs.

Diagnostic sharing defaults off and is separate from functional storage. A support action previews a sanitized report and uses the system share interface. Local diagnostic logs are bounded and can be cleared. Set and disclose a short server retention policy before enabling a collection backend; propose 30 days for raw diagnostic events and no content storage.

App Store privacy answers must include the behavior of integrated third-party SDKs. Google's Data safety answers follow its own collection and sharing definitions; do not infer one store's answers from the other's labels. Audit each dependency and the actual build before submission. [Apple app privacy details](https://developer.apple.com/app-store/app-privacy-details/), [Google Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en).

### Local security

Treat imported media and project archives as untrusted input. Validate lengths, allocation sizes, channel counts, frame arithmetic, decoder output, and archive paths. Use maintained codecs and bounded workers. Fuzz manifest parsing, WAV headers, peak-cache readers, and the native command boundary. Detect invalid floating-point samples and sanitize them before they reach output or meters.

Share only an explicitly exported audio file or bundle. A bundle contains original media as well as edits, and the export screen says so. Temporary grants reveal only the selected file. Do not put tokens, sensitive paths, or local project names in notification text visible on a locked device; use TapeCut playback or Export in progress unless the person opts into names.

Review licenses for native codecs, resampling, drawing, fonts, and demo assets before shipping. Keep a software bill of materials and acknowledgments. The application must retain a path to replace a decoder or encoder without changing the project model.

## 18 Failures and recovery copy

Errors stay with the affected operation. They should explain what remains safe and offer a useful next step. A transient toast is insufficient when an import, save, or export still requires action.

| Condition | Required behavior | Suggested message and action |
| --- | --- | --- |
| No audio stream | Leave project unchanged; stop import | This video has no audio track. Choose another file. |
| Unsupported codec | Explain capability and retain other successful imports | TapeCut cannot read this audio format on this device. Choose another file or convert it first. |
| Cloud provider unavailable | Keep a retryable import row | This file is not available from its provider yet. Retry or choose a downloaded copy. |
| Insufficient space | Stop before promotion or output corruption | There is not enough space to finish. Open Storage or cancel. |
| Save failed | Keep unsaved in-memory edits and good saved revision | Your latest changes are not saved. Retry or export a project backup. |
| Missing/corrupt owned asset | Preserve arrangement; identify affected clips | Audio for this source is unavailable. Locate the original or restore a project backup. |
| Playback cache unavailable | Pause all voices at a controlled boundary | Preparing audio. Playback will be ready shortly. |
| Focus loss or call | Pause, preserve playhead | Playback paused. Tap Play when you are ready. |
| Headphones disconnected | Pause before speaker output | Headphones disconnected. Playback paused. |
| Export interrupted | Preserve snapshot and offer correct recovery | Export interrupted. Resume rendering, or restart encoding when required. |
| Share dismissed | Keep completed file available | Export ready. Share or save whenever you are ready. |
| Destination write fails | Keep valid internal export | Could not save to this location. Choose another location. |
| Project exceeds limits | Preserve data; explain the exceeded dimension | This project exceeds this version's editing limit. Export the project or open it in a compatible version. |
| Future online service fails | Keep local app usable | This online import is unavailable. Local files and existing projects still work. |

Confirm only actions with material loss, such as permanently emptying trash, replacing a project, or removing a used source and its clips. Normal editing is protected through undo. During a provisional gesture, external navigation cancels that provisional edit before moving on.

## 19 Performance and observability

The following budgets are proposed acceptance targets on release builds and physical devices. They are measured on the specified project fixtures, separately for the minimum tier and a representative current device. Simulator timing is not sufficient evidence.

| Measure | Proposed budget |
| --- | --- |
| Cold launch to usable Projects | p95 below 2 seconds with 50 local projects |
| Open standard project to visible arrangement | p95 below 1 second; audio readiness can follow visibly |
| Response to tap or selection | p95 below 100 ms |
| Play to audible output with prepared source | p95 below 100 ms on a tested wired/built-in route; report route latency separately |
| Seek to prepared range | p95 below 150 ms |
| Seek to uncached range in launch corpus | p95 below 1 second or a visible preparation state |
| Pan and pinch | Fewer than 5 percent missed 60 Hz frame deadlines during the defined interaction trace |
| Audio stability | Zero underruns in a 15-minute standard-project playback run; stress fixtures report and resolve any reproducible underrun |
| PCM resident pages | At or below the configured 48 MiB cap, including pinned pages |
| Process memory | Standard-project peak below 300 MiB; stress peak below 450 MiB on the minimum supported device tier |
| Long source scaling | Importing/scanning a one-hour source adds no duration-proportional resident PCM allocation; additional high-water memory versus the short fixture below 32 MiB |
| Edit durability | Completed edit is marked Saved within 500 ms p95 on healthy local storage |
| Export speed | Standard 60-second project renders and encodes faster than real time on the minimum tier; benchmark formats independently |
| Cancellation | Visible acknowledgement within 100 ms; workers stop and release temporary resources within 2 seconds under ordinary I/O |
| Heat and energy | No serious thermal state during the standard 15-minute playback run at ordinary room conditions; record energy and battery use for regression comparison |

These budgets are pass/fail hypotheses for feasibility. If a minimum-tier device cannot meet them, reduce concurrency or revise the supported envelope before expanding feature scope. Hardware and Bluetooth output latency are measured, not hidden behind a universal timing claim.

Native instrumentation captures command-to-audio latency, output buffer configuration, render callback duration, decoder throughput, cache hit rate, import stages, export stage throughput, storage failures, process memory, and UI frame timing. Persist only bounded, sanitized local counters by default. A native engine health screen in internal builds shows these measures without introducing developer controls into the public editing flow.

## 20 Verification and release criteria

### Audio correctness

Build a generated fixture corpus with impulses, ramps, tones, silence, clipped input, mono/stereo sources, differing sample rates, and known codec delay. Verify trim offsets, split continuity, loop seams, adjacent source joins, fade boundaries, gain smoothing, mute/solo precedence, track/master gain, normalization, and cancellation. Include clips crossing an export range boundary and clips whose source cache pages are evicted while stopped.

For identical canonical PCM inputs, both native platforms must produce the same frame count and mix output within a maximum absolute difference of `1e-6` before dither and lossy encoding on the approved fixtures. Align decoded MP3 output for encoder delay and assess it with appropriate lossy tolerances and listening checks; do not require byte-identical MP3 files from different encoder builds. Differences introduced by native source decoders are measured separately from mixer parity.

Port the existing schedule, WAV, and peak fixtures before changing their web implementations. Add property tests for source-range bounds, finite gains, split/duplicate invariants, frame conversion, and schema migrations. Use native sanitizers and race checks for audio-plan lifetime, cache ownership, and command queues. Never run a sanitizer-instrumented timing result as a release performance benchmark.

### User flows and data safety

- Complete the first-use task in portrait on iOS and Android, including exporting without an account or connection.
- Import required formats from local Files, cloud-provider Files, Photos, Android shares, and iOS Open In, including duplicate delivery and cancellation.
- Verify each edit, its undo/redo behavior, and the resulting exported audio rather than only checking a visual clip position.
- Kill the process after a confirmed save and during each import/export phase; reopen with the correct project and operation state.
- Inject disk-full, permission-loss, corrupted-cache, missing-asset, duplicate-ID, and malformed-bundle conditions.
- Export a project on iOS, import on Android, export it again, and compare manifest semantics and audible output; repeat in the other direction.
- Save audio to a provider, cancel a share, return from a destination app, and confirm the completed export remains usable.
- Rotate, resize, split-screen, fold/unfold, change font size, and recreate the Android Activity during editing and playback.

### Device and lifecycle matrix

Use at least a small-screen supported iPhone, an older lower-memory supported iPhone, a current iPhone, and an iPad. On Android include a 4 GB RAM midrange device, a current Pixel-class device, a major-vendor device with different power management, and a tablet or foldable. The oldest supported OS and current stable OS must both be covered. Select actual models during feasibility and record release-build results by model and OS.

Test speaker, wired or USB audio, and Bluetooth output; incoming call, alarm/assistant interruption, headphone removal, focus handoff, screen lock, media-service restart, low power, low storage, background task denial/expiry, and user cancellation from system progress UI. Include Android devices or images with 16 KiB memory pages because the app includes native libraries. Verify every packaged native dependency, not just TapeCut's own library. [Android native page-size compatibility](https://developer.android.com/guide/practices/page-sizes).

### Accessibility and usability

Run the entire standard task using VoiceOver and TalkBack. Verify 200 percent text, increased contrast, reduced motion, switch/keyboard navigation, screen-reader focus recovery, and the semantic clip list. Test one-handed navigation and two-handed precision on the smallest supported screen. Observe trim-versus-pan mistakes and time spent finding commands; use those results to tune thresholds and placement before polishing animation.

### Launch gates

Both stores' release candidates must have no open issue that can lose a confirmed edit, corrupt a valid project, expose unselected local files, omit audible clips silently, or crash a required import/export flow. Meet the core usability task, audio fixtures, supported-format matrix, recovery matrix, accessibility tasks, and standard-project performance budgets on the minimum tier. Document any revised target in the design and product scope before calling it accepted.

Store metadata must describe the actual native feature set. Complete privacy declarations, native library compatibility, license acknowledgments, rights for demo/store media, signing, store-required target SDK checks, and review notes for background media behavior. Keep third-party downloading out of the launch binary. External submission, pricing, and production publication remain separate release actions.

## 21 Delivery plan and responsibilities

### Milestones

| Milestone | Deliverables | Exit criterion |
| --- | --- | --- |
| A Feasibility | Installable iOS and Android builds; native two-track mixer; long-source decode/cache; waveform and trim prototype; WAV and candidate MP3 export | Real devices meet the critical memory, timing, touch, and format gates; framework and audio approach confirmed |
| B Foundation | Versioned domain model; native repository; assets; schema and bundle validation; Projects; command/history framework | Edits and assets recover correctly after forced termination; native project exchange works |
| C Editing | Sampler, Arrange, Mix, gestures, precision sheets, meters, undo, accessibility tree | Standard creation task works end to end on both platforms |
| D Platform integration | Pickers, incoming media, sharing, background listening, export recovery, storage management | Device lifecycle and provider matrix passes on both platforms |
| E Beta and hardening | Required codec corpus, performance tuning, accessibility/usability sessions, security and license review | Launch gates pass; beta issues resolved by severity |
| F Release preparation | Store assets and descriptions, privacy declarations, signed candidates, support and recovery documentation | Release candidates approved internally and ready for store submission |

The first deliverable is a vertical slice on both platforms: import a phone video, select a sound, place it against a second source, export it, kill the app, and reopen the saved project. Include a one-hour source in feasibility so a polished short-file demo cannot hide the memory problem. If this slice fails, resolve the architecture before building the remaining screens.

### Staffing and planning allowance

Plan for one audio/native engineer, two mobile engineers with iOS and Android ownership, a product designer, and QA support. Product and design own command discoverability and task validation; the audio engineer owns rendering and codec correctness; platform engineers own lifecycle, storage providers, and native integration; QA owns the physical-device evidence matrix. One engineer may cover multiple roles, but the work and review responsibility still exist.

A provisional planning allowance is 16 to 24 calendar weeks for that staffed team, with design and QA participation throughout. This is an early scope estimate, not a delivery commitment. Re-estimate after milestone A using measured engine/dependency risks and the agreed launch format set. A smaller team or a new audio-engine learning curve extends the schedule. Store review and any authorized online-provider negotiations are separate dependencies.

### Controlled rollout

Use internal signed builds first, then TestFlight and Google Play testing tracks. Exercise both platforms with the same project fixtures and task scripts. Start public distribution with a small supported-device cohort and expand after reviewing crash, recovery, import, and export failures. Keep prior native builds and schema compatibility in the release plan; do not remotely roll back application code across an incompatible database migration.

Use opt-in diagnostics and store-provided aggregate stability data to assess releases. Do not make safety of saved work depend on enabling telemetry. A serious recovery or media-access defect stops rollout and takes priority over new features.

## 22 Risks and decision register

| Decision or risk | Current direction | Evidence needed or owner |
| --- | --- | --- |
| Shared C++ renderer cost | Prefer one mixer for both platforms and export | Audio engineer demonstrates milestone A and estimates maintenance |
| React Native canvas and gesture performance | Keep audio independent; select a benchmarked native drawing path | Mobile engineers demonstrate smallest-screen interaction trace |
| Long compressed-source seeking | Indexed native decode with preroll and bounded caches | One-hour MP3/AAC seek and memory results on minimum devices |
| MP3 encoder packaging and license | Required format; candidate encoder reviewed before beta | Audio and release owners approve quality, license, and supported binaries |
| Minimum OS and device tier | Proposed iOS 17, Android 10, Android 4 GB RAM tier | Product validates reach; engineering confirms dependency support |
| Eight-track and duration limits | Proposed launch envelope in Section 3 | Stress performance and usability results; revise before beta if needed |
| Background export | Best effort with mandatory recovery; foreground baseline | Platform lifecycle tests including denied/expired tasks |
| iOS incoming sharing | Open In at launch; small Share Extension next | Product confirms priority after core import usability testing |
| Offline/local project storage | No mandatory account; explicit bundle backup | Recovery and storage tests; product approves backup copy |
| Desktop exchange | Native bundles first; web adapter next | Native/web format and render-fixture parity before marketing handoff |
| Current third-party link downloader | Excluded from launch | Provider authorization and store-policy review for any later integration |
| Monetization | No billing assumptions in the launch architecture | Separate pricing, entitlement, and purchase decision before adding billing |
| Demo music and store imagery | Ship only assets with confirmed redistribution rights | Product/release owner records rights or commissions original assets |
| Automatic OS backup | Excluded by default; portable bundle is backup | Platform owners verify actual backup and device-transfer behavior |

The design is ready to guide the two-platform feasibility milestone. The decisions above remain explicit planning checkpoints; they do not block building the prototype with the documented defaults. Changes to release scope, data portability, processing privacy, or audio semantics should update this document and its fixtures together.
