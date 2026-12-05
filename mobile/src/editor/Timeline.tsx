import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState, Pressable, StyleSheet, Text, View, useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native';
import Svg, {G, Line, Path, Rect} from 'react-native-svg';
import type {Clip, Project, Source} from '../model';
import {createTrack} from '../model';
import {useTape} from '../session';
import {Icon} from '../ui';
import type {NativeCall} from '../repository';
import {useWaveTiles} from './waveTiles';
import {clipEnd, clipLength, snapPosition, trimClip, updateClips} from './commands';
import {Action, Caption, Dot, palette, styles as common} from './controls';
import {clamp, clampFrame, frameTime, MAX_ARRANGEMENT, MIN_CLIP, RATE,
  waveformPath, type Interval} from './frames';
import {BoundaryGrip, EmptyWave, Ruler, SourceWave, useWaveGestures, useWidth, waveStyles} from './waveform';

type TimelineProps = {
  visible: Interval; onViewport: (value: Interval) => void; total: number;
  onTrack: (trackId: string) => void; onEdit: (clipId: string) => void; onMove: (clipId: string) => void;
  compact?: boolean; multi: boolean; selectedTrack: string | null; onSelectTrack: (id: string) => void;
  snap: boolean; onPan: () => void;
};
type Provisional = {clip: Clip; gesture: 'move' | 'trim'; snapped?: boolean; limit?: string};

function ClipWave({native, loadDetail, source, visible, width, height, color}: {
  native: NativeCall; loadDetail: boolean; source: Source; visible: Interval;
  width: number; height: number; color: string;
}) {
  const detail = useWaveTiles(native, loadDetail, source, visible, width);
  return <SourceWave peaks={source.peaks} total={source.frames} visible={visible} detail={detail}
    overview={{frames: source.overviewFrames, peaks: source.overviewPeaks}}
    height={height} width={width} color={color} />;
}

const semanticActions = [
  {name: 'activate', label: 'Select clip'},
  {name: 'inspect', label: 'Edit clip'},
  {name: 'move', label: 'Move clip'},
  {name: 'earlier', label: 'Move 10 milliseconds earlier'},
  {name: 'later', label: 'Move 10 milliseconds later'},
];

