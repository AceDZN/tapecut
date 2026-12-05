"""Build redistributable media and a v1 project; only the standard library is needed."""
import argparse
import array
import copy
import hashlib
import json
import math
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import uuid
import wave
import zipfile

RATE = 48_000
PROJECT_ID = '2ce48cba-8ab8-4b8f-b8ca-e7e098081623'
SOURCE_ID = '44eeace0-456e-4797-a83b-4ca5f57ad91e'
TRACK_ID = 'f0e04012-6c02-468f-a118-2b06941ccccc'
CLIP_ID = 'ad17c41a-7c59-4643-a118-64136e3acccc'


def write_wav(path, rate, channels, seconds, transpose=0):
    # Integer-period tones with asymmetric channels, silence and abrupt landmarks.
    times = int(rate * seconds)
    with wave.open(str(path), 'wb') as out:
        out.setparams((channels, 2, rate, times, 'NONE', 'not compressed'))
        for block in range(0, times, 4096):
            pcm = array.array('h')
            for i in range(block, min(times, block + 4096)):
                t = i / rate
                gain = (0.1 + 0.8 * math.sin(math.pi * t / 1.5) ** 4) if i % rate > rate // 12 else 0
                for ch in range(channels):
                    tone = (192 + transpose + (int(t) % 6) * 48) * (1 + ch / 2)
                    sample = int(17000 * gain * math.sin(2 * math.pi * tone * t))
                    pcm.append(24000 - ch * 6000 if i % rate == rate // 8 else sample)
            if sys.byteorder != 'little':
                pcm.byteswap()
            out.writeframesraw(pcm.tobytes())


def write_bundle(path, manifest, media):
    with zipfile.ZipFile(path, 'w') as bundle:
        for name, data in [('manifest.json', json.dumps(manifest).encode()), *media.items()]:
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, data)


def build(folder, include_video, include_mix=False, include_standard=False):
    folder.mkdir(parents=True, exist_ok=True)
    media = folder / 'Station.wav'
    write_wav(media, RATE, 2, 12)
    write_wav(folder / 'Door.wav', 44_100, 1, 3)
    payload = media.read_bytes()
    asset_path = f'media/{SOURCE_ID}.wav'
    project = dict(id=PROJECT_ID, name='First cut', revision=1, sampleRate=RATE, masterGain=1,
                   loop=dict(startFrames=288000, endFrames=432000),
                   sources=[dict(id=SOURCE_ID, name='Station.wav', assetId=SOURCE_ID, channels=2,
                                 durationFrames=576000, streamIndex=0, originalSampleRate=RATE, codec='pcm_s16le')],
                   tracks=[dict(id=TRACK_ID, name='Voice', color='violet', muted=False, solo=False, gain=1)],
                   clips=[dict(id=CLIP_ID, name='Call', trackId=TRACK_ID, sourceId=SOURCE_ID, gain=1,
                               startFrames=288000, offsetFrames=144000, durationFrames=144000,
                               fadeInFrames=0, fadeOutFrames=0)])
    manifest = dict(format='tapecut-project', formatVersion=1, rendererVersion=1, project=project,
                    assets=[dict(id=SOURCE_ID, path=asset_path, bytes=len(payload),
                                 sha256=hashlib.sha256(payload).hexdigest(), mimeType='audio/wav')])
    write_bundle(folder / 'First cut.tapecut', manifest, {asset_path: payload})
    if include_mix:
        mix = copy.deepcopy(manifest)
        p = mix['project']
        p.update(id=str(uuid.uuid5(uuid.UUID(PROJECT_ID), 'mix')), name='Export study', loop=None)
        tracks, clips = [], []
        for row in range(8):
            track = dict(p['tracks'][0], id=str(uuid.uuid5(uuid.UUID(TRACK_ID), str(row))),
                         name=f'Voice {row + 1}', gain=0.2 + row / 60)
            tracks.append(track)
            for repeat in range(5):
                for layer in range(3):
                    clip_id = str(uuid.uuid5(uuid.UUID(CLIP_ID), f'{row}/{repeat}/{layer}'))
                    clips.append(dict(p['clips'][0], id=clip_id, trackId=track['id'],
                                      name=f'Layer {layer + 1}', startFrames=repeat * 12 * RATE,
                                      offsetFrames=0, durationFrames=12 * RATE, gain=(layer + 1) / 4,
                                      fadeInFrames=480, fadeOutFrames=240))
        p.update(tracks=tracks, clips=clips)
        write_bundle(folder / 'Export study.tapecut', mix, {asset_path: payload})
    if include_standard:
        write_wav(folder / 'Signal.wav', RATE, 2, 12, transpose=72)
        second = (folder / 'Signal.wav').read_bytes()
        study = copy.deepcopy(manifest)
        p = study['project']
        p.update(id=str(uuid.uuid5(uuid.UUID(PROJECT_ID), 'standard')), name='Standard study',
                 loop=dict(startFrames=0, endFrames=60 * RATE))
        second_id = str(uuid.uuid5(uuid.UUID(SOURCE_ID), 'signal'))
        second_path = f'media/{second_id}.wav'
        p['sources'].append(dict(p['sources'][0], id=second_id, assetId=second_id, name='Signal.wav'))
        study['assets'].append(dict(study['assets'][0], id=second_id, path=second_path,
                                    bytes=len(second), sha256=hashlib.sha256(second).hexdigest()))
        tracks, clips = [], []
        for row, color in enumerate(['violet', 'teal', 'pink', 'blue']):
            track = dict(p['tracks'][0], id=str(uuid.uuid5(uuid.UUID(TRACK_ID), f'standard/{row}')),
                         name=f'Track {row + 1}', color=color, gain=0.25)
            tracks.append(track)
            for segment in range(10):
                clip_id = str(uuid.uuid5(uuid.UUID(CLIP_ID), f'standard/{row}/{segment}'))
                clips.append(dict(p['clips'][0], id=clip_id, trackId=track['id'], name=f'Phrase {segment + 1}',
                                  sourceId=p['sources'][(row + segment) % 2]['id'],
                                  startFrames=segment * 6 * RATE, offsetFrames=(segment % 3) * 2 * RATE,
                                  durationFrames=6 * RATE, fadeInFrames=960, fadeOutFrames=1440))
        p.update(tracks=tracks, clips=clips)
        write_bundle(folder / 'Standard study.tapecut', study, {asset_path: payload, second_path: second})
    if include_video:
        ffmpeg = shutil.which('ffmpeg')
        if not ffmpeg:
            raise SystemExit('--video requires ffmpeg')
        subprocess.run([ffmpeg, '-y', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'color=c=black:s=128x128:r=12:d=12', '-i', str(media),
                        '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest', str(folder / 'Station.mp4')], check=True)


