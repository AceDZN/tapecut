import React, {useEffect, useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {useTape} from '../session';
import {Action, Caption, Dot, Panel, palette} from './controls';
import {clamp, faderGain, faderPosition, gainLabel} from './frames';

type FaderProps = {
  gain: number; max: number; label: string; onInput: (gain: number) => void;
  vertical?: boolean; onPreview?: (gain: number) => void; onCancel?: () => void;
};

export function GainFader({gain, max, label, onInput, vertical, onPreview, onCancel}: FaderProps) {
  const [length, setLength] = useState(100);
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? gain;
  const drag = useRef<{zero: number; value: number} | null>(null);
  const pos = faderPosition(value, max);
  const unity = faderPosition(1, max);
  const unityPercent = `${unity * 100}%` as const;
  const parameterAt = (point: number) => {
    const fraction = clamp((point - 8) / Math.max(1, length - 16), 0, 1);
    const position = vertical ? 1 - fraction : fraction;
    return Math.abs(position - unity) < 0.022 ? 1 : faderGain(position, max);
  };
  function change(point: number) {
    if (!drag.current) return;
    const next = parameterAt(point - drag.current.zero);
    drag.current.value = next;
    setDraft(next);
    onPreview?.(next);
  }
  function end(commit: boolean) {
    const current = drag.current;
    drag.current = null;
    setDraft(null);
    if (commit && current && Math.abs(gain - current.value) > 0.00001) onInput(current.value);
    else onCancel?.();
  }
  return (
    <View
      accessible accessibilityRole="adjustable" accessibilityLabel={label}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pos * 100)} aria-valuetext={gainLabel(value)}
      accessibilityActions={[{name: 'increment'}, {name: 'decrement'}]}
      onAccessibilityAction={({nativeEvent}) => {
        const direction = nativeEvent.actionName === 'increment' ? 1 : -1;
        onInput(faderGain(clamp(faderPosition(gain, max) + direction * 0.04, 0, 1), max));
      }}
      onLayout={({nativeEvent}) => setLength(vertical ? nativeEvent.layout.height : nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onResponderGrant={({nativeEvent}) => {
        const point = vertical ? nativeEvent.pageY : nativeEvent.pageX;
        const local = vertical ? nativeEvent.locationY : nativeEvent.locationX;
        drag.current = {zero: point - local, value: gain};
        change(point);
      }}
      onResponderMove={({nativeEvent}) => change(vertical ? nativeEvent.pageY : nativeEvent.pageX)}
      onResponderRelease={() => end(true)}
      onResponderTerminationRequest={() => true}
      onResponderTerminate={() => end(false)}
      style={[mixStyles.fader, vertical && mixStyles.faderVertical]}>
      <View pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[
        mixStyles.faderTravel, vertical ? mixStyles.travelVertical : mixStyles.travelHorizontal,
      ]}>
        <View style={[mixStyles.faderLevel, vertical ? {height: `${100 * pos}%`, bottom: 0, width: '100%'}
          : {width: `${100 * pos}%`, left: 0, height: '100%'}]} />
        {!vertical && Array.from({length: 9}, (_, index) =>
          <View key={index} style={[mixStyles.faderTick, {left: `${index * 12}%`}]} />)}
        <View style={[mixStyles.faderUnity, vertical
          ? {bottom: unityPercent, left: 13, width: 10, height: 1}
          : {left: unityPercent, top: -11, width: 1, height: 7}]} />
        {vertical
          ? [[0, '−∞ dB'], [unity, '0 dB'], [1, gainLabel(max)]].map(([fraction, text]) => (
            <View key={text} style={[mixStyles.verticalLabel, {bottom: `${100 * Number(fraction)}%`}]}>
              <Text style={mixStyles.unityText}>{text}</Text>
            </View>
          ))
          : <View style={[mixStyles.horizontalLabel, {left: unityPercent}]}><Text style={mixStyles.unityText}>0 dB</Text></View>}
        <View style={[mixStyles.faderThumb, vertical
          ? {bottom: `${100 * pos}%`, marginBottom: -7, left: -8, width: 23, height: 14}
          : {left: `${100 * pos}%`, marginLeft: -5, top: -6, width: 10, height: 18}]} />
      </View>
    </View>
  );
}

