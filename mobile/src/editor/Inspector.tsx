import React, {useState} from 'react';
import {AccessibilityInfo, Pressable, StyleSheet, Switch, Text, View, useWindowDimensions} from 'react-native';
import type {Clip, Track} from '../model';
import {useTape} from '../session';
import {Icon} from '../ui';
import {clipEnd, clipLength, moveClips, trimClip, updateClips} from './commands';
import {
  Action, Caption, Dot, EditInput, Field, Overlay, Panel, Row, StepPicker, TimeStepper,
  palette, styles as common, trackColors,
} from './controls';
import {frameTime, gainLabel, INITIAL_VIEW, MAX_ARRANGEMENT, MIN_CLIP, RATE, STEPS, type Interval} from './frames';
import {GainFader} from './Mix';
import {SourceBadge} from './Sampler';
import {Ruler, SourceWave, useWidth, waveStyles} from './waveform';

function TrackChoice({tracks, current, onChange}: {tracks: Track[]; current: string; onChange: (id: string) => void}) {
  const [expanded, setExpanded] = useState(false);
  const track = tracks.find(item => item.id === current);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`Destination track, ${track?.name ?? 'None'}`}
      accessibilityState={{expanded}} style={common.listRow} onPress={() => setExpanded(!expanded)}>
      {track && <Dot color={track.color} />}
      <Text style={common.rowLabel}>{track?.name ?? 'Choose track'}</Text>
      <Icon name={expanded ? 'ChevronUp' : 'ChevronDown'} size={18} color={palette.text} />
    </Pressable>
    {expanded && tracks.map(item => <Pressable key={item.id} style={common.listRow}
      accessibilityRole="button" accessibilityState={{selected: item.id === current}}
      onPress={() => {onChange(item.id); setExpanded(false);}}>
      <Dot color={item.color} /><Text style={common.rowLabel}>{item.name}</Text>
      {item.id === current && <Icon name="Check" size={18} color={palette.accent} />}
    </Pressable>)}
  </>;
}

type NumericEdit = {
  label: string; value: number; min: number; max: number; onChange: (frames: number) => void;
};
function NumericFields({input, onClose}: {input: NumericEdit; onClose: () => void}) {
  const [advanced, setAdvanced] = useState(false);
  return <>
    <EditInput key={advanced ? 'advanced' : 'time'} label={advanced ? `${input.label} in frames` : input.label}
      initial={advanced ? String(input.value) : frameTime(input.value)} initialFrames={input.value} min={input.min} max={input.max}
      time={!advanced} frameMode={advanced} onSave={value => {input.onChange(Number(value)); onClose();}} />
    <Row label={advanced ? 'Edit time in seconds' : 'Advanced frame input'} icon="SlidersHorizontal" onPress={() => setAdvanced(!advanced)} />
    <Action label="Cancel" onPress={onClose} />
  </>;
}
function ClipWave({clip, whole, fades}: {clip: Clip; whole?: boolean; fades?: boolean}) {
  const {project} = useTape(true);
  const source = project.sources.find(item => item.id === clip.sourceId);
  const color = project.tracks.find(track => track.id === clip.trackId)?.color ?? palette.accent;
  const measured = useWidth();
  const visible = whole ? {start: 0, end: source?.frames ?? 1} : {start: clip.inFrame, end: clip.outFrame};
  const height = fades ? 118 : whole ? 124 : 69;
  return (
    <View onLayout={measured.onLayout}>
      {whole && <Ruler width={measured.width} visible={visible} />}
      <View style={waveStyles.waveFrame}>
        <SourceWave width={measured.width} height={height} peaks={source?.peaks ?? []}
          total={source?.frames ?? 1} visible={visible}
          range={whole ? {start: clip.inFrame, end: clip.outFrame} : undefined}
          envelope={fades ? {fadeIn: clip.fadeIn, fadeOut: clip.fadeOut} : undefined} color={whole ? undefined : color} />
      </View>
    </View>
  );
}