export function Timeline({
  visible, onViewport, total, onTrack, onEdit, onMove, compact, multi,
  selectedTrack, onSelectTrack, snap, onPan,
}: TimelineProps) {
  const tape = useTape(true);
  const {project, edit, playhead, seek, selectedIds, setSelectedIds, openImport} = tape;
  const {width: deviceWidth, fontScale} = useWindowDimensions();
  const outer = useWidth(350);
  const laneHeight = compact ? 51 : Math.round(Math.max(74, 41 * fontScale));
  const emptyHeight = compact ? 95 : 162;
  const headerWidth = deviceWidth >= 1000 ? 128
    : deviceWidth >= 840 ? 103 : Math.min(105, 73 + Math.round((fontScale - 1) * 21));
  const canvasWidth = Math.max(1, outer.width - headerWidth - 2);
  const canvasRef = useRef<View>(null);
  const canvasOrigin = useRef<number | undefined>(undefined);
  const span = Math.max(1, visible.end - visible.start);
  const xOf = (frame: number) => ((frame - visible.start) / span) * canvasWidth;
  const sourceById = useMemo(() => new Map(project.sources.map(source => [source.id, source])), [project.sources]);
  const [provisional, setProvisional] = useState<Provisional | null>(null);
  const transient = useRef<Provisional | null>(null);
  const trimming = useRef(false);
  const touchStart = useRef<{x: number; y: number} | null>(null);
  const dragOrigin = useRef<{x: number; y: number; moved: boolean; snap: number | null} | null>(null);
  const gestures = useWaveGestures(canvasWidth, total, visible, onViewport, {
    onPan, minSpan: RATE / 4, xOrigin: () => canvasOrigin.current,
  });
  const activeTrackIndex = project.tracks.findIndex(track => track.id === selectedTrack);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') return;
      dragOrigin.current = null;
      trimming.current = false;
      transient.current = null;
      setProvisional(null);
    });
    return () => subscription.remove();
  }, []);

  function changeTransient(next: Provisional | null) {
    transient.current = next;
    setProvisional(next);
  }
  function finishTransient(commit: boolean) {
    const current = transient.current;
    if (commit && current) {
      const next = current.clip;
      edit(current.gesture === 'move' ? 'Move clip' : 'Trim clip', value =>
        updateClips(value, [next.id], previous =>
          previous.start === next.start && previous.trackId === next.trackId &&
          previous.inFrame === next.inFrame && previous.outFrame === next.outFrame ? previous : next));
    }
    changeTransient(null);
  }
  function selectClip(clip: Clip) {
    onSelectTrack(clip.trackId);
    setSelectedIds(multi
      ? selectedIds.includes(clip.id) ? selectedIds.filter(id => id !== clip.id) : [...selectedIds, clip.id]
      : [clip.id]);
  }
  function dragMove(clip: Clip, lane: number, event: GestureResponderEvent) {
    const origin = dragOrigin.current;
    if (!origin) return;
    const dx = event.nativeEvent.pageX - origin.x;
    const dy = event.nativeEvent.pageY - origin.y;
    if (!origin.moved && Math.hypot(dx, dy) < 8) return;
    origin.moved = true;
    const length = clipLength(clip);
    const requestedStart = clampFrame(clip.start + (dx / canvasWidth) * span, 0, MAX_ARRANGEMENT - length);
    const acquired = snap ? snapPosition(project, clip, requestedStart, playhead, (8 / canvasWidth) * span) : requestedStart;
    if (!snap || (origin.snap != null && Math.abs(origin.snap - requestedStart) > (12 / canvasWidth) * span)) origin.snap = null;
    if (origin.snap === null && acquired !== requestedStart) origin.snap = acquired;
    const start = origin.snap ?? acquired;
    const destLane = clampFrame(lane + dy / laneHeight, 0, project.tracks.length - 1);
    changeTransient({
      gesture: 'move', snapped: start !== requestedStart,
      clip: {...clip, start, trackId: project.tracks[destLane]?.id ?? clip.trackId},
    });
  }
  function renderClip(clip: Clip, rowIndex: number, actual: Clip, color: string, source?: Source, isGhost = false) {
    const start = Math.max(clip.start, visible.start);
    const end = Math.min(clipEnd(clip), visible.end);
    if (end <= start) return null;
    const left = xOf(start);
    const width = Math.max(1, xOf(end) - left);
    const selected = selectedIds.includes(actual.id);
    const waveformHeight = laneHeight - (compact ? 9 : 12);
    const clipped = {
      start: clip.inFrame + start - clip.start,
      end: clip.inFrame + end - clip.start,
    };
    const track = project.tracks[rowIndex];
    const actions = !isGhost && selected && !multi && width >= 52;
    const showTrimGrips = !isGhost && selected && !multi && !!source;
    const shortMoveGrip = showTrimGrips && width < 144;
    const gripAreaWidth = showTrimGrips ? Math.min(canvasWidth, Math.max(width, 44)) : width;
    const gripAreaLeft = clamp(left - (gripAreaWidth - width) / 2, 0, Math.max(0, canvasWidth - gripAreaWidth));
    const gripWidth = Math.min(48, gripAreaWidth / 2);
    const originalLength = clipLength(actual);
    const trimmingThis = provisional?.gesture === 'trim' && provisional.clip.id === actual.id;
    const clipLabel = `${actual.name}, ${track.name}, starts ${frameTime(actual.start)}, duration ${frameTime(originalLength)}, ${source?.name ?? 'source unavailable'}`;
    return (
      <View key={isGhost ? `${clip.id}-preview` : clip.id} pointerEvents={isGhost ? 'none' : 'box-none'}
        style={[timelineStyles.clipWrap, {left: gripAreaLeft, width: gripAreaWidth, top: compact ? 4 : 5,
          height: waveformHeight, opacity: trimmingThis && !isGhost ? 0 : 1}]}>
        <Pressable
          testID={`clip-${actual.id}`}
          style={[timelineStyles.clip, {left: left - gripAreaLeft, width, height: waveformHeight,
            borderColor: selected || isGhost ? palette.accent : color + 'A5',
            borderWidth: selected || isGhost ? 1.5 : 1, backgroundColor: color + '20',
          }, isGhost && timelineStyles.ghost]}
          accessible={!isGhost} accessibilityRole="button" accessibilityLabel={clipLabel}
          accessibilityState={{selected}} aria-pressed={selected} accessibilityActions={semanticActions}
          onAccessibilityAction={({nativeEvent}) => {
            switch (nativeEvent.actionName) {
              case 'activate': selectClip(actual); break;
              case 'inspect': onEdit(actual.id); break;
              case 'move': onMove(actual.id); break;
              case 'earlier':
              case 'later': {
                const delta = nativeEvent.actionName === 'earlier' ? -480 : 480;
                edit('Move clip', next => updateClips(next, [clip.id], item => ({
                  ...item, start: clampFrame(item.start + delta, 0, MAX_ARRANGEMENT - clipLength(item)),
                })));
                break;
              }
            }
          }}
          onPress={() => selectClip(actual)}
          onLongPress={() => onMove(actual.id)} delayLongPress={350}>
          <View pointerEvents="none" style={timelineStyles.clipWave}>
            {source && <ClipWave source={source} visible={clipped} native={tape.native}
              loadDetail={!isGhost && tape.capabilities.waveformTiles === true &&
                !tape.missingSourceIds.includes(source.id) && (selected || source.peaks.length === 0)}
              height={waveformHeight - 7} width={width} color={color} />}
          </View>
          {width >= 40 && <Text numberOfLines={1} maxFontSizeMultiplier={1.4}
            style={[timelineStyles.clipLabel, actions && {paddingRight: width < 144 ? 18 : 37}]}>{actual.name}</Text>}
          {multi && selected && width > 50 && <View style={timelineStyles.check}><Icon name="Check" size={13} color={palette.amberInk} /></View>}
        </Pressable>
        {actions && <View
          accessible accessibilityRole="button" accessibilityLabel={`Move ${actual.name}`}
          accessibilityActions={[{name: 'activate'}]} onAccessibilityAction={() => onMove(actual.id)}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => true}
          onResponderGrant={({nativeEvent}) => {
            dragOrigin.current = {x: nativeEvent.pageX, y: nativeEvent.pageY, moved: false, snap: null};
          }}
          onResponderMove={event => dragMove(actual, rowIndex, event)}
          onResponderRelease={() => {
            if (!dragOrigin.current?.moved) onMove(actual.id);
            finishTransient(!!dragOrigin.current?.moved);
            dragOrigin.current = null;
          }}
          onResponderTerminate={() => {dragOrigin.current = null; finishTransient(false);}}
          style={[timelineStyles.moveGrip, shortMoveGrip && timelineStyles.shortMoveGrip,
            showTrimGrips && !shortMoveGrip && {right: (width - 48) / 2}]}>
          <View style={timelineStyles.moveGlyph} pointerEvents="none">
            <Icon name="GripVertical" size={15} color={palette.text} />
          </View>
        </View>}
        {showTrimGrips && source && (['start', 'end'] as const).filter(boundary =>
          boundary === 'start' ? start === actual.start : end === clipEnd(actual)).map(boundary => {
          const isStart = boundary === 'start';
          const targetLeft = isStart ? 0 : gripAreaWidth - gripWidth;
          const targetCenter = targetLeft + gripWidth / 2;
          const marker = clamp(left - gripAreaLeft + (isStart ? 0 : width),
            targetLeft + 6.5, Math.max(targetLeft + 6.5, targetLeft + gripWidth - 6.5));
          return <BoundaryGrip
            key={boundary} testID={`trim-${boundary}-${actual.id}`} label={boundary === 'start' ? 'Trim clip start' : 'Trim clip end'}
            minimum={boundary === 'start' ? Math.max(0, actual.inFrame - actual.start) : actual.inFrame + Math.min(originalLength, MIN_CLIP)}
            maximum={boundary === 'start' ? actual.outFrame - Math.min(originalLength, MIN_CLIP) : Math.min(source.frames, actual.inFrame + MAX_ARRANGEMENT - actual.start)}
            frame={boundary === 'start' ? actual.inFrame : actual.outFrame}
            width={gripWidth} x={targetCenter}
            y={shortMoveGrip && actions ? 22 : 0} height={waveformHeight - (shortMoveGrip && actions ? 22 : 0)} anchorBottom
            markerOffset={marker - targetCenter}
            onBegin={() => {trimming.current = true; onPan?.();}}
            onInput={() => onEdit(actual.id)}
            onStep={direction => edit('Trim clip', next => updateClips(next, [actual.id], item =>
              trimClip(item, boundary, (boundary === 'start' ? item.inFrame : item.outFrame) + direction * 480, source.frames)))}
            onDrag={(dx, base) => {
              const frame = base + dx * span / canvasWidth;
              const limit = isStart && frame < 0 ? 'Start of source'
                : !isStart && frame > source.frames ? 'End of source' : undefined;
              changeTransient({gesture: 'trim', clip: trimClip(actual, boundary, frame, source.frames), limit});
            }}
            onFinish={commit => {trimming.current = false; finishTransient(commit);}}
          />;
        })}
      </View>
    );
  }

  const cursor = xOf(playhead);
  const range = project.loop;
  const loopX = range ? clamp(xOf(range.start), 0, canvasWidth) : 0;
  const loopEnd = range ? clamp(xOf(range.end), 0, canvasWidth) : 0;
  return (
    <View onLayout={outer.onLayout} style={timelineStyles.timeline}>
      <View style={timelineStyles.rulerRow}>
        <View style={{width: headerWidth}} />
        <Ruler visible={visible} width={canvasWidth} playhead={playhead} seek={seek} style={timelineStyles.rulerTarget} />
      </View>
      <View style={timelineStyles.lanes}>
        <View style={{width: headerWidth}}>
          {project.tracks.map((track, index) => (
            <View key={track.id} style={[timelineStyles.trackHeader, {
              height: project.clips.length === 0 && project.tracks.length === 1 ? emptyHeight : laneHeight,
              backgroundColor: index === activeTrackIndex ? '#201B25' : '#1B1720',
            }]}>
              <Pressable
                accessibilityRole="button" accessibilityLabel={`Track ${track.name}`}
                aria-pressed={index === activeTrackIndex} accessibilityState={{selected: index === activeTrackIndex}}
                accessibilityHint="Selects an insertion track. Track options are available through actions."
                accessibilityActions={[{name: 'activate', label: 'Select track'}, {name: 'options', label: 'Track options'}]}
                onAccessibilityAction={({nativeEvent}) => {
                  if (nativeEvent.actionName === 'options') onTrack(track.id);
                  else onSelectTrack(track.id);
                }}
                onPress={() => onSelectTrack(track.id)}
                onLongPress={() => onTrack(track.id)}
                style={timelineStyles.trackSelect}>
                <Dot color={track.color} />
                <Text numberOfLines={2} style={timelineStyles.trackName}>{track.name}</Text>
              </Pressable>
              {deviceWidth >= 1000 && <Action label={`Track options for ${track.name}`} icon="Ellipsis" iconOnly
                variant="plain" onPress={() => onTrack(track.id)} />}
            </View>
          ))}
        </View>
        <View ref={canvasRef} onLayout={() => canvasRef.current?.measureInWindow(x => {canvasOrigin.current = x;})}
          style={[timelineStyles.canvas, {width: canvasWidth}]}
          onTouchStart={event => {
            if (event.nativeEvent.touches.length === 1) touchStart.current = {x: event.nativeEvent.pageX, y: event.nativeEvent.pageY};
          }}
          onMoveShouldSetResponderCapture={event => {
            if (trimming.current) return false;
            if (event.nativeEvent.touches.length > 1) return gestures.onMoveShouldSetResponderCapture(event);
            if (!touchStart.current || span >= total || transient.current || dragOrigin.current) return false;
            const dx = Math.abs(event.nativeEvent.pageX - touchStart.current.x);
            const dy = Math.abs(event.nativeEvent.pageY - touchStart.current.y);
            return dx >= 8 && dx > dy * 1.2;
          }}
          onResponderGrant={gestures.onResponderGrant}
          onResponderMove={gestures.onResponderMove}
          onResponderRelease={gestures.onResponderRelease}
          onResponderTerminate={gestures.onResponderTerminate}>
          {project.clips.length === 0 ? (
            <View style={[timelineStyles.emptyLane, {minHeight: Math.max(emptyHeight, project.tracks.length * laneHeight)}]}>
              <View style={timelineStyles.emptyInset}>
                <EmptyWave message="Import an audio file to start editing." />
                <Action label="Add audio" variant="primary" icon="Plus" onPress={openImport} />
              </View>
            </View>
          ) : project.tracks.map((track, index) => {
            const laneClips = project.clips.filter(clip => clip.trackId === track.id);
            const ghost = provisional?.clip.trackId === track.id ? provisional.clip : null;
            return <View key={track.id} style={[timelineStyles.lane, {height: laneHeight}]}>
              {laneClips.map(clip => renderClip(clip, index, clip, track.color, sourceById.get(clip.sourceId)))}
              {ghost && renderClip(ghost, index, ghost, track.color, sourceById.get(ghost.sourceId), true)}
            </View>;
          })}
          <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
            {loopEnd > loopX && <View style={[timelineStyles.loopRange, {left: loopX, width: loopEnd - loopX}]} />}
            {cursor >= 0 && cursor <= canvasWidth && <View style={[timelineStyles.playhead, {left: Math.min(cursor, canvasWidth - 1)}]} />}
            {provisional?.snapped && <View style={[timelineStyles.snapGuide, {left: xOf(provisional.clip.start)}]} />}
            {provisional && <Text style={timelineStyles.moveTime}>{provisional.gesture === 'trim'
              ? [provisional.limit, `Duration ${frameTime(clipLength(provisional.clip))}`].filter(Boolean).join(' · ')
              : frameTime(provisional.clip.start)}</Text>}
          </View>
        </View>
      </View>
      {project.tracks.length < 8 && !compact && <Action label="Track" icon="Plus" style={timelineStyles.addTrack}
        onPress={() => edit('Add track', next => ({...next, tracks: [...next.tracks, createTrack(next.tracks.length)]}))} />}
    </View>
  );
}

