import { describe, expect, it } from 'vitest'
import { chooseSamplesPerPeak, computePeaks, computePeaksAsync } from './peaks'

describe('chooseSamplesPerPeak', () => {
  it('uses 256 for normal files and grows for very long ones', () => {
    expect(chooseSamplesPerPeak(48000 * 60)).toBe(256)
    expect(chooseSamplesPerPeak(48000 * 3600)).toBe(256)
    expect(chooseSamplesPerPeak(48000 * 3 * 3600)).toBe(1024)
  })
})

describe('computePeaks', () => {
  it('computes min/max per bucket for mono, including a partial last bucket', () => {
    const ch = new Float32Array([0.1, -0.2, 0.3, 0.9, -0.4, 0.5, 0.2])
    const p = computePeaks([ch], 3)
    expect(p.samplesPerPeak).toBe(3)
    expect(Array.from(p.data).map((x) => +x.toFixed(4))).toEqual([-0.2, 0.3, -0.4, 0.9, 0.2, 0.2])
  })

  it('mixes stereo to mono before taking min/max', () => {
    const l = new Float32Array([1, 1, -1, 0])
    const r = new Float32Array([-1, 1, -1, 0.5])
    const p = computePeaks([l, r], 2)
    expect(Array.from(p.data)).toEqual([0, 1, -1, 0.25])
  })

  it('clamps to -1..1', () => {
    const p = computePeaks([new Float32Array([2, -3])], 2)
    expect(Array.from(p.data)).toEqual([-1, 1])
  })

  it('async version matches the sync one', async () => {
    const ch = new Float32Array(100_000).map((_, i) => Math.sin(i / 50))
    const a = computePeaks([ch])
    const b = await computePeaksAsync([ch])
    expect(b.samplesPerPeak).toBe(a.samplesPerPeak)
    expect(Array.from(b.data)).toEqual(Array.from(a.data))
  })
})
