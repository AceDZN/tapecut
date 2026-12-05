import React, {useEffect,useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, View} from 'react-native';
import {useTape} from '../session';
import {uid} from '../model';
import {Button, colors, Label, Sheet} from '../ui';
import {ExportScreen} from './ExportScreen';
import {SettingsScreen, StorageContents} from './SettingsScreen';
import {android, Card, ErrorBox, messageFrom, Row, styles, Subheading} from './presentation';

export function GlobalSheets() {
  const tape = useTape();
  switch (tape.sheet) {
    case 'import': return <AddAudioSheet />;
    case 'export': return <ExportScreen />;
    case 'missing': return <MissingAudio/>;
    case 'incoming': return tape.incoming ? <IncomingScreen key={tape.incoming.token} /> : null;
    case 'settings': return <SettingsScreen />;
    default: return null;
  }
}

function MissingAudio(){
  const tape=useTape();
  const missing=tape.project?.sources.filter(s=>tape.missingSourceIds.includes(s.id))??[];
  const [error,setError]=useState<string|null>(null);
  const [waiting,setWaiting]=useState(false);
  const locate=async(id:string)=>{
    setWaiting(true);setError(null);
    try{if(await tape.relink(id) && missing.length===1)tape.closeSheet();}
    catch(e){setError(messageFrom(e,'Choose the original file again.'));}
    finally{setWaiting(false);}
  };
  return <Sheet title="Missing audio" onClose={()=>{if(!waiting)tape.closeSheet();}}>
    <Label muted>Locate the original file to hear the clips that use it.</Label>
    {missing.map(s=>{
      const count=tape.project?.clips.filter(c=>c.sourceId===s.id).length??0;
      return <View key={s.id} style={layout.group}><Card><Row title={s.name} icon="music" detail={`Used by ${count} ${count===1?'clip':'clips'}`}/></Card>
        <Button primary label="Locate original" disabled={waiting} onPress={()=>void locate(s.id)}/></View>;
    })}
    <ErrorBox message={error}/>
    <Button label="Restore project backup" onPress={()=>void tape.importBundle().catch(e=>setError(messageFrom(e,'Could not restore the project.')))} disabled={waiting}/>
    <Button label="Close" onPress={tape.closeSheet} disabled={waiting}/>
  </Sheet>;
}

type ImportItem={token:string;name:string;stage:string;progress?:number;error?:string};
function AddAudioSheet() {
  const tape = useTape();
  const [processing, setProcessing] = useState<'files' | 'videos' | 'bundle' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [storage, setStorage] = useState(false);
  const [jobId,setJobId]=useState('');
  const [items,setItems]=useState<ImportItem[]>([]);
  const {native}=tape;
  useEffect(()=>{
    if(!jobId || !processing || !tape.capabilities.importJobs) return;
    let current=true;
    const poll=async()=>{
      try{const job=await native<{items?:ImportItem[]}>('job',{jobId});if(current&&job.items)setItems(job.items);}catch{}
    };
    const timer=setInterval(poll,280);
    return ()=>{current=false;clearInterval(timer);};
  },[jobId,processing,native,tape.capabilities.importJobs]);
  const initialProject = tape.project?.id;
  const withPicker = async (kind: 'files' | 'videos' | 'bundle') => {
    if (processing) {
      return;
    }
    setProcessing(kind);
    setError(null);
    try {
      if (kind === 'bundle') {
        await tape.importBundle();
      } else {
        const id=uid();setJobId(id);setItems([]);
        try{await tape.importMedia(kind,id);}
        finally{if(tape.capabilities.importJobs){const job=await native<{items?:ImportItem[]}>('job',{jobId:id}).catch(()=>null);if(job?.items)setItems(job.items);}}
      }
    } catch (failure) {
      setError(messageFrom(failure, 'Could not finish the import. Try again or choose another file.'));
    } finally {
      setProcessing(null);
    }
  };
  const close = () => {
    if (!processing) {
      tape.closeSheet();
    }
  };
  if (storage) {
    return (
      <Sheet title="Storage" onClose={() => setStorage(false)}>
        <View style={layout.group}>
          <StorageContents />
          <Button label="Back to import" onPress={() => setStorage(false)} />
        </View>
      </Sheet>
    );
  }
  return (
    <Sheet title={initialProject ? 'Add audio' : 'Import project'} onClose={close}>
      <View style={layout.group}>
        {initialProject && (
          <>
            <Card><Row icon="folder" title="Files" disabled={!!processing} onPress={() => void withPicker('files')} /></Card>
            <Card><Row icon="film" title="Videos" disabled={!!processing} onPress={() => void withPicker('videos')} /></Card>
          </>
        )}
        <Card>
          <Row
            icon="file-audio"
            title={initialProject ? 'Import project' : 'Choose a .tapecut file'}
            disabled={!!processing}
            onPress={() => void withPicker('bundle')}
          />
        </Card>
        {processing ? (
          <View accessibilityLiveRegion="polite" style={layout.status}>
            <ActivityIndicator color={colors.amber} />
            <Label muted>{tape.busy ?? (processing === 'bundle' ? 'Opening project…' : 'Reading selected media…')}</Label>
          </View>
        ) : (
          <Label muted style={layout.center}>
            {initialProject ? 'Audio stays on this device' : 'TapeCut imports a separate editable copy.'}
          </Label>
        )}
        {items.map(item=><Card key={item.token}><Row title={item.name} detail={item.error??(item.stage+(typeof item.progress==='number'?' · '+Math.round(item.progress*100)+'%':''))}
          trailing={!!processing&&!['Ready','Failed','Cancelled'].includes(item.stage)?<Button label="Cancel item" onPress={()=>void native('cancel',{jobId,token:item.token}).catch(e=>setError(messageFrom(e,'Could not cancel.')))}/>:undefined}/></Card>)}
        {items.length>0 && !!processing && <Button label="Cancel remaining imports" onPress={()=>void native('cancel',{jobId}).catch(e=>setError(messageFrom(e,'Could not cancel.')))}/>}
        <ErrorBox message={error} />
        {!!error && /no space|enospc|disk full|storage/i.test(error) && <Button primary label="Open Storage" onPress={() => setStorage(true)} />}
        {(!android || !!error || !initialProject) && <Button label="Cancel" disabled={!!processing} onPress={close} />}
      </View>
    </Sheet>
  );
}

