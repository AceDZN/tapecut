/** 16-bit PCM WAV encoding (pure; usable in tests and workers). */

export const WAV_HEADER_BYTES = 44
/** RIFF sizes are 32-bit. */
export const MAX_WAV_DATA_BYTES = 0xffffffff - 36

export function wavHeader(sampleRate: number, channels: number, frames: number): ArrayBuffer {
  const blockAlign = channels * 2
  const dataBytes = frames * blockAlign
  const buf = new ArrayBuffer(WAV_HEADER_BYTES)
  const v = new DataView(buf)
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + dataBytes, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true) // fmt chunk size
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, channels, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * blockAlign, true)
  v.setUint16(32, blockAlign, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, dataBytes, true)
  return buf
}

export function floatToInt16(x: number): number {
  const s = x <= -1 ? -1 : x >= 1 ? 1 : x
  // Round half away from zero so positive and negative signals quantise symmetrically.
  return s < 0 ? -Math.round(-s * 32767) : Math.round(s * 32767)
}

/** Interleave and quantise channel data (times `scale`) into 16-bit little-endian PCM. */
export function encodePcm16(channels: Float32Array[], scale = 1): Int16Array<ArrayBuffer> {
  const n = channels.length
  const frames = n ? channels[0].length : 0
  const out = new Int16Array(frames * n)
  for (let c = 0; c < n; c++) {
    const ch = channels[c]
    for (let i = 0, j = c; i < frames; i++, j += n) out[j] = floatToInt16(ch[i] * scale)
  }
  return out
}

/** Whole-file convenience encoder. Platforms are little-endian, so the Int16Array bytes are valid PCM. */
export function encodeWav(channels: Float32Array[], sampleRate: number, scale = 1): ArrayBuffer {
  const frames = channels[0]?.length ?? 0
  const pcm = encodePcm16(channels, scale)
  const out = new Uint8Array(WAV_HEADER_BYTES + pcm.byteLength)
  out.set(new Uint8Array(wavHeader(sampleRate, channels.length, frames)), 0)
  out.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), WAV_HEADER_BYTES)
  return out.buffer
}
