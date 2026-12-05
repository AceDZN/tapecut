import {splitClip} from '../src/editor/commands';
import {createProject, createTrack, currentExport, emptyLibrary, initialView, qualityLimit, RATE} from '../src/model';
import type {Clip, ExportRequest, Library, Output, Project} from '../src/model';
import {Repository} from '../src/repository';
import type {NativeCall} from '../src/repository';

const station = {
  id: 'station',
  name: 'Station.wav',
  frames: 12 * RATE,
  channels: 2,
  peaks: [0, 0.2, 0.4, 0],
};
const place = (p: Project): Clip => ({
  id: 'call',
  name: 'Call',
  trackId: p.tracks[0].id,
  sourceId: station.id,
  start: 6 * RATE,
  inFrame: 3 * RATE,
  outFrame: 6 * RATE,
  fadeIn: 0,
  fadeOut: 0,
  gain: 1,
});
function disk(initial: Library | null = null) {
  let state = initial;
  const saves: Library[] = [];
  const call: NativeCall = async <T>(action: string, payload?: object) => {
    if (action === 'load') return state as T;
    if (action === 'save') {
      state = JSON.parse(JSON.stringify((payload as {state: Library}).state));
      saves.push(state!);
      return null as T;
    }
    throw new Error('Unexpected ' + action);
  };
  return {call, saves};
}
test('placement, move, undo, mix and reopening preserve frames and asset ownership', async () => {
  const storage = disk(),
    repo = new Repository(storage.call);
  await repo.load();
  const p = createProject('First cut');
  p.sources = [station];
  await repo.add(p);
  await repo.edit(p.id, (current) => ({...current, clips: [place(current)]}));
  expect(repo.project(p.id).clips[0]).toMatchObject({start: 288000, inFrame: 144000, outFrame: 288000});
  await repo.travel(p.id, false);
  expect(repo.project(p.id).clips).toHaveLength(0);
  await repo.travel(p.id, true);
  await repo.edit(p.id, (current) => ({
    ...current,
    clips: current.clips.map((c) => ({...c, start: 9 * RATE})),
    tracks: current.tracks.map((t) => ({...t, mute: true, solo: true, gain: 0.5})),
  }));
  repo.setView(p.id, {workspace: 'Mix', playhead: 9 * RATE});
  await repo.flush();
  const fresh = new Repository(storage.call);
  await fresh.load();
  expect(fresh.project(p.id).clips[0]).toMatchObject({start: 432000, inFrame: 144000, outFrame: 288000});
  expect(fresh.project(p.id).tracks[0]).toMatchObject({mute: true, solo: true, gain: 0.5});
  expect(fresh.snapshot().library.views[p.id].playhead).toBe(432000);
  expect(fresh.canUndo(p.id)).toBe(false);
  expect(storage.saves.slice(1, 5).map((s) => s.projects[0].revision)).toEqual([2, 3, 4, 5]);
});
test('invalid ranges and a 33rd concurrent voice reject before persistence or history', async () => {
  const storage = disk(),
    repo = new Repository(storage.call);
  await repo.load();
  const p = createProject('Limits');
  p.sources = [station];
  p.clips = Array.from({length: 32}, (_, i) => ({...place(p), id: 'v' + i}));
  await repo.add(p);
  expect(() =>
    repo.edit(p.id, (current) => ({...current, clips: [...current.clips, place(p)]})),
  ).toThrow('32 voices');
  expect(() =>
    repo.edit(p.id, (current) => ({...current, clips: [{...place(p), outFrame: station.frames + 1}]})),
  ).toThrow('invalid');
  expect(repo.canUndo(p.id)).toBe(false);
  expect(storage.saves).toHaveLength(1);
  const newTrack = createTrack(1);
  const muted = {
    ...p,
    tracks: [...p.tracks, {...newTrack, mute: true}],
    clips: [...p.clips, {...place(p), trackId: newTrack.id}],
  };
  expect(qualityLimit(muted)).toBe(null);
  expect(qualityLimit({...muted, tracks: muted.tracks.map((t) => ({...t, solo: true}))})).toMatch(
    '32 voices',
  );
});
test('write errors retain visible edits, retry, and serialized writes are ordered', async () => {
  const storage = disk();
  let reject = false;
  const failing: NativeCall = async <T>(a: string, b?: object) => {
    if (reject && a === 'save') throw new Error('Storage full');
    return storage.call<T>(a, b);
  };
  const repo = new Repository(failing);
  await repo.load();
  const p = createProject('Before');
  await repo.add(p);
  reject = true;
  await expect(repo.edit(p.id, (v) => ({...v, name: 'Keep this edit'}))).rejects.toThrow();
  expect(repo.snapshot()).toMatchObject({saved: false, failure: 'Storage full'});
  expect(repo.project(p.id).name).toBe('Keep this edit');
  reject = false;
  await repo.flush();
  expect(repo.snapshot().saved).toBe(true);
  const first = repo.edit(p.id, (v) => ({...v, name: 'A'}));
  const second = repo.edit(p.id, (v) => ({...v, name: 'B'}));
  await Promise.all([first, second]);
  expect(storage.saves.slice(-2).map((s) => s.projects[0].name)).toEqual(['A', 'B']);
});
test('rollback uses a previous valid library, preserves unsupported newer data', async () => {
  const p = createProject('Night bus');
  p.sources = [station];
  p.clips = [place(p)];
  const old = {...emptyLibrary(), projects: [p]};
  const invalid = {...old, projects: [{...p, clips: [{...p.clips[0], sourceId: 'missing'}]}]};
  const fallback: NativeCall = async <T>(action: string) => (action === 'load' ? invalid : old) as T;
  const repo = new Repository(fallback);
  await repo.load();
  expect(repo.snapshot().recovered).toBe(true);
  expect(repo.project(p.id)).toEqual(p);
  const future: NativeCall = async <T>() => ({version: 2}) as T;
  const blocked = new Repository(future);
  await expect(blocked.load()).rejects.toThrow('compatible');
  expect(() => blocked.flush()).toThrow('before saving');
});
test('trash, restore and empty trash operate only on targeted projects', async () => {
  const storage = disk();
  const repo = new Repository(storage.call);
  await repo.load();
  const p = createProject('Keep'),
    q = createProject('Trash');
  await repo.add(p);
  await repo.add(q);
  await repo.trash(p.id);
  await repo.trash(p.id, true);
  await repo.trash(q.id);
  await repo.emptyTrash();
  expect(repo.snapshot().library.projects.map((x) => x.id)).toEqual([p.id]);
});

