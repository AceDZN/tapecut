import React, {useMemo, useRef, useState} from 'react';
import {
  Pressable, StyleSheet, Text, View,
  type GestureResponderEvent, type StyleProp, type ViewStyle,
} from 'react-native';
import Svg, {G, Line, Path, Polygon, Rect} from 'react-native-svg';
import {Icon} from '../ui';
import {Caption, palette} from './controls';
import {clamp, clampFrame, fitViewport, frameTime, RATE, waveformPath, type Interval} from './frames';
import {detailedWavePath, type WaveDetail} from './waveTiles';

export function useWidth(initial = 320) {
  const [width, setWidth] = useState(initial);
  return {width, onLayout: (event: {nativeEvent: {layout: {width: number}}}) =>
    setWidth(Math.max(1, event.nativeEvent.layout.width))};
}

function waveSection(peaks: number[], total: number, visible: Interval, width: number, height: number,
  detail?: WaveDetail, overview?: {frames?: number; peaks?: number[]}) {
  if (detail?.tiles.size) return detailedWavePath(detail, visible, width, height);
  if (peaks.length) return {shape: waveformPath(peaks, total, visible, width, height), pending: []};
  const covered = Math.max(visible.start, Math.min(visible.end, overview?.frames ?? 0));
  const coveredWidth = width * (covered - visible.start) / Math.max(1, visible.end - visible.start);
  return {
    shape: overview?.frames && overview.peaks && coveredWidth > 0
      ? waveformPath(overview.peaks, overview.frames, {...visible, end: covered}, coveredWidth, height)
      : '',
    pending: total > 0 && coveredWidth < width ? [{x: coveredWidth, width: width - coveredWidth}] : [],
  };
}

export function SourceWave({peaks, total, range, visible, height, width, color, envelope, cursor, detail, overview}: {
  peaks: number[]; total: number; range?: Interval; visible: Interval; height: number; width: number;
  color?: string; cursor?: number; envelope?: {fadeIn: number; fadeOut: number};
  detail?: WaveDetail;
  overview?: {frames?: number; peaks?: number[]};
}) {
  const {shape, pending} = useMemo(() => waveSection(peaks, total, visible, width, height, detail, overview),
    [peaks, total, visible.start, visible.end, width, height, detail, overview?.frames, overview?.peaks]);
  const span = Math.max(1, visible.end - visible.start);
  const accentStart = range ? clamp(((range.start - visible.start) / span) * width, 0, width) : 0;
  const accentEnd = range ? clamp(((range.end - visible.start) / span) * width, 0, width) : 0;
  const selectedStart = Math.max(visible.start, range?.start ?? visible.start);
  const selectedEnd = Math.min(visible.end, range?.end ?? visible.start);
  // Draw the actual selected interval. Android SVG can retain a previous
  // native clip path while a grip moves, leaving the waveform highlight stale.
  const selectedShape = useMemo(() => selectedEnd > selectedStart
    ? waveSection(peaks, total, {start: selectedStart, end: selectedEnd}, accentEnd - accentStart,
      height, detail, overview).shape : '',
    [peaks, total, selectedStart, selectedEnd, accentStart, accentEnd, height, detail, overview?.frames, overview?.peaks]);
  const cursorX = cursor == null ? -1 : ((cursor - visible.start) / span) * width;
  const envelopeCoordinates = envelope
    ? [0, ...Array.from({length: 41}, (_, index) => (index / 40) * span),
      Math.min(span, envelope.fadeIn), Math.max(0, span - envelope.fadeOut), span]
      .sort((a, b) => a - b).map(frame => {
        const attack = envelope.fadeIn > frame ? Math.sin((Math.PI * frame) / (2 * envelope.fadeIn)) : 1;
        const tail = span - frame;
        const release = envelope.fadeOut > tail ? Math.sin((Math.PI * tail) / (2 * envelope.fadeOut)) : 1;
        return `${(frame / span) * width},${height - 3 - (height - 11) * attack * release}`;
      }).join(' ')
    : '';
  return (
    <Svg width={width} height={height} accessible={false} pointerEvents="none">
      {pending.map(segment => <Rect key={segment.x} x={segment.x} width={segment.width}
        height={height} fill={palette.muted} opacity={0.15} />)}
      <Line x1={0} x2={width} y1={height / 2} y2={height / 2} stroke={palette.border} strokeWidth={1} />
      {!!shape && <Path d={shape} fill={color ?? '#938A99'} />}
      {range && accentEnd > accentStart && <>
        <Rect x={accentStart} y={0} width={accentEnd - accentStart} height={height} fill={palette.accent} opacity={0.22} />
        {!!selectedShape && <G x={accentStart}><Path d={selectedShape} fill="#EAD7B8" /></G>}
        <Line x1={accentStart} x2={accentStart} y1={0} y2={height} stroke={palette.accent} strokeWidth={1.5} />
        <Line x1={accentEnd} x2={accentEnd} y1={0} y2={height} stroke={palette.accent} strokeWidth={1.5} />
      </>}
      {cursorX >= 0 && cursorX <= width && <Line x1={cursorX} x2={cursorX}
        y1={0} y2={height} stroke={palette.accent} strokeWidth={2} />}
      {envelope && <>
        <Polygon points={`0,${height} ${envelopeCoordinates} ${width},${height}`} fill="#FFB84D3B" />
        <Path d={`M${envelopeCoordinates.split(' ').join('L')}`} stroke={palette.accent} strokeWidth={2} fill="none" />
      </>}
    </Svg>
  );
}

