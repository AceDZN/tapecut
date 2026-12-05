import React, {useEffect, useRef, useState} from 'react';
import {
  AccessibilityInfo, AppState, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput,
  View, useWindowDimensions,
} from 'react-native';
import type {Source} from '../model';
import {uid} from '../model';
import {rememberPress} from '../modalAccessibility';
import {useTape} from '../session';
import {Icon} from '../ui';
import {
  Action, Caption, Dot, EditInput, Field, Overlay, Panel, Row, StepPicker, TimeStepper,
  palette, styles as common,
} from './controls';
import {
  clampFrame, fitViewport, frameTime, initialSelection, MAX_ARRANGEMENT, MIN_CLIP,
  moveBoundary, RATE, samplerFocusViewport, SAMPLER_FOCUS_SPAN, STEPS, type Interval,
} from './frames';
import {
  BoundaryGrip, Ruler, SourceWave, WaveOverview, useWaveGestures, useWidth, waveStyles,
} from './waveform';
import {useWaveTiles} from './waveTiles';

export function sourceState(source: Source): string {
  const state = 'status' in source ? source.status : undefined;
  if (state === 'missing') return 'Audio unavailable';
  if (state === 'copying') return 'Copying…';
  if (state === 'reading') return 'Reading audio…';
  if (state === 'preparing') return 'Preparing preview…';
  if (state === 'failed') return 'Preview failed';
  return source.frames > 0 ? 'Ready' : 'Audio unavailable';
}

function mediaIcon(name: string) {
  return /\.(mp4|mov|mkv|webm|avi|3gp)$/i.test(name) ? 'Film' : 'Music2';
}

export function SourceBadge({name, color, compact}: {name: string; color?: string; compact?: boolean}) {
  return <View style={[samplerStyles.badge, compact && samplerStyles.compactBadge,
    color && {backgroundColor: `${color}20`, borderColor: `${color}70`}]} importantForAccessibility="no">
    <Icon name={mediaIcon(name)} size={compact ? 19 : 22} color={color ?? palette.text} />
  </View>;
}

