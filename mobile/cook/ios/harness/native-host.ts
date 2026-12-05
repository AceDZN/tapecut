import type {NativeCall} from '../../../src/repository';

const RATE = 48000;
const idle = {playing: false, frame: 0, peak: 0};
let audio: AudioContext | undefined;
let voice: {player: AudioBufferSourceNode; analyser: AnalyserNode} | undefined;
let generation = 0;
let transport = () => idle;

async function api<T>(action: string, payload: object = {}): Promise<T> {
  const response = await fetch('/api', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({action, payload}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function stop() {
  generation++;
  const previous = transport();
  transport = () => ({...previous, playing: false, peak: 0});
  if (voice) {
    voice.player.onended = null;
    voice.player.stop();
    voice.player.disconnect();
    voice.analyser.disconnect();
    voice = undefined;
  }
}

async function play(path: string, start: number, end: number, loop: boolean, loopStart = start) {
  stop();
  const request = generation;
  audio ??= new AudioContext({sampleRate: RATE});
  await audio.resume();
  const context = audio;
  const result = await fetch(path);
  if (!result.ok) throw new Error('The host audio file could not be read.');
  const buffer = await context.decodeAudioData(await result.arrayBuffer());
  if (request !== generation) return;
  const player = context.createBufferSource();
  const analyser = context.createAnalyser();
  const samples = new Float32Array(analyser.fftSize);
  player.buffer = buffer;
  player.loop = loop;
  player.loopStart = loopStart / RATE;
  player.loopEnd = end / RATE;
  player.connect(analyser);
  analyser.connect(context.destination);
  const from = context.currentTime;
  voice = {player, analyser};
  player.onended = () => {
    if (voice?.player === player) {
      voice = undefined;
      transport = () => ({...idle, frame: end});
    }
    player.disconnect();
    analyser.disconnect();
  };
  transport = () => {
    analyser.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    const elapsed = Math.max(0, Math.floor((context.currentTime - from) * RATE));
    const absolute = start + elapsed;
    const frame = loop && absolute >= end ? loopStart + (absolute - end) % (end - loopStart) : Math.min(absolute, end);
    return {playing: true, frame, peak};
  };
  if (loop) player.start(0, start / RATE);
  else player.start(0, start / RATE, (end - start) / RATE);
}

async function execute(action: string, payload: any = {}): Promise<any> {
  switch (action) {
    case 'stop':
      stop();
      return null;
    case 'transport':
      return transport();
    case 'importMedia': {
      if (payload.kind !== 'files') throw new Error('The iOS Photos picker requires an iOS device.');
      const item = await new Promise<File | null>(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'audio/*,.wav,.mp3,.m4a';
        input.hidden = true;
        const complete = (file: File | null) => { input.remove(); resolve(file); };
        input.onchange = () => complete(input.files?.[0] ?? null);
        input.oncancel = () => complete(null);
        document.body.append(input);
        input.click();
      });
      if (!item) return null;
      const response = await fetch('/upload', {method: 'POST', headers: {'X-Filename': encodeURIComponent(item.name)}, body: item});
      const source = await response.json();
      if (!response.ok) throw new Error(source.error);
      return [source];
    }
    case 'audition':
      await play('/media/' + encodeURIComponent(payload.sourceId) + '.wav', payload.start, payload.end, payload.loop);
      return null;
    case 'play': {
      const receipt = await api<{path: string; end: number; loopStart: number}>('previewFile', payload);
      await play(receipt.path, payload.fromFrame, receipt.end, payload.loop, receipt.loopStart);
      return null;
    }
    case 'updatePlan':
      throw new Error('Live arrangement replanning requires the native audio engine.');
    default:
      return api(action, payload);
  }
}

export const hostNative: NativeCall = execute;
Object.defineProperty(window, 'hostAudioTransport', {value: () => transport()});