def write_mp3_impulses(folder):
    pcm = bytearray(44_100 * 3 * 2)
    for frame in (4410, 66_150, 131_859):
        struct.pack_into('<h', pcm, frame * 2, 28_000)
    path = folder / 'Impulse.wav'
    with wave.open(str(path), 'wb') as out:
        out.setparams((1, 2, 44100, 0, 'NONE', 'not compressed'))
        out.writeframes(pcm)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', str(path), '-c:a', 'libmp3lame',
                    '-q:a', '3', str(folder / 'Impulse.mp3')], check=True)


def write_stress(folder):
    """A one-hour original, 32 simultaneous source offsets, and ten minutes of arrangement."""
    original = folder / 'Long signal.wav'
    period = struct.pack('<128h', *((i - 64) * 128 for i in range(128)))
    second = period * (RATE // 128)
    with wave.open(str(original), 'wb') as output:
        output.setparams((1, 2, RATE, 3600 * RATE, 'NONE', 'not compressed'))
        for _ in range(3600):
            output.writeframesraw(second)
    digest = hashlib.sha256()
    with original.open('rb') as audio:
        for chunk in iter(lambda: audio.read(1024 * 1024), b''):
            digest.update(chunk)
    def identity(namespace, key):
        return str(uuid.uuid5(uuid.UUID(namespace), 'stress/' + str(key)))
    source_id = identity(SOURCE_ID, 'long')
    source = dict(id=source_id, assetId=source_id, name=original.name, channels=1,
                  durationFrames=3600 * RATE, streamIndex=0, originalSampleRate=RATE, codec='pcm_s16le')
    path = f'media/{source_id}.wav'
    asset = dict(id=source_id, path=path, bytes=original.stat().st_size,
                 sha256=digest.hexdigest(), mimeType='audio/wav')
    tracks, clips = [], []
    for row in range(8):
        track = dict(id=identity(TRACK_ID, row), name=f'Track {row + 1}', color='violet',
                     gain=0.025, muted=False, solo=False)
        tracks.append(track)
        for segment in range(4):
            for layer in range(4):
                voice = row * 4 + layer
                offset = 3450 if voice == 31 else voice * 100 + segment * 10
                clips.append(dict(id=identity(CLIP_ID, f'{segment}/{voice}'), name=f'Voice {voice + 1}',
                                  trackId=track['id'], sourceId=source_id, gain=1, fadeInFrames=0, fadeOutFrames=0,
                                  startFrames=segment * 150 * RATE, offsetFrames=offset * RATE, durationFrames=150 * RATE))
    project = dict(id=identity(PROJECT_ID, 'long'), name='Stress study', revision=1, sampleRate=RATE, masterGain=1,
                   loop=dict(startFrames=590 * RATE, endFrames=600 * RATE), sources=[source], tracks=tracks, clips=clips)
    manifest = dict(format='tapecut-project', formatVersion=1, rendererVersion=1, project=project, assets=[asset])
    # Stream the expanded original, preserving reproducible bytes and bounded host memory.
    with zipfile.ZipFile(folder / 'Stress study.tapecut', 'w') as archive:
        archive.writestr(zipfile.ZipInfo('manifest.json', date_time=(2026, 1, 1, 0, 0, 0)), json.dumps(manifest))
        entry = zipfile.ZipInfo(path, date_time=(2026, 1, 1, 0, 0, 0))
        entry.compress_type = zipfile.ZIP_DEFLATED
        with original.open('rb') as src, archive.open(entry, 'w') as dest:
            shutil.copyfileobj(src, dest, 1024 * 1024)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--video', action='store_true')
    parser.add_argument('--mix', action='store_true', help='also generate a 60-second, 24-voice export study')
    parser.add_argument('--stress', action='store_true', help='also generate a one-hour WAV and 128-clip stress project')
    parser.add_argument('--standard', action='store_true', help='also generate the four-track, 40-clip verification project')
    parser.add_argument('--mp3-corpus', action='store_true', help='also generate the shared gapless VBR impulse test')
    options = parser.parse_args()
    build(options.folder, options.video, options.mix, options.standard)
    if options.mp3_corpus:
        write_mp3_impulses(options.folder)
    if options.stress:
        write_stress(options.folder)