export function ClipInspector({clipId, onClose, snap, onSnap}: {
  clipId: string; onClose: () => void; snap: boolean; onSnap: (value: boolean) => void;
}) {
  const tape = useTape(true);
  const {project, edit} = tape;
  const [screen, setScreen] = useState<'detail' | 'position' | 'trim' | 'fades' | 'gain' | 'name'>('detail');
  const [step, setStep] = useState<number>(STEPS[1]);
  const [boundary, setBoundary] = useState<'start' | 'end'>('start');
  const [input, setInput] = useState<NumericEdit | null>(null);
  const clip = project.clips.find(item => item.id === clipId);
  if (!clip) return null;
  const source = project.sources.find(item => item.id === clip.sourceId);
  const track = project.tracks.find(item => item.id === clip.trackId);
  const length = clipLength(clip);
  const change = (label: string, transform: (item: Clip) => Clip) =>
    edit(label, next => updateClips(next, [clip.id], transform));
  const position: NumericEdit = {
    label: 'Timeline start', value: clip.start, min: 0, max: MAX_ARRANGEMENT - length,
    onChange: value => change('Clip position', item => ({...item, start: value})),
  };
  const trims: Record<'start' | 'end', NumericEdit> = {
    start: {
      label: 'Source in', value: clip.inFrame, min: Math.max(0, clip.inFrame - clip.start),
      max: clip.outFrame - MIN_CLIP,
      onChange: value => change('Trim clip', item => trimClip(item, 'start', value, source?.frames ?? clip.outFrame)),
    },
    end: {
      label: 'Source out', value: clip.outFrame, min: clip.inFrame + MIN_CLIP,
      max: Math.min(source?.frames ?? clip.outFrame, clip.inFrame + MAX_ARRANGEMENT - clip.start),
      onChange: value => change('Trim clip', item => trimClip(item, 'end', value, source?.frames ?? clip.outFrame)),
    },
  };
  const fadeSettings: NumericEdit[] = [
    {label: 'Fade in', value: clip.fadeIn, min: 0, max: length - clip.fadeOut,
      onChange: value => change('Fade in', item => ({...item, fadeIn: value}))},
    {label: 'Fade out', value: clip.fadeOut, min: 0, max: length - clip.fadeIn,
      onChange: value => change('Fade out', item => ({...item, fadeOut: value}))},
  ];
  const adjust = (field: NumericEdit) => <TimeStepper key={field.label} label={field.label} frames={field.value}
    step={step} min={field.min} max={field.max} onChange={field.onChange} onInput={() => setInput(field)} />;
  const header = (
    <View style={inspectorStyles.clipContext}>
      <SourceBadge name={source?.name ?? clip.name} />
      <View style={common.flex}>
        <Text style={inspectorStyles.clipName}>{clip.name}</Text>
        <Caption>Duration {frameTime(length)}</Caption>
      </View>
    </View>
  );
  const onBack = () => {
    if (input) setInput(null);
    else if (screen !== 'detail') setScreen('detail');
    else onClose();
  };
  const title = input?.label ?? ({
    detail: clip.name, position: 'Position', trim: 'Trim', fades: 'Fades', gain: 'Volume', name: 'Rename clip',
  }[screen]);
  return (
    <Overlay title={title} onClose={onBack} full
      footer={!input && screen !== 'name' ? <Action label="Done" variant="primary"
        onPress={screen === 'detail' ? onClose : () => setScreen('detail')} /> : undefined}>
      {input ? <NumericFields key={input.label} input={input} onClose={() => setInput(null)} /> : <>
        {screen !== 'name' && <Caption>Project  {project.name}</Caption>}
        {screen !== 'detail' && screen !== 'name' && header}
        {screen === 'detail' && <>
          <Caption>Clip · {frameTime(length)}</Caption>
          <ClipWave clip={clip} />
          <Row label="Position" detail={frameTime(clip.start)} icon="Clock3" onPress={() => setScreen('position')} />
          <Row label="Trim" detail={frameTime(length)} icon="Scissors" onPress={() => setScreen('trim')} />
          <Row label="Fades" detail={clip.fadeIn || clip.fadeOut ? `${frameTime(clip.fadeIn)} / ${frameTime(clip.fadeOut)}` : 'None'}
            icon="Spline" onPress={() => setScreen('fades')} />
          <Row label="Volume" detail={gainLabel(clip.gain)} icon="Volume2" onPress={() => setScreen('gain')} />
          <Row label="Track" detail={track?.name} icon="Layers" onPress={() => setScreen('position')} />
          <Row label="Rename clip" icon="Pencil" onPress={() => setScreen('name')} />
          <Action label="Delete clip" icon="Trash2" variant="danger" onPress={() => {
            edit('Delete clip', next => ({...next, clips: next.clips.filter(item => item.id !== clip.id)}));
            tape.setSelectedIds(tape.selectedIds.filter(id => id !== clip.id));
            AccessibilityInfo.announceForAccessibility(`${clip.name} deleted`);
            onClose();
          }} />
        </>}
        {screen === 'position' && <>
          {adjust(position)}
          <Caption>Step size</Caption><StepPicker value={step} onChange={setStep} />
          <Caption>Destination track</Caption>
          <TrackChoice tracks={project.tracks} current={clip.trackId}
            onChange={trackId => change('Move clip to track', item => ({...item, trackId}))} />
          <View style={common.listRow}>
            <Text style={common.rowLabel}>Snap</Text>
            <Switch accessibilityLabel="Snap clip movement" value={snap} onValueChange={onSnap}
              trackColor={{true: palette.accent, false: palette.border}} />
          </View>
        </>}
        {screen === 'trim' && <>
          <ClipWave clip={clip} whole />
          <View style={common.inline}>
            <Field label="Source in" value={frameTime(clip.inFrame)} onPress={() => setInput(trims.start)} style={common.flex} />
            <Field label="Source out" value={frameTime(clip.outFrame)} onPress={() => setInput(trims.end)} style={common.flex} />
          </View>
          <Caption>Edit boundary</Caption>
          <View style={common.stepPicker}>
            <Action label="In" variant={boundary === 'start' ? 'primary' : 'plain'}
              style={common.flex} onPress={() => setBoundary('start')} />
            <Action label="Out" variant={boundary === 'end' ? 'primary' : 'plain'}
              style={common.flex} onPress={() => setBoundary('end')} />
          </View>
          <Caption>Step size</Caption><StepPicker value={step} onChange={setStep} />
          {adjust(trims[boundary])}
          <Row label="Advanced" icon="SlidersHorizontal" onPress={() => setInput(trims[boundary])} />
        </>}
        {screen === 'fades' && <>
          <ClipWave clip={clip} fades />
          {fadeSettings.map(adjust)}
          <Caption>Step size</Caption><StepPicker value={step} onChange={setStep} />
        </>}
        {screen === 'gain' && <>
          <View style={inspectorStyles.volume}>
            <GainFader gain={clip.gain} max={2} label="Clip gain" vertical
              onInput={gain => change('Clip gain', item => ({...item, gain}))}
              onPreview={gain => tape.previewEdit(value => updateClips(value, [clip.id], item => ({...item, gain})))}
              onCancel={tape.cancelPreview} />
          </View>
          <Field label="Clip gain" value={gainLabel(clip.gain)} />
          <View style={common.inline}>
            <Action label="Decrease clip gain" icon="Minus" iconOnly disabled={clip.gain === 0} onPress={() =>
              change('Clip gain', item => ({...item, gain: item.gain < 0.001 ? 0 : item.gain * 10 ** (-0.5 / 20)}))} />
            <Action label="Reset to unity" onPress={() => change('Clip gain', item => ({...item, gain: 1}))} style={common.flex} />
            <Action label="Increase clip gain" icon="Plus" iconOnly disabled={clip.gain >= 2} onPress={() =>
              change('Clip gain', item => ({...item, gain: Math.min(2, (item.gain || 0.001) * 10 ** (0.5 / 20))}))} />
          </View>
        </>}
        {screen === 'name' && <EditInput label="Clip name" initial={clip.name} saveLabel="Save name" onSave={name => {
          change('Rename clip', item => ({...item, name: String(name)}));
          setScreen('detail');
        }} />}
      </>}
    </Overlay>
  );
}

