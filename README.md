# Tapecut

A small audio editor that runs entirely in the browser. Import audio or video files, cut samples out of them, arrange the pieces on a multitrack timeline, and export a WAV or MP3.

It is built for a simple job: taking a voice or sound out of a downloaded video, a section out of an MP3, and putting them together with a volume control for each.

Nothing is uploaded anywhere. Files are decoded, edited and exported on your machine.

## Features

- **Import audio and video** — MP3, WAV, M4A, AAC, OGG, FLAC, MP4, MOV, WebM and more. For video files the audio track is extracted.
- **Import from link** — paste a SoundCloud, YouTube, X or Facebook link and its audio lands in the media library and, for a single track, on the timeline at the playhead. Playlists and sets import up to 10 tracks into the library. Links are fetched by the owner's download service through Tapecut's own server, which holds the API key (see [Import from link](#import-from-link-optional)).
- **Sampler** — open a file, drag across its waveform to select a range, audition it (optionally looped), and add it to the timeline. Zoom, pan and a minimap make long files workable.
- **Multitrack timeline** — move clips between tracks, trim their edges, split at the playhead, duplicate, fade in and out, and set per-clip gain. Clips snap to each other, the playhead and the loop region.
- **Mixing** — volume, mute and solo per track, a master volume, and level meters. Changes are heard immediately while playing.
- **Export** — WAV (16-bit) or MP3 (128–320 kbps) of the whole project or the loop region, with optional normalisation. Exports never clip.
- **Undo / redo** for every edit.
- **Auto-save** — the project and its files are stored in the browser (IndexedDB) and restored on the next visit.
- **Play before importing** — the homepage has an audible sample-and-timeline preview. In the editor, *Try a demo project* loads a 64-second arrangement of **Trust the Process** with five stems (vocals, drums, bass, guitar and keys), staggered entrances, a breakdown and fades. Edit, export and auto-save it like any other project.

The public site uses a warm dark theme with locally bundled fonts. On screens smaller than 1100×650, the editor shows a desktop handoff with copy-link confirmation and an email-compose link. Sign-in pages retain Clerk's real authentication and verification flow; without keys they explain that accounts are unavailable and offer the guest editor.

## Getting started

Requires Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5260. The editor lives at `/app`; `/` and the other public pages are the marketing site.

| Route | What it is |
| --- | --- |
| `/` and other site pages | Public marketing pages |
| `/app` | The editor (client-only, open to guests) |
| `/sign-in`, `/sign-up` | Clerk sign-in and sign-up |

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run build` | Production build (Next.js, Turbopack) into `.next/` |
| `npm start` | Serve the production build on port 5260 |
| `npm run typecheck` | TypeScript check only |
| `npm test` | Run the unit tests (Vitest) |
| `npm run demo:stems` | Rebuild the five editor demo excerpts from `public/trust-the-process/` (requires ffmpeg) |

### Accounts (optional)

Authentication uses [Clerk](https://clerk.com) and is off until keys are present; everything, including the editor, works without it.

1. Create an application in the [Clerk dashboard](https://dashboard.clerk.com).
2. Copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
3. Restart `npm run dev`. All routes stay public; to require sign-in for the editor, add `'/app'` to `protectedPaths` in `proxy.ts`.

### Import from link (optional)

Link import goes through the owner's download service ([SoundCloud Saver](https://github.com/AceDZN/soundcloud-saver)). Tapecut's server calls it on the browser's behalf, so the key never reaches the browser.

| Variable | What it is |
| --- | --- |
| `SAVER_API_KEY` | The service's API key. Server-only; never prefix it with `NEXT_PUBLIC_`. Without it, the Import from link dialog explains that the feature isn't set up. |
| `SAVER_BASE_URL` | Optional. Defaults to `https://soundcloud-saver.fly.dev`. |

Put them in `.env.local` (or the host's environment) and restart the server. When Clerk is configured, link import is only available to signed-in users; without Clerk (local development) it is open. The browser talks to `/api/link-import` (start and status), `/api/link-import/[id]` (poll, cancel) and `/api/link-import/file/[trackId]` (the audio, streamed through).

## How to use it

1. **Import** — drop files anywhere in the window, click Browse, or paste files. To import from a link, click **Link** in the media panel (or press `⇧⌘L`, or just paste the link with `⌘V`), then press Import.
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
| `⇧⌘L` | Import from link (pasting a link with `⌘V` works too) |
| `⌘E` | Export |

Mouse: drag a clip's edges to trim, drag its top corners to fade, double-click it to reveal it in the sampler, and Shift-drag the ruler to set a loop region.

## Limitations

- **Browser support** — developed and tested in Chromium-based browsers. Extracting audio from video depends on the browser's decoders; Firefox and Safari cannot read some containers (MKV, and some MOV / WebM files). Converting the file to MP4 or MP3 first works around this.
- **Memory** — files are fully decoded into memory, roughly 1.4 GB per hour of stereo audio. Very long files may fail to import.
- **Sample rate** — audio is resampled to the browser's output rate on import (usually 48 kHz), and exports use that rate.
- **Storage** — auto-save uses browser storage, which the browser may clear and which has a quota. Export anything you want to keep.

## Tech

Next.js (App Router, Turbopack), React, TypeScript, Zustand for state, the Web Audio API for playback and offline rendering, and [lamejs](https://www.npmjs.com/package/@breezystack/lamejs) in a Web Worker for MP3 encoding. Optional accounts via Clerk (`@clerk/nextjs`).

The editor is entirely client-side: `/app` loads it with `next/dynamic` and `ssr: false`, so it is never rendered on the server.

```
app/
  layout.tsx      root layout: global CSS, metadata, Clerk provider when configured
  (site)/         public marketing pages
  app/            the editor route (/app)
  (auth)/         sign-in and sign-up
  api/link-import/ route handlers that proxy the download service (holds the API key)
proxy.ts          Clerk middleware (a pass-through without keys)
src/
  types.ts        data model (sources, tracks, clips)
  store.ts        editor state and undo history
  audio/          import and decoding, playback engine, export, waveform drawing
  persist/        auto-save and restore (IndexedDB)
  lib/auth.ts     whether Clerk is configured, auth routes
  lib/linkImport.ts  supported link hosts, response trimming, stage labels (shared by server and browser)
  server/saver.ts    server-only client for the download service
  components/
    shell/        top bar, media library, sampler, export dialog
    timeline/     tracks, clips, ruler, transport
    auth/         account button, auth page pieces
    site/         marketing page components
```

Playback and export share one scheduling module (`src/audio/schedule.ts`), so what you hear is what gets exported.