test('background waveform completion preserves edit history, identity, and revision', async () => {
  const backing = disk();
  const repo = new Repository(backing.call);
  await repo.load();
  const project = createProject('Long source');
  project.sources = [{...station, peaks: [], peakState: 'preparing'}];
  await repo.add(project);
  const partial = {
    id: station.id, peakState: 'preparing' as const, peaks: [],
    overviewFrames: 4 * RATE, overviewPeaks: [0.1],
  };
  await repo.refreshSources(project.id, [partial]);
  expect(repo.project(project.id).sources[0]).toMatchObject(partial);
  expect(backing.saves).toHaveLength(1);
  const update = {id: station.id, peakState: 'ready' as const, peaks: [0.1, 0.8, 0.3]};
  await repo.refreshSources(project.id, [update]);
  expect(repo.project(project.id)).toMatchObject({
    revision: project.revision,
    updatedAt: project.updatedAt,
    sources: [update],
  });
  expect(repo.canUndo(project.id)).toBe(false);
  await repo.refreshSources(project.id, [partial]);
  expect(repo.project(project.id).sources[0].overviewFrames).toBeUndefined();
  expect(repo.project(project.id).sources[0].overviewPeaks).toBeUndefined();
  expect(backing.saves).toHaveLength(2);
});

test('source imports respect remaining project capacity across batches', () => {
  const {appendSources, remainingSourceSlots} = require('../src/model') as typeof import('../src/model');
  const project = createProject('Full library');
  project.sources = Array.from({length: 251}, (_, index) => ({...station, id: 'source-' + index}));
  expect(remainingSourceSlots(project)).toBe(1);
  const full = appendSources(project, [station, station]);
  expect(full.sources).toHaveLength(252);
  expect(() => remainingSourceSlots(full)).toThrow('252 sources');
  expect(() => appendSources(full, [{...station, id: 'one-more'}])).toThrow('252 sources');
  expect(project.sources).toHaveLength(251);
});

