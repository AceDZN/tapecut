import {emptyLibrary, initialView, qualityLimit, validateProject} from './model';
import type {Library, Project, Source, ViewState} from './model';

export type SourceMetadata = Pick<Source, 'id' | 'peaks' | 'peakState' | 'previewFrames' | 'peakError' | 'overviewFrames' | 'overviewPeaks'>;
export type RepositoryState = {
  library: Library;
  ready: boolean;
  saved: boolean;
  failure: string | null;
  recovered?: boolean;
};
export type NativeCall = <T>(action: string, payload?: object) => Promise<T>;
type History = {past: Project[]; future: Project[]};
export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
const retention = 7 * 24 * 3600 * 1000;

export class Repository {
  private state: RepositoryState = {library: emptyLibrary(), ready: false, saved: false, failure: null};
  private listeners = new Set<() => void>();
  private histories = new Map<string, History>();
  private writes: Promise<void> = Promise.resolve();
  private sequence = 0;
  private recovering = false;
  private viewportTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(private call: NativeCall) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<RepositoryState>) {
    this.state = {...this.state, ...patch};
    this.listeners.forEach((listener) => listener());
  }
  async load() {
    if (this.state.ready) return;
    try {
      type Loaded = Library & {recoveredSave?: boolean};
      const raw = await this.call<Loaded | null>('load');
      if (raw !== null && raw.version !== 1)
        throw new Error('This project library needs a compatible version of TapeCut.');
      let lib = {...emptyLibrary(), ...raw};
      let recovered = !!raw?.recoveredSave;
      try {
        lib.projects.forEach(validateProject);
      } catch (e) {
        const previous = await this.call<Loaded | null>('loadPrevious').catch(() => null);
        if (!previous || previous.version !== 1) throw e;
        previous.projects.forEach(validateProject);
        lib = {...emptyLibrary(), ...previous};
        recovered = true;
      }
      const live = lib.projects.filter((p) => !p.trashedAt || p.trashedAt > Date.now() - retention);
      const ids = new Set(live.map((p) => p.id));
      if (ids.size !== live.length) throw new Error('Project library contains duplicate IDs.');
      this.recovering = recovered;
      delete lib.recoveredSave;
      this.publish({library: lib, ready: true, saved: true, failure: null, recovered});
      const referenced = [
        ...lib.projects.map((p) => p.id),
        ...Object.keys(lib.views),
        ...Object.keys(lib.exportsByProject ?? {}),
        lib.lastExport?.projectId,
        lib.pendingExport?.project.id,
      ];
      const obsolete = new Set(referenced.filter((id): id is string => !!id && !ids.has(id)));
      if (obsolete.size) await this.purgeProjects(obsolete);
    } catch (e) {
      this.publish({failure: reason(e)});
      throw e;
    }
  }
  private ensureReady() {
    if (!this.state.ready) throw new Error('Open the project library before saving changes.');
  }
  change(library: Library): Promise<void> {
    this.ensureReady();
    clearTimeout(this.viewportTimer);
    const seq = ++this.sequence;
    this.publish({library, saved: false});
    const write = this.writes
      .then(() =>
        this.call<null>('save', {state: this.recovering ? {...library, recoveredSave: true} : library}),
      )
      .then(() => {
        this.recovering = false;
        if (this.sequence === seq) this.publish({saved: true, failure: null});
      });
    this.writes = write.catch((e) => {
      if (this.sequence === seq) this.publish({saved: false, failure: reason(e)});
    });
    return write;
  }
  flush = () => this.change(this.state.library);
  project(id: string) {
    const project = this.state.library.projects.find((p) => p.id === id);
    if (!project) throw new Error('Project is unavailable.');
    return project;
  }
  private history(id: string) {
    let history = this.histories.get(id);
    if (!history) {
      history = {past: [], future: []};
      this.histories.set(id, history);
    }
    return history;
  }
  async attachIncoming(token: string, project: Project) {
    const lib = this.state.library;
    if (lib.consumedIncoming?.includes(token)) {
      await this.flush();
      return;
    }
    validateProject(project);
    const old = lib.projects.find((p) => p.id === project.id);
    if (old) {
      const h = this.history(old.id);
      h.past = [...h.past.slice(-49), old];
      h.future = [];
    }
    const projects = old
      ? lib.projects.map((p) => (p.id === old.id ? project : p))
      : [project, ...lib.projects];
    await this.change({
      ...lib,
      projects,
      consumedIncoming: [...(lib.consumedIncoming ?? []).slice(-127), token],
    });
  }
  canUndo = (id: string) => !!this.histories.get(id)?.past.length;
  canRedo = (id: string) => !!this.histories.get(id)?.future.length;
  private replaceProject(next: Project) {
    const library = this.state.library;
    return this.change({
      ...library,
      projects: library.projects.map((p) => (p.id === next.id ? next : p)),
    });
  }
  add(project: Project) {
    validateProject(project);
    if (this.state.library.projects.some((p) => p.id === project.id))
      throw new Error('This project ID is already in use.');
    return this.change({...this.state.library, projects: [project, ...this.state.library.projects]});
  }
  refreshSources(id: string, updates: SourceMetadata[]) {
    const project = this.project(id);
    const latest = new Map(updates.map((update) => [update.id, update]));
    let changed = false;
    let persist = false;
    const sources = project.sources.map((source) => {
      const update = latest.get(source.id);
      if (
        source.peakState !== 'preparing' || !update
      )
        return source;
      if (update.peakState === 'preparing') {
        const {overviewFrames, overviewPeaks} = update;
        if (typeof overviewFrames !== 'number' || !Number.isInteger(overviewFrames) ||
            overviewFrames <= (source.overviewFrames ?? 0) || overviewFrames >= source.frames ||
            !Array.isArray(overviewPeaks) || !overviewPeaks.length ||
            !overviewPeaks.every(peak => Number.isFinite(peak) && peak >= 0)) return source;
        changed = true;
        return {...source, overviewFrames, overviewPeaks};
      }
      if (update.peakState !== 'ready' && update.peakState !== 'failed') return source;
      if (
        !Array.isArray(update.peaks) ||
        !update.peaks.every((peak) => Number.isFinite(peak) && peak >= 0)
      )
        return source;
      changed = true;
      persist = true;
      return {
        ...source,
        peaks: update.peaks,
        overviewFrames: undefined,
        overviewPeaks: undefined,
        peakState: update.peakState,
        peakError: update.peakError,
        previewFrames: update.previewFrames,
      };
    });
    if (persist) return this.replaceProject({...project, sources});
    if (changed) {
      const library = this.state.library;
      this.publish({library: {...library, projects: library.projects.map(
        entry => entry.id === id ? {...project, sources} : entry,
      )}});
    }
    return Promise.resolve();
  }
  edit(id: string, change: (p: Project) => Project) {
    const current = this.project(id);
    const result = change(current);
    if (result === current) return Promise.resolve();
    const next = {...result, id, revision: current.revision + 1, updatedAt: Date.now()};
    validateProject(next);
    const blocked = qualityLimit(next);
    if (blocked) throw new Error(blocked);
    const h = this.history(id);
    h.past = [...h.past.slice(-49), current];
    h.future = [];
    return this.replaceProject(next);
  }
  travel(id: string, forwards: boolean) {
    const h = this.history(id),
      read = forwards ? h.future : h.past,
      write = forwards ? h.past : h.future;
    const prev = read.pop();
    if (!prev) return Promise.resolve();
    const current = this.project(id);
    write.push(current);
    return this.replaceProject({...prev, revision: current.revision + 1, updatedAt: Date.now()});
  }
  trash(id: string, restore = false) {
    const p = this.project(id);
    this.histories.delete(id);
    return this.replaceProject({
      ...p,
      trashedAt: restore ? undefined : Date.now(),
      updatedAt: Date.now(),
    });
  }
  remove(id: string) {
    const p = this.project(id);
    if (!p.trashedAt) throw new Error('Move this project to Trash first.');
    return this.purgeProjects(new Set([id]));
  }
  emptyTrash() {
    return this.purgeProjects(new Set(this.state.library.projects.filter((p) => p.trashedAt).map((p) => p.id)));
  }
  private async purgeProjects(ids: Set<string>) {
    const pending = this.state.library.pendingExport;
    const cancel = pending && ids.has(pending.project.id);
    if (cancel) await this.call('cancel', {jobId: pending.jobId});

    // The native cancellation can yield to a restore or to edits in another project.
    const lib = this.state.library;
    for (const project of lib.projects) if (!project.trashedAt) ids.delete(project.id);
    for (const id of ids) this.histories.delete(id);
    const kept = ([id]: [string, unknown]) => !ids.has(id);
    await this.change({
      ...lib,
      projects: lib.projects.filter((p) => !ids.has(p.id)),
      views: Object.fromEntries(Object.entries(lib.views).filter(kept)),
      exportsByProject: Object.fromEntries(Object.entries(lib.exportsByProject ?? {}).filter(kept)),
      lastExport: lib.lastExport?.projectId && ids.has(lib.lastExport.projectId) ? null : lib.lastExport,
      pendingExport: cancel && lib.pendingExport?.jobId === pending.jobId ? null : lib.pendingExport,
    });
  }
  setView(id: string, patch: Partial<ViewState>) {
    this.ensureReady();
    const lib = this.state.library;
    const view = {...(lib.views[id] ?? initialView()), ...patch};
    const library = {...lib, views: {...lib.views, [id]: view}};
    this.publish({library});
    clearTimeout(this.viewportTimer);
    this.viewportTimer = setTimeout(() => {
      void this.flush().catch(() => {});
    }, 240);
  }
}