export function Meter({peak, label, playing}: {peak: number; label: string; playing: boolean}) {
  const [clipped, setClipped] = useState(false);
  useEffect(() => {if (playing && peak >= 1) setClipped(true);}, [playing, peak]);
  const db = peak > 0 && playing ? 20 * Math.log10(peak) : -Infinity;
  const count = Number.isFinite(db) ? Math.round(clamp((db + 48) / 48, 0, 1) * 10) : 0;
  return (
    <Pressable accessible style={[mixStyles.meter, clipped && mixStyles.meterClip]}
      accessibilityRole={clipped ? "button" : "text"} accessibilityLabel={clipped ? `Reset ${label} clipping indicator` : `${label} signal meter`}
      aria-valuetext={playing ? gainLabel(peak) : 'Paused'} onPress={clipped ? () => setClipped(false) : undefined}>
      {Array.from({length: 10}, (_, index) => {
        const order = 10 - index;
        const color = order >= 9 ? palette.danger : order >= 7 ? palette.accent : palette.success;
        return <View key={index} style={mixStyles.meterRow} importantForAccessibility="no-hide-descendants">
          <View style={[mixStyles.meterLight, {backgroundColor: order <= count ? color : '#46404B'}]} />
          <View style={[mixStyles.meterLight, {backgroundColor: order <= count ? color : '#46404B'}]} />
        </View>;
      })}
    </Pressable>
  );
}

