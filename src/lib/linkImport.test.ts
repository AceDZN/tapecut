import { describe, expect, it } from 'vitest'
import {
  checkLink,
  displayFilename,
  isBotRefusal,
  isUuid,
  linkFromPastedText,
  stageForTrack,
  stageLabel,
  stageParts,
  trimDownload,
} from './linkImport'

const siteOf = (url: string) => {
  const r = checkLink(url)
  return r.ok ? r.site.id : r.reason
}

describe('checkLink', () => {
  it.each([
    ['https://soundcloud.com/forss/flickermood', 'soundcloud'],
    ['https://www.soundcloud.com/forss/sets/soulhack', 'soundcloud'],
    ['https://m.soundcloud.com/forss/flickermood', 'soundcloud'],
    ['https://on.soundcloud.com/AbC123', 'soundcloud'],
    ['https://youtube.com/watch?v=jNQXAC9IVRw', 'youtube'],
    ['https://www.youtube.com/watch?v=jNQXAC9IVRw', 'youtube'],
    ['https://m.youtube.com/watch?v=jNQXAC9IVRw', 'youtube'],
    ['https://music.youtube.com/watch?v=jNQXAC9IVRw', 'youtube'],
    ['https://youtu.be/jNQXAC9IVRw', 'youtube'],
    ['https://x.com/someone/status/1', 'x'],
    ['https://www.x.com/someone/status/1', 'x'],
    ['https://mobile.x.com/someone/status/1', 'x'],
    ['https://twitter.com/someone/status/1', 'x'],
    ['https://www.twitter.com/someone/status/1', 'x'],
    ['https://mobile.twitter.com/someone/status/1', 'x'],
    ['https://facebook.com/watch/?v=1', 'facebook'],
    ['https://www.facebook.com/watch/?v=1', 'facebook'],
    ['https://m.facebook.com/watch/?v=1', 'facebook'],
    ['https://web.facebook.com/watch/?v=1', 'facebook'],
    ['https://fb.watch/abc123/', 'facebook'],
  ])('recognises %s', (url, site) => {
    expect(siteOf(url)).toBe(site)
  })

  it('ignores case, whitespace and a missing or http scheme', () => {
    expect(siteOf('  HTTPS://SoundCloud.COM/forss/flickermood  ')).toBe('soundcloud')
    expect(siteOf('soundcloud.com/forss/flickermood')).toBe('soundcloud')
    expect(siteOf('youtu.be/jNQXAC9IVRw')).toBe('youtube')
    const r = checkLink('http://WWW.YouTube.com/watch?v=x')
    expect(r.ok && r.url).toBe('https://www.youtube.com/watch?v=x')
  })

  it.each([
    'https://soundcloud.com.evil.example/forss/flickermood',
    'https://notyoutube.com/watch?v=1',
    'https://evilsoundcloud.com/a',
    'https://youtube.co/watch?v=1',
    'https://api.soundcloud.com/tracks/1',
    'https://x.co/abc',
    'https://facebook.com.example.org/watch',
    'https://vimeo.com/123',
    'https://soundcloud.com:8443/a',
  ])('rejects %s as unsupported', (url) => {
    expect(siteOf(url)).toBe('unsupported')
  })

  it.each([
    'ftp://soundcloud.com/a',
    'javascript:alert(1)',
    'https://user:pass@soundcloud.com/a',
    'not a link',
    'soundcloud',
    'https://',
  ])('rejects %s as invalid', (url) => {
    expect(siteOf(url)).toBe('invalid')
  })

  it('treats blank input as empty and very long input as invalid', () => {
    expect(siteOf('   ')).toBe('empty')
    expect(siteOf(`https://soundcloud.com/${'a'.repeat(3000)}`)).toBe('invalid')
  })
})

