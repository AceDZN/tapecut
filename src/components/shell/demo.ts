import { computePeaks } from '../../audio/peaks'
import { encodeWav } from '../../audio/wav'
import { uid, useEditor } from '../../store'
import type { Source } from '../../types'

const SAMPLE_RATE = 22050
const DURATION = 24
const TWO_PI = Math.PI * 2

/** A small, entirely local sound collage. WAV blobs participate in normal autosave. */
export async function loadDemoProject() {
  // The demo never replaces an imported file or an existing arrangement.
  if (useEditor.getState().sourceOrder.length || Object.keys(useEditor.getState().clips).length) return
  const initialTrackIds = useEditor.getState().tracks.map((track) => track.id)
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  const sources: Source[] = []
  const names = ['station-chime.wav', 'night-train.wav', 'room-tone.wav']
  let noiseSeed = 7341
  const noise = () => {
    noiseSeed = (noiseSeed * 16807) % 2147483647
    return (noiseSeed / 2147483647) * 2 - 1
  }
  for (let voice = 0; voice < 3; voice++) {
    const buffer = new AudioBuffer({
      length: SAMPLE_RATE * DURATION,
      numberOfChannels: 2,
      sampleRate: SAMPLE_RATE,
    })
    const left = buffer.getChannelData(0)
    const right = buffer.getChannelData(1)
    let lowNoise = 0
    for (let i = 0; i < left.length; i++) {
      const t = i / SAMPLE_RATE
      const edge = Math.min(1, t / 0.15, (DURATION - t) / 0.5)
      let v: number
      if (voice === 0) {
        const beat = t % 0.75
        const note = [220, 261.626, 329.628, 293.665, 220, 196, 261.626, 164.814][Math.floor(t / 0.75) % 8]
        const envelope = Math.exp(-beat * 5) * Math.min(1, beat * 70)
        v = (Math.sin(TWO_PI * note * t) + 0.24 * Math.sin(TWO_PI * note * 2 * t)) * envelope * 0.36
      } else if (voice === 1) {
        lowNoise += (noise() - lowNoise) * 0.08
        const wheel = Math.exp(-(t % 0.38) * 26)
        const swell = 0.3 + 0.48 * Math.sin(t * 0.72) ** 8 + 0.22 * Math.sin(t * 1.8) ** 4
        v = (lowNoise * 0.6 + Math.sin(TWO_PI * 65.406 * t) * 0.12 + wheel * lowNoise * 0.65) * swell * 2.4
      } else {
        lowNoise += (noise() - lowNoise) * 0.025
        v = lowNoise * 0.45 + Math.sin(TWO_PI * 130.813 * t) * 0.018
      }
      left[i] = v * edge
      right[i] = v * edge * (0.94 + 0.05 * Math.sin(t * 0.45 + voice))
    }
    const file = new Blob([encodeWav([left, right], SAMPLE_RATE)], { type: 'audio/wav' })
    sources.push({
      id: uid(),
      name: names[voice],
      kind: 'audio',
      duration: DURATION,
      sampleRate: SAMPLE_RATE,
      channels: 2,
      buffer,
      peaks: computePeaks([left, right]),
      file,
      size: file.size,
      addedAt: Date.now(),
    })
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }
  // An import can finish while generation yields. Keep that user's project intact.
  if (useEditor.getState().sourceOrder.length || Object.keys(useEditor.getState().clips).length) return
  if (useEditor.getState().tracks.map((track) => track.id).join() !== initialTrackIds.join()) return
  const store = useEditor.getState()
  sources.forEach((source) => store.addSource(source))
  store.pushHistory()
  const melody = store.tracks[0] ?? store.addTrack()
  const texture = store.tracks[1] ?? useEditor.getState().tracks[1] ?? store.addTrack()
  store.updateTrack(melody.id, { name: 'Melody', color: '#9ad9ae', volume: 0.8 })
  store.updateTrack(texture.id, { name: 'Texture', color: '#b49cde', volume: 0.65 })
  const ambience = store.addTrack({ name: 'Room tone', color: '#81bedf', volume: 0.45 })
  store.addClipFromSource(sources[0].id, { trackId: melody.id, start: 1, range: { start: 0, end: 14 } })
  const selected = store.addClipFromSource(sources[1].id, {
    trackId: texture.id,
    start: 3,
    range: { start: 2, end: 20 },
  })
  store.addClipFromSource(sources[2].id, { trackId: ambience.id, start: 0 })
  store.setActiveSource(sources[1].id)
  store.selectTrack(texture.id)
  if (selected) store.selectClips([selected.id])
  store.setPxPerSec(Math.max(12, (window.innerWidth - 280) / 25))
  store.setPlayhead(4)
  // Let the sampler open at full-file zoom before marking the demo selection.
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  if (useEditor.getState().activeSourceId === sources[1].id) store.setSourceSelection({ start: 6, end: 13 })
  store.toast(
    'Your demo is ready',
    'success',
    'Play, cut and rearrange. Every sound was made here on your device.',
  )
}