export function MoveSheet({ids, onClose}: {ids: string[]; onClose: () => void}) {
  const tape = useTape(true);
  const {width, fontScale} = useWindowDimensions();
  const compact = width >= 370 && fontScale < 1.3;
  const measured = useWidth(136);
  const clips = tape.project.clips.filter(clip => ids.includes(clip.id)).sort((a, b) => a.start - b.start);
  const anchor = clips[0];
  const [position, setPosition] = useState(anchor?.start ?? 0);
  const [destination, setDestination] = useState(anchor?.trackId ?? '');
  const [input, setInput] = useState(false);
  if (!anchor) return null;
  const single = clips.length === 1;
  const source = tape.project.sources.find(item => item.id === anchor.sourceId);
  const color = tape.project.tracks.find(track => track.id === anchor.trackId)?.color ?? palette.accent;
  const length = Math.max(...clips.map(clipEnd)) - anchor.start;
  const max = MAX_ARRANGEMENT - length;
  return (
    <Overlay title={input ? 'New position' : single ? 'Move clip' : `Move ${clips.length} clips`}
      onClose={input ? () => setInput(false) : onClose}
      footer={!input ? <View style={inspectorStyles.footer}>
        <Action label={single ? 'Move clip' : 'Move clips'} variant="primary" onPress={() => {
          tape.edit(single ? 'Move clip' : 'Move clips', next => moveClips(next, ids, position, destination));
          onClose();
          AccessibilityInfo.announceForAccessibility(single ? `${anchor.name} moved to ${frameTime(position)}` : `${clips.length} clips moved`);
        }} />
        <Action label="Cancel" onPress={onClose} />
      </View> : undefined}>
      {input ? <NumericFields input={{label: 'New position', value: position, min: 0, max, onChange: setPosition}}
        onClose={() => setInput(false)} /> : <>
        {single && <Panel style={inspectorStyles.moveContext}>
          <View style={[inspectorStyles.moveIdentity, compact ? common.flex : inspectorStyles.fullWidth]}>
            <SourceBadge name={source?.name ?? anchor.name} color={color} />
            <View style={common.flex}><Text style={inspectorStyles.clipName}>{anchor.name}</Text><Caption>{source?.name}</Caption></View>
          </View>
          <View style={compact ? inspectorStyles.moveExtent : inspectorStyles.fullWidth} onLayout={measured.onLayout}
            role="group" accessible
            accessibilityLabel={`Current position, ${frameTime(anchor.start)} to ${frameTime(clipEnd(anchor))}`}>
            <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Caption style={inspectorStyles.extentTitle}>Current position</Caption>
              <SourceWave width={measured.width} height={23} peaks={source?.peaks ?? []} color={color}
                total={source?.frames ?? anchor.outFrame} visible={{start: anchor.inFrame, end: anchor.outFrame}} />
              <View style={inspectorStyles.extentLine} />
              <View style={inspectorStyles.extentLabels}>
                <Caption style={inspectorStyles.extentTime}>{frameTime(anchor.start)}</Caption>
                <Caption style={inspectorStyles.extentTime}>{frameTime(clipEnd(anchor))}</Caption>
              </View>
            </View>
          </View>
        </Panel>}
        <View style={compact ? inspectorStyles.moveRow : inspectorStyles.moveStack}>
          <Caption style={compact && inspectorStyles.moveLabel}>Destination track</Caption>
          <View style={compact && common.flex}>
            <TrackChoice tracks={tape.project.tracks} current={destination} onChange={setDestination} />
          </View>
        </View>
        <View style={compact ? inspectorStyles.moveRow : inspectorStyles.moveStack}>
          <Caption style={compact && inspectorStyles.moveLabel}>New position</Caption>
          <View style={compact && common.flex}>
            <TimeStepper label="New position" frames={position} min={0} max={max}
              step={480} showLabel={false} valueFirst={compact} onChange={setPosition} onInput={() => setInput(true)} />
          </View>
        </View>
        <View style={compact ? inspectorStyles.moveRow : inspectorStyles.moveStack}>
          <Caption style={compact && inspectorStyles.moveLabel}>Duration</Caption>
          <Field value={frameTime(length)} style={compact && inspectorStyles.moveDuration} />
        </View>
      </>}
    </Overlay>
  );
}

