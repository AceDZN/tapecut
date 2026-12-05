import React, {useState} from 'react';
import {Platform, Pressable, StyleSheet, TextInput, View, useWindowDimensions} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {clamp, waveformPath} from '../editor/frames';
import {Ruler, useWidth} from '../editor/waveform';
import type {Project} from '../model';
import {useTape} from '../session';
import {Button, colors, Icon, Label, Logo} from '../ui';
import {demoEnvelope} from './demoEnvelope';
import {ProjectMenu} from './ProjectMenu';
import {Card, Heading, IconButton, Page, Subheading, projectLength, styles} from './presentation';

type PreviewClip = {left: number; width: number; color: string; shape: string};

const illustration = [
  {left: 0.07, width: 0.58, color: '#8B7CFF'},
  {left: 0.25, width: 0.66, color: '#3DD6C6'},
  {left: 0.63, width: 0.28, color: '#FF6B9A'},
].map((clip, index) => {
  const peaks = demoEnvelope[index];
  const gain = 0.85 / Math.max(...peaks);
  return [{
    ...clip,
    shape: waveformPath(peaks.map(peak => peak * gain), peaks.length, {start: 0, end: peaks.length}, 192, 32),
  }];
});

function Preview({project, playhead}: {project?: Project; playhead?: number}) {
  const measured = useWidth();
  const end = project ? projectLength(project) : 48000 * 12;
  const marker = project ? playhead : end / 2;
  const rows: PreviewClip[][] = project ? project.tracks.slice(0, 4).map(track => (
    project.clips.filter(clip => clip.trackId === track.id).map(clip => {
      const source = project.sources.find(item => item.id === clip.sourceId);
      const width = (clip.outFrame - clip.inFrame) / (end || 1);
      return {
        left: clip.start / (end || 1),
        width,
        color: track.color,
        shape: source?.frames ? waveformPath(source.peaks, source.frames,
          {start: clip.inFrame, end: clip.outFrame}, 192, 32) : '',
      };
    })
  )) : illustration;
  return (
    <View onLayout={measured.onLayout} accessible={false} aria-hidden importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[
      stylesLocal.preview, !project && stylesLocal.illustration,
    ]}>
      {!project && <Ruler width={measured.width} visible={{start: 0, end}} playhead={marker} maxMajorIntervals={4} />}
      {rows.map((row, index) => (
        <View key={index} style={[stylesLocal.lane, !project && stylesLocal.illustrationLane]}>
          {row.map((clip, clipIndex) => (
            <View key={clipIndex} style={[
              stylesLocal.previewClip,
              {left: `${100 * clip.left}%`, width: `${100 * clip.width}%`, borderColor: clip.color},
              !project && {borderWidth: 1, backgroundColor: `${clip.color}22`},
            ]}>
              {!!clip.shape && <Svg width="100%" height="100%" viewBox="0 0 192 32" preserveAspectRatio="none" accessible={false}>
                <Path d={clip.shape} fill={clip.color} />
              </Svg>}
            </View>
          ))}
        </View>
      ))}
      {marker != null && end > 0 && <View style={[stylesLocal.playhead, {
        top: project ? 0 : 38, left: clamp(marker / end * measured.width, 0, Math.max(0, measured.width - 2)),
      }]} />}
    </View>
  );
}

function projectSummary(project: Project, edited: boolean) {
  const seconds = new Intl.NumberFormat(undefined, {maximumFractionDigits: 1}).format(projectLength(project) / 48000);
  const tracks = `${project.tracks.length} ${project.tracks.length === 1 ? 'track' : 'tracks'}`;
  const date = new Date(project.updatedAt);
  const dateLabel = Number.isFinite(date.valueOf()) ? new Intl.DateTimeFormat(undefined, {
    ...(date.toDateString() !== new Date().toDateString() ? {month: 'short', day: 'numeric'} as const : {}),
    hour: 'numeric', minute: '2-digit',
  }).format(date) : null;
  return `${seconds} s · ${tracks}${edited && dateLabel ? ` · Edited ${dateLabel}` : ''}`;
}

