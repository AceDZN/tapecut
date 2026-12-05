import React, {useEffect, useRef, useState} from 'react';
import {
  AccessibilityInfo, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View,
  type NativeScrollEvent, type NativeSyntheticEvent, useWindowDimensions,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ProjectMenu} from '../library/Projects';
import {rememberPress} from '../modalAccessibility';
import {createTrack, duration, uid, type Clip, type Workspace} from '../model';
import {useTape} from '../session';
import {Icon} from '../ui';
import {canSplit, clipEnd, duplicateClips, splitClip} from './commands';
import {Action, Caption, EditInput, Overlay, Panel, Row, palette, styles as common} from './controls';
import {fitViewport, frameTime, INITIAL_VIEW, MAX_ARRANGEMENT, RATE, type Interval} from './frames';
import {ClipInspector, LoopSheet, MoveSheet, TrackSheet} from './Inspector';
import {Mix} from './Mix';
import {Library, Sampler} from './Sampler';
import {ArrangementOverview, SemanticClips, Timeline} from './Timeline';
import {useHinge, type Hinge} from './useHinge';

type Sheet =
  | {kind: 'project' | 'loop' | 'more' | 'clips' | 'time' | 'backup'}
  | {kind: 'clip'; id: string}
  | {kind: 'track'; id: string}
  | {kind: 'move'; ids: string[]};

const tabs: {label: Workspace; icon: string}[] = [
  {label: 'Arrange', icon: 'ListMusic'}, {label: 'Samples', icon: 'AudioLines'}, {label: 'Mix', icon: 'SlidersVertical'},
];

type Region = {left: number; top: number; width: number; height: number};

function resolveFoldRegions(hinge: Hinge | null, width: number, height: number, left: number, top: number) {
  if (!hinge?.separating) return null;
  const vertical = hinge.orientation === 'vertical';
  const from = vertical ? hinge.left - left : hinge.top - top;
  const to = vertical ? hinge.right - left : hinge.bottom - top;
  const extent = vertical ? width : height;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return null;
  const clearance = Math.max(0, (12 - (to - from)) / 2);
  const before = Math.max(0, from - clearance);
  const after = Math.min(extent, to + clearance);
  if (before >= extent || after <= 0 || (before === 0 && after === extent)) return null;
  const start: Region = {left: 0, top: 0, width: vertical ? before : width, height: vertical ? height : before};
  const end: Region = {
    left: vertical ? after : 0, top: vertical ? 0 : after,
    width: vertical ? width - after : width, height: vertical ? height : height - after,
  };
  if (vertical && start.width >= 228 && end.width >= 280) return {main: end, sources: start, deck: null};
  if (!vertical && start.height >= 196 && end.height >= 152) return {main: start, sources: null, deck: end};
  return {main: before >= extent - after ? start : end, sources: null, deck: null};
}

function DestinationBar({inTransport}: {inTransport?: boolean}) {
  const {workspace, setWorkspace} = useTape(true);
  return (
    <View accessibilityRole="tablist" style={[editorStyles.tabs, inTransport && editorStyles.tabsWide]}>
      {tabs.map(({label, icon}) => {
        const selected = workspace === label;
        return <Pressable key={label} testID={`workspace-${label.toLowerCase()}`} accessibilityRole="tab"
          accessibilityLabel={label} accessibilityState={{selected}} aria-selected={selected} onPress={() => setWorkspace(label)}
          style={[editorStyles.tab, selected && editorStyles.tabSelected]}>
          <Icon name={icon} size={23} color={selected ? palette.accent : palette.muted} />
          <Text style={[editorStyles.tabText, selected && editorStyles.tabTextSelected]}>{label}</Text>
        </Pressable>;
      })}
    </View>
  );
}