export function TrackSheet({trackId, onClose}: {trackId: string; onClose: () => void}) {
  const {project, edit} = useTape(true);
  const [screen, setScreen] = useState<'options' | 'rename' | 'remove'>('options');
  const index = project.tracks.findIndex(track => track.id === trackId);
  const track = project.tracks[index];
  if (!track) return null;
  const related = project.clips.filter(clip => clip.trackId === trackId).length;
  const change = (label: string, patch: Partial<Track>) =>
    edit(label, next => ({...next, tracks: next.tracks.map(value => value.id === trackId ? {...value, ...patch} : value)}));
  function reorder(by: number) {
    edit('Reorder track', next => {
      const current = next.tracks.findIndex(item => item.id === trackId);
      const tracks = [...next.tracks];
      const [moved] = tracks.splice(current, 1);
      tracks.splice(current + by, 0, moved);
      return {...next, tracks};
    });
  }
  function remove() {
    edit('Delete track', next => ({
      ...next, tracks: next.tracks.filter(item => item.id !== trackId),
      clips: next.clips.filter(item => item.trackId !== trackId),
    }));
    onClose();
  }
  return (
    <Overlay title={screen === 'options' ? track.name : screen === 'rename' ? 'Rename track' : `Delete ${track.name}?`}
      onClose={screen === 'options' ? onClose : () => setScreen('options')}>
      {screen === 'rename' ? <EditInput label="Track name" initial={track.name} saveLabel="Save name" onSave={name => {
        change('Rename track', {name: String(name)});
        setScreen('options');
      }} /> : screen === 'remove' ? <>
        <Caption>{`This also removes ${related} ${related === 1 ? 'clip' : 'clips'}. You can undo this edit.`}</Caption>
        <Action label="Cancel" onPress={() => setScreen('options')} />
        <Action label="Delete track" variant="danger" icon="Trash2" onPress={remove} />
      </> : <>
        <Row label="Rename track" icon="Pencil" onPress={() => setScreen('rename')} />
        <Caption>Track color</Caption>
        <View style={inspectorStyles.colors}>
          {trackColors.map(([label, color]) => (
            <Pressable key={label} accessibilityRole="button" accessibilityLabel={label}
              accessibilityState={{selected: track.color.toUpperCase() === color}} style={inspectorStyles.swatch}
              onPress={() => change('Track color', {color})}>
              <View style={[inspectorStyles.colorBox, {backgroundColor: color},
                track.color.toUpperCase() === color && {borderColor: palette.text, borderWidth: 2}]} />
              <Caption>{label}</Caption>
            </Pressable>
          ))}
        </View>
        <Toggle label="Mute" icon="VolumeX" onChange={mute => change('Mute track', {mute})} value={track.mute} />
        <Toggle label="Solo" icon="Headphones" onChange={solo => change('Solo track', {solo})} value={track.solo} />
        {index > 0 && <Row label="Move track up" icon="ArrowUp" onPress={() => reorder(-1)} />}
        {index < project.tracks.length - 1 && <Row label="Move track down" icon="ArrowDown" onPress={() => reorder(1)} />}
        {project.tracks.length > 1 && <Row label="Delete track" icon="Trash2" color={palette.danger}
          onPress={related ? () => setScreen('remove') : remove} />}
      </>}
    </Overlay>
  );
}