test('splitting preserves outside fades and refuses cuts through an active envelope', () => {
  const project = createProject('Fade continuity');
  const original = {...place(project), fadeIn: 48000, fadeOut: 24000};
  expect(() => splitClip(original, original.start + 24000, 'right')).toThrow('inside a fade');
  expect(() => splitClip(original, original.start + 144000 - 12000, 'right')).toThrow('inside a fade');
  const [left, right] = splitClip(original, original.start + 72000, 'right');
  expect(left.fadeIn).toBe(48000);
  expect(right.fadeOut).toBe(24000);
  expect(left.outFrame).toBe(right.inFrame);
  expect(left.fadeOut + right.fadeIn).toBe(0);
});

test.each(['delete', 'empty', 'expire', 'legacy'])('%s releases an abandoned render and retains other projects', async (mode) => {
  const keep = createProject('Keep');
  const removed = createProject('Remove');
  removed.trashedAt = Date.now() - (mode === 'expire' ? 8 * 86400000 : 1);
  const file = {path: 'render.wav', name: 'render.wav', bytes: 168, revision: 1};
  const otherFile = {...file, projectId: keep.id};
  const deletedFile = {...file, projectId: removed.id};
  const initial: Library = {
    ...emptyLibrary(), projects: mode === 'legacy' ? [keep] : [keep, removed],
    views: {[removed.id]: initialView(), [keep.id]: initialView()},
    lastExport: deletedFile, exportsByProject: {[removed.id]: deletedFile, [keep.id]: otherFile},
    pendingExport: {
      project: removed, scope: 'project', start: 0, end: 48, format: 'wav',
      kbps: 192, normalize: true, name: 'render', jobId: 'interrupted',
    },
  };
  const storage = disk(initial);
  const cancelled: object[] = [];
  const repo = new Repository(async <T>(action: string, payload?: object) => {
    if (action === 'cancel') { cancelled.push(payload!); return null as T; }
    return storage.call<T>(action, payload);
  });
  await repo.load();
  if (mode === 'delete') await repo.remove(removed.id);
  if (mode === 'empty') await repo.emptyTrash();
  expect(cancelled).toEqual([{jobId: 'interrupted'}]);
  expect(storage.saves.at(-1)).toMatchObject({
    projects: [keep], lastExport: null, pendingExport: null,
  });
  expect(storage.saves.at(-1)?.exportsByProject).toEqual({[keep.id]: otherFile});
  expect(storage.saves.at(-1)?.views).toEqual({[keep.id]: initialView()});
});

test('the export sheet only reopens a file for the same project revision and mix scope', () => {
  const project = createProject('Mix');
  const output: Output = {projectId: project.id, revision: project.revision, scope: 'project',
    path: 'mix.wav', name: 'mix.wav', bytes: 192044};
  expect(currentExport(output, project, 'project')).toBe(output);
  expect(currentExport(output, {...project, revision: project.revision + 1}, 'project')).toBeNull();
  expect(currentExport(output, createProject('Another mix'), 'project')).toBeNull();
  expect(currentExport({...output, scope: 'selection'}, project, 'project')).toBeNull();
  expect(currentExport({...output, scope: 'loop'}, project, 'project')).toBeNull();
  expect(currentExport({...output, scope: 'selection'}, project, 'selection')).toBeNull();
  expect(currentExport({...output, scope: undefined}, project, 'project')).toBeNull();
});

test('a failed cancellation preserves the trashed project and its pending export for retry', async () => {
  const project = {...createProject('Recoverable'), trashedAt: Date.now()};
  const pending: ExportRequest = {
    project, scope: 'project', start: 0, end: 48, format: 'wav',
    kbps: 192, normalize: false, name: 'render', jobId: 'active',
  };
  const storage = disk({...emptyLibrary(), projects: [project], pendingExport: pending});
  let fail = true;
  const repo = new Repository(async <T>(action: string, payload?: object) => {
    if (action === 'cancel') {
      if (fail) throw new Error('Storage unavailable');
      return null as T;
    }
    return storage.call<T>(action, payload);
  });
  await repo.load();
  await expect(repo.remove(project.id)).rejects.toThrow('Storage unavailable');
  expect(storage.saves).toHaveLength(0);
  expect(repo.snapshot().library.pendingExport).toEqual(pending);
  expect(repo.project(project.id)).toEqual(project);
  fail = false;
  await repo.remove(project.id);
  expect(storage.saves.at(-1)).toMatchObject({projects: [], pendingExport: null});
});
