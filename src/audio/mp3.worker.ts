import { Mp3Encoder } from '@breezystack/lamejs'

export type Mp3WorkerIn =
  | { type: 'init'; sampleRate: number; kbps: number; scale: number }
  | { type: 'chunk'; id: number; left: Float32Array; right: Float32Array }
  | { type: 'finish' }

export type Mp3WorkerOut =
  | { type: 'ack'; id: number }
  | { type: 'done'; blob: Blob }
  | { type: 'error'; message: string }

const BLOCK = 1152 * 16

let encoder: Mp3Encoder | null = null
let scale = 1
let parts: BlobPart[] = []
const l16 = new Int16Array(BLOCK)
const r16 = new Int16Array(BLOCK)

const post = (msg: Mp3WorkerOut) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg)

function toInt16(src: Float32Array, from: number, n: number, out: Int16Array) {
  for (let i = 0; i < n; i++) {
    const v = src[from + i] * scale
    out[i] = v <= -1 ? -32767 : v >= 1 ? 32767 : v < 0 ? -Math.round(-v * 32767) : Math.round(v * 32767)
  }
}

function push(bytes: Uint8Array | Int8Array) {
  // lamejs may reuse its output buffer, so copy before keeping it.
  if (bytes.length) parts.push(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length).slice())
}

self.onmessage = (e: MessageEvent<Mp3WorkerIn>) => {
  const msg = e.data
  try {
    if (msg.type === 'init') {
      encoder = new Mp3Encoder(2, msg.sampleRate, msg.kbps)
      scale = msg.scale
      parts = []
    } else if (msg.type === 'chunk') {
      if (!encoder) throw new Error('Encoder not initialised')
      const n = msg.left.length
      for (let i = 0; i < n; i += BLOCK) {
        const len = Math.min(BLOCK, n - i)
        toInt16(msg.left, i, len, l16)
        toInt16(msg.right, i, len, r16)
        push(encoder.encodeBuffer(l16.subarray(0, len), r16.subarray(0, len)))
      }
      post({ type: 'ack', id: msg.id })
    } else if (msg.type === 'finish') {
      if (!encoder) throw new Error('Encoder not initialised')
      push(encoder.flush())
      const blob = new Blob(parts, { type: 'audio/mpeg' })
      parts = []
      encoder = null
      post({ type: 'done', blob })
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
