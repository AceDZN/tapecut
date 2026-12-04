# Tapecut — Design Brief

Dec 4, 2026 · @Ace DZN

Tapecut is a browser audio editor for cutting samples out of audio and video files, arranging them on a multitrack timeline and exporting a WAV or MP3. We need a full design for a public website around it: a home page, About, Terms, sign in / sign up, and the editor itself on its own page. A working prototype of the editor exists; this brief describes every page, what it shows and how it behaves.

## What we need from you

A complete, build-ready design for six pages and one shared system. The editor is the product; the other pages exist to explain it and get people into it.

| Deliverable | Detail |
| --- | --- |
| Visual identity | Logo / wordmark, colour, type, iconography direction. A starting point exists (see Shared elements); evolve or replace it. |
| Marketing pages | Home, About, Terms, Privacy. Desktop (1440), tablet (768) and mobile (375). |
| Auth pages | Sign in, sign up, and the signed-in account menu. Desktop and mobile. |
| Editor | Full layout at 1440×900 and at the minimum supported size, 1100×650. Every panel, control, dialog and state listed in this brief. |
| Small-screen editor | What a phone visitor sees when they open the editor (see Responsive behaviour). |
| Component library | Buttons, icon buttons, sliders, toggles, segmented controls, inputs, tooltips, menus, modals, toasts, meters, with hover / focus / pressed / disabled states. |
| Interaction notes | Short annotations or a prototype for the gestures that carry the product: selecting a range, dragging a sample to a track, trimming, fading, snapping. |

Format: Figma, with components and colour / type styles set up as variables so they map directly to code tokens. Dark theme is required; a light theme is not needed.

## Product, audience and principles

Tapecut does one job: take a piece of sound out of a file and put it next to other pieces. A typical session is a spoken line from a video on one track, music from an MP3 on another, each with its own volume, exported as a single file in a few minutes.

**Who it is for.** People who need a sample quickly and do not want to learn a full audio workstation: video editors, content creators, podcasters, meme and soundboard makers, teachers, hobbyist producers. They know what a timeline is; they do not know what a bus or a send is.

**What makes it different.**

- It runs in the browser. Nothing to install.
- Files never leave the device. All decoding, editing and export happen locally; nothing is uploaded.
- It accepts video files and pulls out the audio.
- It is small on purpose. No effects rack, no plugins, no mixer view.

**Design principles.**

1. **The first step is obvious.** A new visitor should know within seconds that they drop a file in and start cutting.
2. **Direct manipulation.** People drag the thing itself: the waveform, the clip, its edge. Controls sit next to what they change.
3. **Calm and precise.** A dark studio tool. Dense where it helps, never cramped. Waveforms and track colours carry the personality; chrome stays quiet.
4. **Nothing is a dead end.** Every empty, loading and error state says what to do next. Every edit can be undone.
5. **Keyboard-friendly, mouse-first.** Everything works with the mouse; shortcuts make frequent actions fast and are shown in tooltips.

## Site map and flows

Seven pages in three areas: a public site, account screens, and the editor.

&#91;embedded content: site map · 7 pages, 3 areas\]

The primary button on every public page opens the editor. "Sign in" in the header leads to the account screens, which land in the editor when finished. The editor's logo links back to the home page.

| Page | Address | Who sees it |
| --- | --- | --- |
| Home | / | Everyone |
| About | /about | Everyone |
| Terms | /terms | Everyone |
| Privacy | /privacy | Everyone |
| Sign in | /sign-in | Signed-out visitors |
| Sign up | /sign-up | Signed-out visitors |
| Editor | /app | See Open decisions: either everyone, or signed-in users only |

**Main flows to cover.**

1. **First visit.** Home, then "Open the editor", then the editor's empty state with its drop zone.
2. **Core task.** Import a file, select a range in the sampler, add it to a track, repeat with a second file on a second track, balance the volumes, export.
3. **Return visit.** Open the editor and find the last project restored.
4. **Sign up and sign in.** From the header or, if the editor is gated, when opening it.

## Shared elements

**Site header** (Home, About, Terms, Privacy). Logo on the left, linking home. Links: About, and anchor links to Home sections if useful. On the right: "Sign in" as a quiet link and "Open the editor" as the primary button. When signed in, "Sign in" is replaced by the account avatar menu. Sticky, slim, and collapses to a menu on mobile.

