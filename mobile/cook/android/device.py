"""Capture and exercise the actual app via adb using Android accessibility labels."""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
import xml.etree.ElementTree as ET

RUN = Path(__file__).resolve().parent
ROOT = RUN.parents[2]
SDK = Path(os.environ.get('ANDROID_HOME', Path.home() / 'Library/Android/sdk'))
ADB = shutil.which('adb') or str(SDK / 'platform-tools/adb')


def adb(*args):
    return subprocess.check_output([ADB, '-s', os.environ.get('ANDROID_SERIAL', 'emulator-5554'), *args])


def nodes():
    adb('shell', 'rm', '-f', '/data/local/tmp/tapecut-ui.xml')
    adb('shell', 'uiautomator', 'dump', '/data/local/tmp/tapecut-ui.xml')
    return [node.attrib for node in ET.fromstring(adb('exec-out', 'cat', '/data/local/tmp/tapecut-ui.xml')).iter('node')]


def title(node):
    return node.get('content-desc') or node.get('text') or node.get('resource-id')


def point(label, occurrence):
    items = [n for n in nodes() if label in (n.get('text'), n.get('content-desc'), n.get('resource-id'))]
    items.sort(key=lambda n: n.get('clickable') != 'true')
    if len(items) <= occurrence:
        raise SystemExit(f'Cannot find {label!r} (index {occurrence})')
    n = items[occurrence]
    if n['enabled'] != 'true':
        raise SystemExit(f'{label!r} is disabled')
    left, top, right, bottom = map(int, re.findall(r'-?\d+', n['bounds']))
    if bottom <= top or right <= left:
        raise SystemExit(f'{label!r} is outside the visible scroll area')
    return str((left + right) // 2), str((top + bottom) // 2)


def tap(label, occurrence):
    adb('shell', 'input', 'tap', *point(label, occurrence))



def shot(round_name, name, board, cols, col):
    from PIL import Image
    out = RUN / 'stills' / round_name
    out.mkdir(exist_ok=True, parents=True)
    still = out / (name + '.png')
    still.write_bytes(adb('exec-out', 'screencap', '-p'))
    print(still)
    if board:
        source, = (ROOT / 'docs/native-design/cook/refs').glob(board.upper() + '-*.png')
        compare = RUN / 'compare' / round_name
        compare.mkdir(exist_ok=True, parents=True)
        with Image.open(source) as ref, tempfile.TemporaryDirectory() as scratch:
            w, h = ref.size
            crop = ref.crop((round(w * (col-1)/cols), 0, round(w * col/cols), h))
            panel = Path(scratch) / 'reference.png'
            crop.save(panel)
            script = Path(os.environ.get('COOK_SKILL', Path.home() / '.agents/skills/cook')) / 'scripts/side-by-side.mjs'
            subprocess.run(['node', str(script), '--out', str(compare / (name + '.jpg')), '--height', '880',
                            '--aspect', f'{crop.width}:{crop.height}', str(panel), str(still)], check=True)


def motion(round_name, name, label, seconds):
    location = point(label, 0)
    out = RUN / 'stills' / round_name
    out.mkdir(exist_ok=True, parents=True)
    destination = out / f'{name}.mp4'
    remote = f'/sdcard/Movies/tapecut-cook-{uuid.uuid4().hex}.mp4'
    serial = os.environ.get('ANDROID_SERIAL', 'emulator-5554')
    try:
        recording = subprocess.Popen([ADB, '-s', serial, 'shell', 'screenrecord',
                                      '--bit-rate', '3000000', '--time-limit', str(seconds), remote])
        time.sleep(0.6)
        adb('shell', 'input', 'tap', *location)
        recording.wait(timeout=seconds + 12)
        if recording.returncode:
            raise SystemExit('Android screen recording failed')
        adb('pull', remote, str(destination))
    finally:
        adb('shell', 'rm', remote)
    motion_strip(destination)
    print(destination)


def motion_strip(destination):
    from PIL import Image, ImageDraw
    timestamps = subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'frame=best_effort_timestamp_time', '-of', 'csv=p=0', str(destination)
    ], text=True)
    times = [float(line.split(',')[0]) for line in timestamps.splitlines() if line.strip()]
    if not times:
        raise ValueError('Android returned no video frames')
    # The encoder can end its timeline early when the screen becomes static.
    # Include the final encoded state even when it falls between whole seconds.
    indices = {min(range(len(times)), key=lambda i: abs(times[i] - second))
               for second in range(int(times[-1]) + 1)}
    indices = sorted(indices | {len(times) - 1})
    selects = '+'.join(f'eq(n,{i})' for i in indices)
    with tempfile.TemporaryDirectory() as scratch:
        directory = Path(scratch)
        subprocess.run(['ffmpeg', '-v', 'error', '-i', str(destination), '-vf',
                        f"select='{selects}',scale=-2:360", '-fps_mode', 'vfr',
                        str(directory / '%02d.png')], check=True)
        frames = sorted(directory.glob('*.png'))
        if len(frames) != len(indices):
            raise ValueError('Frame count changed during motion-strip extraction')
        with Image.open(frames[0]) as im:
            w, h = im.size
        strip = Image.new('RGB', (w * len(frames), h + 23), (18, 16, 21))
        draw = ImageDraw.Draw(strip)
        for i, frame in enumerate(frames):
            with Image.open(frame) as im:
                strip.paste(im, (w * i, 0))
            draw.text((w * i + 4, h + 3), f'{times[indices[i]]:.2f} s', fill=(229, 225, 231))
        strip.save(destination.with_name(destination.stem + '-motion.jpg'), quality=90)