describe('linkFromPastedText', () => {
  it('returns a lone supported link', () => {
    expect(linkFromPastedText(' https://youtu.be/jNQXAC9IVRw\n')).toBe('https://youtu.be/jNQXAC9IVRw')
    expect(linkFromPastedText('soundcloud.com/forss/flickermood')).toBe('https://soundcloud.com/forss/flickermood')
  })
  it('ignores prose, unsupported links and plain words', () => {
    expect(linkFromPastedText('listen to https://youtu.be/jNQXAC9IVRw')).toBeNull()
    expect(linkFromPastedText('https://example.com/a.mp3')).toBeNull()
    expect(linkFromPastedText('hello')).toBeNull()
    expect(linkFromPastedText('')).toBeNull()
  })
})

describe('displayFilename', () => {
  it('drops the site id and keeps the extension', () => {
    expect(displayFilename('Forss - Flickermood [293].mp3')).toBe('Forss - Flickermood.mp3')
    expect(displayFilename('Me at the zoo [jNQXAC9IVRw].MP3')).toBe('Me at the zoo.mp3')
    expect(displayFilename('Clip [a_b-C].m4a')).toBe('Clip.m4a')
  })
  it('keeps brackets that are part of the title', () => {
    expect(displayFilename('Song [Live] (Remix) [123].mp3')).toBe('Song [Live] (Remix).mp3')
  })
  it('removes path parts and characters filesystems reject', () => {
    expect(displayFilename('../../etc/passwd [1].mp3')).toBe('passwd.mp3')
    expect(displayFilename('AC/DC: Back "In" Black? [9].mp3')).toBe('DC Back In Black.mp3')
    expect(displayFilename('a\u0000b<c>|d*.mp3')).toBe('a b c d.mp3')
    expect(displayFilename('...hidden [5].mp3')).toBe('hidden.mp3')
  })
  it('falls back to the title, then a generic name, and defaults to .mp3', () => {
    expect(displayFilename(null, 'Flickermood')).toBe('Flickermood.mp3')
    expect(displayFilename('[123].mp3', 'Flickermood')).toBe('Flickermood.mp3')
    expect(displayFilename('', '')).toBe('Imported audio.mp3')
    expect(displayFilename('no extension here')).toBe('no extension here.mp3')
  })
  it('caps very long names', () => {
    expect(displayFilename(`${'x'.repeat(400)} [1].mp3`).length).toBe(124)
  })
})

describe('trimDownload', () => {
  const trackId = 'a05a3740-2329-4203-b854-a0e27d070160'
  const upstream = {
    id: 'd0fdc3ad-a75f-4939-baba-cdf243306d99',
    sourceUrl: 'https://soundcloud.com/forss/sets/soulhack',
    title: 'Soulhack',
    kind: 'playlist',
    createdAt: 1796317708629,
    status: 'active',
    done: 3,
    total: 11,
    tracks: [
      {
        id: trackId,
        url: 'https://soundcloud.com/forss/flickermood',
        title: 'Flickermood',
        artist: 'Forss',
        album: 'Soulhack',
        trackNumber: 4,
        duration: 213.886,
        artwork: 'https://i1.sndcdn.com/x.jpg',
        status: 'done',
        percent: 100,
        error: null,
        format: 'mp3',
        filename: 'Forss - Flickermood [293].mp3',
        filesize: 6808228,
        file: `/api/file/${trackId}`,
      },
    ],
  }

  it('keeps only what the client needs', () => {
    const d = trimDownload(upstream)!
    expect(d).toEqual({
      id: upstream.id,
      status: 'active',
      kind: 'playlist',
      title: 'Soulhack',
      done: 3,
      total: 11,
      skipped: 0,
      tracks: [
        {
          id: trackId,
          title: 'Flickermood',
          artist: 'Forss',
          duration: 213.886,
          status: 'done',
          percent: 100,
          error: null,
          filename: 'Forss - Flickermood [293].mp3',
          filesize: 6808228,
        },
      ],
    })
    const json = JSON.stringify(d)
    expect(json).not.toContain('/api/file')
    expect(json).not.toContain('sourceUrl')
    expect(json).not.toContain('sndcdn')
  })

  it('caps the tracks and reports how many were skipped', () => {
    const tracks = Array.from({ length: 13 }, (_, i) => ({
      ...upstream.tracks[0],
      id: `a05a3740-2329-4203-b854-a0e27d0701${String(i).padStart(2, '0')}`,
    }))
    const d = trimDownload({ ...upstream, tracks })!
    expect(d.tracks).toHaveLength(10)
    expect(d.skipped).toBe(3)
  })

  it('normalises odd values and rejects unusable objects', () => {
    const d = trimDownload({
      ...upstream,
      status: 'weird',
      kind: 'other',
      title: '',
      tracks: [{ id: trackId, status: 'nope', percent: 140, title: 5 }, { id: 'not-a-uuid' }, null],
    })!
    expect(d.status).toBe('active')
    expect(d.kind).toBe('track')
    expect(d.title).toBe('Untitled')
    expect(d.tracks).toHaveLength(1)
    expect(d.tracks[0]).toMatchObject({ status: 'queued', percent: 100, title: 'Untitled', filename: null })
    expect(trimDownload(null)).toBeNull()
    expect(trimDownload({ id: '../../etc' })).toBeNull()
  })
})