function rulerUnit(span: number, width: number, maxMajorIntervals: number) {
  const preferred = span / Math.min(maxMajorIntervals, Math.max(3, Math.floor(width / 55)));
  const units = [48, 96, 240, 480, 960, 2400, 4800, 9600, 24_000, RATE,
    2 * RATE, 3 * RATE, 5 * RATE, 10 * RATE, 15 * RATE, 30 * RATE, 60 * RATE, 120 * RATE, 300 * RATE,
    600 * RATE, 1200 * RATE, 1800 * RATE];
  return units.find(unit => unit >= preferred) ?? units[units.length - 1];
}

function rulerLabel(frame: number, unit: number) {
  if (frame >= RATE * 60) return frameTime(frame).slice(0, 5);
  const precision = unit < RATE ? (unit < 4800 ? 3 : 1) : 0;
  return `${(frame / RATE).toFixed(precision)}s`;
}

export function Ruler({width, visible, playhead, seek, style, maxMajorIntervals = Infinity}: {
  width: number; visible: Interval; playhead?: number; seek?: (frame: number) => void; style?: StyleProp<ViewStyle>;
  maxMajorIntervals?: number;
}) {
  const span = Math.max(1, visible.end - visible.start);
  const unit = rulerUnit(span, width, maxMajorIntervals);
  const minorUnit = unit / (unit === 3 * RATE ? 3 : 2);
  const ticks = [];
  for (let frame = Math.ceil(visible.start / minorUnit) * minorUnit; frame <= visible.end; frame += minorUnit) {
    const x = ((frame - visible.start) / span) * width;
    ticks.push({frame, x, major: frame % unit === 0});
  }
  const cursor = playhead == null ? -1 : ((playhead - visible.start) / span) * width;
  const rulerRef = useRef<View>(null);
  const origin = useRef(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const frameAt = (x: number) => clampFrame(visible.start + (x / width) * span, visible.start, visible.end);
  return (
    <View
      ref={rulerRef} style={[waveStyles.ruler, {width}, style]}
      accessible={!!seek}
      accessibilityRole={seek ? 'adjustable' : undefined}
      accessibilityLabel={seek ? 'Playhead' : undefined}
      aria-valuemin={seek ? visible.start : undefined} aria-valuemax={seek ? visible.end : undefined}
      aria-valuenow={seek ? playhead ?? 0 : undefined} aria-valuetext={seek ? frameTime(playhead ?? 0) : undefined}
      accessibilityActions={seek ? [{name: 'increment'}, {name: 'decrement'}] : undefined}
      onAccessibilityAction={({nativeEvent}) => seek?.(Math.max(0,
        (playhead ?? visible.start) + (nativeEvent.actionName === 'increment' ? RATE : -RATE)))}
      onStartShouldSetResponder={() => !!seek}
      onResponderGrant={({nativeEvent}) => {
        origin.current = nativeEvent.pageX - nativeEvent.locationX;
        setScrub(frameAt(nativeEvent.locationX));
      }}
      onResponderMove={({nativeEvent}) => setScrub(frameAt(nativeEvent.pageX - origin.current))}
      onResponderRelease={({nativeEvent}) => {
        seek?.(frameAt(nativeEvent.pageX - origin.current));
        setScrub(null);
      }}
      onResponderTerminate={() => setScrub(null)}>
      <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
        {ticks.map(tick => <React.Fragment key={tick.frame}>
          {tick.major && <Text allowFontScaling={false} style={[waveStyles.tickLabel, {
            left: clamp(tick.x - 24, 0, Math.max(0, width - 48)),
            textAlign: tick.x < 24 ? 'left' : tick.x > width - 24 ? 'right' : 'center',
          }]}>{rulerLabel(tick.frame, unit)}</Text>}
          <View style={[waveStyles.tick, {left: Math.min(width - 1, tick.x), height: tick.major ? 11 : 6}]} />
        </React.Fragment>)}
        {cursor >= 0 && cursor <= width && <View style={[waveStyles.playMarker, {left: Math.min(width - 9, Math.max(0, cursor - 4))}]} />}
        {scrub != null && <Text style={waveStyles.scrubTime}>{frameTime(scrub)}</Text>}
      </View>
    </View>
  );
}

function touchMetrics(event: GestureResponderEvent) {
  const touches = event.nativeEvent.touches;
  if (touches.length < 2) return null;
  const [left, right] = touches;
  return {middle: (left.pageX + right.pageX) / 2, distance: Math.max(1, Math.hypot(left.pageX - right.pageX, left.pageY - right.pageY))};
}

export function useWaveGestures(
  width: number, duration: number, visible: Interval, onViewport: (value: Interval) => void,
  options?: {onPan?: () => void; minSpan?: number; enabled?: boolean; xOrigin?: () => number | undefined},
) {
  const baseline = useRef<{range: Interval; x: number; pinch?: {anchor: number; distance: number; origin: number}} | null>(null);
  const canPan = visible.end - visible.start < duration;
  return {
    onMoveShouldSetResponderCapture: (event: GestureResponderEvent) =>
      options?.enabled !== false && event.nativeEvent.touches.length > 1,
    onMoveShouldSetResponder: (event: GestureResponderEvent) =>
      options?.enabled !== false && (event.nativeEvent.touches.length > 1 || canPan),
    onResponderGrant: (event: GestureResponderEvent) => {
      const {pageX, locationX} = event.nativeEvent;
      const metrics = touchMetrics(event);
      const origin = options?.xOrigin?.() ?? pageX - locationX;
      baseline.current = {
        range: visible, x: pageX,
        pinch: metrics ? {
          anchor: visible.start + ((metrics.middle - origin) / width) * (visible.end - visible.start),
          distance: metrics.distance, origin,
        } : undefined,
      };
      options?.onPan?.();
    },
    onResponderMove: (event: GestureResponderEvent) => {
      const current = baseline.current;
      if (!current) return;
      const metrics = touchMetrics(event);
      const span = current.range.end - current.range.start;
      if (metrics && current.pinch) {
        const nextSpan = clampFrame(span * current.pinch.distance / metrics.distance,
          Math.min(duration, options?.minSpan ?? RATE), duration);
        const nextStart = Math.round(current.pinch.anchor - ((metrics.middle - current.pinch.origin) / width) * nextSpan);
        onViewport(fitViewport({start: nextStart, end: nextStart + nextSpan}, duration));
      } else if (!metrics && !current.pinch) {
        const shift = Math.round(((current.x - event.nativeEvent.pageX) / width) * span);
        onViewport(fitViewport({start: current.range.start + shift, end: current.range.end + shift}, duration));
      }
    },
    onResponderRelease: () => {baseline.current = null;},
    onResponderTerminate: () => {baseline.current = null;},
  };
}

export function BoundaryGrip({testID, label, x, width, y, height = 48, frame, markerOffset = 0, anchorBottom, minimum, maximum, onBegin, onDrag, onFinish, onInput, onStep}: {
  testID?: string; label: string; x: number; width: number; y: number; height?: number; frame: number; markerOffset?: number; anchorBottom?: boolean; minimum: number; maximum: number;
  onBegin?: () => void; onDrag: (dx: number, base: number) => void; onFinish?: (commit: boolean) => void;
  onInput: () => void; onStep: (direction: number) => void;
}) {
  const baseline = useRef<{pageX: number; frame: number; moved: boolean} | null>(null);
  const left = x - width / 2;
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      testID={testID}
      aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={frame} aria-valuetext={frameTime(frame)}
      accessibilityActions={[{name: 'increment'}, {name: 'decrement'}, {name: 'activate'}]}
      onAccessibilityAction={({nativeEvent}) => {
        if (nativeEvent.actionName === 'activate') onInput();
        else onStep(nativeEvent.actionName === 'increment' ? 1 : -1);
      }}
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={({nativeEvent}) => {
        baseline.current = {pageX: nativeEvent.pageX, frame, moved: false};
        onBegin?.();
        return true; // Keep the native scroll parent from intercepting this drag.
      }}
      onResponderMove={({nativeEvent}) => {
        if (!baseline.current) return;
        const dx = nativeEvent.pageX - baseline.current.pageX;
        if (Math.abs(dx) >= 3) baseline.current.moved = true;
        if (baseline.current.moved) onDrag(dx, baseline.current.frame);
      }}
      onResponderRelease={({nativeEvent}) => {
        const origin = baseline.current;
        baseline.current = null;
        if (!origin) return;
        const dx = nativeEvent.pageX - origin.pageX;
        const moved = origin.moved || Math.abs(dx) >= 3;
        if (moved) onDrag(dx, origin.frame);
        else onInput();
        onFinish?.(moved);
      }}
      onResponderTerminate={() => {baseline.current = null; onFinish?.(false);}}
      style={[waveStyles.gripTarget, anchorBottom && waveStyles.anchorGrip, {left, width, height, top: y}]}>
      <View pointerEvents="none" style={[waveStyles.grip, markerOffset !== 0 && {transform: [{translateX: markerOffset}]}]}>
        <Icon name="GripVertical" size={13} color={palette.amberInk} />
      </View>
    </View>
  );
}

