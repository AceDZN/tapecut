# Tapecut

A small audio editor that runs entirely in the browser. Import audio or video files, cut samples out of them, arrange the pieces on a multitrack timeline, and export a WAV or MP3.

It is built for a simple job: taking a voice or sound out of a downloaded video, a section out of an MP3, and putting them together with a volume control for each.

Nothing is uploaded anywhere. Files are decoded, edited and exported on your machine.

## Features

- **Import audio and video** — MP3, WAV, M4A, AAC, OGG, FLAC, MP4, MOV, WebM and more. For video files the audio track is extracted.
- **Sampler** — open a file, drag across its waveform to select a range, audition it (optionally looped), and add it to the timeline. Zoom, pan and a minimap make long files workable.
- **Multitrack timeline** — move clips between tracks, trim their edges, split at the playhead, duplicate, fade in and out, and set per-clip gain. Clips snap to each other, the playhead and the loop region.
- **Mixing** — volume, mute and solo per track, a master volume, and level meters. Changes are heard immediately while playing.
- **Export** — WAV (16-bit) or MP3 (128–320 kbps) of the whole project or the loop region, with optional normalisation. Exports never clip.
- **Undo / redo** for every edit.
- **Auto-save** — the project and its files are stored in the browser (IndexedDB) and restored on the next visit.

## Getting started

Requires Node.js 20 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5260.

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run build` | Typecheck and build for production into `dist/` |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | TypeScript check only |
| `npm test` | Run the unit tests |

## How to use it

1. **Import** — drop files anywhere in the window, click Browse, or paste files.
2. **Select** — drag across the waveform in the sampler to pick the part you want. Press Play to hear it.
3. **Add** — press `A`, click *Add to timeline*, or drag the selection onto a track. Clicking a track header chooses which track new samples land on.
4. **Arrange and mix** — move, trim and split clips; set each track's volume.
5. **Export** — click Export, pick WAV or MP3, and save.

## Keyboard shortcuts

`⌘` is `Ctrl` on Windows and Linux. Press `?` in the app for the full list.

| Keys | Action |
| --- | --- |
| `Space` | Play / pause |
| `Enter` | Go to start |
| `Shift` + `Space` | Preview the sampler selection |
| `A` | Add the sampler selection to the timeline |
| `S` | Split at the playhead |
| `Delete` | Delete selected clips |
| `⌘D` | Duplicate |
| `⌘Z` / `⇧⌘Z` | Undo / redo |
| `⌘A` | Select all clips |
| `←` / `→` | Nudge selected clips, or move the playhead (`Shift` for bigger steps) |
| `M` | Mute the selected track |
| `+` / `-` | Zoom in / out |
| `⇧Z` | Zoom to fit |
| `⌘` + scroll | Zoom at the cursor |
| `L` | Toggle loop |
| `N` | Toggle snap |
| `⌘O` | Import files |
| `⌘E` | Export |

Mouse: drag a clip's edges to trim, drag its top corners to fade, double-click it to reveal it in the sampler, and Shift-drag the ruler to set a loop region.

## Limitations

- **Browser support** — developed and tested in Chromium-based browsers. Extracting audio from video depends on the browser's decoders; Firefox and Safari cannot read some containers (MKV, and some MOV / WebM files). Converting the file to MP4 or MP3 first works around this.
- **Memory** — files are fully decoded into memory, roughly 1.4 GB per hour of stereo audio. Very long files may fail to import.
- **Sample rate** — audio is resampled to the browser's output rate on import (usually 48 kHz), and exports use that rate.
- **Storage** — auto-save uses browser storage, which the browser may clear and which has a quota. Export anything you want to keep.

## Tech

Vite, React, TypeScript, Zustand for state, the Web Audio API for playback and offline rendering, and [lamejs](https://www.npmjs.com/package/@breezystack/lamejs) in a Web Worker for MP3 encoding.

```
src/
  types.ts        data model (sources, tracks, clips)
  store.ts        editor state and undo history
  audio/          import and decoding, playback engine, export, waveform drawing
  persist/        auto-save and restore (IndexedDB)
  components/
    shell/        top bar, media library, sampler, export dialog
    timeline/     tracks, clips, ruler, transport
```

Playback and export share one scheduling module (`src/audio/schedule.ts`), so what you hear is what gets exported.
