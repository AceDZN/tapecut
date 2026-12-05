import demo from '../../packages/demo/trust-the-process.json';

export const RATE = 48000;
export const MAX_SOURCES = 252;
export const MAX_PROJECT_FRAMES = 30 * 60 * RATE;
export const TRACK_COLORS = [
  '#9775FF',
  '#22D4BD',
  '#F78CB4',
  '#54ADFF',
  '#78D66C',
  '#FC8778',
  '#D0A3EF',
  '#8EC9DC',
];
export type Workspace = 'Arrange' | 'Samples' | 'Mix';
export type FrameRange = {start: number; end: number};
export type Source = {
  id: string;
  name: string;
  frames: number;
  channels: number;
  peaks: number[];
  peakState?: 'preparing' | 'ready' | 'failed';
  previewFrames?: number;
  overviewFrames?: number;
  overviewPeaks?: number[];
  peakError?: string;
  assetId?: string;
  bytes?: number;
  mimeType?: string;
  sha256?: string;
  streamIndex?: number;
};
export type Track = {
  id: string;
  name: string;
  color: string;
  gain: number;
  mute: boolean;
  solo: boolean;
};
export type Clip = {
  id: string;
  name: string;
  trackId: string;
  sourceId: string;
  start: number;
  inFrame: number;
  outFrame: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
};
export type Project = {
  id: string;
  name: string;
  revision: number;
  updatedAt: number;
  trashedAt?: number;
  tracks: Track[];
  clips: Clip[];
  sources: Source[];
  masterGain: number;
  loop: FrameRange | null;
};
export type Scope = 'project' | 'loop' | 'selection';
export type ExportRequest = FrameRange & {
  project: Project;
  scope: Scope;
  sourceId?: string;
  format: 'wav' | 'mp3';
  kbps: number;
  normalize: boolean;
  name: string;
  jobId: string;
};
export type Output = {
  path: string;
  name: string;
  bytes: number;
  revision: number;
  peaks?: number[];
  appliedGain?: number;
  projectId?: string;
  scope?: Scope;
  start?: number;
  end?: number;
  format?: 'wav' | 'mp3';
  kbps?: number;
};
/** Only a render of the requested mix can reopen directly on the ready screen. */
export function currentExport(output: Output | null, project: Project | null, scope: Scope): Output | null {
  if (!output || !project || scope === 'selection') return null;
  return output.projectId === project.id && output.revision === project.revision && output.scope === scope
    ? output : null;
}
export type ViewState = {
  workspace: Workspace;
  playhead: number;
  activeSourceId: string | null;
  range: FrameRange;
  selectedIds: string[];
  editorPrefs?: Record<string, string | number | boolean>;
};
export type Library = {
  version: 1;
  projects: Project[];
  settings: {background: boolean};
  consumedIncoming?: string[];
  exportsByProject?: Record<string, Output>;
  views: Record<string, ViewState>;
  pendingExport: ExportRequest | null;
  lastExport: Output | null;
};
export const emptyLibrary = (): Library => ({
  version: 1,
  projects: [],
  settings: {background: false},
  views: {},
  pendingExport: null,
  lastExport: null,
});
export const initialView = (): ViewState => ({
  workspace: 'Arrange',
  playhead: 0,
  activeSourceId: null,
  range: {start: 0, end: 0},
  selectedIds: [],
});
let serial = 0;
export function uid() {
  // Revision-local entity IDs also need to survive exchange between offline installations.
  return (
    (globalThis as {crypto?: {randomUUID?: () => string}}).crypto?.randomUUID?.() ??
    [
      Date.now().toString(36),
      (++serial).toString(36),
      Math.random().toString(36).slice(2),
      Math.random().toString(36).slice(2),
    ].join('-')
  );
}
export function createTrack(index: number): Track {
  return {
    id: uid(),
    name: index === 0 ? 'Voice' : 'Track ' + (index + 1),
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    gain: 1,
    mute: false,
    solo: false,
  };
}
export function createProject(name = 'New project · ' + new Date().toLocaleString()): Project {
  return {
    id: uid(),
    name,
    revision: 1,
    updatedAt: Date.now(),
    tracks: [createTrack(0)],
    sources: [],
    clips: [],
    masterGain: 1,
    loop: null,
  };
}
export function duration(p: Project) {
  return p.clips.reduce((end, c) => Math.max(end, c.start + c.outFrame - c.inFrame), 0);
}
export function demoProject(sources: Source[]): Project {
  const project = createProject(demo.name);
  const byName = new Map(sources.map((source) => [source.name, source]));
  project.tracks = demo.stems.map((stem, index) => {
    const source = byName.get(stem.file);
    if (!source) throw new Error('Missing demo stem: ' + stem.file);
    const track = {...createTrack(index), name: stem.name, color: stem.color, gain: stem.volume};
    project.sources.push(source);
    for (const part of stem.clips) {
      const start = Math.round(part.start * RATE);
      project.clips.push({
        id: uid(),
        name: part.name,
        trackId: track.id,
        sourceId: source.id,
        start,
        inFrame: start,
        outFrame: Math.round(part.end * RATE),
        gain: 1,
        fadeIn: Math.round(part.fadeIn * RATE),
        fadeOut: Math.round(part.fadeOut * RATE),
      });
    }
    return track;
  });
  validateProject(project);
  return project;
}
function validFrames(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}
function validGain(n: number, max: number) {
  return Number.isFinite(n) && n >= 0 && n <= max;
}
function requireUnique(items: {id: string}[], label: string) {
  if (
    !Array.isArray(items) ||
    items.some((x) => !x || typeof x.id !== 'string' || !x.id) ||
    new Set(items.map((x) => x.id)).size !== items.length
  )
    throw new Error('Invalid ' + label + ' identifiers.');
}
export function validateProject(p: Project) {
  if (
    !p ||
    typeof p.id !== 'string' ||
    !p.id ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    !validFrames(p.revision) ||
    !validGain(p.masterGain, 1.5)
  )
    throw new Error('Invalid project metadata.');
  requireUnique(p.sources, 'source');
  requireUnique(p.tracks, 'track');
  requireUnique(p.clips, 'clip');
  for (const source of p.sources) {
    if (
      !validFrames(source.frames) ||
      source.frames === 0 ||
      !Array.isArray(source.peaks) ||
      typeof source.name !== 'string'
    )
      throw new Error('Invalid audio metadata.');
  }
  for (const track of p.tracks) {
    if (
      !validGain(track.gain, 1.5) ||
      typeof track.mute !== 'boolean' ||
      typeof track.solo !== 'boolean' ||
      typeof track.name !== 'string'
    )
      throw new Error('Invalid track settings.');
  }
  for (const clip of p.clips) {
    const source = p.sources.find((s) => s.id === clip.sourceId);
    const length = clip.outFrame - clip.inFrame;
    if (
      !source ||
      !p.tracks.some((t) => t.id === clip.trackId) ||
      !validFrames(clip.start) ||
      !validFrames(clip.inFrame) ||
      !validFrames(clip.outFrame) ||
      length <= 0 ||
      clip.outFrame > source.frames ||
      !validFrames(clip.start + length) ||
      !validGain(clip.gain, 2) ||
      !validFrames(clip.fadeIn) ||
      !validFrames(clip.fadeOut) ||
      clip.fadeIn > length ||
      clip.fadeOut > length
    )
      throw new Error('The clip has an invalid track, source range, fade or volume.');
  }
  if (p.loop && (!validFrames(p.loop.start) || !validFrames(p.loop.end) || p.loop.start >= p.loop.end))
    throw new Error('The loop end must follow its start.');
}
export function remainingSourceSlots(project: Project) {
  const remaining = MAX_SOURCES - project.sources.length;
  if (remaining <= 0)
    throw new Error('A project supports 252 sources. Remove a source or choose another project.');
  return remaining;
}

