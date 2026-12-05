import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readFile, rename, rm, stat, writeFile, copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import * as esbuild from 'esbuild';

const run = promisify(execFile);
const here = fileURLToPath(new URL('.', import.meta.url));
const repository = resolve(here, '../../../..');
const mobileModules = resolve(repository, 'mobile/node_modules');
const nativeCore = resolve(repository, 'packages/native-audio');
const RATE = 48000;

const html = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>TapeCut iOS host presentation</title><style>html,body,#root{height:100%;margin:0;background:#100e12;color:#fff6e5}#root{display:flex;flex-direction:column}button,input{font:inherit}</style><div id="root"></div><script src="/host.js"></script></html>';

function peakData(data, bins = 576) {
  const frames = data.length / 8;
  return Array.from({length: Math.min(bins, frames)}, (_, i) => {
    let peak = 0;
    for (let frame = Math.floor(i * frames / bins); frame < Math.floor((i + 1) * frames / bins); frame++) {
      peak = Math.max(peak, Math.abs(data.readFloatLE(frame * 8)), Math.abs(data.readFloatLE(frame * 8 + 4)));
    }
    return Number(peak.toFixed(5));
  });
}

function safeName(value) {
  const name = typeof value === 'string' ? basename(value).replace(/[\\:\u0000-\u001F]/g, '_').slice(0, 160) : '';
  return name && name !== '..' && name !== '.' ? name : 'TapeCut';
}

function requireFrame(value, limit = 30 * 60 * RATE) {
  assert(Number.isSafeInteger(value) && value >= 0 && value <= limit, 'Invalid host frame position');
  return value;
}

function runRenderer(path, input, output, job) {
  return new Promise((resolve, reject) => {
    const child = spawn(path, [output], {stdio: ['pipe', 'pipe', 'pipe']});
    job.child = child;
    let pending = '', errors = '';
    child.stdout.setEncoding('utf8').on('data', text => {
      pending += text;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const [pass, done, total] = line.split(' ').map(Number);
        if (total > 0) {
          job.stage = pass === 1 ? 'measuring' : 'rendering';
          job.progress = pass === 1 ? 0.5 * done / total : 0.5 + 0.5 * done / total;
        }
      }
    });
    child.stderr.setEncoding('utf8').on('data', text => { errors += text; });
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(errors.trim() || 'Host render stopped.')));
    child.stdin.end(input);
  });
}

function arrangementPlan(project, paths) {
  assert(project.tracks.length <= 8 && project.clips.length <= 128, 'The host fixture is too large.');
  const solo = project.tracks.some(track => track.solo);
  const tracks = project.tracks.map(track => (solo ? track.solo : !track.mute) ? track.gain : 0);
  const sourceIDs = project.sources.map(source => source.id);
  const trackIDs = project.tracks.map(track => track.id);
  const clips = project.clips.map(clip => {
    const sourceIndex = sourceIDs.indexOf(clip.sourceId);
    const trackIndex = trackIDs.indexOf(clip.trackId);
    assert(sourceIndex >= 0 && trackIndex >= 0, 'Host project references a missing audio source or track.');
    return [sourceIndex, trackIndex, clip.start, clip.inFrame, clip.outFrame - clip.inFrame, clip.fadeIn, clip.fadeOut, clip.gain];
  });
  return {master: project.masterGain, assets: sourceIDs.map(id => paths(id)), tracks, clips};
}

async function bundle() {
  const result = await esbuild.build({
    absWorkingDir: here,
    bundle: true,
    entryPoints: ['host.tsx'],
    write: false,
    platform: 'browser',
    resolveExtensions: ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.json'],
    alias: {
      'react-native': resolve(here, 'rn-host.tsx'),
      'react': resolve(mobileModules, 'react'),
    },
    define: {'process.env.NODE_ENV': '"development"', '__DEV__': 'false'},
  });
  return result.outputFiles[0].contents;
}