export function Library({expanded = false}: {expanded?: boolean}) {
  const tape = useTape(true);
  const project = tape.project;
  const [menu, setMenu] = useState<{id: string; mode: 'actions' | 'rename' | 'remove' | 'whole'} | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState(false);

  function open(source: Source) {
    if (sourceState(source) !== 'Ready') return;
    tape.setActiveSourceId(source.id);
    if (tape.editorPrefs.samplerSourceId !== source.id || tape.range.end <= tape.range.start || tape.range.end > source.frames) {
      tape.setRange(initialSelection(source.frames));
      const viewport = samplerFocusViewport(initialSelection(source.frames), source.frames);
      tape.setEditorPrefs({samplerSourceId: source.id, samplerZoomStart: viewport.start,
        samplerZoomEnd: viewport.end, samplerFitSource: false, samplerLoop: false});
    }
    tape.setWorkspace('Samples');
  }
  const visible = project.sources.filter(source => source.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const current = project.sources.find(source => source.id === menu?.id);
  async function remove(source: Source) {
    if (tape.playing === 'source') void tape.stop();
    const ok = await tape.edit('Remove source', next => ({
      ...next,
      sources: next.sources.filter(item => item.id !== source.id),
      clips: next.clips.filter(clip => clip.sourceId !== source.id),
    }));
    if (!ok) return;
    if (tape.activeSourceId === source.id) tape.setActiveSourceId(null);
    setMenu(null);
    AccessibilityInfo.announceForAccessibility(`${source.name} removed`);
  }
  const talkbackPlaying = tape.playing === 'source';
  return (
    <View style={[samplerStyles.library, expanded && samplerStyles.libraryExpanded]}>
      {expanded ? <View style={samplerStyles.titleRow}>
        <Text accessibilityRole="header" style={samplerStyles.sidebarTitle}>Sources</Text>
        <Action label="Search sources" variant="plain" icon="Search" iconOnly selected={search}
          onPress={() => setSearch(!search)} />
      </View> : <View style={samplerStyles.libraryHeader}>
        <Action label={project.name} icon={Platform.OS === 'android' ? 'ArrowLeft' : 'ChevronLeft'}
          variant="plain" onPress={() => tape.setWorkspace('Arrange')} />
        <Action label="Add audio" variant="primary" onPress={tape.openImport} />
      </View>}
      {!expanded && <View style={samplerStyles.titleRow}>
        <Text accessibilityRole="header" style={samplerStyles.libraryTitle}>Samples</Text>
        <Action label="Search sources" variant="plain" icon="Search" iconOnly selected={search} onPress={() => setSearch(!search)} />
      </View>}
      {search && <TextInput
        accessibilityLabel="Search sources" value={query} onChangeText={setQuery}
        placeholder="Search sources" placeholderTextColor={palette.muted} style={common.input}
      />}
      <ScrollView contentContainerStyle={samplerStyles.sourceList} keyboardShouldPersistTaps="handled">
        {visible.map(source => {
          const ready = sourceState(source) === 'Ready';
          const playing = tape.startingSource === source.id || (talkbackPlaying && previewing === source.id);
          const sourceClip = project.clips.find(clip => clip.sourceId === source.id);
          const trackColor = project.tracks.find(track => track.id === sourceClip?.trackId)?.color;
          return (
            <Panel key={source.id} style={[samplerStyles.sourceCard,
              tape.activeSourceId === source.id && {borderColor: palette.accent}]}>
              <View style={common.inline}>
                <Pressable style={[samplerStyles.sourceHeading, common.flex]}
                  accessibilityRole="button" accessibilityLabel={`Open sampler for ${source.name}`}
                  accessibilityState={{disabled: !ready}} disabled={!ready} onPress={() => open(source)}>
                  <SourceBadge name={source.name} color={trackColor} compact={expanded} />
                  <View style={common.flex}>
                    <Text numberOfLines={expanded ? 2 : undefined}
                      style={samplerStyles.mediaName}>{source.name}</Text>
                    <Caption>{frameTime(source.frames)}{(!expanded || !ready) && <> · <Text style={{color: ready ? palette.success : palette.muted}}>
                      {source.peakState === 'preparing' ? 'Preview ready · Preparing waveform…' : source.peakState === 'failed' ? 'Preview ready · Waveform unavailable' : sourceState(source)}
                    </Text></>}</Caption>
                  </View>
                </Pressable>
                <Action label={`Actions for ${source.name}`} icon="Ellipsis" iconOnly variant="plain"
                  style={expanded ? samplerStyles.sidebarAction : undefined}
                  onPress={() => setMenu({id: source.id, mode: 'actions'})} />
              </View>
              {ready && !expanded && <View style={samplerStyles.libraryActions}>
                <Action label={playing ? `Pause ${source.name}` : `Preview ${source.name}`}
                  icon={playing ? 'Pause' : 'Play'} iconOnly onPress={() => {
                    setPreviewing(source.id);
                    tape.toggleAudition(source.id, 0, Math.min(10 * RATE, source.frames));
                  }} />
                <Action label="Open sampler" onPress={() => open(source)} style={common.flex} smallLabel
                  hint={source.name} />
              </View>}
            </Panel>
          );
        })}
        {visible.length === 0 && <Caption style={samplerStyles.center}>
          {query ? 'No sources match your search.' : 'Add audio from Files or Videos to start sampling.'}
        </Caption>}
        {expanded && <Action label="Add audio" icon="Plus" onPress={tape.openImport} />}
      </ScrollView>
      {current && menu && menu.mode === 'actions' && <Overlay title={current.name} onClose={() => setMenu(null)}>
        <Row label="Rename" icon="Pencil" onPress={() => setMenu({...menu, mode: 'rename'})} />
        {sourceState(current) === 'Ready' && <>
          <Row label="Add whole source" icon="Plus" onPress={() => setMenu({...menu, mode: 'whole'})} />
          <Row label="Open sampler" icon="AudioLines" onPress={() => {setMenu(null); open(current);}} />
          <Row label="Preview source" icon="Play" onPress={() => {
            setMenu(null);
            setPreviewing(current.id);
            void tape.audition(current.id, 0, Math.min(10 * RATE, current.frames), false);
          }} />
        </>}
        <Row label="Remove from project" icon="Trash2" color={palette.danger} onPress={() => {
          if (project.clips.some(clip => clip.sourceId === current.id)) setMenu({...menu, mode: 'remove'});
          else void remove(current);
        }} />
      </Overlay>}
      {current && menu?.mode === 'rename' && <Overlay title="Rename source" onClose={() => setMenu({...menu, mode: 'actions'})}>
        <EditInput key={current.id} label="Source name" initial={current.name} saveLabel="Save name" onSave={value => {
          tape.edit('Rename source', next => ({
            ...next, sources: next.sources.map(source => source.id === current.id ? {...source, name: String(value)} : source),
          }));
          setMenu(null);
        }} />
      </Overlay>}
      {current && menu?.mode === 'remove' && <Overlay title={`Remove ${current.name}?`} onClose={() => setMenu(null)}>
        <Caption>{(() => {
          const count = project.clips.filter(clip => clip.sourceId === current.id).length;
          return `This also removes ${count} ${count === 1 ? 'clip' : 'clips'}. You can undo this edit.`;
        })()}</Caption>
        <Action label="Cancel" onPress={() => setMenu(null)} />
        <Action label="Remove source" variant="danger" onPress={() => void remove(current)} />
      </Overlay>}
      {current && menu?.mode === 'whole' && <Placement
        source={current} range={{start: 0, end: current.frames}} onClose={() => setMenu(null)} />}
    </View>
  );
}

export function Placement({source, range, onClose}: {source: Source; range: Interval; onClose: () => void}) {
  const tape = useTape(true);
  const project = tape.project;
  const [name, setName] = useState(source.name.replace(/\.[^.]+$/, ''));
  const [showTracks, setShowTracks] = useState(false);
  const [trackId, setTrackId] = useState(typeof tape.editorPrefs.samplerTrackId === 'string'
    ? tape.editorPrefs.samplerTrackId : typeof tape.editorPrefs.selectedTrackId === 'string'
      ? tape.editorPrefs.selectedTrackId : project.tracks[0]?.id);
  const [busy, setBusy] = useState(false);
  const track = project.tracks.find(item => item.id === trackId) ?? project.tracks[0];
  const start = tape.playhead;
  const duration = range.end - range.start;
  const invalid = !track || duration < MIN_CLIP || start + duration > MAX_ARRANGEMENT || project.clips.length >= 128;

  async function place() {
    if (busy || invalid || !track) return;
    setBusy(true);
    try {
      await tape.stop();
      const clipId = uid();
      const ok = await tape.edit('Add clip', next => ({
        ...next, clips: [...next.clips, {
          id: clipId, sourceId: source.id, trackId: track.id, name: name.trim() || source.name,
          start, inFrame: range.start, outFrame: range.end, gain: 1, fadeIn: 0, fadeOut: 0,
        }],
      }));
      if (!ok) {setBusy(false); return;}
      tape.setEditorPrefs({samplerTrackId: track.id, selectedTrackId: track.id});
      tape.setSelectedIds([clipId]);
      tape.setWorkspace('Arrange');
      onClose();
      AccessibilityInfo.announceForAccessibility(`${name.trim() || source.name} added to ${track.name} at ${frameTime(start)}`);
    } catch (error) {
      tape.visibleError(error instanceof Error ? error.message : 'Could not pause playback.');
      setBusy(false);
    }
  }

  return (
    <Overlay title="Add to arrangement" onClose={onClose} footer={<View style={common.inline}>
      <Action label="Cancel" onPress={onClose} style={common.flex} />
      <Action label="Add clip" variant="primary" disabled={invalid || busy} onPress={() => void place()} style={common.flex} />
    </View>}>
      {tape.error && <Text accessibilityRole="alert" style={common.error}>{tape.error}</Text>}
      <Caption>Source</Caption>
      <View style={samplerStyles.placementSource}><SourceBadge name={source.name} /><Text style={samplerStyles.mediaName}>{source.name}</Text></View>
      <Caption>Sample name</Caption>
      <TextInput accessibilityLabel="Sample name" value={name} onChangeText={setName} style={common.input}
        placeholder="Sample name" placeholderTextColor={palette.muted} maxLength={120} />
      <Caption>Track</Caption>
      <Pressable accessibilityRole="button" accessibilityLabel={`Destination track, ${track?.name ?? 'None'}`}
        accessibilityState={{expanded: showTracks}} onPress={() => setShowTracks(!showTracks)}
        style={common.listRow}>
        {track && <Dot color={track.color} />}
        <Text style={common.rowLabel}>{track?.name ?? 'No tracks'}</Text>
        <Icon name="ChevronDown" size={18} color={palette.text} />
      </Pressable>
      {showTracks && project.tracks.map(item => <Pressable
        key={item.id} accessibilityRole="button" accessibilityState={{selected: item.id === track?.id}}
        onPress={() => {setTrackId(item.id); setShowTracks(false);}} style={common.listRow}>
        <Dot color={item.color} /><Text style={common.rowLabel}>{item.name}</Text>
        {item.id === track?.id && <Icon name="Check" size={19} color={palette.accent} />}
      </Pressable>)}
      <View style={common.inline}>
        <Field label="At playhead" value={frameTime(start)} style={common.flex} />
        <Field label="Duration" value={frameTime(duration)} style={common.flex} />
      </View>
      {invalid && <Caption>{!track ? 'Add an arrangement track first.'
        : duration < MIN_CLIP ? 'Select at least 20 ms to add a clip.'
          : project.clips.length >= 128 ? 'The project has reached its limit of 128 clips.'
            : 'This placement would extend past the 30-minute arrangement limit.'}</Caption>}
    </Overlay>
  );
}

export function Sampler({source, embedded = false, paneWidth, paneHeight}: {
  source: Source; embedded?: boolean; paneWidth?: number; paneHeight?: number;
}) {
  const tape = useTape(true);
  const window = useWindowDimensions();
  const {fontScale} = window;
  const deviceWidth = paneWidth ?? window.width;
  const deviceHeight = paneHeight ?? window.height;
  const steppedLayout = fontScale >= 1.55 || deviceWidth < 350;
  const shallow = deviceHeight < 520;
  const prefs = tape.editorPrefs;
  const sameSource = prefs.samplerSourceId === source.id;
  const [loop, setLoop] = useState(sameSource && prefs.samplerLoop === true);
  const [step, setStep] = useState<number>(STEPS[1]);
  const [boundary, setBoundary] = useState<keyof Interval>('start');
  const storedRange = tape.range.end <= source.frames && tape.range.end > tape.range.start
    ? tape.range : initialSelection(source.frames);
  const [viewport, setViewport] = useState<Interval>(() => {
    if (sameSource && prefs.samplerFitSource === true) return {start: 0, end: source.frames};
    if (sameSource && typeof prefs.samplerZoomStart === 'number' && typeof prefs.samplerZoomEnd === 'number' &&
        prefs.samplerZoomEnd - prefs.samplerZoomStart < source.frames) {
      return fitViewport({start: prefs.samplerZoomStart, end: prefs.samplerZoomEnd}, source.frames);
    }
    return samplerFocusViewport(storedRange, source.frames);
  });
  const viewportTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sheet, setSheet] = useState<'menu' | 'numbers' | 'frames' | 'precision' | 'place' | null>(null);
  const samplerOptionsTarget = useRef<View>(null);
  const [draft, setDraft] = useState<Interval | null>(null);
  const [previewHere, setPreviewHere] = useState(false);
  const [returnToPrecision, setReturnToPrecision] = useState(false);
  const [dragRange, setDragRange] = useState<Interval | null>(null);
  const [draggingEdge, setDraggingEdge] = useState<keyof Interval | null>(null);
  const activeGrip = useRef<keyof Interval | null>(null);
  const transientRange = useRef<Interval | null>(null);
  const range = dragRange ?? storedRange;
  const measured = useWidth();
  const available = Math.max(0, source.frames);
  const minimum = Math.min(MIN_CLIP, available);
  const visible = fitViewport(viewport, available);
  const width = measured.width;
  const height = embedded ? 99 : shallow ? 116
    : steppedLayout ? Math.min(224, Math.max(110, Math.round(deviceHeight * 0.28)))
      : Math.min(244, Math.max(160, Math.round(deviceHeight * 0.29)));
  const inlineControls = embedded && width >= 615;
  function changeViewport(value: Interval, explicit?: 'fit' | 'zoom') {
    const next = fitViewport(value, available);
    setViewport(next);
    if (viewportTimer.current) clearTimeout(viewportTimer.current);
    const persist = () => tape.setEditorPrefs({
      samplerSourceId: source.id, samplerZoomStart: next.start, samplerZoomEnd: next.end,
      samplerFitSource: explicit === 'fit',
    });
    if (explicit) persist();
    else viewportTimer.current = setTimeout(persist, 190);
  }
  const gestures = useWaveGestures(width, available, visible, changeViewport, {minSpan: RATE / 4});
  const startX = ((range.start - visible.start) / (visible.end - visible.start)) * width;
  const endX = ((range.end - visible.start) / (visible.end - visible.start)) * width;
  const startGrip = clampFrame(startX, 24, width - 24);
  const endGrip = clampFrame(endX, 24, width - 24);
  const gripWidth = 48;
  const previewing = previewHere && (tape.playing === 'source' || tape.startingSource === source.id);
  const ready = sourceState(source) === 'Ready' && range.end > range.start;
  const zoomSpan = visible.end - visible.start;
  const longSource = available > SAMPLER_FOCUS_SPAN;
  function jumpToSourceFrame(frame: number) {
    const span = zoomSpan < available ? zoomSpan : SAMPLER_FOCUS_SPAN;
    changeViewport({start: frame - span / 2, end: frame + span / 2}, 'zoom');
  }
  const canLoadWaveTiles = tape.capabilities.waveformTiles === true &&
    sourceState(source) === 'Ready' && !tape.missingSourceIds.includes(source.id);
  const detail = useWaveTiles(tape.native, canLoadWaveTiles, source, visible, width);
  const dragWindow = draggingEdge ? fitViewport({
    start: range[draggingEdge] - RATE / 8, end: range[draggingEdge] + RATE / 8,
  }, available) : visible;
  const dragDetail = useWaveTiles(tape.native, canLoadWaveTiles && !!draggingEdge, source, dragWindow, 112);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') return;
      activeGrip.current = null;
      transientRange.current = null;
      setDragRange(null);
      setDraggingEdge(null);
    });
    return () => {
      subscription.remove();
      if (viewportTimer.current) clearTimeout(viewportTimer.current);
    };
  }, []);

  function openField(which: keyof Interval, inFrames = false) {
    setBoundary(which);
    setReturnToPrecision(sheet === 'precision');
    setSheet(inFrames ? 'frames' : 'numbers');
  }
  function closeNumberField() {
    setSheet(returnToPrecision ? 'precision' : null);
    setReturnToPrecision(false);
  }
  function limit(value: Interval, which: keyof Interval) {
    return which === 'start' ? {min: 0, max: value.end - minimum} : {min: value.start + minimum, max: available};
  }
  function update(which: keyof Interval, frame: number, value = range) {
    tape.setRange(moveBoundary(value, which, frame, available, minimum));
  }
  function preview() {
    setPreviewHere(true);
    tape.toggleAudition(source.id, range.start, range.end, loop);
  }
  function returnToSources() {
    if (previewing) void tape.stop();
    tape.setActiveSourceId(null);
  }
  const editing = draft ?? range;
  const adjusted = sheet === 'precision' || returnToPrecision ? editing : range;
  const {min, max} = limit(adjusted, boundary);
  function edge(which: keyof Interval, x: number) {
    if (activeGrip.current !== which && (x < 0 || x > width)) return null;
    const overlap = startX >= 0 && endX <= width && endGrip - startGrip < gripWidth;
    const targetHeight = overlap ? (height - 2) / 2 : height - 2;
    const targetY = overlap && which === 'end' ? targetHeight : 0;
    return <BoundaryGrip key={which} testID={`selection-${which}-grip`} label={which === 'start' ? 'Selection start' : 'Selection end'}
      minimum={which === 'start' ? 0 : range.start + minimum} maximum={which === 'start' ? range.end - minimum : available}
      frame={range[which]} x={which === 'start' ? startGrip : endGrip} y={targetY} height={targetHeight} anchorBottom
      markerOffset={Math.max(6.5, Math.min(width - 6.5, x)) - (which === 'start' ? startGrip : endGrip)}
      width={gripWidth}
      onBegin={() => {activeGrip.current = which; setDraggingEdge(which);}}
      onInput={() => openField(which)}
      onStep={direction => update(which, range[which] + step * direction)}
      onDrag={(dx, base) => {
        const next = moveBoundary(storedRange, which, base + (dx / width) * zoomSpan, available, minimum);
        transientRange.current = next;
        setDragRange(next);
      }}
      onFinish={commit => {
        activeGrip.current = null;
        if (commit && transientRange.current) tape.setRange(transientRange.current);
        transientRange.current = null;
        setDraggingEdge(null);
        setDragRange(null);
      }} />;
  }
  const fields = !steppedLayout && <View style={[common.inline, inlineControls && common.flex]}>
    <Field label="Start" value={frameTime(range.start)} style={common.flex} onPress={() => openField('start')} />
    <Field label="End" value={frameTime(range.end)} style={common.flex} onPress={() => openField('end')} />
    <Field label="Duration" value={frameTime(range.end - range.start)} style={common.flex} />
  </View>;
  const previewAction = <Action label={previewing ? 'Pause preview' : 'Preview'} icon={previewing ? 'Pause' : 'Play'}
    onPress={preview} disabled={!ready} smallLabel={embedded} style={!embedded ? common.flex : undefined} />;
  function toggleLoop() {
    const next = !loop;
    setLoop(next);
    tape.setEditorPrefs({samplerSourceId: source.id, samplerLoop: next});
    if (previewing) void tape.audition(source.id, range.start, range.end, next);
  }
  const repeatAction = <Action label="Loop selection" icon="Repeat2" selected={loop} disabled={!ready}
    onPress={toggleLoop} smallLabel={embedded} style={!embedded ? common.flex : undefined} />;
  const addAction = <Action label="Add to arrangement" variant="primary" disabled={!ready}
    smallLabel={embedded} onPress={() => setSheet('place')} />;
  const samplerOptions = <Action label="Sampler options" icon="Ellipsis" iconOnly variant="plain"
    targetRef={samplerOptionsTarget} onPress={() => setSheet('menu')} />;
  return (
    <View style={[samplerStyles.samplerPage, embedded && samplerStyles.embedded]}>
      {!embedded && <View style={samplerStyles.samplerNavigation}>
        <Action label={Platform.OS === 'android' ? 'Sampler' : 'Samples'}
          icon={Platform.OS === 'android' ? 'ArrowLeft' : 'ChevronLeft'} variant="plain"
          style={samplerStyles.back} onPress={returnToSources} />
        {steppedLayout && <>
          <Action label="Loop" accessibilityLabel="Loop selection" icon="Repeat2" selected={loop}
            disabled={!ready} onPress={toggleLoop} />
          {samplerOptions}
        </>}
      </View>}
      <ScrollView bounces={false} scrollEnabled={!draggingEdge} contentContainerStyle={[samplerStyles.samplerContent, embedded && samplerStyles.embeddedContent, steppedLayout && samplerStyles.accessibleContent]}>
        {embedded && <Text accessibilityRole="header" style={samplerStyles.sidebarTitle}>Sampler</Text>}
        <View style={common.inline}>
          <SourceBadge name={source.name} />
          <View style={common.flex}>
            <Text accessibilityRole="header" style={samplerStyles.samplerTitle}>{source.name}</Text>
            <Caption>Source {frameTime(source.frames)}</Caption>
          </View>
          {!steppedLayout && samplerOptions}
        </View>
        <View style={samplerStyles.waveBlock}>
          <Ruler visible={visible} width={width} maxMajorIntervals={embedded ? undefined : 4} />
          <View onLayout={measured.onLayout} style={[waveStyles.waveFrame, {height}]} {...gestures}
            onMoveShouldSetResponderCapture={event => !activeGrip.current && gestures.onMoveShouldSetResponderCapture(event)}
            onMoveShouldSetResponder={event => !activeGrip.current && gestures.onMoveShouldSetResponder(event)}>
            <SourceWave peaks={source.peaks} overview={{frames: source.overviewFrames, peaks: source.overviewPeaks}} total={available} visible={visible} height={height}
              width={width} range={range} detail={detail} cursor={previewing ? tape.sourcePlayhead : undefined} />
            {ready && edge('start', startX)}
            {ready && edge('end', endX)}
            {draggingEdge && <View pointerEvents="none" style={samplerStyles.dragReadout}>
              <Text style={samplerStyles.dragTime}>{draggingEdge === 'start' && range.start === 0 ? 'Start of source · '
                : draggingEdge === 'end' && range.end === available ? 'End of source · ' : ''}{frameTime(range[draggingEdge])}</Text>
              <SourceWave peaks={source.peaks} overview={{frames: source.overviewFrames, peaks: source.overviewPeaks}} total={available} width={112} height={25}
                visible={dragWindow} detail={dragDetail} cursor={range[draggingEdge]} />
            </View>}
          </View>
          {(!steppedLayout || longSource) && <WaveOverview peaks={source.peaks} overview={{frames: source.overviewFrames, peaks: source.overviewPeaks}} total={Math.max(available, 1)} range={range} window={visible}
            height={longSource ? 48 : embedded ? 26 : 38}
            onSeek={longSource || zoomSpan < available ? jumpToSourceFrame : undefined} />}
          {longSource && (range.end <= visible.start || range.start >= visible.end) &&
            <Action label="Select visible range" icon="Scissors" onPress={() => {
              if (previewing) void tape.stop();
              tape.setRange(visible);
            }} />}
          {longSource && <View style={common.inline}>
            <Action label="Zoom to selection" icon="ZoomIn" smallLabel style={common.flex}
              onPress={() => changeViewport(range, 'zoom')} />
            <Action label="Fit source" icon="Maximize2" smallLabel style={common.flex}
              onPress={() => changeViewport({start: 0, end: available}, 'fit')} />
          </View>}
        </View>
        {steppedLayout ? <View style={samplerStyles.precision}>
          <View style={common.stepPicker}>
            <Action label="Start" variant={boundary === 'start' ? 'primary' : 'plain'} style={common.flex} onPress={() => setBoundary('start')} />
            <Action label="End" variant={boundary === 'end' ? 'primary' : 'plain'} style={common.flex} onPress={() => setBoundary('end')} />
          </View>
          <TimeStepper label={boundary === 'start' ? 'Selection start' : 'Selection end'} frames={range[boundary]} {...limit(range, boundary)}
            showLabel={false} step={step} onInput={() => openField(boundary)} onChange={value => update(boundary, value)} />
          <Caption style={samplerStyles.duration}>
            Duration  <Text style={samplerStyles.durationTime}>{frameTime(range.end - range.start)}</Text>
          </Caption>
        </View> : !inlineControls && fields}
        <View style={[common.inline, inlineControls && samplerStyles.inlineControls, steppedLayout && samplerStyles.wrap]}>
          {inlineControls && fields}
          {previewAction}
          {!steppedLayout && repeatAction}
          {embedded && addAction}
        </View>
      </ScrollView>
      {!embedded && <View style={samplerStyles.samplerFooter}>{addAction}</View>}
      {sheet === 'menu' && <Overlay title="Sampler options" onClose={() => setSheet(null)}>
        <Row label="Export selection" icon="Share" onPress={() => rememberPress(samplerOptionsTarget, () => {
          setSheet(null);
          tape.openExport('selection');
        })} />
        <Row label="Adjust selection" icon="SlidersHorizontal" onPress={() => {setDraft(range); setSheet('precision');}} />
        <Row label="Zoom to selection" icon="ZoomIn" onPress={() => {changeViewport(range, 'zoom'); setSheet(null);}} />
        <Row label="Fit source" icon="Maximize2" onPress={() => {changeViewport({start: 0, end: available}, 'fit'); setSheet(null);}} />
        <Action label="Cancel" onPress={() => setSheet(null)} />
      </Overlay>}
      {(sheet === 'numbers' || sheet === 'frames') && <Overlay title={boundary === 'start' ? 'Selection start' : 'Selection end'}
        onClose={closeNumberField}>
        <EditInput key={`${sheet}-${boundary}`} time={sheet === 'numbers'} frameMode={sheet === 'frames'}
          label={sheet === 'frames' ? 'Frame number' : 'Time in minutes and seconds'}
          initial={sheet === 'frames' ? String(adjusted[boundary]) : frameTime(adjusted[boundary])}
          initialFrames={adjusted[boundary]} min={min} max={max} onSave={value => {
            if (returnToPrecision) setDraft(moveBoundary(editing, boundary, Number(value), available, minimum));
            else update(boundary, Number(value));
            closeNumberField();
          }} />
        {sheet === 'numbers' && <Row label="Advanced frame input" icon="SlidersHorizontal" onPress={() => setSheet('frames')} />}
      </Overlay>}
      {sheet === 'precision' && <Overlay title="Adjust selection" onClose={() => {setDraft(null); setSheet(null);}}
        footer={<Action label="Apply selection" variant="primary" onPress={() => {tape.setRange(editing); setDraft(null); setSheet(null);}} />}>
        <Caption>Step size</Caption>
        <StepPicker value={step} onChange={setStep} />
        {(['start', 'end'] as const).map(which => <TimeStepper key={which}
          label={which === 'start' ? 'Selection start' : 'Selection end'}
          frames={editing[which]} step={step} {...limit(editing, which)}
          onInput={() => openField(which)}
          onChange={value => setDraft(moveBoundary(editing, which, value, available, minimum))} />)}
        <Field label="Duration" value={frameTime(editing.end - editing.start)} />
      </Overlay>}
      {sheet === 'place' && <Placement source={source} range={range} onClose={() => setSheet(null)} />}
    </View>
  );
}

