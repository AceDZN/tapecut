import {uid, type Clip, type Project} from '../model';
import {clampFrame, MAX_ARRANGEMENT, MIN_CLIP} from './frames';

export const clipLength = (clip: Clip) => clip.outFrame - clip.inFrame;
export const clipEnd = (clip: Clip) => clip.start + clipLength(clip);

export function updateClips(project: Project, ids: readonly string[], change: (clip: Clip) => Clip) {
  let changed = false;
  const clips = project.clips.map(clip => {
    if (!ids.includes(clip.id)) return clip;
    const next = change(clip);
    if (next === clip || (
      next.id === clip.id && next.sourceId === clip.sourceId && next.trackId === clip.trackId &&
      next.name === clip.name && next.start === clip.start && next.inFrame === clip.inFrame &&
      next.outFrame === clip.outFrame && next.gain === clip.gain &&
      next.fadeIn === clip.fadeIn && next.fadeOut === clip.fadeOut
    )) return clip;
    changed = true;
    return next;
  });
  return changed ? {...project, clips} : project;
}

export function trimClip(clip: Clip, boundary: 'start' | 'end', value: number, sourceFrames: number) {
  // Moving the source-in edge also moves the timeline start, keeping the other edge fixed.
  const minimum = Math.min(MIN_CLIP, clipLength(clip));
  const inFrame = boundary === 'start' ? clampFrame(value, Math.max(0, clip.inFrame - clip.start), clip.outFrame - minimum) : clip.inFrame;
  const outFrame = boundary === 'end' ? clampFrame(value, clip.inFrame + minimum,
    Math.min(sourceFrames, clip.inFrame + MAX_ARRANGEMENT - clip.start)) : clip.outFrame;
  const length = outFrame - inFrame;
  const newStart = clip.start + inFrame - clip.inFrame;
  return {
    ...clip, start: newStart, inFrame, outFrame,
    fadeIn: Math.min(clip.fadeIn, length),
    fadeOut: Math.min(clip.fadeOut, Math.max(0, length - Math.min(clip.fadeIn, length))),
  };
}

export function canSplit(clip: Clip, playhead: number) {
  return playhead - clip.start >= MIN_CLIP && clipEnd(clip) - playhead >= MIN_CLIP;
}

export function splitClip(clip: Clip, playhead: number, rightId: string): [Clip, Clip] {
  const offset = playhead - clip.start;
  if (!canSplit(clip, playhead)) throw new Error('Place the playhead at least 20 milliseconds inside the clip.');
  if (offset < clip.fadeIn || clipLength(clip) - offset < clip.fadeOut) {
    throw new Error('This point is inside a fade. Move the playhead past the fade or shorten it before splitting.');
  }
  const middle = clip.inFrame + offset;
  return [
    {...clip, outFrame: middle, fadeIn: Math.min(clip.fadeIn, offset), fadeOut: 0},
    {...clip, id: rightId, start: playhead, inFrame: middle, fadeIn: 0, fadeOut: Math.min(clip.fadeOut, clip.outFrame - middle)},
  ];
}

export function duplicateClips(clips: readonly Clip[]) {
  if (!clips.length) return [];
  const start = Math.min(...clips.map(clip => clip.start));
  const end = Math.max(...clips.map(clipEnd));
  return clips.map(clip => ({...clip, id: uid(), start: clip.start + end - start}));
}

export function moveClips(project: Project, ids: readonly string[], targetStart: number, targetTrack: string) {
  const clips = project.clips.filter(clip => ids.includes(clip.id));
  const anchor = [...clips].sort((left, right) => left.start - right.start)[0];
  if (!anchor) return project;
  const firstStart = anchor.start;
  const lastEnd = Math.max(...clips.map(clipEnd));
  const timeDelta = clampFrame(targetStart - firstStart, -firstStart, MAX_ARRANGEMENT - lastEnd);
  const indices = clips.map(clip => project.tracks.findIndex(track => track.id === clip.trackId));
  const anchorIndex = project.tracks.findIndex(track => track.id === anchor.trackId);
  const targetIndex = project.tracks.findIndex(track => track.id === targetTrack);
  const trackDelta = targetIndex < 0 ? 0 : clampFrame(targetIndex - anchorIndex,
    -Math.min(...indices), project.tracks.length - 1 - Math.max(...indices));
  return updateClips(project, ids, clip => {
    const index = project.tracks.findIndex(track => track.id === clip.trackId);
    return {...clip, start: clip.start + timeDelta, trackId: project.tracks[index + trackDelta]?.id ?? clip.trackId};
  });
}

export function snapPosition(project: Project, clip: Clip, position: number, playhead: number, snapRadius: number) {
  const targets = [0, playhead, ...project.clips.filter(other => other.id !== clip.id).flatMap(other => [other.start, clipEnd(other)])];
  if (project.loop) targets.push(project.loop.start, project.loop.end);
  const length = clipLength(clip);
  let match = position;
  let distance = snapRadius;
  for (const target of targets) {
    for (const edge of [target, target - length]) {
      if (Math.abs(edge - position) <= distance && edge >= 0) {
        match = edge;
        distance = Math.abs(edge - position);
      }
    }
  }
  return clampFrame(match, 0, MAX_ARRANGEMENT - length);
}
