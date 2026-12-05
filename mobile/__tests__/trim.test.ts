import {trimClip} from '../src/editor/commands';
import {MIN_CLIP, RATE, samplerFocusViewport} from '../src/editor/frames';
import type {Clip} from '../src/model';

const clip: Clip = {
  id: 'clip', sourceId: 'source', trackId: 'track', name: 'Field recording',
  start: RATE, inFrame: RATE * 2, outFrame: RATE * 4,
  fadeIn: 0, fadeOut: 0, gain: 1,
};

test('trimming the left edge holds the timeline end and cannot extend before zero', () => {
  expect(trimClip(clip, 'start', RATE * 3, RATE * 5)).toMatchObject({
    start: RATE * 2, inFrame: RATE * 3, outFrame: RATE * 4,
  });
  expect(trimClip(clip, 'start', 0, RATE * 5)).toMatchObject({
    start: 0, inFrame: RATE, outFrame: RATE * 4,
  });
});

test('trimming the right edge respects both the source and minimum clip duration', () => {
  expect(trimClip(clip, 'end', RATE * 6, RATE * 5).outFrame).toBe(RATE * 5);
  expect(trimClip(clip, 'end', 0, RATE * 5).outFrame).toBe(clip.inFrame + MIN_CLIP);
  const short = {...clip, inFrame: 0, outFrame: MIN_CLIP - 1};
  expect(trimClip(short, 'end', 0, short.outFrame)).toEqual(short);
});

test('long-source sampler focus fits a short selection near either end of the file', () => {
  expect(samplerFocusViewport({start: 0, end: RATE * 10}, RATE * 3600))
    .toEqual({start: 0, end: RATE * 16});
  expect(samplerFocusViewport({start: RATE * 3595, end: RATE * 3600}, RATE * 3600))
    .toEqual({start: RATE * 3584, end: RATE * 3600});
});
