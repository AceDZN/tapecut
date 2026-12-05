"""Capture five real device screens from a pre-existing, task-owned Night bus demo."""
import argparse
import re
import subprocess
import time
import xml.etree.ElementTree as ET

import device


def controls():
    return {device.title(node) for node in device.nodes()}


def wait_for(name):
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline:
        try:
            if name in controls():
                return
        except (subprocess.CalledProcessError, ET.ParseError):
            pass
        time.sleep(0.2)
    raise RuntimeError(f'Android did not show {name!r}')


def press(name):
    device.tap(name, 0)


def capture(folder, name, reference, columns, column, visible):
    wait_for(visible)
    device.shot(folder, name, reference, columns, column)


def set_edge(edge, requested):
    current = next(label for label in controls() if label and label.startswith(edge + ', 00:'))
    if current == f'{edge}, {requested}':
        return
    press(current)
    field = next(node for node in device.nodes() if node['class'].endswith('EditText'))
    left, top, right, bottom = map(int, re.findall(r'-?\d+', field['bounds']))
    device.adb('shell', 'input', 'tap', str((left + right) // 2), str((top + bottom) // 2))
    device.adb('shell', 'input', 'keycombination', '113', '29')
    device.adb('shell', 'input', 'text', requested)
    device.adb('shell', 'input', 'keyevent', '4')
    press('Done')
    wait_for(f'{edge}, {requested}')


def launch():
    device.adb('shell', 'am', 'start', '-W', '-n', 'com.tapecut/.MainActivity')
    wait_for('Continue editing Night bus')


def main(folder):
    launch()
    capture(folder, 'projects', 'R02', 2, 2, 'Continue editing Night bus')
    press('Continue editing Night bus')
    screen = controls()
    if 'Sampler options' in screen:
        press('Sampler')
    elif 'Export ready' in screen:
        press('Done')
    elif 'Render audio' in screen:
        press('Cancel')
    press('Arrange')
    capture(folder, 'arrange', 'R09', 2, 1, 'Saved on device')
    press('Mix')
    wait_for('Mute Voice')
    # Restore the original mute setting while creating a fresh render revision.
    press('Mute Voice')
    press('Mute Voice')
    capture(folder, 'mix', 'R20', 3, 1, 'Saved on device')
    press('Export')
    if 'Export ready' in controls():
        press('New export')
    wait_for('Render audio')
    press('MP3')
    press('Render audio')
    capture(folder, 'export', 'R20', 3, 2, 'Export ready')
    press('Done')
    press('Samples')
    if 'Sampler options' not in controls():
        press('Open sampler for Station.wav')
    wait_for('Sampler options')
    set_edge('Start', '00:03.000')
    set_edge('End', '00:06.000')
    time.sleep(1.2)
    device.adb('shell', 'am', 'force-stop', 'com.tapecut')
    launch()
    press('Continue editing Night bus')
    wait_for('Start, 00:03.000')
    capture(folder, 'sampler', 'R15', 2, 1, 'End, 00:06.000')
    device.motion(folder, 'preview', 'Preview', 7)
    wait_for('Preview')
    device.gallery(folder)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('round')
    main(parser.parse_args().round)