export function EmptyWave({message}: {message: string}) {
  return (
    <View style={waveStyles.empty}>
      <Icon name="AudioLines" color={palette.muted} size={29} />
      <Caption style={waveStyles.emptyMessage}>{message}</Caption>
    </View>
  );
}

export function WaveOverview({peaks, total, range, window, onSeek, overview, height = 38}: {
  overview?: {frames?: number; peaks?: number[]};
  peaks: number[]; total: number; range?: Interval; window?: Interval; onSeek?: (frame: number) => void; height?: number;
}) {
  const measured = useWidth();
  return (
    <Pressable
      accessibilityRole={onSeek ? 'adjustable' : undefined}
      aria-valuemin={onSeek ? 0 : undefined} aria-valuemax={onSeek ? total : undefined}
      aria-valuenow={onSeek && window ? Math.round((window.start + window.end) / 2) : undefined}
      aria-valuetext={onSeek && window ? frameTime((window.start + window.end) / 2) : undefined}
      accessibilityLabel={onSeek ? 'Seek in source overview' : undefined}
      accessible={!!onSeek}
      accessibilityActions={onSeek ? [{name: 'increment'}, {name: 'decrement'}] : undefined}
      onAccessibilityAction={({nativeEvent}) => onSeek?.(clampFrame((window ? (window.start + window.end) / 2 : 0) +
        (nativeEvent.actionName === 'increment' ? RATE : -RATE), 0, total))}
      onPress={onSeek ? event => onSeek(clampFrame((event.nativeEvent.locationX / measured.width) * total, 0, total)) : undefined}
      onLayout={measured.onLayout}
      style={[waveStyles.waveFrame, {height}]}>
      <SourceWave peaks={peaks} overview={overview} height={height} width={measured.width} total={total} range={range} visible={{start: 0, end: total}} />
      {window && (window.start > 0 || window.end < total) && <View pointerEvents="none"
        style={[waveStyles.overviewWindow, {
          left: (window.start / total) * measured.width,
          width: ((window.end - window.start) / total) * measured.width,
        }]} />}
    </Pressable>
  );
}

