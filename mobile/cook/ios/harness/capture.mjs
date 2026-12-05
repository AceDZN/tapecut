import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {chromium} from 'playwright-core';
import {start} from './server.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const round = process.argv[2] ?? 'r01';
assert(/^r[0-9]{2}$/.test(round), 'Use a numbered round such as r01.');
const captures = join(here, '../stills', round);
const run = promisify(execFile);
await mkdir(captures, {recursive: true});
const host = await start();
const notes = [];
let browser;

const button = (page, name) => page.getByRole('button', {name, exact: typeof name === 'string'});
const tab = (page, name) => page.getByRole('tab', {name, exact: true});
const heading = (page, name) => page.getByRole('heading', {name, exact: true});
const stored = async () => JSON.parse(await readFile(host.library, 'utf8'));

async function waitUntil(check, description) {
  for (let trial = 0; trial < 40; trial++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(description);
}

async function shot(page, name) {
  await page.screenshot({path: join(captures, name + '.png'), animations: 'disabled'});
  await page.locator('[data-host-announcement]').waitFor({state: 'detached'});
  await writeFile(join(captures, name + '.aria.txt'), (await page.locator('body').ariaSnapshot()) + '\n');
}

async function setExact(page, label, value) {
  await button(page, new RegExp('^' + label + ', ')).click();
  await page.getByLabel('Time in minutes and seconds').fill(value).catch(async error => {
    console.log(await page.locator('body').ariaSnapshot());
    throw error;
  });
  await button(page, 'Done').click();
}

async function openSampler(page) {
  const options = button(page, 'Sampler options');
  const open = button(page, 'Open sampler').first();
  await options.or(open).first().waitFor();
  if (await open.isVisible()) await open.click();
  await options.waitFor();
}

async function openArrange(page) {
  const samplerBack = button(page, 'Samples');
  const arrange = tab(page, 'Arrange');
  await samplerBack.or(arrange).first().waitFor();
  if (await samplerBack.isVisible()) await samplerBack.click();
  await arrange.click();
}

async function importNewProject(page, fileName) {
  await button(page, 'New project').click();
  const incoming = page.waitForEvent('filechooser');
  await button(page, /^Files(?:$|,)/).click();
  await (await incoming).setFiles(join(host.fixtures, fileName));
  await openSampler(page);
}

async function renameProject(page, name) {
  await button(page, 'Rename').click();
  await page.getByLabel('Project name').fill(name);
  await button(page, 'Save name').click();
  await page.getByRole('dialog').waitFor({state: 'hidden'});
}

async function waitForRange(id) {
  await waitUntil(async () => {
    const range = (await stored()).views[id]?.range;
    return range?.start === 144000 && range?.end === 288000;
  }, 'Expected persisted source range of [144000, 288000).');
}

async function assertReadyFile(page, name) {
  await heading(page, 'Export ready').waitFor();
  await button(page, 'Save to Files').click();
  await page.getByRole('dialog').getByText('Saved', {exact: true}).waitFor();
  assert((await readdir(host.downloads)).includes(name));
}

try {
  browser = await chromium.launch({
    executablePath: process.env.TAPECUT_HOST_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  notes.push('Chrome ' + browser.version() + ', iOS style branch in React Native Web');
  const phone = await browser.newContext({viewport: {width: 390, height: 780}, deviceScaleFactor: 2, hasTouch: true, locale: 'en-US'});
  const page = await phone.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.goto(host.base);
  await heading(page, 'Projects').waitFor();
  const importProject = button(page, 'Import project');
  const importTarget = await importProject.boundingBox();
  assert(importTarget?.width >= 48 && importTarget?.height >= 48);
  await importProject.click();
  await page.getByRole('dialog').getByText('Import project', {exact: true}).waitFor();
  await button(page, 'Cancel').click();
  await shot(page, 'projects-empty');
  await button(page, 'Try a demo').click();
  await heading(page, 'Night bus').waitFor();
  await page.getByText('Saved on device', {exact: true}).waitFor();
  const demo = (await stored()).projects.find(p => p.name === 'Night bus');
  assert.equal(demo.sources.length, 3);
  assert(demo.sources.every(s => s.peaks.length > 500 && s.peaks.some(v => v > 0.1)));
  await button(page, 'Playhead, 00:06.000').waitFor();
  await shot(page, 'arrange');
  await button(page, 'Play').click();
  await button(page, 'Pause').waitFor().catch(async error => {
    console.log(await page.locator('body').ariaSnapshot());
    throw error;
  });
  await page.waitForFunction(() => window.hostAudioTransport().peak > 0.03);
  await button(page, 'Pause').click();
  await button(page, 'Play').waitFor();
  notes.push('Demo from real prepared PCM opens Arrange with three audio tracks; native C++ mix loads and plays through browser AudioContext.');

  await tab(page, 'Mix').click();
  await button(page, 'Mute Music').waitFor();
  await shot(page, 'mix');
  await button(page, 'Mute Music').click();
  await waitUntil(async () => (await stored()).projects.find(p => p.id === demo.id).tracks[1].mute, 'Track mute did not persist.');
  await button(page, 'Undo').click();
  await waitUntil(async () => !(await stored()).projects.find(p => p.id === demo.id).tracks[1].mute, 'Track mute undo did not persist.');
  notes.push('Mix controls expose names; Music mute persisted and Undo reversed it.');

  await button(page, 'Export').click();
  await heading(page, 'Export audio').waitFor();
  await shot(page, 'export-settings');
  await button(page, 'Render audio').click();
  await heading(page, 'Export ready').waitFor();
  await shot(page, 'export-ready');
  await button(page, 'Share').click();
  await page.getByText('Open this project on iOS to use the system share sheet.', {exact:true}).waitFor();
  const demoOutput = 'Night bus.' + (host.mp3 ? 'mp3' : 'wav');
  await assertReadyFile(page, demoOutput);
  const probe = await run('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_streams', '-of', 'json', join(host.downloads, demoOutput)]);
  const demoStream = JSON.parse(probe.stdout).streams[0];
  assert.equal(demoStream.sample_rate, '48000');
  assert.equal(demoStream.channels, 2);
  assert(Math.abs(Number(demoStream.duration) - 12) < 0.1);
  notes.push('Whole project rendered through shared C++ renderer, then ffmpeg ' + demoStream.codec_name + ' encoding as applicable: ' +
    demoStream.sample_rate + ' Hz, ' + demoStream.channels + ' ch, ' + demoStream.duration +
    ' s. Save copied real bytes to the temporary host Downloads folder. iOS Share returns explicit device-only notice while retaining the output.');

  await button(page, 'Done').click();
  await tab(page, 'Samples').click();
  await openSampler(page);
  await setExact(page, 'Start', '00:03.000');
  await setExact(page, 'End', '00:06.000');
  await waitForRange(demo.id);
  for (const label of ['0s', '3s', '6s', '9s', '12s']) await page.getByText(label, {exact: true}).waitFor();
  assert(!(await page.getByText('2s', {exact: true}).count()));
  await shot(page, 'sampler');
  await button(page, 'Preview').click();
  await button(page, 'Pause preview').waitFor();
  await page.waitForFunction(() => {
    const state = window.hostAudioTransport();
    return state.playing && state.peak > 0.03 && state.frame >= 144000 && state.frame < 288000;
  });
  await button(page, 'Pause preview').click();
  await button(page, 'Preview').waitFor();
  notes.push('Start and End edit through individually named numeric controls to [144000, 288000); host plays real WAV over that interval.');

  const tablet = await browser.newPage({viewport: {width: 1024, height: 768}, deviceScaleFactor: 1, hasTouch: true, locale: 'en-US'});
  await tablet.goto(host.base);
  await button(tablet, 'Continue editing Night bus').click();
  await tab(tablet, 'Arrange').click();
  await button(tablet, 'Add to arrangement').waitFor();
  await shot(tablet, 'tablet');

  const landscape = await browser.newPage({viewport: {width: 780, height: 390}, deviceScaleFactor: 1, hasTouch: true, locale: 'en-US'});
  await landscape.goto(host.base);
  await button(landscape, 'Continue editing Night bus').click();
  await tab(landscape, 'Arrange').click();
  await setExact(landscape, 'Playhead', '00:06.000');
  await button(landscape, 'Play').waitFor();
  await button(landscape, 'Split').waitFor();
  const transport = await button(landscape, 'Play').boundingBox();
  const tools = await button(landscape, 'Split').boundingBox();
  assert(transport && tools && transport.y + transport.height <= 390 && tools.y + tools.height <= 390);
  await shot(landscape, 'landscape');
  await landscape.close();

  const large = await browser.newPage({viewport: {width: 390, height: 780}, deviceScaleFactor: 2, hasTouch: true, locale: 'en-US'});
  await large.goto(host.base + '?text=200');
  await button(large, 'Continue editing Night bus').click();
  const largeTab = tab(large, 'Samples');
  if (await largeTab.isVisible()) await largeTab.click();
  const largeSampler = button(large, 'Open sampler').first();
  if (await largeSampler.isVisible()) await largeSampler.click();
  await button(large, 'Selection start, 00:03.000').waitFor();
  await shot(large, 'sampler-text-200');
  await button(large, 'End').click();
  await button(large, 'Selection end, 00:06.000').waitFor();
  await button(large, 'Add to arrangement').scrollIntoViewIfNeeded();
  assert(await button(large, 'Add to arrangement').isVisible());
  notes.push('Tablet viewport and simulated 200% font scale use the production layout branches. Large text exposes both bounds and a reachable placement action.');

  await tablet.close();
  await large.close();
  await page.reload();
  await button(page, 'Continue editing Night bus').waitFor();
  await importNewProject(page, 'Station.wav');
  await openArrange(page);
  await button(page, /, project menu$/).click();
  await renameProject(page, 'First cut');
  await heading(page, 'First cut').waitFor();
  await setExact(page, 'Playhead', '00:06.000');
  await tab(page, 'Samples').click();
  await openSampler(page);
  await setExact(page, 'Start', '00:03.000');
  await setExact(page, 'End', '00:06.000');
  const current = (await stored()).projects.find(p => p.id !== demo.id);
  await waitForRange(current.id);
  assert.equal(current.sources[0].name, 'Station.wav');
  assert.equal(current.sources[0].frames, 576000);
  await button(page, 'Add to arrangement').click();
  await page.getByLabel('Sample name').fill('Call');
  await shot(page, 'placement');
  await button(page, 'Add clip').click();
  await tab(page, 'Arrange').waitFor();
  await waitUntil(async () => (await stored()).projects.find(p => p.id === current.id).clips.length === 1, 'Placement did not save.');
  const placed = (await stored()).projects.find(p => p.id === current.id).clips[0];
  assert.deepEqual([placed.start, placed.inFrame, placed.outFrame], [288000, 144000, 288000]);
  assert(await button(page, 'Split').isDisabled());
  const overview = await heading(page, 'Overview').boundingBox();
  const split = await button(page, 'Split').boundingBox();
  assert(overview && split && split.y - (overview.y + overview.height) <= 100);
  await shot(page, 'placement-result');
  await button(page, 'Undo').click();
  await waitUntil(async () => !(await stored()).projects.find(p => p.id === current.id).clips.length, 'Placement undo did not persist.');
  await button(page, 'Redo').click();
  await waitUntil(async () => (await stored()).projects.find(p => p.id === current.id).clips.length === 1, 'Placement redo did not persist.');
  await button(page, 'More').click();
  await button(page, 'Move clip').click();
  await button(page, /^New position, /).click();
  await page.getByRole('textbox', {name: 'New position'}).fill('00:09.000');
  await button(page, 'Done').click();
  await shot(page, 'move');
  await button(page, 'Move clip').click();
  await waitUntil(async () => (await stored()).projects.find(p => p.id === current.id).clips[0].start === 432000, 'Numeric move did not persist.');
  const moved = (await stored()).projects.find(p => p.id === current.id).clips[0];
  assert.deepEqual([moved.inFrame, moved.outFrame], [144000, 288000]);
  await page.close();
  const reopened = await phone.newPage();
  reopened.setDefaultTimeout(6000);
  await reopened.goto(host.base);
  await button(reopened, 'Continue editing ' + current.name).click();
  await button(reopened, /^Call, Voice, starts 00:09\.000, duration 00:03\.000, Station\.wav$/).waitFor();
  notes.push('Host file chooser uploaded generated Station WAV bytes; exact 3–6 s range placed at 6 s on Voice with Split disabled at entry. Undo removed and redo restored one clip. Numeric Move shifted to 9 s while preserving source bounds. Fresh browser page reloaded the project from the saved JSON file.');

  await tab(reopened, 'Samples').click();
  await openSampler(reopened);
  await button(reopened, 'Sampler options').click();
  await button(reopened, 'Export selection').click();
  await button(reopened, 'Render audio').click();
  const selectionName = 'Station cut.wav';
  await assertReadyFile(reopened, selectionName);
  const file = await readFile(join(host.downloads, selectionName));
  const wave = await run('python3', ['-c', 'import sys,wave,json;f=wave.open(sys.argv[1]);print(json.dumps([f.getframerate(),f.getnchannels(),f.getsampwidth(),f.getnframes(),len(f.readframes(f.getnframes()))]))', join(host.downloads, selectionName)]);
  assert.deepEqual(JSON.parse(wave.stdout), [48000, 2, 2, 144000, 576000]);
  notes.push('Direct selection WAV rendered through shared C++ renderer and saved: 48 kHz stereo PCM16, 144,000 frames, 576,000 PCM bytes, ' + file.length + ' container bytes.');

  await button(reopened, 'Done').click();
  await reopened.getByRole('dialog').waitFor({state: 'hidden'});
  await openArrange(reopened);
  await button(reopened, /, project menu$/).click();
  await renameProject(reopened, 'Morning notes');
  await button(reopened, 'Projects').click();

  await importNewProject(reopened, 'Door.wav');
  await setExact(reopened, 'Start', '00:00.000');
  await setExact(reopened, 'End', '00:03.000');
  await button(reopened, 'Add to arrangement').click();
  await button(reopened, 'Add clip').click();
  await tab(reopened, 'Arrange').waitFor();
  await button(reopened, /, project menu$/).click();
  await renameProject(reopened, 'Room tone');
  await waitUntil(async () => {
    const room = (await stored()).projects.find(project => project.name === 'Room tone');
    const clip = room?.clips[0];
    return room?.sources[0]?.name === 'Door.wav' && clip?.start === 0 && clip?.inFrame === 0 && clip?.outFrame === 144000;
  }, 'Room tone did not save its three-second clip.');
  await button(reopened, 'Projects').click();
  await button(reopened, 'Actions for Night bus').click();
  await renameProject(reopened, 'Night bus');
  await button(reopened, 'Continue editing Night bus').click();
  await openArrange(reopened);
  await setExact(reopened, 'Playhead', '00:06.000');
  await waitUntil(async () => (await stored()).views[demo.id]?.playhead === 288000, 'Demo playhead did not persist.');
  await button(reopened, 'Projects').click();
  await heading(reopened, 'Recent projects').waitFor();
  await button(reopened, 'Actions for Morning notes').waitFor();
  await button(reopened, 'Actions for Room tone').waitFor();
  await shot(reopened, 'projects-populated');
  notes.push('Projects shows the saved Night bus waveform/6-second playhead and two recent items backed by real project revisions. Compact Sampler labels 0/3/6/9/12, and the landscape viewport keeps transport and editing controls on-screen.');
  assert.deepEqual(errors, []);
} catch (error) {
  notes.push('Stopped: ' + error.message);
  throw error;
} finally {
  console.log(notes.join('\n'));
  await writeFile(join(captures, 'checks.txt'), notes.join('\n') + '\n');
  await browser?.close();
  await host.close();
}