describe('isUuid', () => {
  it('accepts UUIDs only', () => {
    expect(isUuid('d0fdc3ad-a75f-4939-baba-cdf243306d99')).toBe(true)
    expect(isUuid('D0FDC3AD-A75F-4939-BABA-CDF243306D99')).toBe(true)
    expect(isUuid('d0fdc3ad-a75f-4939-baba-cdf243306d9')).toBe(false)
    expect(isUuid('../d0fdc3ad-a75f-4939-baba-cdf243306d99')).toBe(false)
    expect(isUuid(42)).toBe(false)
  })
})

describe('stages', () => {
  it('maps service statuses to job stages', () => {
    expect(stageForTrack({ status: 'queued', percent: null })).toEqual({ stage: 'waiting', progress: null })
    expect(stageForTrack({ status: 'resolving', percent: null })).toEqual({ stage: 'resolving', progress: null })
    expect(stageForTrack({ status: 'downloading', percent: 42 })).toEqual({ stage: 'downloading', progress: 0.42 })
    expect(stageForTrack({ status: 'downloading', percent: null })).toEqual({ stage: 'downloading', progress: null })
    expect(stageForTrack({ status: 'processing', percent: 64 })).toEqual({ stage: 'converting', progress: 0.64 })
    expect(stageForTrack({ status: 'processing', percent: null })).toEqual({ stage: 'converting', progress: null })
    expect(stageForTrack({ status: 'done', percent: 100 })).toBeNull()
    expect(stageForTrack({ status: 'error', percent: null })).toBeNull()
    expect(stageForTrack({ status: 'canceled', percent: null })).toBeNull()
  })

  it('labels each stage', () => {
    expect(stageLabel('waiting', null)).toBe('Waiting…')
    expect(stageLabel('resolving', null)).toBe('Reading link…')
    expect(stageLabel('downloading', 0.42)).toBe('Downloading 42%')
    expect(stageLabel('converting', 0.64)).toBe('Converting 64%')
    expect(stageLabel('converting', null)).toBe('Converting…')
    expect(stageLabel('fetching', null)).toBe('Fetching audio…')
    expect(stageLabel('fetching', 0.999)).toBe('Fetching audio 100%')
    expect(stageLabel('decoding', null)).toBe('Decoding audio…')
    expect(stageParts('downloading', 1.7)).toEqual({ text: 'Downloading', pct: 100 })
  })

  it('spots YouTube bot refusals', () => {
    expect(isBotRefusal("Sign in to confirm you're not a bot")).toBe(true)
    expect(isBotRefusal('This track is private.')).toBe(false)
    expect(isBotRefusal(null)).toBe(false)
  })
})
