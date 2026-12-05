import React from 'react';
import {act, create, type ReactTestRenderer} from 'react-test-renderer';
import {AppState} from 'react-native';
import {TapeProvider, useTape} from '../src/session';
import {createProject, emptyLibrary, RATE} from '../src/model';
import type {NativeCall} from '../src/repository';

const source = {
  id: 'station',
  name: 'Station.wav',
  frames: 12 * RATE,
  channels: 2,
  peaks: [0.1],
};
const project = createProject('Night bus');
project.sources = [source];
project.clips = [{
  id: 'call', name: 'Platform call', trackId: project.tracks[0].id, sourceId: source.id,
  start: 0, inFrame: 0, outFrame: 10 * RATE, gain: 1, fadeIn: 0, fadeOut: 0,
}];
const otherProject = {...project, id: 'other-project'};
async function mount(remote = false, transportStopReceipt = false) {
  let tape!: ReturnType<typeof useTape>, tree!: ReactTestRenderer;
  let frame = 0,
    playing = false;
  const events: string[] = [];
  const previews: {sourceId: string; start: number; end: number; loop: boolean; position?: number}[] = [];
  let auditionSource: string | undefined;
  let release: (() => void) | undefined;
  let owner: string | undefined,
    revision: number | undefined,
    loop = false;
  let holdTransport = false;
  let releaseTransport: (() => void) | undefined;
  let holdPlay = false;
  let releasePlay: (() => void) | undefined;
  let stopGeneration = 0;
  const native: NativeCall = async <T,>(action: string, payload?: object) => {
    const p = payload as {
      fromFrame: number;
      start: number;
      end: number;
      sourceId: string;
      position?: number;
      project: typeof project;
      loop: boolean;
    };
    events.push(action);
    let result: unknown = null;
    if (action === 'load') result = {...emptyLibrary(), projects: [project, otherProject]};
    if (action === 'capabilities') result = {mp3: false, remoteProjectTransport: remote, transportStopReceipt};
    if (action === 'play') {
      const generation = stopGeneration;
      if (holdPlay) {
        holdPlay = false;
        await new Promise<void>((r) => {
          releasePlay = r;
        });
      }
      if (transportStopReceipt && generation !== stopGeneration) return null as T;
      frame = p.fromFrame;
      playing = true;
      owner = p.project.id;
      revision = p.project.revision;
      loop = p.loop;
    }
    if (action === 'audition') {
      previews.push(p);
      owner = undefined;
      revision = undefined;
      if (!transportStopReceipt)
        await new Promise<void>((r) => {
          release = r;
        });
      auditionSource = p.sourceId;
      playing = true;
      frame = p.position ?? p.start;
    }
    if (action === 'stop') {
      stopGeneration++;
      if (transportStopReceipt && owner)
        result = {projectId: owner, frame: frame + (playing ? 120 : 0)};
      if (transportStopReceipt && auditionSource)
        result = {sourceId: auditionSource, frame: frame + (playing ? 120 : 0)};
      playing = false;
      owner = undefined;
      auditionSource = undefined;
      revision = undefined;
    }
    if (action === 'updatePlan' && owner === p.project.id) revision = p.project.revision;
    if (action === 'transport') {
      if (playing) frame += 480;
      result = {
        frame,
        playing,
        peak: 0.4,
        ...(remote && owner ? {projectId: owner, projectRevision: revision, loop} : {}),
      };
      if (holdTransport) {
        holdTransport = false;
        await new Promise<void>((r) => {
          releaseTransport = r;
        });
      }
    }
    return result as T;
  };
  function Read() {
    tape = useTape();
    return null;
  }
  await act(async () => {
    tree = create(
      <TapeProvider native={native}>
        <Read />
      </TapeProvider>,
    );
  });
  await act(async () => {
    tape.openProject(project.id);
  });
  return {
    get tape() {
      return tape;
    },
    events,
    previews,
    endPreview: () => {
      playing = false;
      frame = previews.at(-1)?.end ?? frame;
    },
    unblock: () => release?.(),
    holdNextTransport: () => {
      holdTransport = true;
    },
    releaseTransport: () => releaseTransport?.(),
    holdNextPlay: () => {
      holdPlay = true;
    },
    releasePlay: () => releasePlay?.(),
    remotelyPause: () => {
      playing = false;
    },
    remotelyResume: (id: string | undefined = owner, rev = revision) => {
      owner = id;
      revision = rev;
      playing = true;
    },
    nativeOwner: () => owner,
    nativeRevision: () => revision,
    finish: () => act(() => tree.unmount()),
  };
}
beforeEach(() => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});
test('playhead polling continues after a seek while playing', async () => {
  const app = await mount();
  await act(async () => {
    app.tape.play();
  });
  await act(async () => {
    jest.advanceTimersByTime(120);
  });
  await act(async () => {
    app.tape.seek(6 * RATE);
  });
  await act(async () => {
    jest.advanceTimersByTime(120);
  });
  expect(app.tape.playing).toBe('project');
  expect(app.tape.playhead).toBeGreaterThan(6 * RATE);
  app.finish();
});

