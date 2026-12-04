import { describe, expect, it } from 'vitest'
import { encodePcm16, encodeWav, floatToInt16, wavHeader, WAV_HEADER_BYTES } from './wav'

const ascii = (v: DataView, o: number, n: number) =>
  String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(o + i)))

describe('wavHeader', () => {
  it('writes a canonical 44-byte PCM header', () => {
    const v = new DataView(wavHeader(48000, 2, 1000))
    expect(v.byteLength).toBe(WAV_HEADER_BYTES)
    expect(ascii(v, 0, 4)).toBe('RIFF')
    expect(v.getUint32(4, true)).toBe(36 + 4000)
    expect(ascii(v, 8, 4)).toBe('WAVE')
    expect(ascii(v, 12, 4)).toBe('fmt ')
    expect(v.getUint32(16, true)).toBe(16)
    expect(v.getUint16(20, true)).toBe(1)
    expect(v.getUint16(22, true)).toBe(2)
    expect(v.getUint32(24, true)).toBe(48000)
    expect(v.getUint32(28, true)).toBe(48000 * 4)
    expect(v.getUint16(32, true)).toBe(4)
    expect(v.getUint16(34, true)).toBe(16)
    expect(ascii(v, 36, 4)).toBe('data')
    expect(v.getUint32(40, true)).toBe(4000)
  })
})

describe('PCM encoding', () => {
  it('quantises and clamps', () => {
    expect(floatToInt16(0)).toBe(0)
    expect(floatToInt16(1)).toBe(32767)
    expect(floatToInt16(-1)).toBe(-32767)
    expect(floatToInt16(0.5)).toBe(16384)
    expect(floatToInt16(3)).toBe(32767)
    expect(floatToInt16(-3)).toBe(-32767)
  })

  it('interleaves channels and applies scale', () => {
    const l = new Float32Array([0, 0.5, 1])
    const r = new Float32Array([-0.5, -1, 0.25])
    expect(Array.from(encodePcm16([l, r]))).toEqual([0, -16384, 16384, -32767, 32767, 8192])
    expect(Array.from(encodePcm16([l, r], 0.5))).toEqual([0, -8192, 8192, -16384, 16384, 4096])
  })

  it('produces a complete little-endian file', () => {
    const buf = encodeWav([new Float32Array([0.25, -0.25]), new Float32Array([1, -1])], 44100)
    const v = new DataView(buf)
    expect(buf.byteLength).toBe(44 + 8)
    expect(v.getUint32(40, true)).toBe(8)
    expect(v.getInt16(44, true)).toBe(8192)
    expect(v.getInt16(46, true)).toBe(32767)
    expect(v.getInt16(48, true)).toBe(-8192)
    expect(v.getInt16(50, true)).toBe(-32767)
  })
})