export function ArrangementOverview({project, total, visible, playhead, selectedIds, onSeek}: {
  project: Project; total: number; visible: Interval; playhead: number; selectedIds: string[]; onSeek: (frame: number) => void;
}) {
  const size = useWidth();
  const tracks = Math.max(1, project.tracks.length);
  const height = Math.min(84, Math.max(59, tracks * 16 + 12));
  const byId = useMemo(() => new Map(project.sources.map(source => [source.id, source])), [project.sources]);
  const width = Math.max(1, size.width - 2);
  const xOf = (frame: number) => (frame / total) * width;
  const tick = Math.min(width - 1, xOf(playhead));
  const waves = useMemo(() => project.tracks.flatMap((track, index) =>
    project.clips.filter(clip => clip.trackId === track.id).map(clip => {
      const source = byId.get(clip.sourceId);
      if (!source) return null;
      const laneHeight = (height - 8) / tracks;
      const itemWidth = Math.max(1, (clipLength(clip) / total) * width);
      const x = (clip.start / total) * width;
      const y = 4 + index * laneHeight;
      const path = waveformPath(source.peaks, source.frames, {start: clip.inFrame, end: clip.outFrame}, itemWidth, laneHeight);
      return {id: clip.id, path, x, y, itemWidth, laneHeight, color: track.color};
    }).filter(wave => wave !== null)), [project.tracks, project.clips, byId, height, tracks, total, width]);
  return (
    <View style={timelineStyles.overview}>
      <Text accessibilityRole="header" style={timelineStyles.overviewTitle}>Overview</Text>
      <Pressable accessibilityRole="adjustable" accessibilityLabel="Arrangement overview"
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={playhead} aria-valuetext={frameTime(playhead)}
        accessibilityActions={[{name: 'increment'}, {name: 'decrement'}]}
        onAccessibilityAction={({nativeEvent}) => onSeek(clampFrame(playhead +
          (nativeEvent.actionName === 'increment' ? RATE : -RATE), 0, total))}
        onPress={({nativeEvent}) => onSeek(clampFrame((nativeEvent.locationX / width) * total, 0, total))}
        onLayout={size.onLayout} style={[waveStyles.waveFrame, {height}]}>
        <Svg width={width} height={height} accessible={false} pointerEvents="none">
          {waves.map(wave => <G key={wave.id} transform={`translate(${wave.x}, ${wave.y})`}>
            <Path d={wave.path || 'M0 0'} fill={wave.color} />
            {selectedIds.includes(wave.id) && <>
              <Line x1={0} x2={0} y1={1} y2={wave.laneHeight - 1} stroke={palette.accent} strokeWidth={1} />
              <Line x1={wave.itemWidth} x2={wave.itemWidth} y1={1} y2={wave.laneHeight - 1} stroke={palette.accent} strokeWidth={1} />
            </>}
          </G>)}
          {visible.end - visible.start < total && <Rect x={xOf(visible.start)} width={xOf(visible.end - visible.start)}
            y={0} height={height} fill="#FFB84D18" stroke="#FFB84D70" />}
          <Line x1={tick} x2={tick} y1={0} y2={height} stroke={palette.accent} strokeWidth={2} />
        </Svg>
      </Pressable>
    </View>
  );
}

