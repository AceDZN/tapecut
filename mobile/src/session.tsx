import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {AppState} from 'react-native';
import {
  appendSources,
  remainingSourceSlots,
  createProject,
  demoProject,
  duration,
  initialView,
  qualityLimit,
  RATE,
  uid,
  validateProject,
} from './model';
import type {
  ExportRequest,
  FrameRange,
  Output,
  Project,
  Scope,
  Source,
  Workspace,
  ViewState,
} from './model';
import {native as bridge} from './native';
import {Repository, reason} from './repository';
import type {NativeCall, SourceMetadata} from './repository';

type Sheet = 'import' | 'export' | 'settings' | 'incoming' | 'missing' | null;
type Incoming = {name: string; token: string; kind: 'media' | 'bundle'};
type Capabilities = {
  mp3: boolean;
  background?: boolean;
  relink?: boolean;
  importJobs?: boolean;
  waveformTiles?: boolean;
  sourceMetadata?: boolean;
  windowLayout?: boolean;
  remoteProjectTransport?: boolean;
  transportStopReceipt?: boolean;
};
type Transport = {
  playing: boolean;
  frame: number;
  peak?: number;
  message?: string;
  trackPeaks?: Record<string, number>;
  projectId?: string;
  projectRevision?: number;
  loop?: boolean;
};
type Preview = {sourceId: string; start: number; end: number; frame?: number};
type StopPosition = Pick<Transport, 'projectId' | 'frame'> & {sourceId?: string};
const idle = {playing: false, frame: 0, peak: 0, trackPeaks: {}};
function useSession(native: NativeCall) {
  const [repo] = useState(() => new Repository(native));
  const {library, ready, saved, failure} = useSyncExternalStore(
    repo.subscribe,
    repo.snapshot,
    repo.snapshot,
  );
  const [projectId, setProjectId] = useState<string | null>(null);
  const project = library.projects.find((p) => p.id === projectId && !p.trashedAt) ?? null;
  const viewState = (projectId && library.views[projectId]) || initialView();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [exportScope, setExportScope] = useState<Scope>('project');
  const [capabilities, setCapabilities] = useState<Capabilities>({
    mp3: false,
  });
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const dismissed = useRef(new Set<string>());
  const [missingSourceIds, setMissingSourceIds] = useState<string[]>([]);
  const [sourceCheck, setSourceCheck] = useState(0);
  const missingDismissed = useRef('');
  const sourceKey = JSON.stringify(project?.sources.map((s) => s.id) ?? []);
  useEffect(() => {
    setMissingSourceIds([]);
    if (!capabilities.relink || !projectId) return;
    let current = true;
    const ids: string[] = JSON.parse(sourceKey);
    const inspect = async () => {
      const missing: string[] = [];
      for (let start = 0; start < ids.length; start += 250) {
        const found = await native<{missing: string[]}>('sourceStatus', {
          sourceIds: ids.slice(start, start + 250),
        });
        missing.push(...found.missing);
      }
      if (current) setMissingSourceIds(missing);
    };
    void inspect().catch((e) => {
      if (current) visibleError(reason(e));
    });
    return () => {
      current = false;
    };
  }, [native, capabilities.relink, projectId, sourceKey, sourceCheck]);
  const preparingKey = JSON.stringify(
    project?.sources
      .filter((source) => source.peakState === 'preparing')
      .map((source) => source.id) ?? [],
  );
  useEffect(() => {
    const ids: string[] = JSON.parse(preparingKey);
    if (!capabilities.sourceMetadata || !projectId || !ids.length) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const hydrate = async () => {
      try {
        for (let start = 0; start < ids.length && active; start += 250) {
          const result = await native<{sources: SourceMetadata[]}>('sourceMetadata', {
            sourceIds: ids.slice(start, start + 250),
          });
          if (active) await repo.refreshSources(projectId, result.sources);
        }
      } finally {
        if (active)
          timer = setTimeout(() => {
            void hydrate().catch(() => {});
          }, 1500);
      }
    };
    void hydrate().catch(() => {});
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [capabilities.sourceMetadata, preparingKey, projectId, native, repo]);
  const missingKey = JSON.stringify([projectId, ...missingSourceIds]);
  useEffect(() => {
    if (!sheet && missingSourceIds.length && missingDismissed.current !== missingKey) {
      missingDismissed.current = missingKey;
      setSheet('missing');
    }
  }, [sheet, missingSourceIds, missingKey]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, visibleError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<'project' | 'source' | null>(null);
  const [startingProject, setStartingProject] = useState(false);
  const [startingSource, setStartingSource] = useState<string | null>(null);
  const activePreview = useRef<Preview | null>(null);
  const pausedPreview = useRef<Preview | null>(null);
  const [transport, setTransport] = useState<Transport>(idle);
  const [sourcePlayhead, setSourcePlayhead] = useState(0);
  const audioToken = useRef(0);
  const seekRevisions = useRef(new Map<string, number>());
  const [audioGeneration, setAudioGeneration] = useState(0);
  const pendingAudio = useRef<number | null>(null);
  const audioQueue = useRef(Promise.resolve());
  const looping = useRef(false);
  const audioOwner = useRef<'project' | 'source' | null>(null);
  const activeId = useRef<string | null>(null);
  const pendingOperation = useRef(false);
  const currentLib = () => repo.snapshot().library;
  const observe = (action: () => Promise<unknown>) => {
    try {
      void action().catch((e) => visibleError(reason(e)));
    } catch (e) {
      visibleError(reason(e));
    }
  };
  const enqueueAudio = useCallback((fn: () => Promise<void>) => {
    const task = audioQueue.current.then(fn);
    audioQueue.current = task.catch(() => {});
    return task;
  }, []);
  const stop = useCallback(
    (recordPlayhead = true, onPosition?: (receipt: StopPosition) => void) => {
      const token = ++audioToken.current;
      const wasProject = audioOwner.current === 'project',
        id = activeId.current;
      const positionRevision = id ? seekRevisions.current.get(id) : undefined;
      pendingAudio.current = token;
      audioOwner.current = null;
      activePreview.current = null;
      if (!onPosition) pausedPreview.current = null;
      setStartingProject(false);
      setStartingSource(null);
      setPlaying(null);
      setTransport(idle);
      setAudioGeneration(token);
      // Android can invalidate a start that is still preparing source data.
      // Apply its receipt in queue order so the next Play sees the paused frame.
      const nativeStop = capabilities.transportStopReceipt ? native<StopPosition | null>('stop') : null;
      void nativeStop?.catch(() => {});
      return enqueueAudio(async () => {
        let receipt: StopPosition | null | undefined;
        if (
          !capabilities.transportStopReceipt &&
          recordPlayhead &&
          (wasProject || (id && capabilities.remoteProjectTransport))
        )
          receipt = await native<StopPosition>('transport').catch(() => undefined);
        receipt = (await (nativeStop ?? native<StopPosition | null>('stop'))) ?? receipt;
        if (receipt) onPosition?.(receipt);
        if (
          recordPlayhead &&
          receipt &&
          id &&
          repo.snapshot().library.projects.some((item) => item.id === id && !item.trashedAt) &&
          positionRevision === seekRevisions.current.get(id) &&
          (receipt.projectId === id || (wasProject && !capabilities.transportStopReceipt && !receipt.projectId)) &&
          Number.isSafeInteger(receipt.frame) &&
          receipt.frame >= 0
        )
          repo.setView(id, {playhead: receipt.frame});
      })
        .catch((e) => visibleError(reason(e)))
        .finally(() => {
          if (pendingAudio.current === token) pendingAudio.current = null;
        });
    },
    [capabilities.remoteProjectTransport, capabilities.transportStopReceipt, enqueueAudio, native, repo],
  );
  const checkIncoming = useCallback(async () => {
    const value = await native<Incoming | null>('incoming');
    if (!value) return;
    if (repo.snapshot().saved && repo.snapshot().library.consumedIncoming?.includes(value.token)) {
      await native('dismissIncoming', {token: value.token});
      return;
    }
    if (!dismissed.current.has(value.token))
      setIncoming((old) => (old?.token === value.token ? old : value));
  }, [native, repo]);
  useEffect(() => {
    if (incoming && !sheet && !pendingOperation.current) setSheet('incoming');
  }, [incoming, sheet, busy]);
  const boot = useCallback(async () => {
    try {
      await repo.load();
      if (repo.snapshot().recovered)
        visibleError(
          'TapeCut recovered the previous saved project library. Review your most recent edit.',
        );
      const pending = repo.snapshot().library.pendingExport;
      if (
        pending &&
        repo.snapshot().library.projects.some((p) => p.id === pending.project.id && !p.trashedAt)
      ) {
        activeId.current = pending.project.id;
        setProjectId(pending.project.id);
        setExportScope(pending.scope);
        setSheet('export');
      }
      const caps = await native<Capabilities>('capabilities');
      setCapabilities(caps);
      if (caps.background)
        await native('background', {
          enabled: repo.snapshot().library.settings.background,
        });
      await checkIncoming();
    } catch (e) {
      visibleError(reason(e));
    }
  }, [repo, native, checkIncoming]);
  useEffect(() => {
    void boot();
  }, [boot]);
  useEffect(() => {
    let readingInbox = false;
    const inboxTimer = setInterval(async () => {
      if (
        !repo.snapshot().ready ||
        AppState.currentState !== 'active' ||
        readingInbox ||
        pendingOperation.current
      )
        return;
      readingInbox = true;
      try {
        await checkIncoming();
      } catch {
        /* Retry delivery on the next foreground check. */
      } finally {
        readingInbox = false;
      }
    }, 1800);
    const subscription = AppState.addEventListener('change', (state) => {
      if (!repo.snapshot().ready) return;
      if (state === 'active') {
        void checkIncoming().catch((e) => visibleError(reason(e)));
        return;
      }
      if (state === 'background') void repo.flush().catch((e) => visibleError(reason(e)));
    });
    return () => {
      subscription.remove();
      clearInterval(inboxTimer);
    };
  }, [repo, checkIncoming]);
  useEffect(() => {
    const remote = capabilities.remoteProjectTransport;
    if (!playing && (!remote || !projectId)) return;
    let alive = true,
      polling = false;
    const token = audioToken.current;
    const poll = async () => {
      if (
        !alive ||
        polling ||
        pendingAudio.current !== null ||
        token !== audioToken.current ||
        (!playing && AppState.currentState !== 'active')
      )
        return;
      polling = true;
      try {
        const t = await native<Transport>('transport');
        if (!alive || token !== audioToken.current || pendingAudio.current !== null) return;
        if (!playing) {
          const current = repo
            .snapshot()
            .library.projects.find((p) => p.id === projectId && !p.trashedAt);
          if (
            AppState.currentState === 'active' &&
            t.playing &&
            current &&
            current.id === activeId.current &&
            t.projectId === current.id &&
            t.projectRevision === current.revision
          ) {
            setTransport(t);
            looping.current = t.loop === true;
            audioOwner.current = 'project';
            setPlaying('project');
          }
          return;
        }
        setTransport(t);
        if (playing === 'source') setSourcePlayhead(t.frame);
        if (!t.playing) {
          if (playing === 'source') activePreview.current = null;
          if (t.message) visibleError(t.message);
          if (playing === 'project' && projectId && Number.isSafeInteger(t.frame))
            repo.setView(projectId, {playhead: t.frame});
          audioOwner.current = null;
          setPlaying(null);
        }
      } catch (e) {
        if (alive && playing && token === audioToken.current && pendingAudio.current === null) {
          void stop();
          visibleError(reason(e));
        }
      } finally {
        polling = false;
      }
    };
    const timer = setInterval(poll, playing ? 100 : 500);
    const subscription = remote
      ? AppState.addEventListener('change', (state) => {
          if (state === 'active') void poll();
        })
      : undefined;
    if (remote && !playing) void poll();
    return () => {
      alive = false;
      clearInterval(timer);
      subscription?.remove();
    };
  }, [
    playing,
    audioGeneration,
    capabilities.remoteProjectTransport,
    native,
    repo,
    projectId,
    stop,
  ]);
  const choose = (id: string | null) => {
    if (activeId.current !== id) {
      void stop();
      setMissingSourceIds([]);
      missingDismissed.current = '';
    }
    activeId.current = id;
    setProjectId(id);
    setSheet(null);
    visibleError(null);
  };
  const updateView = (patch: Partial<ViewState>) => {
    if (projectId) repo.setView(projectId, patch);
  };
  const play = (loop = false, at?: number) => {
    const project = currentLib().projects.find(
      (item) => item.id === activeId.current && !item.trashedAt,
    );
    if (!project) return;
    const issue = qualityLimit(project);
    if (issue) {
      visibleError(issue);
      return;
    }
    const end = duration(project);
    if (!end) return;
    const runningFrame =
      audioOwner.current === 'project' && playing === 'project' ? transport.frame : undefined;
    const token = ++audioToken.current;
    pendingAudio.current = token;
    audioOwner.current = 'project';
    activePreview.current = null;
    pausedPreview.current = null;
    setStartingSource(null);
    setStartingProject(true);
    looping.current = loop;
    observe(() =>
      enqueueAudio(async () => {
        if (token !== audioToken.current) return;
        let fromFrame = at ?? runningFrame ?? currentLib().views[project.id]?.playhead ?? 0;
        if (fromFrame >= end) fromFrame = 0;
        if (loop && project.loop && (fromFrame < project.loop.start || fromFrame >= project.loop.end))
          fromFrame = project.loop.start;
        try {
          await native('play', {project, fromFrame, loop});
        } catch (e) {
          if (token === audioToken.current) {
            await native('stop').catch(() => {});
            if (token === audioToken.current) {
              audioOwner.current = null;
              setStartingProject(false);
              setAudioGeneration(token);
              setPlaying(null);
            }
          }
          if (token === audioToken.current) throw e;
          return;
        } finally {
          if (pendingAudio.current === token) pendingAudio.current = null;
        }
        if (token === audioToken.current) {
          setTransport({...idle, playing: true, frame: fromFrame});
          audioOwner.current = 'project';
          setAudioGeneration(token);
          setPlaying('project');
          setStartingProject(false);
        }
      }),
    );
  };
  const audition = (sourceId: string, start: number, end: number, loop = false, resume = false) => {
    const checkpoint = resume ? pausedPreview.current : null;
    pausedPreview.current = null;
    activePreview.current = {sourceId, start, end};
    const token = ++audioToken.current;
    pendingAudio.current = token;
    audioOwner.current = 'source';
    setStartingProject(false);
    if (capabilities.transportStopReceipt) setStartingSource(sourceId);
    observe(() =>
      enqueueAudio(async () => {
        if (token !== audioToken.current) return;
        const position = checkpoint?.sourceId === sourceId && checkpoint.start === start && checkpoint.end === end
          ? checkpoint.frame ?? start : start;
        try {
          await native('audition', {sourceId, start, end, loop, ...(position !== start ? {position} : {})});
        } catch (e) {
          if (token === audioToken.current) {
            await native('stop').catch(() => {});
            if (token === audioToken.current) {
              audioOwner.current = null;
              activePreview.current = null;
              setStartingSource(null);
              setAudioGeneration(token);
              setPlaying(null);
            }
          }
          if (token === audioToken.current) throw e;
          return;
        } finally {
          if (pendingAudio.current === token) pendingAudio.current = null;
        }
        if (token === audioToken.current) {
          setTransport({...idle, playing: true, frame: position});
          setSourcePlayhead(position);
          setStartingSource(null);
          audioOwner.current = 'source';
          setAudioGeneration(token);
          setPlaying('source');
        }
      }),
    );
  };
  const toggleAudition = (sourceId: string, start: number, end: number, loop = false) => {
    const current = activePreview.current;
    if (audioOwner.current !== 'source' || current?.sourceId !== sourceId) {
      audition(sourceId, start, end, loop, capabilities.transportStopReceipt);
      return;
    }
    if (!capabilities.transportStopReceipt) {
      void stop();
      return;
    }
    pausedPreview.current = current;
    void stop(false, (receipt) => {
      if (receipt.sourceId === current.sourceId && receipt.frame >= current.start && receipt.frame < current.end)
        current.frame = receipt.frame;
    });
  };
  const provisional = useRef<Project | null>(null);
  const previewInFlight = useRef(false);
  const previewEdit = (transform: (p: Project) => Project) => {
    if (!projectId || audioOwner.current !== 'project') return;
    provisional.current = transform(repo.project(projectId));
    if (previewInFlight.current) return;
    previewInFlight.current = true;
    observe(() =>
      enqueueAudio(async () => {
        try {
          while (
            provisional.current &&
            activeId.current === projectId &&
            audioOwner.current === 'project'
          ) {
            const next = provisional.current;
            provisional.current = null;
            await native('updatePlan', {project: next, provisional: true});
          }
        } finally {
          previewInFlight.current = false;
        }
      }),
    );
  };
  const syncCommittedPlan = (id: string) => {
    const token = audioToken.current;
    return enqueueAudio(async () => {
      if (
        token === audioToken.current &&
        activeId.current === id &&
        (audioOwner.current === 'project' || capabilities.remoteProjectTransport)
      ) {
        await native('updatePlan', {project: repo.project(id)});
      }
    }).catch(async (e) => {
      if (token === audioToken.current && activeId.current === id) {
        await stop();
        visibleError(reason(e));
      }
    });
  };
  const edit = async (_label: string, transform: (p: Project) => Project) => {
    if (!projectId) return false;
    provisional.current = null;
    try {
      const saving = repo.edit(projectId, transform);
      await Promise.all([saving, syncCommittedPlan(projectId)]);
      return true;
    } catch (e) {
      if (activeId.current === projectId) await stop();
      visibleError(reason(e));
      return false;
    }
  };
  const runBusy = async <T,>(label: string, fn: () => Promise<T>) => {
    if (pendingOperation.current) throw new Error('Finish the current operation first.');
    pendingOperation.current = true;
    setBusy(label);
    try {
      return await fn();
    } finally {
      pendingOperation.current = false;
      setBusy(null);
    }
  };
  const addSources = async (id: string, sources: Source[]) => {
    if (!sources.length) return;
    const saving = repo.edit(id, (p) => appendSources(p, sources));
    await Promise.all([saving, syncCommittedPlan(id)]);
    choose(id);
    repo.setView(id, {
      workspace: 'Samples',
      activeSourceId: sources[0].id,
      range: {start: 0, end: Math.min(10 * RATE, sources[0].frames)},
      selectedIds: [],
    });
  };
  const importedProject = async (p: Project) => {
    validateProject(p);
    const next = {
      ...p,
      id: uid(),
      updatedAt: Date.now(),
      trashedAt: undefined,
    };
    await repo.add(next);
    choose(next.id);
  };
  const projectView = project ? ('editor' as const) : ('projects' as const);
  return {
    native,
    ready,
    saved,
    saveError: failure,
    error,
    visibleError,
    busy,
    playing,
    startingProject,
    startingSource,
    sourcePlayhead,
    peak: playing ? (transport.peak ?? 0) : 0,
    trackPeaks: playing ? (transport.trackPeaks ?? {}) : {},
    missingSourceIds,
    openMissing: () => setSheet('missing'),
    relink: async (id: string) => {
      const restored = await native<boolean>('relink', {sourceId: id});
      if (restored) {
        setMissingSourceIds((ids) => ids.filter((v) => v !== id));
        setSourceCheck((v) => v + 1);
      }
      return restored;
    },
    project,
    projects: library.projects,
    projectViewState: (id: string) => library.views[id],
    settings: library.settings,
    view: projectView,
    sheet,
    incoming,
    capabilities,
    workspace: viewState.workspace,
    setWorkspace: (workspace: Workspace) => updateView({workspace}),
    activeSourceId: viewState.activeSourceId,
    setActiveSourceId: (id: string | null) => {
      const s = project?.sources.find((v) => v.id === id);
      if (audioOwner.current === 'source' && id !== viewState.activeSourceId) void stop();
      updateView(
        s && id !== viewState.activeSourceId
          ? {
              activeSourceId: id,
              range: {start: 0, end: Math.min(s.frames, 10 * RATE)},
            }
          : {activeSourceId: id},
      );
    },
    range: viewState.range,
    setRange: (range: FrameRange) => {
      const previous = pausedPreview.current;
      if (previous && (range.start !== previous.start || range.end !== previous.end))
        pausedPreview.current = null;
      updateView({range});
    },
    selectedIds: viewState.selectedIds,
    setSelectedIds: (selectedIds: string[]) => updateView({selectedIds}),
    playhead: playing === 'project' ? transport.frame : viewState.playhead,
    seek: (frame: number) => {
      if (projectId) seekRevisions.current.set(projectId, (seekRevisions.current.get(projectId) ?? 0) + 1);
      const to = Math.max(0, Math.round(frame));
      if (audioOwner.current === 'project') play(looping.current, to);
      else if (capabilities.remoteProjectTransport && audioOwner.current !== 'source')
        void stop(false);
      updateView({playhead: to});
    },
    play,
    toggleProjectPlayback: (loop: boolean) => {
      if (audioOwner.current === 'project') void stop();
      else play(loop);
    },
    audition,
    toggleAudition,
    stop,
    edit,
    previewEdit,
    cancelPreview: () => previewEdit((p) => p),
    editorPrefs: viewState.editorPrefs ?? {},
    setEditorPrefs: (patch: Record<string, number | string | boolean>) => {
      if (projectId)
        repo.setView(projectId, {
          editorPrefs: {
            ...currentLib().views[projectId]?.editorPrefs,
            ...patch,
          },
        });
    },
    undo: () => {
      if (projectId) {
        void stop();
        observe(() => repo.travel(projectId, false));
      }
    },
    redo: () => {
      if (projectId) {
        void stop();
        observe(() => repo.travel(projectId, true));
      }
    },
    canUndo: !!projectId && repo.canUndo(projectId),
    canRedo: !!projectId && repo.canRedo(projectId),
    openProjects: () => choose(null),
    openProject: (id: string) => choose(id),
    openImport: () => setSheet('import'),
    openSettings: () => setSheet('settings'),
    closeSheet: () => setSheet(null),
    openExport: (scope: Scope = 'project') => {
      setExportScope(scope);
      setSheet('export');
    },
    exportScope,
    newProject: () =>
      runBusy('Creating project…', async () => {
        const p = createProject();
        await repo.add(p);
        choose(p.id);
        setSheet('import');
      }),
    tryDemo: () =>
      runBusy('Preparing demo audio…', async () => {
        const p = demoProject(await native<Source[]>('demo'));
        await repo.add(p);
        const verse = p.clips[0];
        repo.setView(p.id, {
          playhead: 0,
          selectedIds: [verse.id],
          activeSourceId: verse.sourceId,
          range: {start: verse.inFrame, end: verse.outFrame},
        });
        choose(p.id);
      }),
    renameProject: async (id: string, name: string) => {
      const saving = repo.edit(id, (p) => ({...p, name: name.trim()}));
      await Promise.all([saving, syncCommittedPlan(id)]);
    },
    duplicateProject: async (id: string) => {
      const p = repo.project(id);
      const copy = {
        ...p,
        id: uid(),
        revision: 1,
        name: p.name + ' copy',
        updatedAt: Date.now(),
        trashedAt: undefined,
      };
      await repo.add(copy);
    },
    trashProject: async (id: string) => {
      if (activeId.current === id) choose(null);
      await repo.trash(id);
    },
    restoreProject: (id: string) => repo.trash(id, true),
    deleteProject: (id: string) => repo.remove(id),
    emptyTrash: () => repo.emptyTrash(),
    setBackground: async (enabled: boolean) => {
      await native('background', {enabled});
      await repo.change({
        ...currentLib(),
        settings: {...currentLib().settings, background: enabled},
      });
    },
    importMedia: (kind: 'files' | 'videos', jobId = uid()) =>
      runBusy('Importing audio…', async () => {
        if (!projectId) throw new Error('Open a project before importing audio.');
        const maxSources = remainingSourceSlots(repo.project(projectId));
        const sources = await native<Source[] | null>('importMedia', {
          kind,
          jobId,
          maxSources,
        });
        if (sources?.length) {
          await addSources(projectId, sources);
          if (capabilities.importJobs) {
            const job = await native<{
              items?: {name: string; error?: string}[];
            }>('job', {jobId}).catch(() => null);
            const failures = job?.items?.filter((item) => item.error);
            if (failures?.length)
              visibleError(failures.map((item) => item.name + ' · ' + item.error).join('\n'));
          }
        }
      }),
    importBundle: () =>
      runBusy('Opening project file…', async () => {
        const p = await native<Project | null>('importBundle');
        if (p) await importedProject(p);
      }),
    exportBundle: (id: string) =>
      runBusy('Preparing project file…', () =>
        native<Output>('exportBundle', {project: repo.project(id)}),
      ),
    dismissIncoming: () => {
      if (incoming) {
        dismissed.current.add(incoming.token);
        void native('dismissIncoming', {token: incoming.token}).catch(() => {});
      }
      setIncoming(null);
      setSheet(null);
    },
    acceptIncoming: (id?: string) =>
      runBusy('Importing shared file…', async () => {
        if (!incoming) return;
        const token = incoming.token;
        if (currentLib().consumedIncoming?.includes(token)) {
          await repo.flush();
          await native('dismissIncoming', {token});
          setIncoming(null);
          setSheet(null);
          return;
        }
        if (id && incoming.kind === 'media') remainingSourceSlots(repo.project(id));
        const result = await native<Project | Source[]>('importIncoming', {
          token,
        });
        if (Array.isArray(result)) {
          if (!result.length) throw new Error('No audio was imported.');
          const p = id ? repo.project(id) : createProject();
          const next = {
            ...appendSources(p, result),
            revision: id ? p.revision + 1 : p.revision,
            updatedAt: Date.now(),
          };
          await repo.attachIncoming(token, next);
          repo.setView(next.id, {
            workspace: 'Samples',
            activeSourceId: result[0].id,
            range: {start: 0, end: Math.min(result[0].frames, 10 * RATE)},
          });
          choose(next.id);
        } else {
          const p = {
            ...result,
            id: uid(),
            updatedAt: Date.now(),
            trashedAt: undefined,
          };
          await repo.attachIncoming(token, p);
          choose(p.id);
        }
        dismissed.current.add(token);
        setIncoming(null);
        await native('dismissIncoming', {token}).catch(() => {});
      }),
    lastExport: projectId
      ? (library.exportsByProject?.[projectId] ??
        (library.lastExport?.projectId === projectId ? library.lastExport : null))
      : null,
    setLastExport: (output: Output | null) => {
      const lib = currentLib(),
        exportsByProject = {...lib.exportsByProject};
      const id = output?.projectId ?? projectId;
      if (id) {
        if (output) exportsByProject[id] = output;
        else delete exportsByProject[id];
      }
      return repo.change({
        ...lib,
        lastExport: output,
        exportsByProject,
        pendingExport: output ? null : lib.pendingExport,
      });
    },
    pendingExport: library.pendingExport,
    setPendingExport: (request: ExportRequest | null) =>
      repo.change({...currentLib(), pendingExport: request}),
    retrySave: () => (ready ? repo.flush() : boot()),
  };
}
type Session = ReturnType<typeof useSession>;
const Context = createContext<Session | null>(null);
export function TapeProvider({
  children,
  native = bridge,
}: {
  children: React.ReactNode;
  native?: NativeCall;
}) {
  const session = useSession(native);
  return <Context.Provider value={session}>{children}</Context.Provider>;
}
export function useTape(inProject: true): Session & {project: Project};
export function useTape(): Session;
export function useTape(inProject = false) {
  const value = useContext(Context);
  if (!value || (inProject && !value.project)) throw new Error('TapeCut workspace is unavailable.');
  return value;
}