export const waveStyles = StyleSheet.create({
  waveFrame: {
    backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border,
    borderRadius: 7, overflow: 'hidden',
  },
  ruler: {height: 38, position: 'relative', justifyContent: 'flex-end'},
  tick: {position: 'absolute', bottom: 2, backgroundColor: '#AAA0AE', width: 1},
  tickLabel: {position: 'absolute', top: 1, width: 48, color: palette.text, fontSize: 12, fontVariant: ['tabular-nums']},
  playMarker: {
    position: 'absolute', bottom: -1, width: 9, height: 10, borderTopLeftRadius: 2,
    borderTopRightRadius: 2, borderBottomLeftRadius: 5, borderBottomRightRadius: 5,
    backgroundColor: palette.accent,
  },
  scrubTime: {
    position: 'absolute', alignSelf: 'center', top: 0, color: palette.amberInk, backgroundColor: palette.accent,
    borderRadius: 5, paddingHorizontal: 6, fontWeight: '700', fontVariant: ['tabular-nums'],
  },
  gripTarget: {position: 'absolute', height: 48, justifyContent: 'center', alignItems: 'center'},
  anchorGrip: {justifyContent: 'flex-end'},
  grip: {width: 13, height: 19, justifyContent: 'center', alignItems: 'center', backgroundColor: palette.accent, borderRadius: 4},
  empty: {alignItems: 'center', justifyContent: 'center', gap: 8, padding: 8, minHeight: 100},
  emptyMessage: {textAlign: 'center'},
  overviewWindow: {
    position: 'absolute', top: 0, bottom: 0, borderColor: palette.accent, borderWidth: 1, backgroundColor: '#FFB84D18',
  },
});