export function SemanticClips({onEdit, onSelect, onMove}: {
  onEdit: (id: string) => void; onSelect: (clip: Clip) => void; onMove: (id: string) => void;
}) {
  const {project, selectedIds} = useTape(true);
  const clips = [...project.clips].sort((left, right) => left.start - right.start);
  return <View style={timelineStyles.semanticClips}>
    {clips.length === 0 && <Caption>There are no clips in the arrangement.</Caption>}
    {clips.map(clip => {
      const track = project.tracks.find(item => item.id === clip.trackId);
      const source = project.sources.find(item => item.id === clip.sourceId);
      return <View key={clip.id} style={timelineStyles.semanticRow}>
        <Pressable style={timelineStyles.semanticTitle} accessibilityRole="button" accessibilityState={{selected: selectedIds.includes(clip.id)}}
          onPress={() => onSelect(clip)}>
          <Text style={timelineStyles.overviewTitle}>{clip.name}</Text>
          <Caption>{track?.name} · {frameTime(clip.start)} · {frameTime(clipLength(clip))} · {source?.name ?? 'Audio unavailable'}</Caption>
        </Pressable>
        <View style={common.inline}>
          <Action label="Edit" icon="Pencil" accessibilityLabel={`Edit ${clip.name}`} onPress={() => onEdit(clip.id)} />
          <Action label="Move" icon="Move" accessibilityLabel={`Move ${clip.name}`} onPress={() => onMove(clip.id)} />
        </View>
      </View>;
    })}
  </View>;
}

