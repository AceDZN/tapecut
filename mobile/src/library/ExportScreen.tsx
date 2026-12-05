import React, {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, Switch, TextInput, View} from 'react-native';
import Svg,{Path} from 'react-native-svg';
import {waveformPath} from '../editor/frames';
import {currentExport, type ExportRequest, type Output} from '../model';
import {useTape} from '../session';
import {Button, colors, Icon, Label} from '../ui';
import {android, Card, ErrorBox, exactTime, formatBytes, FullScreenModal, Heading, messageFrom, Page, projectLength, Row, styles} from './presentation';
import {StorageContents} from './SettingsScreen';

type ExportFormat = ExportRequest['format'];
type ExportScope = ExportRequest['scope'];
type JobInfo = {stage: string; progress?: number; backgroundActive?: boolean; resumeAvailable?:boolean; canResumeWav?:boolean; result?:Output};
const bitrates = [128, 192, 256, 320] as const;

function jobId() {
  return `export-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function progressFrom(job: JobInfo | null) {
  if (!job || typeof job.progress !== 'number' || !Number.isFinite(job.progress)) {
    return null;
  }
  return Math.round(Math.min(1, Math.max(0, job.progress > 1 ? job.progress / 100 : job.progress)) * 100);
}

function stageName(job: JobInfo | null, format?: ExportFormat) {
  switch (job?.stage.toLowerCase()) {
    case 'measuring': return 'Measuring peak';
    case 'render':
    case 'rendering': return 'Rendering audio';
    case 'encoding': return format === 'mp3' ? 'Encoding MP3' : 'Encoding audio';
    case 'finalizing': return 'Finalizing file';
    case 'ready': return 'Finalizing file';
    default: return 'Preparing audio';
  }
}

export function ExportScreen() {
  const tape = useTape();
  const project = tape.project;
  const [scope, setScope] = useState<ExportScope>(tape.exportScope);
  const [format, setFormat] = useState<ExportFormat>(tape.capabilities.mp3 && tape.exportScope !== 'selection' ? 'mp3' : 'wav');
  const fallbackName = tape.exportScope === 'selection'
    ? (project?.sources.find(source => source.id === tape.activeSourceId)?.name.replace(/\.[^.]+$/, '') ?? 'Source') + ' cut'
    : project?.name ?? 'TapeCut';
  const [name, setName] = useState(fallbackName);
  const [kbps, setKbps] = useState<(typeof bitrates)[number]>(192);
  const [normalize, setNormalize] = useState(true);
  const [showScope, setShowScope] = useState(false);
  const [showBitrate, setShowBitrate] = useState(false);
  const [request, setRequest] = useState<ExportRequest | null>(null);
  const [checkpoint,setCheckpoint]=useState<JobInfo|null>(null);
  const [progress, setProgress] = useState<JobInfo | null>(null);
  const previous = tape.lastExport;
  const [output, setOutput] = useState<Output | null>(() => currentExport(previous, project, tape.exportScope));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [storage, setStorage] = useState(false);
  const [handlingRecovery, setHandlingRecovery] = useState(false);
  const [ignoreRecovered, setIgnoreRecovered] = useState(false);
  const renderingRef = useRef<ExportRequest | null>(null);
  const cancelRequested = useRef(false);
  const nativeRef = useRef(tape.native);
  nativeRef.current = tape.native;

  useEffect(() => {
    if (!request) {
      return;
    }
    let active = true;
    const poll = async () => {
      try {
        const job = await nativeRef.current<JobInfo>('job', {jobId: request.jobId});
        if (active && job) {
          setProgress(job);
        }
      } catch {
        // The render promise provides the result even when progress is unavailable.
      }
    };
    const timer = setInterval(() => void poll(), 500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [request]);

  const close = () => {
    if (!renderingRef.current && !saving && !handlingRecovery) {
      tape.closeSheet();
    }
  };

  const source = project?.sources.find(item => item.id === tape.activeSourceId);
  const canUseLoop = !!project?.loop && project.loop.end > project.loop.start;
  const start = scope === 'selection' ? tape.range.start : scope === 'loop' && canUseLoop ? project!.loop!.start : 0;
  const end = scope === 'selection' ? tape.range.end : scope === 'loop' && canUseLoop ? project!.loop!.end : project ? projectLength(project) : 0;
  const length = Math.max(0, end - start);
  const selectedFormat = format === 'mp3' && tape.capabilities.mp3 ? 'mp3' : 'wav';
  const fileStem = name.trim().replace(/\.(wav|mp3)$/i, '').trim();
  const estimatedSize = Math.round(selectedFormat === 'mp3' ? (length / 48000) * kbps * 1000 / 8 : length * 4 + 44);
  const invalidSelection = scope === 'selection' && (!source || start < 0 || end > source.frames);
  const canRender = !!project && !!fileStem && length > 0 && !invalidSelection && (scope !== 'loop' || canUseLoop);

  const updateFile = async (file: Output, snapshot: ExportRequest) => {
    const completed: Output = {
      ...file,
      projectId: snapshot.project.id,
      scope: snapshot.scope,
      start: snapshot.start,
      end: snapshot.end,
      format: snapshot.format,
      kbps: snapshot.kbps,
    };
    setOutput(completed);
    try {
      await tape.setLastExport(completed);
    } catch (failure) {
      setError(messageFrom(failure, 'The export is ready. TapeCut could not update its saved export history.'));
    }
  };

  const render = async (snapshot: ExportRequest) => {
    if (renderingRef.current) {
      return;
    }
    renderingRef.current = snapshot;
    cancelRequested.current = false;
    setError(null);
    setProgress(null);
    setRequest(snapshot);
    setOutput(null);
    setSaved(false);
    setSaveFailed(false);
    setIgnoreRecovered(false);
    try {
      await tape.setPendingExport(snapshot);
      if (cancelRequested.current) {
        await tape.setPendingExport(null);
        return;
      }
      const result = await tape.native<Output>('render', snapshot);
      if (!result?.path) {
        if (cancelRequested.current) {
          await tape.setPendingExport(null);
          return;
        }
        throw new Error('Rendering ended without an audio file.');
      }
      await updateFile(result, snapshot);
    } catch (failure) {
      if (cancelRequested.current) {
        try {
          await tape.setPendingExport(null);
        } catch (storageFailure) {
          setError(messageFrom(storageFailure, 'Could not clear the cancelled export.'));
        }
      } else {
        setError(messageFrom(failure, 'Could not render this audio. Your project is safe.'));
      }
    } finally {
      renderingRef.current = null;
      setRequest(null);
      setCancelling(false);
    }
  };

  const begin = () => {
    if (!canRender || !project) {
      return;
    }
    const snapshot: ExportRequest = {
      project,
      scope,
      sourceId: scope === 'selection' ? source?.id : undefined,
      start,
      end,
      format: selectedFormat,
      kbps,
      normalize,
      name: fileStem,
      jobId: jobId(),
    };
    void render(snapshot);
  };

  const cancel = async () => {
    const active = renderingRef.current;
    if (!active || cancelling) {
      return;
    }
    cancelRequested.current = true;
    setCancelling(true);
    try {
      await tape.native('cancel', {jobId: active.jobId});
    } catch (failure) {
      cancelRequested.current = false;
      setCancelling(false);
      setError(messageFrom(failure, 'Could not cancel this export.'));
    }
  };

  const transfer = async (action: 'share' | 'saveFile') => {
    if (saving || !output) {
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const completed = await tape.native<boolean>(action, {path: output.path});
      if (completed && action === 'saveFile') {
        setSaveFailed(false);
        setSaved(true);
        AccessibilityInfo.announceForAccessibility('Saved');
      }
    } catch (failure) {
      if (action === 'saveFile') {
        setSaveFailed(true);
        setSaved(false);
      }
      setError(messageFrom(failure, action === 'share' ? 'Could not open sharing. The export is still available.' : 'Choose another location. Your export remains available.'));
    } finally {
      setSaving(false);
    }
  };

  const discard = async (stayInForm = false) => {
    if (handlingRecovery) {
      return;
    }
    setHandlingRecovery(true);
    try {
      if(tape.pendingExport) await tape.native('cancel',{jobId:tape.pendingExport.jobId});
      await tape.setPendingExport(null);
      setIgnoreRecovered(true);
      setError(null);
      if (!stayInForm) tape.closeSheet();
    } catch (failure) {
      setError(messageFrom(failure, 'Could not clear the interrupted export.'));
    } finally {
      setHandlingRecovery(false);
    }
  };

  const availableRecovery = !ignoreRecovered ? tape.pendingExport : null;
  const recovered = availableRecovery?.project.id === project?.id ? availableRecovery : null;
  useEffect(()=>{
    if(!recovered || renderingRef.current) return;
    let active=true;
    void nativeRef.current<JobInfo>('job',{jobId:recovered.jobId}).then(job=>{
      if(!active || !job) return;
      setCheckpoint(job);
      if(job.result?.path && ['complete','ready'].includes(job.stage.toLowerCase())) void updateFile(job.result,recovered);
    }).catch(()=>{if(active)setCheckpoint(null);});
    return ()=>{active=false;};
  },[recovered?.jobId,request?.jobId]);
  const resumeWav=recovered?.format==='wav' && !!(checkpoint?.resumeAvailable||checkpoint?.canResumeWav);
  const resetOutput = () => {
    setOutput(null);
    setError(null);
    setSaved(false);
    setSaveFailed(false);
  };

  const renderStage = request ? stageName(progress, request.format) : undefined;
  useEffect(() => {
    if (renderStage && renderStage !== 'Preparing audio' && !android) {
      AccessibilityInfo.announceForAccessibility(renderStage);
    }
  }, [renderStage]);

  let screen;
  let focusKey = 'form';
  if (storage) {
    focusKey = 'storage';
    screen = <Page title="Storage" back="Export" onBack={() => setStorage(false)}><StorageContents /></Page>;
  } else if (!project) {
    screen = <Page title="Export audio" back="Cancel" onBack={close}><Label muted>Open a project to export its audio.</Label></Page>;
  } else if (request) {
    focusKey = 'render';
    const percent = progressFrom(progress);
    screen = (
      <Page title="Export in progress">
        <View style={layout.centered}>
          <Icon name="audio-lines" size={64} color={colors.amber} />
          {percent === null ? (
            <ActivityIndicator size="large" color={colors.amber} />
          ) : (
            <>
              <Label mono style={layout.percent}>{percent}%</Label>
              <View
                accessibilityRole="progressbar"
                accessibilityLabel="Export progress"
                accessibilityValue={{min: 0, now: percent, max: 100}}
                style={layout.progress}>
                <View style={[layout.progressFill, {width: `${percent}%`}]} />
              </View>
            </>
          )}
          <Label accessibilityLiveRegion="polite" style={layout.stage}>{renderStage}</Label>
          <Label muted style={layout.centerText}>{progress?.backgroundActive ? 'You can switch apps while this export runs.' : 'Keep TapeCut open to finish.'}</Label>
        </View>
        <ErrorBox message={error} />
        <Button label={cancelling ? 'Cancelling…' : 'Cancel export'} onPress={() => void cancel()} disabled={cancelling} />
      </Page>
    );
  } else if (output && !recovered) {
    focusKey = saveFailed ? 'save-failed' : 'ready';
    const fileDuration = Math.max(0, (output.end ?? 0) - (output.start ?? 0));
    const fileFormat = output.format ?? (/\.mp3$/i.test(output.name) ? 'mp3' : 'wav');
    screen = (
      <Page {...(android ? {back: 'Back', onBack: close, title: 'Export audio', focusTitle: false} : {})}>
        <View style={layout.statusTitle}>
          <View style={layout.statusIcon}><Icon name={saveFailed ? 'exclamation' : 'check'} size={38} color={colors.bg} /></View>
          <Heading focusTitle>{saveFailed ? 'Couldn’t save here' : 'Export ready'}</Heading>
          {saveFailed && <Label muted style={layout.centerText}>Your export is still available.</Label>}
        </View>
        <Card>
          <Row
            icon="music"
            title={output.name}
            detail={[
              fileDuration ? exactTime(fileDuration) : null,
              fileFormat === 'mp3' && output.kbps ? `${output.kbps} kbps` : '48 kHz',
              formatBytes(output.bytes),
            ].filter(Boolean).join(' · ')}
          />
          {typeof output.appliedGain === 'number' && Number.isFinite(output.appliedGain) && output.appliedGain > 0 &&
            <Label muted style={{paddingHorizontal:14,paddingBottom:10}}>Applied gain · {(20 * Math.log10(output.appliedGain)).toFixed(1)} dB</Label>}
          {!!output.peaks?.length && <View accessible={false} accessibilityElementsHidden style={{paddingHorizontal:14,paddingBottom:12}}>
            <Svg width="100%" height={62} viewBox="0 0 300 62" preserveAspectRatio="none">
              <Path d={waveformPath(output.peaks,output.peaks.length,{start:0,end:output.peaks.length},300,62)} fill={colors.muted}/>
            </Svg>
          </View>}
        </Card>
        {output.revision !== project.revision && <Label muted>Changes since this export</Label>}
        <ErrorBox message={error} />
        {saved && <Label accessibilityLiveRegion="polite" style={layout.saved}>Saved</Label>}
        {saveFailed ? <Button primary label="Choose another location" icon="folder" onPress={() => void transfer('saveFile')} disabled={saving} /> : (
          <>
            <Button primary label="Share" icon={android ? 'share-2' : 'upload'} onPress={() => void transfer('share')} disabled={saving} />
            <Button label={android ? 'Save file' : 'Save to Files'} icon="folder" onPress={() => void transfer('saveFile')} disabled={saving} />
          </>
        )}
        <View style={layout.footer}>
          <Button label="Done" disabled={saving} onPress={close} />
          {!saveFailed && <Pressable accessibilityRole="button" accessibilityState={{disabled: saving}}
            disabled={saving} onPress={resetOutput} style={({pressed}) => [layout.newExport, (pressed || saving) && styles.disabled]}>
            <Label style={layout.newExportText}>New export</Label>
          </Pressable>}
        </View>
      </Page>
    );
  } else if (recovered) {
    focusKey = error ? 'recovery-error' : 'recovery';
    screen = (
      <Page title={error ? 'Export needs attention' : 'Export interrupted'} back="Export" onBack={close}>
        <View style={layout.centered}>
          <Icon name="file-audio" size={64} color={colors.muted} />
          <Label muted style={layout.centerText}>
            {recovered.format === 'mp3' ? 'Restart MP3 encoding from the beginning.' : resumeWav ? 'Continue from the last verified WAV checkpoint.' : 'Restart WAV rendering using the saved project revision.'}
          </Label>
        </View>
        <Card><Row icon="music" title={`${recovered.name}.${recovered.format}`} detail={exactTime(recovered.end - recovered.start)} /></Card>
        <ErrorBox message={error} />
        {!!error && /no space|enospc|disk full|storage/i.test(error) && <Button label="Open Storage" onPress={() => setStorage(true)} />}
        <View style={layout.footer}>
          <Button
            primary
            icon="refresh-cw"
            label={resumeWav ? "Resume WAV export" : "Restart export"}
            disabled={handlingRecovery || (recovered.format === 'mp3' && !tape.capabilities.mp3)}
            onPress={() => void render(recovered)}
          />
          {recovered.format === 'mp3' && !tape.capabilities.mp3 && <Label muted>MP3 encoding is unavailable on this device.</Label>}
          <Button label="Discard export" onPress={() => void discard()} disabled={handlingRecovery} />
        </View>
      </Page>
    );
  } else {
    const scopeLabel = scope === 'selection' ? 'Source selection' : scope === 'loop' ? 'Loop range' : 'Whole project';
    screen = (
      <Page title="Export audio" back="Cancel" onBack={close}>
        <View style={layout.field}>
          <Label muted>Filename</Label>
          <TextInput
            accessibilityLabel="Filename"
            value={name}
            onChangeText={setName}
            selectionColor={colors.amber}
            maxLength={128}
            style={layout.filename}
            autoCorrect={false}
            returnKeyType="done"
          />
        </View>
        <Card>
          {scope === 'selection' ? (
            <>
              <Row title={scopeLabel} icon={source ? 'music' : undefined} detail={source?.name} />
              <View style={styles.divider} />
              <View style={layout.range}>
                <TimeValue title="Start" value={start} />
                <TimeValue title="End" value={end} />
                <TimeValue title="Duration" value={length} />
              </View>
            </>
          ) : (
            <>
              {!android ? <Pressable disabled={!canUseLoop} accessibilityRole={canUseLoop?'button':undefined} accessibilityLabel={'Scope, '+scopeLabel}
                onPress={()=>setShowScope(!showScope)} style={layout.stacked}><Label muted>Scope</Label><Label style={layout.stage}>{scopeLabel}</Label></Pressable> : <Row
                title="Scope"
                value={scopeLabel}
                arrow={showScope ? 'chevron-up' : 'chevron-down'}
                expanded={showScope}
                onPress={canUseLoop ? () => setShowScope(!showScope) : undefined}
              />}
              {showScope && canUseLoop && (
                <View style={layout.choices}>
                  <Button label="Whole project" selected={scope === 'project'} onPress={() => {setScope('project'); setShowScope(false);}} />
                  <Button label="Loop range" selected={scope === 'loop'} onPress={() => {setScope('loop'); setShowScope(false);}} />
                </View>
              )}
              <View style={styles.divider} />
              {android ? <Row title="Duration" value={exactTime(length)} /> : <View style={layout.stacked}><Label muted>Duration</Label><Label mono style={layout.stage}>{exactTime(length)}</Label></View>}
            </>
          )}
        </Card>
        <View style={layout.formatSection}>
          {android && <Label style={layout.stage}>Output format</Label>}
          <View style={layout.formatRow}>
            {(['mp3', 'wav'] as const).map(item => (
              <View key={item} style={layout.formatOption}>
                <Button
                  label={item.toUpperCase()}
                  primary={selectedFormat === item}
                  selected={selectedFormat === item}
                  icon={selectedFormat === item ? 'check' : undefined}
                  onPress={() => setFormat(item)}
                  disabled={item === 'mp3' && !tape.capabilities.mp3}
                />
              </View>
            ))}
          </View>
          {!tape.capabilities.mp3 && <Label muted>MP3 encoding is unavailable on this device.</Label>}
        </View>
        <Card>
          {selectedFormat === 'mp3' && (
            <>
              <Row title="Bitrate" value={`${kbps} kbps`} arrow={showBitrate ? 'chevron-up' : 'chevron-down'} expanded={showBitrate} onPress={() => setShowBitrate(!showBitrate)} />
              {showBitrate && <View style={layout.choices}>
                {bitrates.map(rate => <Button key={rate} label={`${rate} kbps`} selected={kbps === rate} onPress={() => {setKbps(rate); setShowBitrate(false);}} />)}
              </View>}
              <View style={styles.divider} />
            </>
          )}
          <Row title="Sample rate" value={selectedFormat === 'wav' ? '48 kHz · 16-bit stereo' : '48 kHz · stereo'} />
          <View style={styles.divider} />
          <Row title="Normalize" trailing={
            <View style={layout.switchTarget}>
              <Switch
                accessibilityLabel="Normalize"
                trackColor={{true: colors.amber, false: colors.line}}
                value={normalize}
                onValueChange={setNormalize}
              />
            </View>
          } />
          <View style={styles.divider} />
          <Row title="Estimated size" value={length ? `≈ ${formatBytes(estimatedSize)}` : '—'} />
        </Card>
        <ErrorBox message={error} />
        {!length && <Label muted>{scope === 'selection' ? 'Choose a nonempty source selection.' : 'Add audio to the arrangement to export.'}</Label>}
        <View style={layout.footer}>
          <Button primary label="Render audio" onPress={begin} disabled={!canRender || !!availableRecovery} />
          {previous && !availableRecovery && <Button label="Open previous export" onPress={() => {
            setSaved(false);
            setSaveFailed(false);
            setOutput(previous);
          }} />}
          {availableRecovery && !recovered && <>
            <Label muted>An interrupted export for {availableRecovery.project.name} is waiting.</Label>
            <Button label="Discard interrupted export" disabled={handlingRecovery} onPress={() => void discard(true)} />
          </>}
        </View>
      </Page>
    );
  }

  const back = storage ? () => setStorage(false) : request ? () => void cancel() : close;
  return <FullScreenModal focusKey={focusKey} onBack={back}>{screen}</FullScreenModal>;
}

function TimeValue({title, value}: {title: string; value: number}) {
  return (
    <View style={layout.timeValue}>
      <Label muted>{title}</Label>
      <Label mono style={layout.time}>{exactTime(value)}</Label>
    </View>
  );
}

const layout = StyleSheet.create({
  stacked:{padding:12,gap:4,minHeight:58},
  footer: {marginTop: 'auto', paddingTop: 16, gap: 10},
  field: {minHeight: 58, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.raised, borderRadius: 10, paddingHorizontal: 12, paddingTop: 8},
  filename: {color: colors.text, fontSize: 19, minHeight: 48, paddingVertical: 4},
  range: {flexDirection: 'row', flexWrap: 'wrap', padding: 12, gap: 8},
  timeValue: {flexGrow: 1, flexBasis: 92, gap: 6},
  time: {borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 8, textAlign: 'center'},
  formatSection: {gap: 6},
  formatRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  formatOption: {flexBasis: 132, flexGrow: 1, flexShrink: 1},
  choices: {paddingHorizontal: 12, paddingBottom: 12, gap: 8},
  switchTarget: {minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center'},
  centered: {flexGrow: 1, gap: 18, justifyContent: 'center', alignItems: 'center', paddingVertical: 36},
  centerText: {textAlign: 'center'},
  statusTitle: {alignItems: 'center', paddingVertical: 28, gap: 8},
  statusIcon: {width: 64, height: 64, borderRadius: 32, backgroundColor: colors.amber, alignItems: 'center', justifyContent: 'center'},
  percent: {fontSize: 50, fontWeight: '800'},
  progress: {width: '100%', height: 14, backgroundColor: colors.raised, borderRadius: 7, overflow: 'hidden'},
  progressFill: {height: '100%', backgroundColor: colors.amber, borderRadius: 7},
  stage: {fontSize: 20, fontWeight: '700'},
  saved: {fontWeight: '700'},
  newExport: {minHeight: 48, minWidth: 48, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12},
  newExportText: {color: colors.amber, textDecorationLine: 'underline'},
});