test('rapid pause and resume starts at the native pause receipt', async () => {
  const app = await mount(true, true);
  await act(async () => {
    app.tape.toggleProjectPlayback(false);
  });
  await advance(110);
  const lastPolledFrame = app.tape.playhead;
  await act(async () => {
    app.tape.toggleProjectPlayback(false);
    app.tape.toggleProjectPlayback(false);
  });
  expect(app.tape.playing).toBe('project');
  expect(app.tape.playhead).toBe(lastPolledFrame + 120);
  app.finish();
});

test('leaving a playing project saves its final native frame for reopening', async () => {
  const app = await mount(true, true);
  await act(async () => { app.tape.play(); });
  await advance(110);
  const observed = app.tape.playhead;
  await act(async () => { app.tape.openProjects(); });
  await act(async () => { app.tape.openProject(project.id); });
  expect(app.tape.playing).toBeNull();
  expect(app.tape.playhead).toBe(observed + 120);
  app.finish();
});

test('play at the end of a newly placed ten-second clip restarts from zero', async () => {
  const app = await mount();
  await act(async () => {
    await app.tape.edit('Add ten-second clip', (p) => ({
      ...p,
      clips: [{
        id: 'ten-second',
        name: 'Station',
        trackId: p.tracks[0].id,
        sourceId: source.id,
        start: 0,
        inFrame: 0,
        outFrame: 10 * RATE,
        gain: 1,
        fadeIn: 0,
        fadeOut: 0,
      }],
    }));
    app.tape.seek(10 * RATE);
    app.tape.toggleProjectPlayback(false);
  });
  expect(app.tape.playing).toBe('project');
  expect(app.tape.playhead).toBe(0);
  app.finish();
});

test('the arrangement transport cancels a press while audio is preparing', async () => {
  const app = await mount(true, true);
  app.holdNextPlay();
  await act(async () => {
    app.tape.toggleProjectPlayback(false);
  });
  expect(app.tape.startingProject).toBe(true);
  const stopsBeforePause = app.events.filter((action) => action === 'stop').length;
  await act(async () => {
    app.tape.toggleProjectPlayback(false);
  });
  expect(app.events.filter((action) => action === 'stop')).toHaveLength(stopsBeforePause + 1);
  await act(async () => {
    app.releasePlay();
  });
  expect(app.tape.startingProject).toBe(false);
  expect(app.tape.playing).toBe(null);
  expect(app.nativeOwner()).toBeUndefined();
  app.finish();
});

test('rapid sampler pause and resume retains the loop range and resumes at the pause frame', async () => {
  const app = await mount(true, true);
  await act(async () => {
    app.tape.toggleAudition(source.id, RATE, 4 * RATE, true);
  });
  await advance(110);
  const lastPolledFrame = app.tape.sourcePlayhead;
  await act(async () => {
    app.tape.toggleAudition(source.id, RATE, 4 * RATE, true);
    app.tape.toggleAudition(source.id, RATE, 4 * RATE, true);
  });
  expect(app.previews.at(-1)).toEqual({
    sourceId: source.id, start: RATE, end: 4 * RATE, loop: true, position: lastPolledFrame + 120,
  });
  app.finish();
});

