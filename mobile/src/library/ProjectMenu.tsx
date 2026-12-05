import React, {useState} from 'react';
import {StyleSheet, TextInput, View} from 'react-native';
import type {Project} from '../model';
import {useTape} from '../session';
import {Button, colors, Label, Sheet} from '../ui';
import {android, Card, ErrorBox, formatBytes, messageFrom, Row, styles} from './presentation';

type Action = 'menu' | 'rename' | 'backup';
type Bundle = {path: string; name: string; bytes: number};

export function ProjectMenu({
  project, onClose, initialAction = 'menu',
}: {project: Project; onClose: () => void; initialAction?: Action}) {
  const tape = useTape();
  const [screen, setScreen] = useState<Action>(initialAction);
  const [name, setName] = useState(project.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const originals = new Map(project.sources.map(source => [source.sha256 ?? source.assetId ?? source.id, source.bytes]));
  const sizes = Array.from(originals.values());
  const originalSize = sizes.every((bytes): bytes is number => typeof bytes === 'number' && bytes >= 0)
    ? sizes.reduce((sum, bytes) => sum + bytes, 0) : null;
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [saved, setSaved] = useState(false);

  const run = async (operation: () => unknown, fallback: string) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await operation();
    } catch (failure) {
      setError(messageFrom(failure, fallback));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (!busy) {
      onClose();
    }
  };
  const rename = () => {
    const value = name.trim();
    if (!value) {
      return;
    }
    void run(async () => {
      await tape.renameProject(project.id, value);
      onClose();
    }, 'Could not rename this project. Try again.');
  };
  if (screen === 'rename') {
    return (
      <Sheet title="Rename project" onClose={close}>
        <View style={layout.group}>
          <TextInput
            accessibilityLabel="Project name"
            style={styles.field}
            value={name}
            onChangeText={setName}
            autoFocus
            maxLength={160}
            returnKeyType="done"
            onSubmitEditing={rename}
          />
          <ErrorBox message={error} />
          <Button primary label="Save name" disabled={!name.trim() || busy} onPress={rename} />
          <Button label="Cancel" disabled={busy} onPress={close} />
        </View>
      </Sheet>
    );
  }
  if (screen === 'backup') {
    const writeBundle = () => void run(async () => {
      const file = await tape.exportBundle(project.id);
      if (!file) {
        return;
      }
      setBundle(file);
      setSaved(false);
    }, 'Could not create the project file. Try again.');
    const send = (action: 'share' | 'saveFile') => {
      if (!bundle) {
        return;
      }
      void run(async () => {
        const completed = await tape.native<boolean>(action, {path: bundle.path});
        if (completed && action === 'saveFile') {
          setSaved(true);
        }
      }, action === 'share' ? 'Could not open sharing.' : 'Could not save here. Choose another location.');
    };
    return (
      <Sheet title="Export project bundle" onClose={close}>
        <View style={layout.group}>
          <Label muted>A project bundle includes your edits and the original media files. Save or share it to open the project on another device.</Label>
          <Card>
            <Row
              icon="file-audio"
              title={bundle?.name ?? `${project.name}.tapecut`}
              detail={`${project.sources.length} ${project.sources.length === 1 ? 'source' : 'sources'}${bundle ? ` · ${formatBytes(bundle.bytes)}` : originalSize !== null ? ` · ${formatBytes(originalSize)} of original media` : ''}`}
            />
          </Card>
          <ErrorBox message={error} />
          {saved && <Label style={layout.saved}>Saved</Label>}
          {bundle ? (
            <>
              <Button primary label="Share" icon="share-2" onPress={() => send('share')} disabled={busy} />
              <Button label={android ? 'Save file' : 'Save to Files'} icon="folder" onPress={() => send('saveFile')} disabled={busy} />
            </>
          ) : <Button primary label={busy ? 'Creating project file…' : 'Create project file'} onPress={writeBundle} disabled={busy} />}
          <Button label={bundle ? 'Done' : 'Cancel'} disabled={busy} onPress={close} />
        </View>
      </Sheet>
    );
  }
  const finish = (operation: () => unknown, fallback: string) => {
    void run(async () => {
      await operation();
      onClose();
    }, fallback);
  };
  return (
    <Sheet title={project.name} onClose={close}>
      <View style={layout.group}>
        <Card>
          <Row icon="pencil" title="Rename" onPress={() => setScreen('rename')} disabled={busy} />
          <View style={styles.divider} />
          <Row icon="copy" title="Duplicate" onPress={() => finish(() => tape.duplicateProject(project.id), 'Could not duplicate this project.')} disabled={busy} />
          <View style={styles.divider} />
          <Row icon="upload" title="Export project" onPress={() => setScreen('backup')} disabled={busy} />
          <View style={styles.divider} />
          <Row icon="trash-2" title="Move to trash" detail="Restore for seven days" onPress={() => finish(() => tape.trashProject(project.id), 'Could not move this project to Trash.')} disabled={busy} />
        </Card>
        <ErrorBox message={error} />
        <Button label="Cancel" disabled={busy} onPress={close} />
      </View>
    </Sheet>
  );
}

const layout = StyleSheet.create({
  group: {gap: 12},
  saved: {color: colors.text, fontWeight: '700'},
});
