import { describe, expect, it } from 'vitest'
import { previewGain, type PreviewClip } from './previewMix'

const samples = (count: number, left = 0, width = 30, offset = 0): PreviewClip[] =>
  Array.from({ length: count }, (_, id) => ({ id, track: 0, left, width, offset, sample: true }))

describe('preview mix headroom', () => {
  it('keeps ordinary, nonoverlapping arrangements at their original level', () => {
    const clips = Array.from({ length: 9 }, (_, id) => ({
      id,
      track: 0,
      left: id * 10,
      width: 10,
      sample: true,
    }))
    expect(previewGain(clips, [false, false, false])).toBe(1)
  })

  it('keeps nine overlapping samples below the output ceiling', () => {
    const gain = previewGain(samples(9), [false, false, false])
    // Each generated sample voice is bounded by (1 + .3) * .14 = .182.
    expect(gain).toBeCloseTo(0.9 / 1.638)
    expect(gain * 1.638).toBeLessThanOrEqual(0.90000001)
  })

  it('uses the destination lane mute rather than the sampled voice index', () => {
    expect(previewGain(samples(9), [true, false, false])).toBe(1)
    expect(previewGain(samples(9), [false, true, false])).toBeLessThan(1)
  })

  it('does not count a clip past the end of its source', () => {
    const clips = [...samples(6, 0, 100, 90), ...samples(6, 10, 90)]
    // The first six stop at 10%; only six voices ever overlap, including at the boundary.
    expect(previewGain(clips, [false, false, false])).toBeCloseTo(0.9 / 1.092)
  })

  it('allows an empty or fully muted mix without attenuation', () => {
    expect(previewGain([], [false, false, false])).toBe(1)
    expect(previewGain(samples(9), [true, true, true])).toBe(1)
  })
})