export default function Projects() {
  const tape = useTape();
  const {height} = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const projects = tape.projects.filter(project => !project.trashedAt)
    .sort((left, right) => Number(new Date(right.updatedAt)) - Number(new Date(left.updatedAt)));
  const search = query.trim().toLocaleLowerCase();
  const matching = projects.filter(project => project.name.toLocaleLowerCase().includes(search));
  const continuing = !search ? matching[0] : undefined;
  const recent = continuing ? matching.slice(1) : matching;
  const menuProject = projects.find(project => project.id === menuId);
  const busy = !!tape.busy;
  return (
    <>
      <Page>
        <View style={stylesLocal.header}>
          <Logo />
          <View style={stylesLocal.headerActions}>
            <IconButton icon="file-input" label="Import project" onPress={tape.openImport} disabled={busy} />
            <IconButton icon="settings" label="Settings" onPress={tape.openSettings} />
          </View>
        </View>
        <Heading>Projects</Heading>
        {projects.length ? (
          <>
            <View style={stylesLocal.search}>
              <Icon name="search" size={20} color={colors.muted} />
              <TextInput
                style={stylesLocal.searchInput}
                value={query}
                onChangeText={setQuery}
                placeholder="Search projects"
                placeholderTextColor={colors.muted}
                accessibilityLabel="Search projects"
                autoCorrect={false}
                returnKeyType="search"
              />
              {!!query && <IconButton icon="x" label="Clear search" onPress={() => setQuery('')} />}
            </View>
            {continuing && (
              <>
                <Subheading>Continue editing</Subheading>
                <Card>
                  <View style={stylesLocal.projectRow}>
                    <Pressable style={stylesLocal.projectOpen} accessibilityRole="button" onPress={() => tape.openProject(continuing.id)}>
                      <View style={stylesLocal.projectText}>
                        <Label style={stylesLocal.featuredName}>{continuing.name}</Label>
                        <Label muted>{projectSummary(continuing, false)}</Label>
                      </View>
                    </Pressable>
                    <IconButton icon={Platform.OS === 'android' ? 'ellipsis-vertical' : 'ellipsis'} label={`Actions for ${continuing.name}`} onPress={() => setMenuId(continuing.id)} />
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Continue editing ${continuing.name}`} onPress={() => tape.openProject(continuing.id)} style={stylesLocal.previewPress}>
                    <Preview project={continuing} playhead={tape.projectViewState(continuing.id)?.playhead} />
                  </Pressable>
                </Card>
              </>
            )}
            {recent.length > 0 && (
              <>
                <Subheading>{search ? 'Search results' : 'Recent projects'}</Subheading>
                <View style={stylesLocal.recent}>
                  {recent.map(project => (
                    <Card key={project.id}>
                      <View style={stylesLocal.projectRow}>
                        <Pressable style={stylesLocal.projectOpen} accessibilityRole="button" onPress={() => tape.openProject(project.id)}>
                          <View style={stylesLocal.music}><Icon name="music" size={23} /></View>
                          <View style={stylesLocal.projectText}>
                            <Label style={stylesLocal.projectName}>{project.name}</Label>
                            <Label muted style={styles.detail}>{projectSummary(project, true)}</Label>
                          </View>
                        </Pressable>
                        <IconButton icon={Platform.OS === 'android' ? 'ellipsis-vertical' : 'ellipsis'} label={`Actions for ${project.name}`} onPress={() => setMenuId(project.id)} />
                      </View>
                    </Card>
                  ))}
                </View>
              </>
            )}
            {matching.length === 0 && <Label muted>No projects match this search.</Label>}
          </>
        ) : (
          <View style={stylesLocal.empty}>
            <Preview />
            <Label style={stylesLocal.intro}>Cut and arrange audio on your device.</Label>
          </View>
        )}
        <View style={[stylesLocal.actions, projects.length === 0 && {
          marginBottom: clamp((height - 560) * 0.45, 16, 102),
        }]}>
          {tape.busy && <Label muted>{tape.busy}</Label>}
          <Button primary label="New project" onPress={()=>void tape.newProject().catch(e=>tape.visibleError(String(e.message??e)))} disabled={busy} />
          <Button label="Try a demo" onPress={()=>void tape.tryDemo().catch(e=>tape.visibleError(String(e.message??e)))} disabled={busy} />
        </View>
      </Page>
      {menuProject && <ProjectMenu project={menuProject} onClose={() => setMenuId(null)} />}
    </>
  );
}

const stylesLocal = StyleSheet.create({
  header: {minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  headerActions: {flexDirection: 'row', alignItems: 'center'},
  search: {minHeight: 48, backgroundColor: colors.raised, borderRadius: 10, borderWidth: 1, borderColor: colors.line, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, gap: 8},
  searchInput: {flex: 1, minHeight: 48, paddingVertical: 8, paddingRight: 12, color: colors.text, fontSize: 17},
  projectRow: {flexDirection: 'row', alignItems: 'flex-start', paddingRight: 2},
  projectOpen: {flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12},
  projectText: {flex: 1, gap: 2},
  projectName: {fontSize: 18, fontWeight: '700'},
  featuredName: {fontSize: 23, fontWeight: '800'},
  music: {width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.raised},
  recent: {gap: 8},
  previewPress: {padding: 10, paddingTop: 0, minHeight: 48},
  preview: {borderWidth: 1, borderColor: colors.line, borderRadius: 8, overflow: 'hidden'},
  illustration: {width: '88%', maxWidth: 450, borderColor: colors.muted, borderRadius: 12},
  lane: {height: 32, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line},
  illustrationLane: {height: 46},
  previewClip: {position: 'absolute', top: '12%', bottom: '12%', borderRadius: 4, overflow: 'hidden'},
  playhead: {position: 'absolute', bottom: 0, width: 2, backgroundColor: colors.amber},
  empty: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 32, gap: 32},
  intro: {textAlign: 'center', fontSize: 17},
  actions: {gap: 12, marginTop: 12},
});

export {ProjectMenu} from './ProjectMenu';