function Toggle({label, icon, onChange, value}: {label: string; icon: string; onChange: (value: boolean) => void; value: boolean}) {
  return (
    <View style={common.listRow}>
      <Icon name={icon} color={palette.text} size={18} />
      <Text style={common.rowLabel}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange}
        trackColor={{true: palette.accent, false: palette.border}} />
    </View>
  );
}

export function LoopSheet({onClose, onApply}: {onClose: () => void; onApply: () => void}) {
  const tape = useTape(true);
  const project = tape.project;
  const [range, setRange] = useState<Interval>(project.loop ?? {
    start: Math.min(MAX_ARRANGEMENT - MIN_CLIP, tape.playhead),
    end: Math.min(MAX_ARRANGEMENT, Math.max(tape.playhead + RATE, INITIAL_VIEW)),
  });
  const [step, setStep] = useState<number>(STEPS[1]);
  const [input, setInput] = useState<NumericEdit | null>(null);
  const edges: NumericEdit[] = [
    {label: 'Loop start', value: range.start, min: 0, max: range.end - MIN_CLIP,
      onChange: start => setRange(previous => ({...previous, start}))},
    {label: 'Loop end', value: range.end, min: range.start + MIN_CLIP, max: MAX_ARRANGEMENT,
      onChange: end => setRange(previous => ({...previous, end}))},
  ];
  return (
    <Overlay title={input?.label ?? 'Loop range'} onClose={input ? () => setInput(null) : onClose}
      footer={!input && <Action label="Set range" variant="primary" onPress={() => {
        tape.edit('Set loop range', next => ({...next, loop: range}));
        onApply();
        onClose();
      }} />}>
      {input ? <NumericFields input={input} onClose={() => setInput(null)} /> : <>
        <Caption>Step size</Caption><StepPicker value={step} onChange={setStep} />
        {edges.map(edge => <TimeStepper key={edge.label} label={edge.label} frames={edge.value}
          min={edge.min} max={edge.max} step={step} onChange={edge.onChange} onInput={() => setInput(edge)} />)}
        <Field label="Duration" value={frameTime(range.end - range.start)} />
        {project.loop && <Action label="Clear loop range" onPress={() => {
          tape.edit('Clear loop range', next => ({...next, loop: null}));
          onClose();
        }} />}
      </>}
    </Overlay>
  );
}

const inspectorStyles = StyleSheet.create({
  clipContext: {flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8},
  clipName: {fontSize: 17, fontWeight: '700', color: palette.text},
  moveContext: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', padding: 8, gap: 8},
  moveIdentity: {flexDirection: 'row', alignItems: 'center', gap: 8},
  fullWidth: {width: '100%'},
  moveExtent: {width: 136},
  extentTitle: {fontSize: 13, color: palette.text},
  extentLine: {height: 6, marginTop: -3, borderColor: palette.accent, borderWidth: 1, borderTopWidth: 0},
  extentLabels: {flexDirection: 'row', justifyContent: 'space-between', gap: 4},
  extentTime: {fontSize: 11, fontVariant: ['tabular-nums']},
  moveRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  moveStack: {gap: 4},
  moveLabel: {width: 115},
  moveDuration: {width: 122},
  volume: {flexDirection: 'row', justifyContent: 'center', alignItems: 'center', minHeight: 205},
  footer: {gap: 7},
  colors: {flexDirection: 'row', flexWrap: 'wrap', gap: 5},
  swatch: {minHeight: 56, minWidth: 49, alignItems: 'center', justifyContent: 'center', gap: 3},
  colorBox: {width: 29, height: 29, borderRadius: 6},
});