export function Mix({onTrack, paneWidth}: {onTrack: (id: string) => void; paneWidth?: number}) {
  const tape = useTape(true);
  const {project, edit, playing, trackPeaks, peak} = tape;
  const {fontScale, width} = useWindowDimensions();
  const stacked = fontScale >= 1.45 || (paneWidth ?? width) < 355;
  return (
    <ScrollView contentContainerStyle={mixStyles.mixPage}>
      {project.tracks.map(track => {
        const transform = (gain: number) => (value: typeof project) => ({
          ...value, tracks: value.tracks.map(item => item.id === track.id ? {...item, gain} : item),
        });
        return <Panel key={track.id} style={[mixStyles.trackRow, stacked && mixStyles.stack]}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Options for ${track.name}`}
            onPress={() => onTrack(track.id)} style={[mixStyles.trackName, stacked && mixStyles.trackNameWide]}>
            <Dot color={track.color} />
            <Text style={mixStyles.name}>{track.name}</Text>
          </Pressable>
          <View style={mixStyles.signal}>
            <Caption style={[mixStyles.db, !stacked && mixStyles.dbInline]}>{gainLabel(track.gain)}</Caption>
            <GainFader gain={track.gain} max={1.5} label={`${track.name} gain`}
              onInput={next => edit('Track gain', transform(next))}
              onPreview={next => tape.previewEdit(transform(next))} onCancel={tape.cancelPreview} />
            <Meter peak={trackPeaks?.[track.id] ?? 0} label={track.name} playing={playing === 'project'} />
          </View>
          <View style={[mixStyles.trackButtons, stacked && mixStyles.trackButtonsWide]}>
            <Action label="Mute" accessibilityLabel={`Mute ${track.name}`} smallLabel selected={track.mute} onPress={() => edit('Mute track', value => ({
              ...value, tracks: value.tracks.map(item => item.id === track.id ? {...item, mute: !item.mute} : item),
            }))} />
            <Action label="Solo" accessibilityLabel={`Solo ${track.name}`} smallLabel selected={track.solo} onPress={() => edit('Solo track', value => ({
              ...value, tracks: value.tracks.map(item => item.id === track.id ? {...item, solo: !item.solo} : item),
            }))} />
          </View>
        </Panel>;
      })}
      <Panel style={[mixStyles.trackRow, mixStyles.masterRow, stacked && mixStyles.stack]}>
        <View style={[mixStyles.trackName, stacked && mixStyles.trackNameWide]}>
          <Text style={[mixStyles.name, {fontWeight: '700'}]}>Master</Text>
        </View>
        <View style={mixStyles.signal}>
          <Caption style={[mixStyles.db, !stacked && mixStyles.dbInline]}>{gainLabel(project.masterGain)}</Caption>
          <GainFader gain={project.masterGain} max={1.5} label="Master gain"
            onInput={gain => edit('Master gain', value => ({...value, masterGain: gain}))}
            onPreview={gain => tape.previewEdit(value => ({...value, masterGain: gain}))}
            onCancel={tape.cancelPreview} />
          <Meter peak={peak ?? 0} label="Master" playing={playing === 'project'} />
        </View>
      </Panel>
    </ScrollView>
  );
}

export const mixStyles = StyleSheet.create({
  mixPage: {gap: 8, paddingHorizontal: 13, paddingTop: 15, paddingBottom: 14},
  trackRow: {flexDirection: 'row', padding: 7, gap: 6, alignItems: 'center', minHeight: 88},
  stack: {alignItems: 'stretch', flexDirection: 'column'},
  trackName: {width: 70, minHeight: 48, gap: 5, flexDirection: 'row', alignItems: 'center'},
  trackNameWide: {width: '100%'},
  name: {fontWeight: '600', color: palette.text, fontSize: 15, flexShrink: 1},
  signal: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5},
  db: {
    borderRadius: 5, borderWidth: 1, borderColor: palette.border, paddingHorizontal: 4, paddingVertical: 3,
    minWidth: 52, textAlign: 'center', fontVariant: ['tabular-nums'], fontSize: 12,
  },
  dbInline: {width: 65},
  trackButtons: {gap: 3},
  trackButtonsWide: {flexDirection: 'row'},
  masterRow: {marginTop: 14},
  meter: {
    flexDirection: 'column', minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center', gap: 2,
    paddingHorizontal: 4, paddingVertical: 4, backgroundColor: '#110F13', borderRadius: 5, borderWidth: 1, borderColor: 'transparent',
  },
  meterClip: {borderColor: palette.danger},
  meterRow: {flexDirection: 'row', gap: 2},
  meterLight: {width: 6, height: 2.8, borderRadius: 1},
  fader: {flex: 1, minWidth: 48, minHeight: 64, paddingTop: 15, justifyContent: 'center', position: 'relative'},
  faderVertical: {width: 48, height: 186, minHeight: 186, paddingTop: 0, flexGrow: 0, flexShrink: 0, flexBasis: "auto", alignSelf: 'center', alignItems: 'center', marginRight: 92},
  faderTravel: {position: 'relative', borderRadius: 6, backgroundColor: '#6D6574'},
  travelHorizontal: {height: 6, marginHorizontal: 8},
  travelVertical: {width: 7, alignSelf: 'center', position: 'absolute', top: 8, height: 170},
  faderLevel: {position: 'absolute', borderRadius: 6, backgroundColor: palette.accent},
  faderThumb: {position: 'absolute', borderRadius: 4, backgroundColor: palette.text},
  faderUnity: {position: 'absolute', backgroundColor: palette.text},
  faderTick: {position: 'absolute', width: 1, height: 4, top: -9, backgroundColor: palette.muted},
  horizontalLabel: {position: 'absolute', width: 54, marginLeft: -27, bottom: 19, alignItems: 'center'},
  verticalLabel: {position: 'absolute', left: 30, width: 90, height: 32, marginBottom: -16, justifyContent: 'center'},
  unityText: {fontSize: 12, fontVariant: ['tabular-nums'], color: palette.text},
});