**Site footer.** Logo, one-line description, links to About, Terms, Privacy and a contact email, copyright line. Small and quiet.

**The editor has no site header or footer.** It is a full-window tool with its own top bar (see Editor).

**Brand starting point.** The prototype uses the following; treat it as a draft to improve, not a constraint.

| Element | Current value |
| --- | --- |
| Name | Tapecut (working name) |
| Mark | Waveform bars crossed by a vertical cut line |
| Background | Near-black ink, layered surfaces from #0b0c0f to #2a2f3a, 1 px hairline borders |
| Accent | Warm amber #ffb84d for primary actions, selection and playheads |
| Track colours | Violet #8b7cff, teal #3dd6c6, pink #ff6b9a, sky #5cb8ff, lime #9be36b, coral #ff8763 |
| Type | Inter for interface text; JetBrains Mono for times and levels |
| Corners | 5 / 8 / 12 px |
| Motion | 120–200 ms, only where it explains something |

One rule to keep: no track colour may sit close to the accent colour, because the accent marks selection on top of every track.

## Home page ( / )

The home page has one goal: get the visitor into the editor. Every section ends near a way to open it.

| # | Section | What it shows | Notes |
| --- | --- | --- | --- |
| 1 | Hero | Headline that states the job in plain words, one supporting sentence, primary button "Open the editor", secondary reassurance line ("Free. Runs in your browser. Your files never leave your device."). A large visual of the editor. | The visual should feel alive: an animated or interactive mock of a waveform being selected and dropped on a track is ideal. A static screenshot is the fallback. |
| 2 | How it works | Three steps: Import a file, Select the part you want, Arrange and export. Each with a small illustration taken from the real interface. | Mirrors the three-step hint inside the editor's empty state. |
| 3 | Features | Four to six short feature blocks: audio from video files; multitrack with a volume per track; trim, split and fade; WAV and MP3 export; undo and auto-save; keyboard shortcuts. | One line of text each. Show the real control, not a generic icon, where possible. |
| 4 | Privacy | A clear statement that files are processed on the device and not uploaded. | This is a real differentiator; give it its own band, not a footnote. |
| 5 | Use cases | Three or four short examples: a voice line over music, a sound effect cut from a clip, a ringtone, a podcast intro. | Optional if the page feels long. |
| 6 | Supported formats | MP3, WAV, M4A, AAC, OGG, FLAC, MP4, MOV, WebM in; WAV and MP3 out. | Compact row or chips. |
| 7 | FAQ | Five or six questions: Is it free? Do you upload my files? Which browsers work? How long can a file be? Do I need an account? Can I use it on my phone? | Accordion. Answers will be supplied; see Open decisions for the ones not settled. |
| 8 | Closing call to action | Headline, "Open the editor" button. |  |

**Behaviour.**

- "Open the editor" always goes to /app. Whether that requires signing in first is an open decision; design the button the same either way.
- A signed-in visitor sees their avatar in the header and "Open the editor" unchanged.
- Copy must describe working with files the visitor already has. Do not name specific video sites or suggest downloading from them.

## About ( /about )

A short, personal page that explains why Tapecut exists and what it will and will not do. One screen and a half at most.

- **Why it exists.** The story in two or three paragraphs: full audio editors are too much for cutting one sample, so this does only that.
- **What it is not.** No effects, no recording, no cloud library. Stated plainly so expectations are right.
- **How it treats your files.** The same local-processing promise as the home page, in a little more detail.
- **Who makes it.** A short credit and a contact email.
- **Call to action.** "Open the editor".

Text-led layout with one or two interface visuals. Copy will be supplied.

## Terms ( /terms ) and Privacy ( /privacy )

Long-form legal text that must be comfortable to read. Both pages share one template.

- Title, "Last updated" date, and a short plain-language summary box above the legal text.
- A readable text column (about 65–75 characters wide), clear heading levels, numbered sections.
- A table of contents: sticky sidebar on desktop, collapsed list at the top on mobile. Each heading is linkable.
- Site header and footer as on other pages. No call to action needed.

Privacy was not in the original page list. We recommend adding it because sign-in collects an email address; it is also linked from the sign-up screen. Legal text will be supplied.

## Sign in ( /sign-in ) and sign up ( /sign-up )