function ProjectHeader({wide, short, paneWidth, onOptions}: {
  wide: boolean; short: boolean; paneWidth?: number; onOptions: () => void;
}) {
  const {project, saved, canUndo, canRedo, undo, redo, openProjects, openExport} = useTape(true);
  const {width, fontScale} = useWindowDimensions();
  const aligned = Platform.OS === 'android' || wide || short;
  const reflow = (paneWidth ?? width) < 365 || fontScale > 1.35;
  const menuTrigger = useRef<View>(null);
  const openOptions = () => rememberPress(menuTrigger, onOptions);
  return (
    <View style={editorStyles.header}>
      <View style={editorStyles.headerRow}>
        <Action label="Projects" icon={Platform.OS === 'android' ? 'ArrowLeft' : 'ChevronLeft'} variant="plain"
          iconOnly={aligned && !wide} style={!aligned || wide ? editorStyles.backWide : undefined} onPress={openProjects} />
        {aligned && <Pressable ref={menuTrigger} accessibilityRole="button" accessibilityLabel={`${project.name}, project menu`}
          onPress={openOptions} style={[editorStyles.titleButton, wide && editorStyles.centerTitle]}>
          <Text accessibilityRole="header" numberOfLines={1} style={editorStyles.inlineProjectTitle}>{project.name}</Text>
        </Pressable>}
        {(!aligned || short) && <View style={common.flex} />}
        {(!aligned || !reflow) && <>
          <Action label="Undo" icon="Undo2" iconOnly variant="plain" disabled={!canUndo} onPress={undo} />
          <Action label="Redo" icon="Redo2" iconOnly variant="plain" disabled={!canRedo} onPress={redo} />
        </>}
        <Action label="Export" variant="primary" disabled={project.clips.length === 0} onPress={() => openExport('project')} testID="project-export" />
      </View>
      {!aligned && <Pressable ref={menuTrigger} accessibilityRole="button" accessibilityLabel={`${project.name}, project menu`}
        onPress={openOptions} style={editorStyles.titleButton}>
        <Text accessibilityRole="header" numberOfLines={1} style={editorStyles.projectTitle}>{project.name}</Text>
      </Pressable>}
      {aligned && reflow && <View style={editorStyles.reflowHeader}>
        <Caption style={common.flex}>{saved ? 'Saved on device' : 'Saving changes…'}</Caption>
        <View style={common.inline}>
          <Action label="Undo" icon="Undo2" iconOnly variant="plain" disabled={!canUndo} onPress={undo} />
          <Action label="Redo" icon="Redo2" iconOnly variant="plain" disabled={!canRedo} onPress={redo} />
        </View>
      </View>}
      {!(aligned && reflow) && !short && !wide && <Caption>{saved ? 'Saved on device' : 'Saving changes…'}</Caption>}
    </View>
  );
}

function Transport({onTime, onLoopRange, includeRange = false, style = false, paneWidth}: {
  onTime: () => void; onLoopRange: () => void; includeRange?: boolean; style?: boolean; paneWidth?: number;
}) {
  const tape = useTape(true);
  const timeTrigger = useRef<View>(null);
  const loopTrigger = useRef<View>(null);
  const {project, editorPrefs, setEditorPrefs, playhead, playing, startingProject, play, toggleProjectPlayback, seek} = tape;
  const {width, fontScale} = useWindowDimensions();
  const reflow = (paneWidth ?? width) < 350 || fontScale >= 1.5;
  const timerange = project.loop;
  const loop = editorPrefs.loopEnabled === true && !!timerange;
  const hasClips = project.clips.length > 0;
  const active = startingProject || playing === 'project';
  const sequence = [0, ...project.clips.map(clip => clip.start), duration(project)].sort((a, b) => a - b);
  const goPrevious = () => seek([...sequence].reverse().find(item => item < playhead) ?? 0);
  const goNext = () => seek(sequence.find(item => item > playhead) ?? sequence[sequence.length - 1]);
  function toggleLoop() {
    if (!timerange) {
      onLoopRange();
      return;
    }
    const next = !loop;
    setEditorPrefs({loopEnabled: next});
    if (active) void play(next);
  }
  return (
    <Panel style={[editorStyles.transport, style && {flex: 1, minWidth: includeRange ? 418 : 270}, reflow && {flexWrap: 'wrap'}]}>
      <Pressable ref={timeTrigger} accessibilityRole="button" accessibilityLabel={`Playhead, ${frameTime(playhead)}`}
        style={editorStyles.transportTimeTarget} onPress={() => rememberPress(timeTrigger, onTime)}>
        <Text style={editorStyles.transportClock}>{frameTime(playhead)}</Text>
      </Pressable>
      <View style={editorStyles.transportButtons}>
        <Action label="Previous clip boundary" icon="SkipBack" iconOnly variant="plain" onPress={goPrevious} disabled={!hasClips} />
        <Action label={active ? 'Pause' : 'Play'} icon={active ? 'Pause' : 'Play'} iconOnly variant="primary"
          style={editorStyles.play} disabled={!hasClips} onPress={() => toggleProjectPlayback(loop)} testID="arrangement-play" />
        <Action label="Next clip boundary" icon="SkipForward" iconOnly variant="plain" onPress={goNext} disabled={!hasClips} />
      </View>
      {includeRange && <Action label="Set range" icon="Brackets" smallLabel onPress={onLoopRange} />}
      <Pressable ref={loopTrigger} accessibilityRole="button" accessibilityLabel="Loop arrangement" accessibilityState={{selected: loop, disabled: !hasClips}}
        disabled={!hasClips} onPress={() => rememberPress(loopTrigger, toggleLoop)} style={[editorStyles.loopButton, loop && editorStyles.loopActive, !hasClips && {opacity: 0.45}]}>
        <Icon name="Repeat2" color={loop ? palette.accent : palette.text} size={19} />
        <Text style={[editorStyles.loopText, loop && {color: palette.accent}]}>Loop</Text>
      </Pressable>
    </Panel>
  );
}