function IncomingScreen() {
  const tape = useTape();
  const [target, setTarget] = useState(tape.project?.id);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const incoming = tape.incoming;

  if (!incoming) {
    return null;
  }
  const bundle = incoming.kind === 'bundle';
  const projects = tape.projects.filter(project => !project.trashedAt);
  const accept = async () => {
    if (pending) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await tape.acceptIncoming(bundle ? undefined : target);
    } catch (failure) {
      setError(messageFrom(failure, 'Could not finish opening this file. Try again or share it again from its original app.'));
    } finally {
      setPending(false);
    }
  };
  const close = () => {
    if (!pending) {
      tape.dismissIncoming();
    }
  };
  const choices = [
    {id: undefined, name: 'New project', detail: undefined},
    ...projects.map(project => ({
      id: project.id,
      name: project.name,
      detail: `${project.tracks.length} ${project.tracks.length === 1 ? 'track' : 'tracks'} · ${project.sources.length} ${project.sources.length === 1 ? 'source' : 'sources'}`,
    })),
  ];
  return (
    <Sheet title={bundle ? 'Import project' : 'Open in tapecut'} onClose={close}>
      <View style={layout.group}>
        <Card>
          <Row
            icon={bundle ? 'file-audio' : /\.(mov|mp4|mkv|webm)$/i.test(incoming.name) ? 'film' : 'music'}
            title={incoming.name}
            detail={bundle ? 'Local transfer' : 'Incoming media'}
          />
        </Card>
        {bundle ? <Label muted>TapeCut imports a separate project with its media and edits.</Label> : (
          <>
            <Subheading>Choose a project</Subheading>
            {choices.map(item => (
              <Pressable
                key={item.id ?? 'new'}
                accessibilityRole="radio"
                accessibilityState={{checked: target === item.id, disabled: pending}}
                disabled={pending}
                onPress={() => setTarget(item.id)}
                style={[styles.card, {borderColor: target === item.id ? colors.amber : colors.line}]}>
                <Row
                  icon={target === item.id ? 'circle-dot' : 'circle'}
                  title={item.name}
                  detail={item.detail}
                />
              </Pressable>
            ))}
          </>
        )}
        {pending && <View style={layout.status}><ActivityIndicator color={colors.amber} /><Label muted>Importing…</Label></View>}
        <ErrorBox message={error} />
        <Button primary label={bundle ? 'Import as new project' : 'Continue'} onPress={() => void accept()} disabled={pending} />
        <Button label="Cancel" onPress={close} disabled={pending} />
      </View>
    </Sheet>
  );
}

const layout = StyleSheet.create({
  group: {gap: 12},
  center: {textAlign: 'center', marginVertical: 4},
  status: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 40},
});