Accounts are handled by Clerk, a hosted sign-in service. Clerk supplies the form itself; we style it and design the page around it.

**What Clerk gives us, and what you can change.** The form's fields, steps and error handling come from Clerk. Colours, type, corner radius, spacing, button styles and the logo are ours to set, so the form should look native to Tapecut. Do not redesign the order of steps or invent fields.

**Screens to design.**

| Screen | Contents |
| --- | --- |
| Sign in | Logo, heading, social buttons (Google; others to be confirmed), divider, email field, Continue, link to sign up. |
| Sign up | Same structure, plus a line agreeing to the Terms and Privacy pages, link to sign in. |
| Email code | Six-digit code entry after sign-up or passwordless sign-in, resend link. |
| Password | Password entry, "Forgot password?" link (if passwords are enabled). |
| Forgot / reset password | Email entry, code, new password. |
| Errors | Wrong code, unknown email, account exists, too many attempts. Inline, next to the field. |
| Account menu | Avatar button, used in the site header and the editor top bar. Menu: name and email, Manage account, Sign out. |
| Manage account | Clerk's profile panel (name, email, connected accounts, password, delete account), shown in a modal. Styling only. |

**Page layout.** A centred card on the dark background, with the logo linking home. On desktop, an optional second column with an editor visual and one line of value. No site navigation, to keep focus. Fully usable on mobile.

**After signing in** the visitor lands in the editor (/app), or back where they came from if they started elsewhere.

## Editor ( /app ): layout

The editor fills the whole window and never scrolls as a page. It has four regions: a top bar, a media library and a sampler side by side in the upper part, and the timeline across the lower part.

| Region | Position and size | Purpose |
| --- | --- | --- |
| Top bar | Full width, 48 px tall | Identity, undo / redo, project actions, account, Export |
| Media library | Upper left, about 280 px wide | The files the user has imported |
| Sampler | Upper right, fills the remaining width | One file's waveform, where a range is selected and auditioned |
| Splitter | Thin horizontal handle between upper and lower | Drag to resize; double-click to reset. Upper part is about 38% of the height by default |
| Timeline | Full width, lower part | Toolbar with transport, time ruler, track headers on the left (208 px), track lanes with clips |

The working order reads top to bottom: files come in at the top left, a piece is chosen in the sampler, and it lands on the timeline below. The design should make that direction feel natural.

The prototype implements everything in the editor sections of this brief. Treat its layout as a proven baseline: you are free to restyle and rearrange, but every control and behaviour listed must have a home.

## Editor: top bar, media library, sampler

### Top bar

| Control | Behaviour |
| --- | --- |
| Logo | Links to the home page. If there is work in the project, it is auto-saved, so no warning is needed. |
| Undo, Redo | Icon buttons, disabled when there is nothing to undo or redo. |
| New project | Clears everything after a confirmation dialog. |
| Project summary | Quiet text in the centre: number of clips and total length, for example "3 clips · 0:09.4". |
| Shortcuts (?) | Opens the keyboard shortcut sheet. |
| Account | Avatar menu when signed in; "Sign in" when not. New: not in the prototype. |
| Export | Primary button, the most prominent control in the bar. Disabled with an explanatory tooltip while the timeline is empty. |

### Media library

- Header with the label "Media", a count, and an Import button that opens the file picker.
- One row per imported file: a small waveform thumbnail, file name (truncated, full name on hover), duration, an audio or video icon, file size, and an "in use" badge with the number of clips that use it.
- Clicking a row opens that file in the sampler. The open file is clearly highlighted.
- On hover, two actions appear: add the whole file to the timeline, and remove the file. Removing a file that is in use asks for confirmation, because its clips are deleted too.
- Rows can be dragged onto a timeline track.
- While a file is importing it appears as a row with its name, a stage label (Reading, Decoding audio, Drawing waveform) and a progress bar.
- A compact dashed drop hint sits at the bottom of the list when there is room.

### Sampler

The sampler is where a sample is cut out of a long file. It shows one file at a time.

