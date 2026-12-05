import demo from '../../packages/demo/trust-the-process.json';
import {demoProject, duration, RATE} from '../src/model';

const sources = demo.stems.map((stem) => ({
  id: stem.file,
  name: stem.file,
  frames: 64 * RATE,
  channels: 2,
  peaks: [0.2],
}));

test('the five bundled stems open in arrangement order regardless of import order', () => {
  const project = demoProject([...sources].reverse());
  expect(project.name).toBe('Trust the Process');
  expect(project.sources).toEqual(sources);
  expect(project.tracks.map((track) => track.name)).toEqual(['Lead vocals', 'Drums', 'Bass', 'Guitar', 'Keys']);
  expect(project.clips).toHaveLength(15);
  expect(duration(project)).toBe(64 * RATE);
  for (const [index, stem] of demo.stems.entries()) {
    const track = project.tracks[index];
    expect(track).toMatchObject({gain: stem.volume, color: stem.color});
    const clips = project.clips.filter((clip) => clip.trackId === track.id);
    expect(clips.map((clip) => clip.name)).toEqual(stem.clips.map((part) => part.name));
    stem.clips.forEach((part, i) => {
      expect(clips[i]).toMatchObject({
        sourceId: sources[index].id, start: part.start * RATE,
        inFrame: part.start * RATE, outFrame: part.end * RATE,
        fadeIn: Math.round(part.fadeIn * RATE), fadeOut: Math.round(part.fadeOut * RATE),
      });
    });
  }
});

test('an absent or truncated demo stem cannot produce a partial project', () => {
  expect(() => demoProject(sources.slice(1))).toThrow('0 Lead Vocals.mp3');
  expect(() => demoProject(sources.map((s) => ({...s, frames: RATE})))).toThrow('source range');
});
