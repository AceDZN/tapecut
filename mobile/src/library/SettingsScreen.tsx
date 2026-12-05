import React, {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, ActivityIndicator, Alert, Platform, Share, StyleSheet, Switch, View} from 'react-native';
import type {Project} from '../model';
import {useTape} from '../session';
import {Button, colors, Icon, Label} from '../ui';
import {Card, ErrorBox, formatBytes, FullScreenModal, IconButton, messageFrom, Page, Row, styles, Subheading} from './presentation';

type SettingsSection = 'settings' | 'storage' | 'trash' | 'help' | 'privacy' | 'diagnostics';
type StorageSummary = {originals: number; cache: number; projects: number; exports: number; trash: number};
type StorageKey = keyof StorageSummary;
const day = 24 * 60 * 60 * 1000;
const storageRows: {key: StorageKey; name: string; icon: string; description: string}[] = [
  {key: 'originals', name: 'Originals', icon: 'folder', description: 'Copies of imported audio and video. Projects refer to these files when they play or render.'},
  {key: 'cache', name: 'Previews', icon: 'folder', description: 'Temporary files used for waveform previews and playback. TapeCut can rebuild these from the originals.'},
  {key: 'projects', name: 'Projects', icon: 'folder', description: 'Project edits, track settings and other information saved on this device.'},
  {key: 'exports', name: 'Exports', icon: 'file-audio', description: 'Completed audio and project bundles kept inside TapeCut for sharing or saving.'},
  {key: 'trash', name: 'Trash', icon: 'trash-2', description: 'Projects in Trash can be restored for seven days.'},
];

const helpTopics = [
  {id: 'first', title: 'Make your first cut', icon: 'play', steps: [
    ['Choose a file', 'Start a project and choose Add audio. Select Files or Videos.'],
    ['Adjust the range', 'Drag the handles, or use the Start and End controls to enter exact times.'],
    ['Add or export', 'Preview the cut, then add it to your arrangement or choose Export selection from the sampler menu.'],
  ]},
  {id: 'video', title: 'Work with video', icon: 'film', steps: [
    ['Choose a video', 'Tap Add audio, then Videos. Select a video with an audio track.'],
    ['Edit the audio', 'TapeCut prepares the audio for the sampler. Export creates an audio file.'],
  ]},
  {id: 'trim', title: 'Move and trim clips', icon: 'scissors', steps: [
    ['Select a clip', 'Tap the clip in Arrange. Choose Edit to adjust its exact position or source boundaries.'],
    ['Preview and undo', 'Play the arrangement to check the change. Use Undo to return to the preceding edit.'],
  ]},
  {id: 'export', title: 'Export and share', icon: 'upload', steps: [
    ['Choose what to render', 'Tap Export and select the whole project or its loop range. From the sampler menu, Export selection uses the source range.'],
    ['Choose a destination', 'When the file is ready, tap Share or save it to a location you choose.'],
  ]},
  {id: 'backup', title: 'Back up a project', icon: 'database', steps: [
    ['Create the bundle', 'Open the project menu and choose Export project. The bundle includes edits and original media.'],
    ['Restore an independent copy', 'Choose Import project from Projects or Add audio and select the .tapecut file.'],
  ]},
];