| Element | Behaviour |
| --- | --- |
| Header | File name, duration, and quiet technical details (sample rate, mono / stereo). Zoom in, zoom out and fit buttons on the right. |
| Time ruler | Tick marks and time labels above the waveform, adapting to zoom. |
| Waveform | Large and legible. Scroll to pan, pinch or Cmd/Ctrl + scroll to zoom at the cursor. Long files (an hour or more) must be easy to navigate. |
| Range selection | Drag across the waveform to select. The selected part is tinted in the accent colour with solid edges; the rest is dimmed. Both edges have handles that can be dragged; the body can be dragged to move the selection. Dragging near the edge of the view pans it. |
| Cue point | A single click without dragging clears the selection and sets a marker; preview then plays from there. |
| "Drag to timeline" pill | Appears on the selection. Dragging it carries the selection to a timeline track. |
| Minimap | A thin overview of the whole file under the waveform, showing the visible window (draggable) and the selection. |
| Play / Stop | Auditions the selection, or plays from the cue point if nothing is selected. A playhead line moves across the waveform. |
| Loop toggle | Repeats the selection while auditioning. Adjusting the selection while it plays restarts it, so a loop can be tuned by ear. |
| Readouts | Start, end and length of the selection, in a monospaced face, precise to the millisecond. |
| Add to timeline | Primary button with its shortcut (A) shown. Adds the selection to the selected track at the playhead. With no selection it reads "Add whole file". Briefly confirms success ("Added"). A drag grip beside it is a second way to drag to the timeline. |

## Editor: timeline

### Toolbar

A single strip above the tracks, in three groups.

| Group | Control | Behaviour |
| --- | --- | --- |
| Transport | Play / Pause | The most prominent control in the editor. Space toggles it. |
| Transport | Back to start | Stops and returns the playhead. |
| Transport | Time readout | Large monospaced current time, with the project length beside it in quieter text. |
| Edit | Split | Cuts the clips under the playhead in two. |
| Edit | Duplicate, Delete | Act on the selected clips; disabled when nothing is selected. |
| Edit | Snap toggle | On / off state must be obvious. When on, clips snap to each other, the playhead and the loop edges. |
| Edit | Loop toggle | Repeats the loop region during playback. |
| Clip inspector | Name, gain, fade in, fade out | Appears in the toolbar only when exactly one clip is selected: a colour dot and name, a gain slider with a dB readout, and two small numeric fields for fade lengths. Must appear without shifting the other controls. |
| View | Zoom out, zoom slider, zoom in, zoom to fit | Horizontal zoom of the timeline. |
| Output | Master volume and stereo level meter | Slider with dB readout; the meter shows live output level with a peak marker. |

### Time ruler

- Tick marks and labels that adapt to the zoom level.
- Click or drag to move the playhead.
- A loop region drawn as a bar with draggable ends; Shift-drag creates one, double-click removes it.
- The playhead is a thin accent-coloured line with a small marker in the ruler, running down through all tracks.

### Track headers

One header per track, in a column that stays fixed on the left while the lanes scroll.

| Element | Behaviour |
| --- | --- |
| Colour chip and name | Each track has its own colour. Double-click the name to rename. |
| Summary line | Quiet text: number of clips and their total length, or "Empty". |
| M and S buttons | Mute and Solo. Clear on / off states. A muted track's lane dims. |
| Volume slider | Tinted in the track's colour, with a dB readout. Double-click resets to 0 dB. |
| Level meter | Slim live meter at the edge of the header. |
| Delete | Appears on hover. |
| Selected state | Clicking a header selects the track. New samples land on the selected track, so this state must be unmistakable. |

Below the last track: an "Add track" button. The prototype starts with two tracks.

### Lanes and clips

A clip is a block on a lane, as wide as its duration.

- **Appearance.** Tinted in its track's colour, with a header strip carrying the clip name, and the waveform drawn inside. The waveform height reflects the clip's gain. Fades are drawn as shaded ramps at the ends. Overlapping clips on one track stay legible.
- **States.** Default, hover, selected (accent outline), being dragged, and dimmed when the track is muted.
- **Move.** Drag the body, within a track or to another track. Several selected clips move together.
- **Trim.** Drag the left or right edge. A handle appears on hover.
- **Fade.** Small handles at the top corners, shown on hover and when selected; drag inward to set the fade length.
- **Select.** Click to select; Shift- or Cmd-click to add; drag on empty lane space to select several with a rectangle.
- **Snapping.** When a dragged edge snaps, a thin vertical guide line shows where.
- **Reveal.** Double-clicking a clip opens its source file in the sampler with the same range selected.
- **Dragging in.** While a sample is dragged from the library or sampler, a ghost clip of the correct length follows the cursor on the hovered lane. Dropping below the last track creates a new track.
- **Seek.** Clicking empty lane space moves the playhead there.
- **Empty hint.** An empty timeline shows one quiet line in the lanes: "Drag a sample here, or press A to add the sampler selection".

