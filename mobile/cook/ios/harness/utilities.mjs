import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from './server.mjs';

const output = fileURLToPath(new URL('../stills/utilities/', import.meta.url));
await mkdir(output, {recursive: true});
const host = await start();
const notes = [];
const errors = [];
let browser;
const b = (scope, name) => scope.getByRole('button', {name, exact: typeof name === 'string'});
const h = (scope, name) => scope.getByRole('heading', {name, exact: true});
const tab = (scope, name) => scope.getByRole('tab', {name, exact: true});
const projects = async () => JSON.parse(await readFile(host.library, 'utf8')).projects;
const saved = async (id, condition) => {
  for (let i = 0; i < 40; i++) {
    const item = (await projects()).find(p => p.id === id);
    if (condition(item)) return item;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Expected project persistence did not occur.');
};
const shot = async (page, key) => {
  await page.screenshot({path: join(output, key + '.png'), animations: 'disabled'});
  await writeFile(join(output, key + '.aria.txt'), await page.locator('body').ariaSnapshot() + '\n');
};
const modal = page => page.getByRole('dialog').last();
const exact = async (page, pattern, name, value) => {
  await b(modal(page), pattern).first().click();
  await modal(page).getByRole('textbox', {name, exact: true}).fill(value);
  await b(modal(page), 'Done').click();
};
const clickTab = async (page, name) => tab(page, name).click();
const setup = async (text = '', route) => {
  const page = await browser.newPage({viewport: {width: 390, height: 780}, deviceScaleFactor: 2, hasTouch: true, locale: 'en-US'});
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  if (route) await page.route('**/api', route);
  await page.goto(host.base + text);
  await h(page, 'Projects').waitFor();
  return page;
};
const openSettings = async page => {
  await b(page, 'Settings').click();
  await h(page, 'Settings').waitFor();
};
const backSettings = async page => {
  await b(modal(page), 'Settings').click();
  await h(page, 'Settings').waitFor();
};

try {
  browser = await chromium.launch({
    executablePath: process.env.TAPECUT_HOST_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  const page = await setup();
  const stage = async (label, test) => {
    try { await test(); notes.push('PASS — ' + label); }
    catch (error) {
      notes.push('FAIL — ' + label + ': ' + error.message);
      console.error(label, await page.locator('body').ariaSnapshot());
      throw error;
    }
  };
  await b(page, 'Try a demo').click();
  await h(page, 'Night bus').waitFor().catch(async error => {console.error(await page.locator('body').ariaSnapshot(), errors, await projects().catch(() => [])); throw error;});
  await page.getByText('Saved on device', {exact: true}).waitFor();
  const demo = (await projects()).find(p => p.name === 'Night bus');
  const calls = [];
  await page.route('**/api', async route => {
    calls.push(route.request().postDataJSON().action);
    await route.continue();
  });

  await stage('Inspect, numerically move, trim, fade, and adjust/reset gain on the real demo clip', async () => {
    await b(page, 'Edit').click();
    await shot(page, 'inspector');
    await b(modal(page), /^Position/).click();
    await shot(page, 'position');
    await exact(page, /^Timeline start, /, 'Timeline start', '00:04.000');
    const clip = await saved(demo.id, p => p.clips.some(c => c.start === 192000 && !demo.clips.some(d => d.id === c.id && d.start === c.start)))
      .then(p => p.clips.find(c => c.start === 192000 && !demo.clips.some(d => d.id === c.id && d.start === c.start)));
    await b(modal(page), 'Done').click();
    await b(modal(page), /^Trim/).click();
    await shot(page, 'trim');
    const out = clip.outFrame - 12000;
    const outTime = new Date(out * 1000 / 48000).toISOString().slice(14, 23);
    await exact(page, /^Source out, /, 'Source out', outTime);
    await saved(demo.id, p => p.clips.find(c => c.id === clip.id).outFrame === out);
    await b(modal(page), 'Done').click();
    await b(modal(page), /^Fades/).click();
    await exact(page, /^Fade in, /, 'Fade in', '00:00.250');
    await exact(page, /^Fade out, /, 'Fade out', '00:00.500');
    await saved(demo.id, p => p.clips.find(c => c.id === clip.id).fadeIn === 12000 && p.clips.find(c => c.id === clip.id).fadeOut === 24000);
    await shot(page, 'fades');
    await b(modal(page), 'Done').click();
    await b(modal(page), /^Volume/).click();
    await b(modal(page), 'Increase clip gain').click();
    await saved(demo.id, p => Math.abs(p.clips.find(c => c.id === clip.id).gain - 10 ** (0.5 / 20)) < 1e-8);
    const rail = modal(page).getByRole('slider', {name: 'Clip gain', exact: true})
      .locator('[aria-hidden="true"]').first();
    const railBox = await rail.boundingBox();
    assert.equal(Math.round(railBox?.height ?? 0), 170, 'Clip gain rail must not collapse');
    await shot(page, 'gain');
    await b(modal(page), 'Reset to unity').click();
    await saved(demo.id, p => p.clips.find(c => c.id === clip.id).gain === 1);
    await b(modal(page), 'Done').click();
    await b(modal(page), 'Done').click();
  });

  await stage('Select two clips, duplicate, undo, and render the exact 2–5 s loop to real WAV bytes', async () => {
    await b(page, 'More').click();
    await b(modal(page), 'Select multiple clips').click();
    const next = b(page, /, (Voice|Music|Texture), starts [\d:.]+, duration [\d:.]+,/);
    const all = await next.all();
    for (const item of all) {
      if (await item.getAttribute('aria-selected') !== 'true' && await item.getAttribute('aria-pressed') !== 'true') {
        await item.click();
        if (await page.getByText('2 clips selected', {exact: true}).isVisible()) break;
      }
    }
    await page.getByText('2 clips selected', {exact: true}).waitFor();
    await shot(page, 'multiselect');
    const count = (await projects()).find(p => p.id === demo.id).clips.length;
    await b(page, 'Duplicate').click();
    await saved(demo.id, p => p.clips.length === count + 2);
    await b(page, 'Undo').click();
    await saved(demo.id, p => p.clips.length === count);
    await b(page, 'Done').click();
    if (await b(page, 'Loop range').isVisible()) await b(page, 'Loop range').click();
    else {
      await b(page, 'More').click();
      await b(modal(page), 'Set loop range').click();
    }
    await exact(page, /^Loop start, /, 'Loop start', '00:02.000');
    await exact(page, /^Loop end, /, 'Loop end', '00:05.000');
    await shot(page, 'loop');
    await b(modal(page), 'Set range').click();
    await saved(demo.id, p => p.loop?.start === 96000 && p.loop.end === 240000);
    await b(page, 'Export').click();
    await b(modal(page), /^Scope, /).click();
    await b(modal(page), 'Loop range').click();
    const format = b(modal(page), /^Format, /);
    if (await format.isVisible()) await format.click();
    const wav = b(modal(page), 'WAV');
    if (await wav.isVisible()) await wav.click();
    await b(modal(page), 'Render audio').click();
    await h(modal(page), 'Export ready').waitFor();
    await b(modal(page), 'Save to Files').click();
    await modal(page).getByText('Saved', {exact:true}).waitFor();
    const audio = await readFile(join(host.downloads, 'Night bus.wav'));
    assert.equal(audio.toString('ascii',0,4), 'RIFF');
    assert.equal(audio.toString('ascii',8,12), 'WAVE');
    assert.equal(audio.readUInt16LE(22), 2);
    assert.equal(audio.readUInt32LE(24), 48000);
    assert.equal(audio.readUInt16LE(34), 16);
    assert.equal(audio.length - 44, 3 * 48000 * 2 * 2);
    assert(audio.subarray(44).some(byte => byte !== 0));
    await b(modal(page), 'Done').click();
  });

  await stage('Track options expose named colors and persist a keyboard-activated swatch', async () => {
    await b(page, 'More').click();
    await b(modal(page), 'Track options').click();
    const all = ['Violet', 'Teal', 'Pink', 'Blue', 'Green', 'Coral'];
    for (const name of all) {
      const target = await b(modal(page), name).boundingBox();
      assert(target && target.width >= 44 && target.height >= 44, 'Small swatch: ' + name);
    }
    const trackTitle = await modal(page).getByRole('heading').first().innerText();
    const track = (await projects()).find(p => p.id === demo.id).tracks.find(t => t.name === trackTitle);
    assert(track);
    const blue = b(modal(page), track.color.toUpperCase() === '#4DAEFF' ? 'Green' : 'Blue');
    await blue.focus();
    await blue.press('Enter');
    const color = track.color.toUpperCase() === '#4DAEFF' ? '#6BD879' : '#4DAEFF';
    await saved(demo.id, p => p.tracks.find(t => t.id === track.id).color === color);
    const selectionState = await blue.evaluate(element => ({pressed: element.getAttribute('aria-pressed'),
      selected: element.getAttribute('aria-selected')}));
    if (selectionState.pressed !== 'true') notes.push(
      'OBSERVATION — RN Web swatch uses ' + JSON.stringify(selectionState)
      + ' on role button; verify VoiceOver selected trait natively.');
    await shot(page, 'track-options');
    await b(modal(page), 'Dismiss').click();
  });

  await stage('Add audio, explicitly reject host Photos, import actual WAV, rename a source, show loss impact, remove then undo', async () => {
    await clickTab(page, 'Samples');
    if (await b(page, 'Samples').isVisible()) await b(page, 'Samples').click();
    await h(page, 'Samples').waitFor();
    await shot(page, 'library');
    await b(page, 'Add audio').click();
    await shot(page, 'add-audio');
    await b(modal(page), /^Videos/).click();
    await modal(page).getByText('The iOS Photos picker requires an iOS device.', {exact:true}).waitFor();
    const picker = page.waitForEvent('filechooser');
    await b(modal(page), /^Files/).click();
    await (await picker).setFiles(join(host.fixtures, 'Door.wav'));
    const sourced = await saved(demo.id, p => p.sources.length === demo.sources.length + 1);
    assert.equal(sourced.sources.at(-1).name, 'Door.wav');
    if (await b(page, 'Samples').isVisible()) await b(page, 'Samples').click();
    const used = demo.sources.find(source => demo.clips.some(clip => clip.sourceId === source.id));
    const expected = demo.clips.filter(clip => clip.sourceId === used.id).length;
    await b(page, 'Actions for ' + used.name).click();
    await shot(page, 'source-actions');
    await b(modal(page), 'Rename').click();
    await modal(page).getByRole('textbox', {name: 'Source name', exact:true}).fill('Platform fixture.wav');
    await b(modal(page), 'Save name').click();
    await saved(demo.id, p => p.sources.find(s => s.id === used.id).name === 'Platform fixture.wav');
    await b(page, 'Actions for Platform fixture.wav').click();
    await b(modal(page), 'Remove from project').click();
    await modal(page).getByText('This also removes ' + expected + (expected === 1 ? ' clip' : ' clips') + '. You can undo this edit.', {exact:true}).waitFor();
    await shot(page, 'source-impact');
    await b(modal(page), 'Remove source').click();
    await saved(demo.id, p => !p.sources.some(s => s.id === used.id) && !p.clips.some(c => c.sourceId === used.id));
    await clickTab(page, 'Arrange');
    await b(page, 'Undo').click();
    await saved(demo.id, p => p.sources.some(s => s.id === used.id) && p.clips.filter(c => c.sourceId === used.id).length === expected);
    await b(page, 'Projects').click();
  });

  await stage('Rename project and preview portable backup summary; host lacks bundle staging', async () => {
    await b(page, 'Actions for Night bus').click();
    await shot(page, 'project-actions');
    await b(modal(page), 'Rename').click();
    await shot(page, 'rename-project');
    await modal(page).getByRole('textbox', {name: 'Project name'}).fill('Utility test notes');
    await b(modal(page), 'Save name').click();
    await saved(demo.id, p => p.name === 'Utility test notes');
    await b(page, 'Actions for Utility test notes').click();
    await b(modal(page), 'Export project').click();
    await modal(page).getByText('Utility test notes.tapecut', {exact: true}).waitFor();
    await modal(page).getByText(/4 sources · /).waitFor();
    await shot(page, 'portable-backup');
    await b(modal(page), 'Create project file').click();
    await modal(page).getByText('Host presentation does not support exportBundle.', {exact:true}).waitFor();
    await b(modal(page), 'Cancel').click();
  });

  await stage('Settings, Help, Privacy, and diagnostics preview expose real controls with no send', async () => {
    await openSettings(page);
    assert(await modal(page).getByRole('switch', {name: 'Continue playback outside the app'}).isDisabled());
    await shot(page, 'settings');
    await b(modal(page), 'Help').click();
    await h(modal(page), 'Help').waitFor();
    await modal(page).getByText('Drag the handles, or use the Start and End controls to enter exact times.', {exact:true}).waitFor();
    await shot(page, 'help');
    await backSettings(page);
    await b(modal(page), 'Privacy').click();
    await h(modal(page), 'Privacy').waitFor();
    await modal(page).getByText('Your edits and media stay on this device.', {exact:true}).waitFor();
    await shot(page, 'privacy');
    await backSettings(page);
    const before = calls.length;
    await b(modal(page), 'Send diagnostics').click();
    await h(modal(page), 'Diagnostic report').waitFor();
    await b(modal(page), 'Share report').waitFor();
    const preview = await modal(page).innerText();
    assert(!preview.includes('Utility test notes') && !preview.includes('Platform fixture'));
    await shot(page, 'diagnostics');
    assert.deepEqual(calls.slice(before), []);
    await backSettings(page);
    await b(modal(page), 'Storage').click();
    await h(modal(page), 'Storage').waitFor();
    await modal(page).getByText('Host presentation does not support storage.', {exact:true}).waitFor();
    await b(modal(page), /^Originals/).click();
    await modal(page).getByText(/Copies of imported audio/).waitFor();
    assert(await b(modal(page), 'Clear preview cache').isDisabled());
    await shot(page, 'storage-unavailable');
    await backSettings(page);
    await b(modal(page), 'Projects').click();
  });

  await stage('Trash and restore project through persistence and fresh page reload', async () => {
    await b(page, 'Actions for Utility test notes').click();
    await b(modal(page), /^Move to trash/).click();
    await saved(demo.id, p => !!p.trashedAt);
    await page.reload();
    await openSettings(page);
    await b(modal(page), 'Trash').click();
    await h(modal(page), 'Trash').waitFor();
    await modal(page).getByText('7 days remaining', {exact:true}).waitFor();
    await shot(page, 'trash');
    await b(modal(page), 'Actions for Utility test notes').click();
    await b(modal(page), 'Delete permanently').waitFor();
    await shot(page, 'trash-targeted');
    await b(modal(page), 'Restore').click();
    await saved(demo.id, p => !p.trashedAt);
    await modal(page).getByText('Trash is empty.', {exact:true}).waitFor();
    await page.reload();
    await b(page, 'Continue editing Utility test notes').waitFor();
  });

  const large = await setup('?text=200');
  await openSettings(large);
  await b(modal(large), 'Send diagnostics').scrollIntoViewIfNeeded();
  await b(modal(large), 'Send diagnostics').waitFor();
  await h(modal(large), 'Settings').scrollIntoViewIfNeeded();
  await shot(large, 'settings-text-200');
  notes.push('PASS — 200% host font branch retains named reachable bottom Settings action.');
  assert.deepEqual(errors, []);
} finally {
  console.log(notes.join('\n'));
  await writeFile(join(output, 'checks.txt'), notes.join('\n') + '\n');
  await browser?.close();
  await host.close();
}