export async function start({directory} = {}) {
  const temporary = !directory;
  const folder = directory ?? await mkdtemp(join(tmpdir(), 'tapecut-ios-host-'));
  const fixtures = join(folder, 'fixtures');
  const media = join(folder, 'media');
  const output = join(folder, 'outputs');
  const downloads = join(folder, 'downloads');
  const library = join(folder, 'library.json');
  const renderer = join(folder, 'renderer');
  const sources = new Map();
  const files = new Map();
  const jobs = new Map();

  await Promise.all([mkdir(fixtures, {recursive: true}), mkdir(media, {recursive: true}), mkdir(output, {recursive: true}), mkdir(downloads, {recursive: true})]);
  const [script, ffmpegInfo] = await Promise.all([
    bundle(),
    run('ffmpeg', ['-hide_banner', '-encoders']),
    run('python3', [resolve(repository, 'packages/audio-fixtures/generate.py'), fixtures]),
    run(process.env.CXX ?? 'c++', [
      '-std=c++17', '-O2', '-I', join(nativeCore, 'include'), join(here, 'renderer.cpp'),
      join(nativeCore, 'src/tapecut_renderer.cpp'), '-o', renderer,
    ]),
  ]);
  const mp3 = ffmpegInfo.stdout.includes('libmp3lame');

  async function prepare(input, name, id = randomUUID(), filter = []) {
    const bytes = await readFile(input);
    const wav = join(media, id + '.wav');
    const raw = join(media, id + '.pcm');
    await run('ffmpeg', [
      '-nostdin', '-y', '-loglevel', 'error', '-i', input, '-vn', ...filter, '-ac', '2', '-ar', String(RATE),
      '-c:a', 'pcm_s16le', wav,
    ]);
    await run('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', '-i', wav, '-f', 'f32le', raw]);
    const data = await readFile(raw);
    const source = {
      id, assetId: id, name, channels: 2, frames: data.length / 8, bytes: bytes.length,
      mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), peaks: peakData(data),
    };
    assert(source.frames > 0, 'The file has no audio.');
    sources.set(id, {source, wav, raw});
    return source;
  }

  const [station, underpass, door] = await Promise.all([
    prepare(join(fixtures, 'Station.wav'), 'Station.wav', 'fixture-station'),
    prepare(join(fixtures, 'Station.wav'), 'Underpass.wav', 'fixture-underpass', ['-af', 'lowpass=f=300,volume=0.7']),
    prepare(join(fixtures, 'Door.wav'), 'Door.wav', 'fixture-door'),
  ]);

  function asset(id) {
    const current = sources.get(id);
    assert(current, 'Host audio source is unavailable.');
    return current;
  }

  async function render(snapshot, isPreview = false) {
    const {project, format, kbps, normalize, jobId, scope, sourceId} = snapshot;
    const start = requireFrame(snapshot.start);
    const end = requireFrame(snapshot.end);
    assert(end > start, 'The host render range must be nonempty.');
    assert(format === 'wav' || (format === 'mp3' && mp3), 'This host cannot encode that format.');
    const plan = scope === 'selection' ? {
      master: 1, assets: [asset(sourceId).raw], tracks: [1], clips: [[0, 0, start, start, end - start, 0, 0, 1]],
    } : arrangementPlan(project, id => asset(id).raw);
    const input = [
      [start, end, Number(normalize), plan.master, plan.assets.length, plan.tracks.length, plan.clips.length].join(' '),
      ...plan.assets, plan.tracks.join(' '), ...plan.clips.map(clip => clip.join(' ')),
    ].join('\n') + '\n';

    const id = randomUUID();
    const name = safeName(snapshot.name) + '.' + format;
    const workWav = join(output, id + '.part.wav');
    const final = join(output, id + '.' + format);
    const job = {stage: 'rendering', progress: 0, cancelled: false, child: null};
    jobs.set(jobId, job);
    try {
      await runRenderer(renderer, input, workWav, job);
      assert(!job.cancelled, 'The host render was cancelled.');
      if (format === 'mp3') {
        assert([128, 192, 256, 320].includes(kbps), 'Invalid MP3 bitrate.');
        job.stage = 'encoding';
        const child = execFile('ffmpeg', [
          '-nostdin', '-y', '-loglevel', 'error', '-i', workWav, '-codec:a', 'libmp3lame', '-b:a', kbps + 'k', final,
        ]);
        job.child = child;
        await new Promise((resolve, reject) => {
          child.on('error', reject);
          child.on('close', code => code === 0 ? resolve() : reject(new Error('Host MP3 encoding failed.')));
        });
      } else {
        await rename(workWav, final);
      }
      assert(!job.cancelled, 'The host render was cancelled.');
      const bytes = (await stat(final)).size;
      let peaks;
      if (!isPreview) {
        const scan = await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', final, '-f', 'f32le', 'pipe:1'], {
          encoding: 'buffer', maxBuffer: 32 * 1024 * 1024,
        }).catch(() => null);
        if (scan) peaks = peakData(scan.stdout, 128);
      }
      const path = '/output/' + id + '.' + format;
      files.set(path, {file: final, name, format, isPreview});
      return {path, name, bytes, revision: project.revision, peaks};
    } catch (error) {
      await rm(final, {force: true});
      throw error;
    } finally {
      jobs.delete(jobId);
      await rm(workWav, {force: true});
    }
  }

  async function handle(action, payload) {
    switch (action) {
      case 'load':
        return readFile(library, 'utf8').then(JSON.parse, error => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
      case 'save': {
        const staging = library + '.part';
        await writeFile(staging, JSON.stringify(payload.state));
        await rename(staging, library);
        return null;
      }
      case 'capabilities': return {mp3, background: false};
      case 'incoming': return null;
      case 'demo': return [station, underpass, door];
      case 'previewFile': {
        const {project, loop} = payload;
        const projectEnd = Math.max(...project.clips.map(clip => clip.start + clip.outFrame - clip.inFrame), 0);
        const end = loop && project.loop ? project.loop.end : projectEnd;
        const receipt = await render({project, scope: 'project', start: 0, end, format: 'wav', normalize: false,
          name: 'Preview', jobId: randomUUID()}, true);
        return {...receipt, end, loopStart: loop ? project.loop?.start ?? 0 : 0};
      }
      case 'render': return render(payload);
      case 'job': {
        const job = jobs.get(payload.jobId);
        return job ? {stage: job.stage, progress: job.progress} : null;
      }
      case 'cancel': {
        const job = jobs.get(payload.jobId);
        if (job) {
          job.cancelled = true;
          job.child?.kill();
        }
        return null;
      }
      case 'saveFile': {
        const file = files.get(payload.path);
        assert(file && !file.isPreview, 'This export is no longer available in the host session.');
        const destination = join(downloads, file.name);
        await copyFile(file.file, destination + '.part');
        await rename(destination + '.part', destination);
        return true;
      }
      case 'share': throw new Error('Open this project on iOS to use the system share sheet.');
      default: throw new Error('Host presentation does not support ' + action + '.');
    }
  }

  async function body(req, limit = 32 * 1024 * 1024) {
    const parts = [];
    let size = 0;
    for await (const packet of req) {
      size += packet.length;
      if (size > limit) throw new Error('The host fixture exceeds the upload limit.');
      parts.push(packet);
    }
    return Buffer.concat(parts);
  }

  function json(res, data, status = 200) {
    res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}).end(JSON.stringify(data));
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'POST' && url.pathname === '/api') {
        const {action, payload} = JSON.parse((await body(req)).toString('utf8'));
        json(res, await handle(action, payload));
      } else if (req.method === 'POST' && url.pathname === '/upload') {
        const id = randomUUID();
        const input = join(media, id + '.input');
        await writeFile(input, await body(req));
        json(res, await prepare(input, safeName(decodeURIComponent(req.headers['x-filename'] ?? 'Audio')), id));
      } else if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(html);
      } else if (req.method === 'GET' && url.pathname === '/host.js') {
        res.writeHead(200, {'Content-Type': 'text/javascript'}).end(script);
      } else if (req.method === 'GET' && url.pathname.startsWith('/media/')) {
        const info = asset(decodeURIComponent(basename(url.pathname)).replace(/\.wav$/, ''));
        res.writeHead(200, {'Content-Type': 'audio/wav'}).end(await readFile(info.wav));
      } else if (req.method === 'GET' && files.has(url.pathname)) {
        const info = files.get(url.pathname);
        res.writeHead(200, {'Content-Type': info.format === 'mp3' ? 'audio/mpeg' : 'audio/wav'}).end(await readFile(info.file));
      } else {
        res.writeHead(url.pathname === '/favicon.ico' ? 204 : 404).end();
      }
    } catch (error) {
      json(res, {error: error.message}, 400);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    base: 'http://127.0.0.1:' + server.address().port, folder, fixtures, downloads, library, mp3,
    close: async () => {
      await new Promise(resolve => server.close(resolve));
      if (temporary) await rm(folder, {recursive: true, force: true});
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const host = await start({directory: process.env.TAPECUT_HOST_DIR});
  console.log(host.base, host.folder);
  process.on('SIGINT', async () => { await host.close(); });
  process.on('SIGTERM', async () => { await host.close(); });
}
