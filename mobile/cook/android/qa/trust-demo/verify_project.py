"""Check the Android portable export against the checked-in demo score and audio."""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile


RATE = 48_000
SCORE = Path(__file__).resolve().parents[5] / 'packages/demo/trust-the-process.json'


def verify(path: Path, originals: Path) -> None:
    score = json.loads(SCORE.read_text())
    with zipfile.ZipFile(path) as bundle:
        assert bundle.testzip() is None
        manifest = json.loads(bundle.read('manifest.json'))
        assert manifest['formatVersion'] == 1
        project = manifest['project']
        assert project['name'] == score['name'] and project['sampleRate'] == RATE
        assert project['masterGain'] == 1 and project['loop'] is None
        tracks = {row['name']: row for row in project['tracks']}
        sources = {row['name']: row for row in project['sources']}
        assets = {row['id']: row for row in manifest['assets']}
        assert len(tracks) == len(sources) == len(assets) == 5
        clips = project['clips']
        assert len(clips) == 15
        assert max(clip['startFrames'] + clip['durationFrames'] for clip in clips) == 64 * RATE
        for stem in score['stems']:
            source = sources[stem['file']]
            track = tracks[stem['name']]
            assert (track['gain'], track['muted'], track['solo']) == (stem['volume'], False, False)
            assert (source['channels'], source['durationFrames']) == (2, 64 * RATE)
            matched = [clip for clip in clips if clip['trackId'] == track['id']]
            assert len(matched) == len(stem['clips'])
            for clip, part in zip(matched, stem['clips']):
                assert clip['sourceId'] == source['id'] and clip['name'] == part['name']
                assert clip['gain'] == 1
                assert clip['startFrames'] == clip['offsetFrames'] == round(part['start'] * RATE)
                assert clip['startFrames'] + clip['durationFrames'] == round(part['end'] * RATE)
                assert clip['fadeInFrames'] == round(part['fadeIn'] * RATE)
                assert clip['fadeOutFrames'] == round(part['fadeOut'] * RATE)
            asset = assets[source['assetId']]
            content = bundle.read(asset['path'])
            digest = hashlib.sha256(content).hexdigest()
            assert digest == asset['sha256']
            assert len(content) == asset['bytes']
            assert content == (originals / source['name']).read_bytes()
            print(f"{source['name']}: {len(matched)} clips, {len(content)} bytes, "
                  f"{source['durationFrames']} frames, SHA-256 {digest}")
    print('PASS: five exact originals, five tracks, 15 clips, 64 seconds')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project', type=Path)
    parser.add_argument('originals', type=Path)
    args = parser.parse_args()
    verify(args.project, args.originals)