export function appendSources(project: Project, additions: Source[]) {
  const known = new Set(project.sources.map((source) => source.id));
  const sources = [...project.sources];
  for (const source of additions) {
    if (known.has(source.id)) continue;
    known.add(source.id);
    sources.push(source);
  }
  if (sources.length > MAX_SOURCES)
    throw new Error('A project supports 252 sources. Choose fewer files or another project.');
  return {...project, sources};
}

export function qualityLimit(p: Project): string | null {
  if (p.tracks.length > 8) return 'This version supports up to eight tracks.';
  if (p.clips.length > 128) return 'This version supports up to 128 clips.';
  if (duration(p) > MAX_PROJECT_FRAMES) return 'The arrangement limit is 30 minutes.';
  if (p.sources.some((s) => s.frames > 2 * 60 * 60 * RATE))
    return 'The source duration limit is two hours.';
  const hasSolo = p.tracks.some((t) => t.solo);
  const audible = new Set(p.tracks.filter((t) => (hasSolo ? t.solo : !t.mute)).map((t) => t.id));
  const events = p.clips
    .filter((c) => audible.has(c.trackId))
    .flatMap((c) => [
      [c.start, 1],
      [c.start + c.outFrame - c.inFrame, -1],
    ]);
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let voices = 0;
  for (const [, delta] of events)
    if ((voices += delta) > 32) return 'The arrangement limit is 32 voices playing at once.';
  return null;
}