export function SettingsScreen({initialSection = 'settings'}: {initialSection?: SettingsSection}) {
  const tape = useTape();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [backgroundBusy, setBackgroundBusy] = useState(false);
  const [backgroundError, setBackgroundError] = useState<string | null>(null);
  const close = () => {
    if (section === 'settings' || section === initialSection) {
      tape.closeSheet();
    } else {
      setSection('settings');
    }
  };
  const changeBackground = async (value: boolean) => {
    setBackgroundBusy(true);
    setBackgroundError(null);
    try {
      await tape.setBackground(value);
    } catch (failure) {
      setBackgroundError(messageFrom(failure, 'Could not change the playback setting.'));
    } finally {
      setBackgroundBusy(false);
    }
  };
  let body;
  switch (section) {
    case 'storage':
      body = <Page title="Storage" back="Settings" onBack={close}><StorageContents onTrash={() => setSection('trash')} /></Page>;
      break;
    case 'trash':
      body = <Page title="Trash" back="Settings" onBack={close}><TrashContents /></Page>;
      break;
    case 'help':
      body = <Page title="Help" back="Settings" onBack={close}><HelpContents /></Page>;
      break;
    case 'privacy':
      body = <Page title="Privacy" back="Settings" onBack={close}><PrivacyContents /></Page>;
      break;
    case 'diagnostics':
      body = <Page title="Diagnostic report" back="Settings" onBack={close}><DiagnosticContents onClose={close} /></Page>;
      break;
    default:
      body = (
        <Page title="Settings" back={tape.view === 'editor' ? tape.project?.name ?? 'Project' : 'Projects'} onBack={close}>
          <Subheading>Audio</Subheading>
          <Card>
            <Row title="Continue playback outside the app" detail={!tape.capabilities.background ? 'Unavailable on this device' : undefined} trailing={
              <View style={layout.switchTarget}>
                <Switch
                  accessibilityLabel="Continue playback outside the app"
                  value={!!tape.capabilities.background && tape.settings.background}
                  disabled={!tape.capabilities.background || backgroundBusy}
                  onValueChange={value => void changeBackground(value)}
                  trackColor={{true: colors.amber, false: colors.line}}
                />
              </View>
            } />
            <View style={styles.divider} />
            <Row title="Reduce motion" value="System" />
          </Card>
          <ErrorBox message={backgroundError} />
          <Subheading>Storage</Subheading>
          <Card>
            <Row icon="database" title="Storage" onPress={() => setSection('storage')} />
            <View style={styles.divider} />
            <Row icon="trash-2" title="Trash" onPress={() => setSection('trash')} />
          </Card>
          <Subheading>Support</Subheading>
          <Card>
            <Row icon="circle-help" title="Help" onPress={() => setSection('help')} />
            <View style={styles.divider} />
            <Row icon="shield" title="Privacy" onPress={() => setSection('privacy')} />
            <View style={styles.divider} />
            <Row icon="chart-no-axes-column-increasing" title="Send diagnostics" onPress={() => setSection('diagnostics')} />
          </Card>
        </Page>
      );
  }
  return <FullScreenModal focusKey={section} onBack={close}>{body}</FullScreenModal>;
}

export function StorageContents({onTrash}: {onTrash?: () => void}) {
  const tape = useTape();
  const [storage, setStorage] = useState<StorageSummary | null>(null);
  const [expanded, setExpanded] = useState<StorageKey | null>(null);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);
  const native = useRef(tape.native);
  native.current = tape.native;
  const reload = async () => {
    setLoading(true);
    setError(null);
    try {
      const summary = await native.current<StorageSummary>('storage');
      if (!summary || storageRows.some(row => !Number.isFinite(summary[row.key]) || summary[row.key] < 0)) {
        throw new Error('Storage information is unavailable in this build.');
      }
      setStorage(summary);
    } catch (failure) {
      setError(messageFrom(failure, 'Could not read storage usage. Try again.'));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void reload();
  }, []);

  const clear = async () => {
    if (clearing) {
      return;
    }
    setClearing(true);
    setError(null);
    setCleared(false);
    try {
      await native.current('clearCache');
      setCleared(true);
      AccessibilityInfo.announceForAccessibility('Preview cache cleared');
      await reload();
    } catch (failure) {
      setError(messageFrom(failure, 'Could not clear the preview cache. Try again.'));
    } finally {
      setClearing(false);
    }
  };
  const total = storage ? storageRows.reduce((sum, row) => sum + storage[row.key], 0) : 0;
  return (
    <View style={layout.group}>
      {storage && <Label muted>Total {formatBytes(total)}</Label>}
      {loading && <ActivityIndicator accessibilityLabel="Reading storage" color={colors.amber} />}
      <ErrorBox message={error} />
      {error && !loading && <Button label="Retry" onPress={() => void reload()} />}
      <Card>
        {storageRows.map((row, index) => (
          <React.Fragment key={row.key}>
            {index > 0 && <View style={styles.divider} />}
            <Row
              icon={row.icon}
              title={row.name}
              detail={expanded === row.key ? row.description : undefined}
              value={storage ? formatBytes(storage[row.key]) : '—'}
              expanded={row.key === 'trash' && onTrash ? undefined : expanded === row.key}
              arrow={row.key === 'trash' && onTrash ? undefined : expanded === row.key ? 'chevron-up' : 'chevron-down'}
              onPress={row.key === 'trash' && onTrash ? onTrash : () => setExpanded(expanded === row.key ? null : row.key)}
            />
          </React.Fragment>
        ))}
      </Card>
      <Button label={clearing ? 'Clearing preview cache…' : 'Clear preview cache'} onPress={() => void clear()} disabled={clearing || loading || !storage?.cache} />
      {cleared && <Label accessibilityLiveRegion="polite">Preview cache cleared</Label>}
      <Label muted>Uninstalling TapeCut removes projects stored on this device. Export a project bundle to keep a portable backup with your edits and original media.</Label>
    </View>
  );
}