The lanes scroll horizontally and vertically; the ruler stays pinned on top and the headers on the left. During playback the view follows the playhead.

## Editor: dialogs, messages and shortcuts

### Export dialog

A modal opened by the Export button or Cmd/Ctrl + E. Title "Export mix", with one line explaining that every audible track is rendered into a single file.

| Field | Options and behaviour |
| --- | --- |
| Format | Two large choices: WAV ("Lossless, large") and MP3 ("Small, shareable"). |
| Quality | MP3 only: 128, 192, 256 or 320 kbps, default 192. Shown but disabled when WAV is chosen, so the dialog does not change height. |
| Range | "Whole project" or "Loop region", each with its duration. Loop region is disabled, with the note "No loop set", when there is none. |
| Normalize volume | A toggle with one line of explanation: raises or lowers the whole mix so its loudest peak sits just under the maximum. |
| File name | Text field, default "tapecut-mix", with the extension shown as a fixed suffix. |
| Footer | Duration and estimated file size on the left; Cancel and Export on the right. |

The dialog has four states to design: the form, exporting (progress bar with percentage and a Cancel button), success ("Saved tapecut-mix.mp3 · 2.4 MB", with "Export again" and "Done"), and error (message inline, form still usable). The last-used settings are remembered.

### Other dialogs

- **New project confirmation.** "Start a new project?" with a warning that the timeline and imported files are removed and this cannot be undone. Cancel, and a destructive "Start new project" button.
- **Remove file confirmation.** Shown when the file is used by clips; says how many clips will be deleted.
- **Keyboard shortcut sheet.** A two-column reference grouped as Playback, Editing, View, File and Mouse, with each key drawn as a keycap. Shows ⌘ on Mac and Ctrl elsewhere.
- **Drop overlay.** While files are dragged over the window, a full-window overlay reads "Drop to import".

All modals share one pattern: dimmed backdrop, centred panel, close button, Escape to close, a short scale-and-fade entrance.

### Messages (toasts)

Short messages stack in the bottom-right corner and dismiss themselves. Three kinds: information, success ("Added 0:05.39 to Track 1") and error ("Couldn't read the audio in clip.mkv" with a second line suggesting a fix). Errors stay longer. Each has an icon, a title line and an optional detail line.

### Tooltips

Every icon-only button has a tooltip naming the action and showing its shortcut as a keycap.

### Keyboard shortcuts

These are implemented. Wherever a shortcut exists, the interface should show it (tooltips, button labels, the sheet).

| Keys | Action |
| --- | --- |
| Space | Play / pause |
| Enter | Go to start |
| Shift + Space | Preview the sampler selection |
| A | Add the sampler selection to the timeline |
| S | Split at the playhead |
| Delete | Delete selected clips |
| ⌘ D | Duplicate |
| ⌘ Z, ⇧ ⌘ Z | Undo, redo |
| ⌘ A | Select all clips |
| ← → | Nudge selected clips, or move the playhead; Shift for larger steps |
| M | Mute the selected track |
| + and − | Zoom in and out |
| ⇧ Z | Zoom to fit |
| ⌘ + scroll | Zoom at the cursor |
| L | Toggle loop |
| N | Toggle snap |
| ⌘ O | Import files |
| ⌘ E | Export |
| ? | Shortcut sheet |

## States to design

Each row is a screen state that needs its own design, beyond the default.