def gallery(round_name):
    from PIL import Image, ImageDraw, ImageFont
    names = ['projects', 'arrange', 'sampler', 'mix', 'export']
    folder = RUN / 'stills' / round_name
    width, gap, top = 300, 16, 49
    with Image.open(folder / 'projects.png') as first:
        size = first.size
    height = round(width * size[1] / size[0])
    canvas = Image.new('RGB', ((width + gap) * len(names) + gap, height + top + gap), '#100e12')
    draw = ImageDraw.Draw(canvas)
    try:
        font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 19)
    except OSError:
        font = ImageFont.load_default()
    for i, name in enumerate(names):
        x = gap + i * (width + gap)
        draw.text((x, 15), name.title(), font=font, fill='#fff6e5')
        with Image.open(folder / f'{name}.png') as screen:
            if screen.size != size:
                raise ValueError(f'{name} has a different capture size')
            canvas.paste(screen.convert('RGB').resize((width, height), Image.Resampling.LANCZOS), (x, top))
    dest = RUN / 'compare' / round_name / 'overview.jpg'
    dest.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(dest, quality=92)
    print(dest)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    actions = cli.add_subparsers(dest='action', required=True)
    actions.add_parser('tree')
    overview = actions.add_parser('gallery')
    overview.add_argument('round')
    select = actions.add_parser('tap')
    select.add_argument('label')
    select.add_argument('--index', type=int, default=0)
    capture = actions.add_parser('shot')
    capture.add_argument('round')
    capture.add_argument('name')
    capture.add_argument('--board')
    capture.add_argument('--columns', type=int, default=1)
    capture.add_argument('--column', type=int, default=1)
    record = actions.add_parser('motion')
    record.add_argument('round')
    record.add_argument('name')
    record.add_argument('label', help='Accessible name of the control to activate in the recording')
    record.add_argument('--seconds', type=int, choices=range(3, 11), default=5)
    options = cli.parse_args()
    if options.action == 'tree':
        for item in nodes():
            if title(item):
                print(item['bounds'], item['class'].split('.')[-1], title(item),
                      '' if item['enabled']=='true' else '(disabled)')
    elif options.action == 'tap':
        tap(options.label, options.index)
    elif options.action == 'gallery':
        gallery(options.round)
    elif options.action == 'motion':
        motion(options.round, options.name, options.label, options.seconds)
    else:
        shot(options.round, options.name, options.board, options.columns, options.column)