test('sampler starts at a changed range and restarts that range after natural end', async () => {
  const app = await mount(true, true);
  await act(async () => {
    app.tape.toggleAudition(source.id, RATE, 4 * RATE);
  });
  await advance(110);
  await act(async () => {
    app.tape.toggleAudition(source.id, RATE, 4 * RATE);
    app.tape.setRange({start: 2 * RATE, end: 4 * RATE});
    app.tape.toggleAudition(source.id, 2 * RATE, 4 * RATE);
  });
  expect(app.previews.at(-1)).toEqual({sourceId: source.id, start: 2 * RATE, end: 4 * RATE, loop: false});
  app.endPreview();
  await advance(110);
  expect(app.tape.playing).toBe(null);
  await act(async () => {
    app.tape.toggleAudition(source.id, 2 * RATE, 4 * RATE);
  });
  expect(app.tape.sourcePlayhead).toBe(2 * RATE);
  app.finish();
});
test('leaving the sampler during asynchronous preparation stops the old audition', async () => {
  const app = await mount();
  await act(async () => {
    app.tape.setActiveSourceId(source.id);
  });
  await act(async () => {
    app.tape.audition(source.id, 0, RATE);
  });
  await act(async () => {
    app.tape.setActiveSourceId(null);
    app.unblock();
  });
  expect(app.tape.playing).toBe(null);
  expect(app.events.at(-1)).toBe('stop');
  app.finish();
});

const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

test('native remote pause checkpoints and a matching resume restarts project polling', async () => {
  const app = await mount(true);
  await act(async () => {
    app.tape.play(true);
  });
  await advance(110);
  const pausedFrame = app.tape.playhead;
  app.remotelyPause();
  await advance(110);
  expect(app.tape.playing).toBe(null);
  expect(app.tape.playhead).toBe(pausedFrame);
  app.remotelyResume();
  await advance(510);
  expect(app.tape.playing).toBe('project');
  expect(app.tape.playhead).toBeGreaterThan(pausedFrame);
  expect(app.events.filter((e) => e === 'play')).toHaveLength(1);
  app.finish();
});

test('idle foreground ignores a preview, a different project and a stale revision', async () => {
  const app = await mount(true);
  app.remotelyResume(undefined, project.revision);
  await advance(510);
  expect(app.tape.playing).toBe(null);
  app.remotelyResume(otherProject.id, project.revision);
  await advance(510);
  expect(app.tape.playing).toBe(null);
  app.remotelyResume(project.id, project.revision - 1);
  await advance(510);
  expect(app.tape.playing).toBe(null);
  app.finish();
});

test('an edit updates the paused plan and Undo releases remote ownership', async () => {
  const app = await mount(true);
  await act(async () => {
    app.tape.play();
  });
  app.remotelyPause();
  await advance(110);
  await act(async () => {
    await app.tape.edit('Gain', (p) => ({...p, masterGain: 0.5}));
  });
  expect(app.nativeRevision()).toBe(project.revision + 1);
  app.remotelyResume();
  await advance(510);
  expect(app.tape.playing).toBe('project');
  app.remotelyPause();
  await advance(110);
  await act(async () => {
    app.tape.undo();
  });
  expect(app.nativeOwner()).toBeUndefined();
  expect(app.tape.project?.revision).toBe(project.revision + 2);
  app.finish();
});

test('switching projects drops stale transport responses and releases Apple playback', async () => {
  const app = await mount(true);
  app.remotelyResume(project.id, project.revision);
  app.holdNextTransport();
  await advance(510);
  await act(async () => {
    app.tape.openProject(otherProject.id);
  });
  await act(async () => {
    app.releaseTransport();
  });
  expect(app.nativeOwner()).toBeUndefined();
  expect(app.tape.project?.id).toBe(otherProject.id);
  expect(app.tape.playing).toBe(null);
  expect(app.tape.playhead).toBe(0);
  app.finish();
});

test('a late native start cannot override Stop or reattach idle polling', async () => {
  const app = await mount(true);
  app.holdNextPlay();
  await act(async () => {
    app.tape.play();
  });
  await advance(510);
  expect(app.tape.playing).toBe(null);
  await act(async () => {
    void app.tape.stop();
    app.releasePlay();
  });
  await advance(510);
  expect(app.events).toContain('stop');
  expect(app.nativeOwner()).toBeUndefined();
  expect(app.tape.playing).toBe(null);
  app.remotelyResume(project.id, project.revision);
  await advance(510);
  expect(app.tape.playing).toBe('project');
  app.finish();
});

test('foreground transition reconciles remote playback without waiting for the idle timer', async () => {
  const addListener = jest.spyOn(AppState, 'addEventListener');
  try {
    const app = await mount(true);
    AppState.currentState = 'background';
    app.remotelyResume(project.id, project.revision);
    await advance(510);
    expect(app.tape.playing).toBe(null);
    await act(async () => {
      AppState.currentState = 'active';
      for (const [event, handle] of addListener.mock.calls) {
        if (event === 'change') handle('active');
      }
    });
    expect(app.tape.playing).toBe('project');
    app.finish();
  } finally {
    addListener.mockRestore();
  }
});