| Area | State | What it shows |
| --- | --- | --- |
| Editor | First visit, nothing imported | The sampler area becomes a large drop zone: "Drop audio or video files", the list of formats, a Browse button, and the three steps (Import a file, Drag to select a sample, Add it to the timeline). The library shows "Imported files show up here". |
| Editor | Restoring the last session | On return visits the saved project reloads. Skeleton rows in the library and "Restoring your last session…" in the sampler. Must not flash the first-visit state. |
| Editor | Files being dragged over the window | Drop overlay. |
| Library | Importing | Progress row per file, with stage label. |
| Library | Import failed | Error toast naming the file and suggesting a fix (unsupported format, no audio in the video, file too long for memory). |
| Sampler | File open, no selection | Hint line: "Drag across the waveform to select a sample · click to set a cue". Button reads "Add whole file". |
| Sampler | Selection made | Readouts, "Drag to timeline" pill, button reads "Add to timeline". |
| Sampler | Previewing | Play becomes Stop; moving playhead. |
| Timeline | Empty | Hint line in the lanes; Export disabled. |
| Timeline | Playing | Play becomes Pause; moving playhead; live meters. |
| Timeline | One clip selected | Clip inspector in the toolbar. |
| Timeline | Dragging a sample in | Ghost clip on the hovered lane, snap guide. |
| Track | Muted, soloed, selected | Three distinct header states that can combine. |
| Export | Form, exporting, success, error | As described under Export dialog. |
| Account | Signed out, signed in | Top bar and site header in both states. |
| Any page | Not found (404) | Simple page with a link home and to the editor. |
| Editor | Unsupported browser | Message that the editor needs a current desktop browser, with the recommended ones. |

## Responsive behaviour, accessibility and motion

**Marketing and auth pages** are fully responsive, designed at 1440, 768 and 375 px wide.

**The editor is a desktop tool.** It depends on precise dragging and a wide timeline.

- Supported from 1100×650 upward. Design at 1440×900 and check the minimum size: at narrow widths the toolbar may hide its zoom slider and inspector labels, but no control may disappear entirely.
- Below the minimum (phones, small tablets), /app shows a friendly full-screen message instead of the editor: what Tapecut is, that it works best on a computer, and a way to send themselves the link. Whether to attempt a simplified phone editor is an open decision; do not design one for now.

**Accessibility.**

- Text contrast of at least 4.5:1 against its background; 3:1 for interface elements and focus indicators.
- A visible keyboard focus style on every interactive element.
- Colour is never the only signal: mute, solo, snap, loop and selection also change shape, icon or label.
- Track colours must stay distinguishable for colour-blind users, and distinct from the accent colour.
- Hit targets of at least 28 px in the editor, 44 px on mobile pages.

**Motion.** Short and purposeful: 120–200 ms for hovers, toggles and dialog entrances. No decorative animation inside the editor. The home page hero may be more expressive. Everything must respect the reduced-motion system setting.

## Technical constraints worth knowing

- **Platform.** The site will be built with Next.js. Marketing and legal pages are ordinary web pages; the editor is a single interactive screen at /app.
- **Sign-in comes from Clerk.** Its forms are themed, not rebuilt (see Sign in and sign up).
- **Waveforms are drawn in code**, on a canvas, from the audio itself. You choose their colour, thickness and style, but they cannot be images or hand-drawn shapes. The same applies to level meters and the ruler ticks.
- **Everything in the editor is live.** Clips can be very short or an hour long, and zoom ranges widely, so clip designs must work from a few pixels wide to wider than the screen. Names truncate; very narrow clips hide their label.
- **Files stay on the device.** There are no upload progress screens and no server-side processing states. Importing a large file takes a few seconds of local decoding.
- **Projects are saved in the browser**, automatically. There is no Save button and, for now, no project list or cloud library.
- **Fonts** should be available as web fonts with a tabular-figure monospace for times.
- **Icons.** The prototype uses the open-source Lucide set. A custom set is welcome if it covers the same actions.

## Open decisions

These are not settled. Where one affects your work, the default to design for is given.

| Question | Default to design for |
| --- | --- |
| Does the editor require signing in? | Design the editor top bar for both signed-out and signed-in visitors. If sign-in becomes mandatory, signed-out visitors are sent to the sign-in page first and nothing else changes. |
| What does an account give the user? | Nothing visible beyond the account menu for now. Cloud-saved projects and a project list may come later; leave room for a project name in the top bar. |
| Is it free? Any paid plan? | Free, no pricing page. |
| Final product name and logo | "Tapecut" as a working name. |
| Which social sign-in providers? | Google, plus email. |
| Phone version of the editor | Not now; show the "best on a computer" message. |
| Privacy page | Recommended; included in this brief. |
| Cookie or analytics notice | Not assumed. If analytics are added, a small consent banner will be needed on marketing pages. |
