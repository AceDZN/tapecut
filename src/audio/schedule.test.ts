import { describe, expect, it } from 'vitest'
import type { Clip, Track } from '../types'
import { exportScale, pickSampleRate } from './export'
import { clipGainAt, computeEdges, DECLICK, envelopeAt, fadeCurve, planClips, trackGainValue } from './schedule'

const track = (id: string, patch: Partial<Track> = {}): Track => ({
  id,
  name: id,
  volume: 1,
  muted: false,
  solo: false,
  color: '#fff',
  ...patch,
})

const clip = (id: string, patch: Partial<Clip> = {}): Clip => ({
  id,
  sourceId: 's1',
  trackId: 't1',
  name: id,
  start: 0,
  offset: 0,
  duration: 10,
  gain: 1,
  fadeIn: 0,
  fadeOut: 0,
  ...patch,
})

const sources = { s1: {}, s2: {} }
const noCuts = { in: null, out: null }
const tracks = [track('t1'), track('t2')]

describe('trackGainValue', () => {
  it('applies volume, mute and solo', () => {
    const a = track('a', { volume: 0.5 })
    const b = track('b', { muted: true })
    expect(trackGainValue(a, [a, b])).toBe(0.5)
    expect(trackGainValue(b, [a, b])).toBe(0)
    const c = track('c', { solo: true, volume: 0.8 })
    expect(trackGainValue(a, [a, b, c])).toBe(0)
    expect(trackGainValue(c, [a, b, c])).toBe(0.8)
    // solo wins over mute
    const d = track('d', { solo: true, muted: true })
    expect(trackGainValue(d, [a, d])).toBe(1)
  })
})