function TrashContents() {
  const tape = useTape();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const trash = tape.projects.filter(project => !!project.trashedAt)
    .sort((first, second) => (second.trashedAt ?? 0) - (first.trashedAt ?? 0));

  const run = async (id: string, operation: () => unknown, fallback: string) => {
    if (pending) {
      return;
    }
    setPending(id);
    setError(null);
    try {
      await operation();
      setMenu(null);
    } catch (failure) {
      setError(messageFrom(failure, fallback));
    } finally {
      setPending(null);
    }
  };

  const confirm = (project?: Project) => {
    const count = project ? 1 : trash.length;
    if (!count) {
      return;
    }
    Alert.alert(
      project ? 'Delete project permanently?' : 'Empty Trash?',
      project
        ? `${project.name} will be removed from TapeCut and cannot be restored.`
        : `${count} ${count === 1 ? 'project' : 'projects'} will be permanently removed from TapeCut.`,
      [
        {text: 'Cancel', style: 'cancel'},
        {text: project ? 'Delete permanently' : `Delete ${count} ${count === 1 ? 'project' : 'projects'}`, style: 'destructive', onPress: () => {
          void run(project?.id ?? 'all', async () => {
            if (project) await tape.deleteProject(project.id);
            else await tape.emptyTrash();
          }, 'Could not remove projects from Trash.');
        }},
      ],
    );
  };
  return (
    <>
      <Label muted>Projects stay in Trash for seven days.</Label>
      {trash.length === 0 && <Label muted>Trash is empty.</Label>}
      {trash.map(project => {
        const days = Math.max(0, Math.ceil(((project.trashedAt ?? 0) + 7 * day - Date.now()) / day));
        const detail = days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} remaining` : 'Retention period ended';
        return (
          <Card key={project.id}>
            <Row icon="music" title={project.name} detail={detail} />
            <View style={styles.divider} />
            <View style={layout.trashActions}>
              <View style={layout.restoreButton}>
                <Button
                  primary
                  icon="rotate-ccw"
                  label="Restore"
                  disabled={!!pending}
                  onPress={() => void run(project.id, async () => {
                    await tape.restoreProject(project.id);
                    AccessibilityInfo.announceForAccessibility(`${project.name} restored`);
                  }, 'Could not restore this project.')}
                />
              </View>
              <IconButton icon="ellipsis" label={`Actions for ${project.name}`} disabled={!!pending} onPress={() => setMenu(menu === project.id ? null : project.id)} />
            </View>
            {menu === project.id && <Row icon="trash-2" title="Delete permanently" danger onPress={() => confirm(project)} disabled={!!pending} />}
          </Card>
        );
      })}
      <ErrorBox message={error} />
      {trash.length > 0 && <View style={layout.footer}>
        <Card><Row icon="trash-2" title="Empty trash" danger onPress={() => confirm()} disabled={!!pending} /></Card>
      </View>}
    </>
  );
}

function HelpContents() {
  const [expanded, setExpanded] = useState<string | null>('first');
  return (
    <View style={layout.group}>
      {helpTopics.map(topic => (
        <Card key={topic.id}>
          <Row
            icon={topic.icon}
            title={topic.title}
            expanded={expanded === topic.id}
            arrow={expanded === topic.id ? 'chevron-up' : 'chevron-down'}
            onPress={() => setExpanded(expanded === topic.id ? null : topic.id)}
          />
          {expanded === topic.id && (
            <>
              <View style={styles.divider} />
              <View style={layout.helpSteps}>
                {topic.steps.map(([title, detail], index) => (
                  <View key={title} style={layout.helpStep}>
                    <View importantForAccessibility="no" accessibilityElementsHidden style={layout.stepNumber}>
                      <Label style={layout.stepNumberText}>{index + 1}</Label>
                    </View>
                    <View style={layout.helpText}>
                      <Label style={layout.strong}>{title}</Label>
                      <Label muted>{detail}</Label>
                    </View>
                  </View>
                ))}
              </View>
            </>
          )}
        </Card>
      ))}
    </View>
  );
}

function PrivacyContents() {
  const topics = [
    {icon: 'database', title: 'Local storage', description: 'Projects, samples and edits are saved on this device. TapeCut processes files here and works offline.'},
    {icon: 'upload', title: 'When you share', description: 'Rendering creates a local file. You choose where to save or share it. Your chosen file provider may connect to its own cloud service.'},
    {icon: 'chart-no-axes-column-increasing', title: 'Diagnostics', description: 'You can preview and share a diagnostic report yourself. Your media and project names stay out of the report.'},
  ];
  return (
    <>
      <Label muted>Your edits and media stay on this device.</Label>
      <View>
        {topics.map((topic, index) => (
          <React.Fragment key={topic.title}>
            {index > 0 && <View style={layout.privacyDivider} />}
            <View style={layout.privacyItem}>
              <View style={layout.privacyIcon}><Icon name={topic.icon} size={27} /></View>
              <View style={layout.helpText}><Subheading>{topic.title}</Subheading><Label>{topic.description}</Label></View>
            </View>
          </React.Fragment>
        ))}
      </View>
    </>
  );
}

function DiagnosticContents({onClose}: {onClose: () => void}) {
  const tape = useTape();
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const device = `${Platform.OS === 'ios' ? 'iOS' : 'Android'} ${Platform.Version}`;
  const format = tape.capabilities.mp3 ? 'WAV, MP3' : 'WAV';
  const background = tape.capabilities.background ? 'Available' : 'Unavailable';
  const event = tape.pendingExport ? 'Export interrupted' : 'None';
  const share = async () => {
    setSharing(true);
    setError(null);
    try {
      await Share.share({
        title: 'TapeCut diagnostic report',
        message: ['TapeCut diagnostic report', `Platform: ${device}`, `Export formats: ${format}`, `Background playback: ${background}`, `Recorded event: ${event}`].join('\n'),
      });
    } catch (failure) {
      setError(messageFrom(failure, 'Could not open sharing for this report.'));
    } finally {
      setSharing(false);
    }
  };
  return (
    <>
      <Label muted>Preview the device and audio capability details before sharing. The report contains only the information below.</Label>
      <Card>
        <Row title="Platform" value={device} />
        <View style={styles.divider} />
        <Row title="Export formats" value={format} />
        <View style={styles.divider} />
        <Row title="Background playback" value={background} />
        <View style={styles.divider} />
        <Row title="Recorded event" value={event} />
      </Card>
      <ErrorBox message={error} />
      <View style={layout.footer}>
        <Button primary label="Share report" icon="upload" onPress={() => void share()} disabled={sharing} />
        <Button label="Cancel" onPress={onClose} disabled={sharing} />
      </View>
    </>
  );
}
const layout = StyleSheet.create({
  group: {gap: 12},
  footer: {marginTop: 'auto', paddingTop: 20, gap: 12},
  switchTarget: {minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center'},
  trashActions: {paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 8},
  restoreButton: {flex: 1},
  helpSteps: {padding: 14, gap: 14},
  helpStep: {flexDirection: 'row', alignItems: 'flex-start', gap: 12},
  helpText: {flex: 1, gap: 4},
  stepNumber: {minWidth: 28, height: 28, backgroundColor: colors.amber, borderRadius: 5, alignItems: 'center', justifyContent: 'center'},
  stepNumberText: {color: colors.bg, fontWeight: '800'},
  strong: {fontWeight: '700'},
  privacyIcon: {width: 52, height: 52, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center'},
  privacyItem: {flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 16},
  privacyDivider: {height: 1, backgroundColor: colors.line},
});