export default function Editor() {
  const tape = useTape(true);
  const {
    project, workspace, setWorkspace, activeSourceId, setActiveSourceId, selectedIds, setSelectedIds,
    playhead, edit, seek, openProjects, playing, editorPrefs, setEditorPrefs, openImport,
  } = tape;
  const window = useWindowDimensions();
  const {fontScale} = window;
  const insets = useSafeAreaInsets();
  const hinge = useHinge(tape.capabilities.windowLayout === true);
  const [rootSize, setRootSize] = useState<{width: number; height: number} | null>(null);
  const fold = resolveFoldRegions(hinge, rootSize?.width ?? window.width - insets.left - insets.right,
    rootSize?.height ?? window.height - insets.top - insets.bottom, insets.left, insets.top);
  const width = fold?.main.width ?? window.width;
  const height = fold?.main.height ?? window.height;
  const splitSources = !!fold?.sources;
  const tabletop = !!fold?.deck;
  const short = !splitSources && !tabletop && height < 535 && width >= 600;
  const wide = !splitSources && !tabletop && width >= 840 && height >= 575 && fontScale < 1.55;
  const medium = !splitSources && !tabletop && !short && !wide && width >= 650 && fontScale < 1.4;
  const crowded = !short && (width < 360 || fontScale >= 1.45);
  const quickActions = !short && !wide && !medium && workspace === 'Arrange';
  const sparseArrange = !fold && quickActions && project.tracks.length === 1 && project.clips.length > 0;
  const source = project.sources.find(item => item.id === activeSourceId);
  const fullSampler = workspace === 'Samples' && !!source && !wide && !splitSources;
  const isStandaloneLibrary = workspace === 'Samples' && !source && !wide && !medium && !splitSources;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [multi, setMulti] = useState(false);
  const [follow, setFollow] = useState(true);
  const total = Math.max(INITIAL_VIEW, duration(project), project.loop?.end ?? 0, playhead);
  const viewportStart = typeof editorPrefs.timelineStart === 'number' ? editorPrefs.timelineStart : 0;
  const viewportEnd = typeof editorPrefs.timelineEnd === 'number' ? editorPrefs.timelineEnd : Math.min(total, INITIAL_VIEW);
  const [view, setView] = useState<Interval>({start: viewportStart, end: viewportEnd});
  const scrollView = useRef<ScrollView>(null);
  const scrollY = useRef(typeof editorPrefs.timelineScroll === 'number' ? editorPrefs.timelineScroll : 0);
  const pendingPrefs = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snap = editorPrefs.snap !== false;
  const selectedTrack = typeof editorPrefs.selectedTrackId === 'string' && project.tracks.some(track => track.id === editorPrefs.selectedTrackId)
    ? editorPrefs.selectedTrackId : project.tracks[0]?.id ?? null;
  const visible = fitViewport(view, total);
  const selected = project.clips.filter(clip => selectedIds.includes(clip.id));
  const anchor = selected[0] ?? null;
  const splitEnabled = selected.length === 1 && !!anchor && canSplit(anchor, playhead);
  const close = () => setSheet(null);
  const onTrack = (id: string) => setSheet({kind: 'track', id});
  const onEdit = (id: string) => setSheet({kind: 'clip', id});
  const onMove = (id: string) => setSheet({kind: 'move', ids: [id]});
  const onSelectTrack = (id: string) => setEditorPrefs({selectedTrackId: id});
  const onLoopRange = () => setSheet({kind: 'loop'});

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheet) close();
      else if (workspace === 'Samples' && activeSourceId) {
        if (playing === 'source') void tape.stop();
        setActiveSourceId(null);
      } else if (workspace !== 'Arrange') setWorkspace('Arrange');
      else openProjects();
      return true;
    });
    return () => subscription.remove();
  }, [sheet, workspace, activeSourceId, playing, openProjects, setWorkspace, setActiveSourceId, tape.stop]);

  useEffect(() => {
    if (!follow || playing !== 'project' || workspace !== 'Arrange' || sheet) return;
    if (playhead > visible.end || playhead < visible.start) {
      const span = visible.end - visible.start;
      setView(fitViewport({start: playhead - RATE, end: playhead - RATE + span}, total));
    }
  }, [playhead, visible.start, visible.end, total, follow, playing, workspace, sheet]);

  useEffect(() => {
    if (workspace !== 'Arrange') return;
    const entry = scrollY.current;
    const timeout = setTimeout(() => scrollView.current?.scrollTo({y: entry, animated: false}), 50);
    return () => clearTimeout(timeout);
  }, [workspace, splitSources, tabletop, wide, medium]);

  useEffect(() => {
    if (workspace !== 'Arrange' || !anchor) return;
    const end = anchor.start + Math.min(INITIAL_VIEW, clipEnd(anchor) - anchor.start);
    if (anchor.start >= visible.end - 1 || end <= visible.start) {
      const span = Math.max(RATE, visible.end - visible.start);
      setView(fitViewport({start: anchor.start - RATE / 2, end: anchor.start - RATE / 2 + span}, total));
    }
  // Selection changes reveal clips. Manual pan retains control thereafter.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, anchor?.id]);

  useEffect(() => () => {
    if (pendingPrefs.current) clearTimeout(pendingPrefs.current);
  }, []);

  function schedulePrefs(next: Interval, y = scrollY.current) {
    if (pendingPrefs.current) clearTimeout(pendingPrefs.current);
    pendingPrefs.current = setTimeout(() => setEditorPrefs({timelineStart: next.start, timelineEnd: next.end, timelineScroll: y}), 220);
  }
  function onViewport(next: Interval) {
    setView(next);
    schedulePrefs(next);
  }
  function onScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    scrollY.current = event.nativeEvent.contentOffset.y;
    schedulePrefs(visible);
  }
  function seekVisible(value: number) {
    seek(value);
    if (value < visible.start || value > visible.end) {
      const span = visible.end - visible.start;
      onViewport(fitViewport({start: value - span / 2, end: value + span / 2}, Math.max(value, total)));
    }
  }
  function select(clip: Clip) {
    onSelectTrack(clip.trackId);
    setSelectedIds(multi ? selectedIds.includes(clip.id) ? selectedIds.filter(id => id !== clip.id) : [...selectedIds, clip.id] : [clip.id]);
  }
  async function split() {
    if (!splitEnabled || !anchor) return;
    const rightId = uid();
    const ok = await edit('Split clip', current => ({
      ...current, clips: current.clips.flatMap(clip => clip.id === anchor.id ? splitClip(clip, playhead, rightId) : [clip]),
    }));
    if (ok) setSelectedIds([rightId]);
  }
  async function duplicate() {
    const copies = duplicateClips(selected);
    if (!copies.length) return;
    if (project.clips.length + copies.length > 128 || copies.some(clip => clipEnd(clip) > MAX_ARRANGEMENT)) {
      tape.visibleError('The duplicate would exceed the arrangement limit.');
      return;
    }
    const ok = await edit('Duplicate clips', current => ({...current, clips: [...current.clips, ...copies]}));
    if (ok) {
      setSelectedIds(copies.map(item => item.id));
      close();
    }
  }
  async function remove() {
    const ids = new Set(selected.map(clip => clip.id));
    const ok = await edit('Delete clips', next => ({...next, clips: next.clips.filter(clip => !ids.has(clip.id))}));
    if (ok) {
      setSelectedIds([]);
      AccessibilityInfo.announceForAccessibility(ids.size === 1 ? 'Clip deleted' : `${ids.size} clips deleted`);
      close();
    }
  }
  function addTrack() {
    if (project.tracks.length >= 8) return;
    void edit('Add track', next => ({...next, tracks: [...next.tracks, createTrack(next.tracks.length)]}));
    close();
  }
  const arrangement = (
    <ScrollView ref={scrollView} bounces={false} onScroll={onScroll} scrollEventThrottle={32}
      style={sparseArrange ? editorStyles.arrangeSparse : quickActions ? editorStyles.arrangePortrait : undefined}
      contentContainerStyle={editorStyles.arrangeScroll}>
      <Timeline visible={visible} total={total} onViewport={onViewport} selectedTrack={selectedTrack} onSelectTrack={onSelectTrack}
        onTrack={onTrack} onMove={onMove} onEdit={onEdit} compact={short || wide || !!fold} multi={multi} snap={snap} onPan={() => setFollow(false)} />
      {project.clips.length > 0 && !short && !wide && !tabletop && <ArrangementOverview project={project} total={total}
        visible={visible} playhead={playhead} selectedIds={selectedIds} onSeek={seekVisible} />}
      {!follow && <Action label="Follow playhead" icon="LocateFixed" onPress={() => {
        setFollow(true);
        const span = visible.end - visible.start;
        onViewport(fitViewport({start: playhead - RATE, end: playhead - RATE + span}, total));
      }} style={editorStyles.follow} />}
    </ScrollView>
  );
  const actionRow = (
    <View style={[editorStyles.actions, short && editorStyles.landscapeActions, multi && crowded && editorStyles.actionsWrap]}>
      {multi ? <>
        <Caption style={[editorStyles.selectionCount, crowded && editorStyles.selectionCountWide]}>{selected.length} {selected.length === 1 ? 'clip' : 'clips'} selected</Caption>
        <Action label="Move" icon="Move" vertical smallLabel disabled={!selected.length}
          onPress={() => setSheet({kind: 'move', ids: selected.map(item => item.id)})} style={common.flex} />
        <Action label="Duplicate" icon="Copy" vertical smallLabel disabled={!selected.length} onPress={() => void duplicate()} style={common.flex} />
        <Action label="Delete" icon="Trash2" vertical smallLabel disabled={!selected.length} onPress={() => void remove()} style={common.flex} />
        <Action label="Done" variant="primary" smallLabel onPress={() => {
          setMulti(false);
          setSelectedIds(selectedIds.slice(0, 1));
        }} />
      </> : selected.length && anchor ? <>
        <Action label="Split" icon="Scissors" vertical={!short} smallLabel style={common.flex}
          disabled={!splitEnabled} hint={splitEnabled ? 'Split at the playhead' : 'Place the playhead at least 20 milliseconds inside the clip'}
          onPress={() => void split()} />
        {!short && !crowded && <Action label="Duplicate" icon="Copy" vertical smallLabel style={common.flex} onPress={() => void duplicate()} />}
        <Action label="Edit" icon="Pencil" vertical={!short} smallLabel style={common.flex} onPress={() => onEdit(anchor.id)} />
        <Action label="More" icon="Ellipsis" vertical={!short} smallLabel style={common.flex} onPress={() => setSheet({kind: 'more'})} />
      </> : <>
        {project.clips.length > 0 && <Action label="Add audio" icon="Plus" smallLabel onPress={openImport} style={common.flex} />}
        {project.clips.length > 0 && <Action label="Loop range" icon="Brackets" smallLabel onPress={onLoopRange} style={common.flex} />}
        <Action label="More" icon="Ellipsis" smallLabel onPress={() => setSheet({kind: 'more'})} style={project.clips.length ? common.flex : undefined} />
      </>}
    </View>
  );
  const transport = <Transport onTime={() => setSheet({kind: 'time'})} onLoopRange={onLoopRange}
    includeRange={wide} style={short || wide} paneWidth={fold ? width : undefined} />;
  const board = workspace === 'Mix' ? <Mix onTrack={onTrack} paneWidth={fold ? width : undefined} /> : arrangement;
  const footer = !fullSampler && (workspace === 'Arrange' || workspace === 'Mix' || medium || wide || splitSources) &&
    <View style={[editorStyles.footer, (short || wide) && editorStyles.footerWide]}>
      {!short && !wide && workspace !== 'Mix' && !sparseArrange && actionRow}
      {transport}
      {short && workspace === 'Arrange' && actionRow}
      {wide && <DestinationBar inTransport />}
    </View>;

  return (
    <View style={editorStyles.root} onLayout={tape.capabilities.windowLayout ? ({nativeEvent}) => {
      const {width: rootWidth, height: rootHeight} = nativeEvent.layout;
      setRootSize(previous => previous?.width === rootWidth && previous.height === rootHeight
        ? previous : {width: rootWidth, height: rootHeight});
    } : undefined}>
      {fold?.sources && <View style={[editorStyles.foldPane, fold.sources]}>
        {workspace === 'Samples' && source
          ? <Sampler key={source.id} source={source} paneWidth={fold.sources.width} paneHeight={fold.sources.height} />
          : <Library expanded />}
      </View>}
      <View style={fold ? [editorStyles.foldPane, fold.main] : common.flex}>
        {!fullSampler && !isStandaloneLibrary && <ProjectHeader wide={wide} short={short} paneWidth={fold ? width : undefined}
          onOptions={() => setSheet({kind: 'project'})} />}
        {tape.saveError && <Panel style={editorStyles.failure}>
          <Caption>Your latest changes could not be saved.</Caption>
          <View style={common.inline}>
            <Action label="Retry save" smallLabel onPress={() => void tape.retrySave()} style={common.flex} />
            <Action label="Project backup" smallLabel onPress={() => setSheet({kind: 'backup'})} style={common.flex} />
          </View>
        </Panel>}
        {fullSampler ? <Sampler key={source.id} source={source} paneWidth={fold ? width : undefined}
          paneHeight={fold ? height : undefined} /> : <>
          {wide && <>
            <View style={editorStyles.expandedTop}>
              <Panel style={editorStyles.expandedLibrary}><Library expanded /></Panel>
              <Panel style={editorStyles.expandedSampler}>
                {source ? <Sampler key={source.id} source={source} embedded paneHeight={fold ? height : undefined} /> : <View style={editorStyles.emptySampler}>
                  <Icon name="AudioLines" size={29} color={palette.muted} /><Caption>Select a source to open the sampler.</Caption>
                </View>}
              </Panel>
            </View>
            <Panel style={editorStyles.wideMain}>
              {workspace !== 'Mix' && <View style={editorStyles.arrangeHeader}>
                <Text accessibilityRole="header" style={editorStyles.arrangeTitle}>Arrange</Text>
                {anchor && <Action label="Edit" icon="Pencil" variant="plain" onPress={() => onEdit(anchor.id)} />}
                <Action label="Arrange options" icon="Ellipsis" variant="plain" iconOnly onPress={() => setSheet({kind: 'more'})} />
              </View>}
              {board}
            </Panel>
          </>}
          {medium && <View style={editorStyles.mediumMain}>
            <Panel style={editorStyles.expandedLibrary}><Library expanded /></Panel>
            <View style={common.flex}>{board}</View>
          </View>}
          {splitSources ? board : !wide && !medium && <>
            {workspace !== 'Samples' && board}
            {workspace === 'Samples' && <Library />}
          </>}
          {sparseArrange && <View style={editorStyles.sparseActions}>{actionRow}</View>}
          {!tabletop && <>
            {fold && footer ? <ScrollView style={editorStyles.foldFooter} keyboardShouldPersistTaps="handled">{footer}</ScrollView> : footer}
            {sparseArrange && <View style={common.flex} />}
            {!wide && <DestinationBar />}
          </>}
        </>}
      </View>
      {fold?.deck && <View style={[editorStyles.foldPane, fold.deck]}>
        {footer && <ScrollView keyboardShouldPersistTaps="handled">{footer}</ScrollView>}
        <DestinationBar />
      </View>}
      {sheet?.kind === 'project' && <ProjectMenu project={project} onClose={close} />}
      {sheet?.kind === 'backup' && <ProjectMenu project={project} initialAction="backup" onClose={close} />}
      {sheet?.kind === 'clip' && <ClipInspector key={sheet.id} clipId={sheet.id} onClose={close}
        snap={snap} onSnap={value => setEditorPrefs({snap: value})} />}
      {sheet?.kind === 'move' && <MoveSheet ids={sheet.ids} onClose={close} />}
      {sheet?.kind === 'track' && <TrackSheet key={sheet.id} trackId={sheet.id} onClose={close} />}
      {sheet?.kind === 'loop' && <LoopSheet onClose={close} onApply={() => setEditorPrefs({loopEnabled: true})} />}
      {sheet?.kind === 'time' && <Overlay title="Playhead position" onClose={close}>
        <EditInput label="Time in minutes and seconds" initial={frameTime(playhead)} initialFrames={playhead} min={0} max={MAX_ARRANGEMENT}
          time onSave={value => {seekVisible(Number(value)); close();}} />
      </Overlay>}
      {sheet?.kind === 'clips' && <Overlay title="Clips" onClose={close}>
        <SemanticClips onEdit={onEdit} onMove={onMove} onSelect={clip => {select(clip); close();}} />
      </Overlay>}
      {sheet?.kind === 'more' && <Overlay title={anchor?.name ?? 'Arrange'} onClose={close}>
        {anchor && <>
          <Row label="Move clip" icon="Move" onPress={() => onMove(anchor.id)} />
          <Row label="Duplicate clip" icon="Copy" onPress={() => void duplicate()} />
          <Row label="Select multiple clips" icon="ListChecks" onPress={() => {setMulti(true); close();}} />
          <Row label="Delete clip" icon="Trash2" color={palette.danger} onPress={() => void remove()} />
        </>}
        <Row label="Clip list" icon="List" detail={String(project.clips.length)} onPress={() => setSheet({kind: 'clips'})} />
        {selectedTrack && <Row label="Track options" icon="Ellipsis" onPress={() => onTrack(selectedTrack)} />}
        {project.tracks.length < 8 && <Row label="Add track" icon="Plus" onPress={addTrack} />}
        <Row label="Set loop range" icon="Brackets" onPress={onLoopRange} />
        <Row label="Fit arrangement" icon="Maximize2" onPress={() => {onViewport({start: 0, end: total}); close();}} />
        <Row label="Zoom in" icon="ZoomIn" onPress={() => {
          const span = Math.max(RATE, Math.round((visible.end - visible.start) / 2));
          onViewport(fitViewport({start: playhead - span / 2, end: playhead + span / 2}, total));
          close();
        }} />
        <Row label="Pan earlier" icon="ArrowLeft" onPress={() => {
          const shift = Math.round((visible.end - visible.start) / 2);
          setFollow(false);
          onViewport(fitViewport({start: visible.start - shift, end: visible.end - shift}, total));
          close();
        }} />
        <Row label="Pan later" icon="ArrowRight" onPress={() => {
          const shift = Math.round((visible.end - visible.start) / 2);
          setFollow(false);
          onViewport(fitViewport({start: visible.start + shift, end: visible.end + shift}, total));
          close();
        }} />
      </Overlay>}
    </View>
  );
}