const samplerStyles = StyleSheet.create({
  library: {flex: 1, minWidth: 0, paddingHorizontal: 13, gap: 6},
  libraryExpanded: {paddingHorizontal: 9},
  libraryHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginLeft: -7},
  titleRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  sidebarTitle: {color: palette.text, fontSize: 18, fontWeight: '700'},
  libraryTitle: {fontSize: 27, fontWeight: '700', color: palette.text},
  sourceList: {gap: 8, paddingBottom: 12},
  sourceCard: {paddingHorizontal: 6, paddingVertical: 5, gap: 3},
  sourceHeading: {minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 7},
  sourceActions: {alignSelf: 'flex-start', flexDirection: 'row'},
  libraryActions: {flexDirection: 'row', gap: 7, marginLeft: 48},
  center: {textAlign: 'center', paddingVertical: 16},
  mediaName: {fontSize: 16, fontWeight: '700', color: palette.text, flexShrink: 1},
  badge: {
    width: 42, height: 42, borderRadius: 8, borderWidth: 1, borderColor: palette.border,
    backgroundColor: palette.raised, alignItems: 'center', justifyContent: 'center',
  },
  compactBadge: {width: 34, height: 34},
  sidebarAction: {marginRight: -3},
  placementSource: {flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 5},
  samplerPage: {flex: 1, minWidth: 0, paddingHorizontal: 13},
  embedded: {paddingHorizontal: 10},
  samplerNavigation: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 3},
  back: {marginLeft: -9, marginRight: 'auto'},
  samplerContent: {gap: 17, paddingBottom: 10},
  embeddedContent: {gap: 6},
  accessibleContent: {gap: 10, flexGrow: 1, justifyContent: 'space-between'},
  inlineControls: {alignItems: 'flex-end', gap: 5},
  duration: {textAlign: 'center'},
  durationTime: {color: palette.text, fontWeight: '700', fontVariant: ['tabular-nums']},
  samplerTitle: {fontSize: 20, color: palette.text, fontWeight: '700'},
  waveBlock: {gap: 6},
  precision: {gap: 7},
  wrap: {flexWrap: 'wrap'},
  samplerFooter: {paddingTop: 8, paddingBottom: 12},
  dragReadout: {
    position: 'absolute', top: 4, alignSelf: 'center', backgroundColor: palette.field,
    borderWidth: 1, borderColor: palette.accent, paddingHorizontal: 5, borderRadius: 5,
  },
  dragTime: {color: palette.text, fontSize: 14, fontWeight: '700', textAlign: 'center', fontVariant: ['tabular-nums']},
});