export const timelineStyles = StyleSheet.create({
  timeline: {minWidth: 0, gap: 4},
  rulerRow: {flexDirection: 'row', alignItems: 'flex-end'},
  rulerTarget: {height: 48},
  lanes: {flexDirection: 'row', borderRadius: 7, borderWidth: 1, borderColor: palette.seam, overflow: 'hidden'},
  canvas: {backgroundColor: '#151219', position: 'relative'},
  trackHeader: {flexDirection: 'row', borderBottomWidth: 1, borderColor: palette.seam},
  trackSelect: {flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 5},
  trackName: {color: palette.text, fontSize: 14, flex: 1, fontWeight: '500'},
  lane: {position: 'relative', borderBottomWidth: 1, borderColor: palette.seam, overflow: 'hidden'},
  clipWrap: {position: 'absolute'},
  clip: {position: 'absolute', borderRadius: 7, overflow: 'hidden', justifyContent: 'flex-start'},
  clipLabel: {color: palette.text, fontSize: 13, fontWeight: '600', paddingLeft: 5, paddingTop: 2},
  clipWave: {position: 'absolute', top: 9, left: 0},
  ghost: {opacity: 0.84},
  check: {
    position: 'absolute', right: 3, alignSelf: 'center', top: '37%',
    width: 16, height: 16, borderRadius: 3, backgroundColor: palette.accent,
  },
  moveGrip: {position: 'absolute', right: 0, top: 0, width: 48, height: 48, alignItems: 'flex-end', justifyContent: 'flex-start'},
  shortMoveGrip: {height: 22},
  moveGlyph: {padding: 3},
  emptyLane: {alignItems: 'stretch', justifyContent: 'center', padding: 6},
  emptyInset: {
    flex: 1, padding: 8, borderWidth: 1, borderColor: palette.border, borderStyle: 'dashed',
    borderRadius: 8, alignItems: 'center', justifyContent: 'center',
  },
  addTrack: {alignSelf: 'flex-start'},
  playhead: {position: 'absolute', top: 0, bottom: 0, backgroundColor: palette.accent, width: 1.5},
  loopRange: {position: 'absolute', top: 0, bottom: 0, backgroundColor: '#FFB84D20'},
  snapGuide: {position: 'absolute', top: 0, bottom: 0, backgroundColor: '#FFF6E5AA', width: 1.5},
  moveTime: {
    alignSelf: 'center', position: 'absolute', top: 3, borderRadius: 4, fontSize: 14, fontWeight: '700',
    fontVariant: ['tabular-nums'], backgroundColor: palette.accent, color: palette.amberInk, paddingHorizontal: 6,
  },
  overview: {gap: 6},
  overviewTitle: {color: palette.text, fontSize: 16, fontWeight: '700'},
  semanticClips: {gap: 8},
  semanticRow: {backgroundColor: palette.raised, borderRadius: 8, padding: 10, gap: 6},
  semanticTitle: {minHeight: 48, justifyContent: 'center'},
});