describe('planClips', () => {
  it('starts mid-clip with the right source offset', () => {
    const c = clip('c', { start: 2, offset: 1, duration: 5 })
    const [p] = planClips([c], tracks, sources, { from: 4, to: Infinity }, { in: 4, out: null })
    expect(p.start).toBe(4)
    expect(p.offset).toBe(3)
    expect(p.end).toBe(7)
  })

  it('skips clips that ended before `from` and clips after `to`', () => {
    const clips = [clip('a', { start: 0, duration: 2 }), clip('b', { start: 3, duration: 2 }), clip('c', { start: 9, duration: 1 })]
    const plans = planClips(clips, tracks, sources, { from: 2.5, to: 8 }, noCuts)
    expect(plans.map((p) => p.clip.id)).toEqual(['b'])
  })

  it('truncates at the window end (loop end)', () => {
    const [p] = planClips([clip('a', { start: 0, duration: 10 })], tracks, sources, { from: 0, to: 4 }, { in: 0, out: 4 })
    expect(p.end).toBe(4)
    expect(p.points[p.points.length - 1]).toEqual({ t: 4, v: 0 })
  })

  it('ignores clips with missing source or track', () => {
    const plans = planClips(
      [clip('a', { sourceId: 'gone' }), clip('b', { trackId: 'gone' }), clip('c')],
      tracks,
      sources,
      { from: 0, to: Infinity },
      noCuts,
    )
    expect(plans.map((p) => p.clip.id)).toEqual(['c'])
  })

  it('keeps muted tracks for playback but drops them for export', () => {
    const ts = [track('t1', { muted: true }), track('t2')]
    const clips = [clip('a'), clip('b', { trackId: 't2' })]
    expect(planClips(clips, ts, sources, { from: 0, to: 20 }, noCuts)).toHaveLength(2)
    const exp = planClips(clips, ts, sources, { from: 0, to: 20 }, noCuts, { skipSilentTracks: true })
    expect(exp.map((p) => p.clip.id)).toEqual(['b'])
    const solo = [track('t1', { solo: true }), track('t2')]
    const exp2 = planClips(clips, solo, sources, { from: 0, to: 20 }, noCuts, { skipSilentTracks: true })
    expect(exp2.map((p) => p.clip.id)).toEqual(['a'])
  })

  it('applies clip gain and an equal-power fade, also when starting mid-fade', () => {
    const c = clip('c', { start: 0, duration: 10, gain: 0.5, fadeIn: 2, fadeOut: 2 })
    const [full] = planClips([c], tracks, sources, { from: 0, to: Infinity }, noCuts)
    expect(full.points[0]).toEqual({ t: 0, v: 0 })
    expect(envelopeAt(full.points, 5)).toBeCloseTo(0.5)
    expect(envelopeAt(full.points, 1)).toBeCloseTo(0.5 * fadeCurve(0.5), 3)
    expect(envelopeAt(full.points, 9)).toBeCloseTo(0.5 * fadeCurve(0.5), 3)
    expect(full.points[full.points.length - 1]).toEqual({ t: 10, v: 0 })

    // Starting at 1 s (mid fade-in, no cut ramp): the first point is the fade value there.
    const [mid] = planClips([c], tracks, sources, { from: 1, to: Infinity }, noCuts)
    expect(mid.points[0].t).toBe(1)
    expect(mid.points[0].v).toBeCloseTo(envelopeAt(full.points, 1), 6)
    expect(envelopeAt(mid.points, 1.5)).toBeCloseTo(envelopeAt(full.points, 1.5), 6)
  })

  it('declicks hard clip edges and playback cuts', () => {
    const c = clip('c', { start: 0, duration: 10 })
    const [p] = planClips([c], tracks, sources, { from: 3, to: Infinity }, { in: 3, out: null })
    expect(p.points[0]).toEqual({ t: 3, v: 0 })
    expect(envelopeAt(p.points, 3 + DECLICK)).toBeCloseTo(1)
    expect(envelopeAt(p.points, 3 + DECLICK / 2)).toBeCloseTo(0.5)
    // Natural clip edges ramp too.
    const [whole] = planClips([c], tracks, sources, { from: 0, to: Infinity }, noCuts)
    expect(whole.points[0].v).toBe(0)
    expect(envelopeAt(whole.points, DECLICK)).toBeCloseTo(1)
    expect(envelopeAt(whole.points, 10 - DECLICK / 2)).toBeCloseTo(0.5)
  })

  it('does not dip at a split point (seamless continuation)', () => {
    const left = clip('l', { start: 0, offset: 0, duration: 4 })
    const right = clip('r', { start: 4, offset: 4, duration: 6 })
    const edges = computeEdges([left, right])
    expect(edges.get('l')).toEqual({ joinedIn: false, joinedOut: true })
    expect(edges.get('r')).toEqual({ joinedIn: true, joinedOut: false })
    const plans = planClips([left, right], tracks, sources, { from: 0, to: Infinity }, noCuts)
    const l = plans.find((p) => p.clip.id === 'l')!
    const r = plans.find((p) => p.clip.id === 'r')!
    expect(envelopeAt(l.points, 4 - DECLICK / 2)).toBe(1)
    expect(envelopeAt(r.points, 4 + DECLICK / 2)).toBe(1)
    // Moved apart on another track: edges ramp again.
    const moved = { ...right, trackId: 't2' }
    expect(computeEdges([left, moved]).get('l')!.joinedOut).toBe(false)
  })

  it('polyline matches the exact gain function closely', () => {
    const c = clip('c', { start: 1, duration: 6, gain: 1.3, fadeIn: 2.5, fadeOut: 1.5 })
    const [p] = planClips([c], tracks, sources, { from: 0, to: Infinity }, noCuts)
    const edges = computeEdges([c]).get('c')!
    for (let t = 1; t <= 7; t += 0.0371) {
      expect(Math.abs(envelopeAt(p.points, t) - clipGainAt(c, t, edges, noCuts))).toBeLessThan(0.01)
    }
  })

  it('segments of a window line up exactly (export rendering in chunks)', () => {
    const c = clip('c', { start: 0.5, duration: 6, fadeIn: 3, fadeOut: 2 })
    const cuts = { in: 0.2, out: 6 }
    const [whole] = planClips([c], tracks, sources, { from: 0.2, to: 6 }, cuts)
    const [a] = planClips([c], tracks, sources, { from: 0.2, to: 2 }, cuts)
    const [b] = planClips([c], tracks, sources, { from: 2, to: 6 }, cuts)
    expect(a.points[a.points.length - 1].v).toBeCloseTo(b.points[0].v, 9)
    expect(b.offset).toBeCloseTo(1.5, 9)
    for (const t of [0.6, 1.9, 2.0, 2.7, 5.5]) {
      const seg = t <= 2 ? a : b
      expect(envelopeAt(seg.points, t)).toBeCloseTo(envelopeAt(whole.points, t), 9)
    }
  })
})

describe('export helpers', () => {
  it('picks the most common sample rate', () => {
    expect(pickSampleRate([], 'wav')).toBe(44100)
    expect(pickSampleRate([48000, 44100, 48000], 'wav')).toBe(48000)
    expect(pickSampleRate([96000], 'wav')).toBe(96000)
    expect(pickSampleRate([96000], 'mp3')).toBe(48000)
    expect(pickSampleRate([88200], 'mp3')).toBe(44100)
  })

  it('normalizes to -1 dBFS or prevents clipping', () => {
    expect(exportScale(0.5, true, 'wav')).toBeCloseTo(10 ** (-1 / 20) / 0.5)
    expect(exportScale(0.5, false, 'wav')).toBe(1)
    expect(exportScale(2, false, 'wav')).toBe(0.5)
    expect(exportScale(0, true, 'wav')).toBe(1)
    expect(exportScale(1, false, 'mp3')).toBeLessThan(1)
  })
})