const editorStyles = StyleSheet.create({
  root: {backgroundColor: palette.background, flex: 1},
  foldPane: {position: 'absolute', overflow: 'hidden'},
  foldFooter: {flexGrow: 0, maxHeight: '48%'},
  header: {paddingHorizontal: 13, paddingBottom: 3},
  headerRow: {flexDirection: 'row', alignItems: 'center', gap: 2},
  backWide: {marginLeft: -9, paddingHorizontal: 8},
  reflowHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  titleButton: {flexShrink: 1, minHeight: 48, justifyContent: 'center', minWidth: 0},
  centerTitle: {flex: 1, alignItems: 'center'},
  projectTitle: {fontSize: 29, fontWeight: '800', letterSpacing: -0.6, color: palette.text},
  inlineProjectTitle: {fontSize: 21, fontWeight: '700', color: palette.text},
  arrangeScroll: {gap: 13, paddingHorizontal: 13, paddingTop: 7, paddingBottom: 12},
  arrangePortrait: {flex: 1},
  arrangeSparse: {flexGrow: 0, flexShrink: 1},
  sparseActions: {paddingHorizontal: 13},
  wideMain: {flex: 1, minHeight: 100, marginHorizontal: 13, marginTop: 6, marginBottom: 6},
  arrangeHeader: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, minHeight: 48},
  arrangeTitle: {flex: 1, fontSize: 18, color: palette.text, fontWeight: '700'},
  mediumMain: {flexDirection: 'row', paddingHorizontal: 6, flex: 1, gap: 7},
  expandedTop: {flexDirection: 'row', gap: 7, paddingHorizontal: 13, minHeight: 228, flex: 1.22},
  expandedLibrary: {width: '29%', minWidth: 218, maxWidth: 255},
  expandedSampler: {flex: 1},
  emptySampler: {flex: 1, minHeight: 140, alignItems: 'center', justifyContent: 'center', gap: 8},
  follow: {alignSelf: 'flex-start'},
  footer: {gap: 14, paddingHorizontal: 13, paddingTop: 5, paddingBottom: 12},
  footerWide: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingTop: 0, paddingBottom: 8},
  actions: {flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 3, marginBottom: 3},
  landscapeActions: {flex: 1, minWidth: 258},
  actionsWrap: {flexWrap: 'wrap'},
  selectionCount: {maxWidth: '25%', flexShrink: 1},
  selectionCountWide: {width: '100%', maxWidth: '100%'},
  transport: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 3, minHeight: 55},
  transportTimeTarget: {minHeight: 48, paddingHorizontal: 6, justifyContent: 'center'},
  transportClock: {fontSize: 19, fontWeight: '700', color: palette.text, fontVariant: ['tabular-nums']},
  transportButtons: {flexDirection: 'row', alignItems: 'center', gap: 0},
  play: {borderRadius: 24, width: 48, height: 48},
  loopButton: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, minWidth: 48, paddingHorizontal: 5,
    borderColor: palette.border, borderWidth: 1, borderRadius: 8, marginHorizontal: 2,
  },
  loopActive: {borderColor: palette.accent},
  loopText: {color: palette.text, fontSize: 13, fontWeight: '600'},
  tabs: {
    borderTopWidth: 1, borderTopColor: palette.seam, backgroundColor: palette.surface,
    flexDirection: 'row', minHeight: 59, paddingHorizontal: 16,
  },
  tabsWide: {borderTopWidth: 0, borderLeftWidth: 1, borderLeftColor: palette.seam, flex: 0.8},
  tab: {minHeight: 51, flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, marginHorizontal: 8,
    borderBottomWidth: 2, borderColor: 'transparent'},
  tabSelected: {borderBottomColor: palette.accent},
  tabText: {color: palette.muted, fontSize: 13, fontWeight: '500', textAlign: 'center'},
  tabTextSelected: {color: palette.accent, fontWeight: '700'},
  failure: {margin: 10, paddingHorizontal: 8, paddingVertical: 6, gap: 4},
});
