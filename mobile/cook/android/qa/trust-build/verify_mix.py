"""Compare Android's full saved mix to the same independent reference used on iPhone."""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[5]
sys.path.insert(0, str(ROOT / 'mobile/ios/HostTests/Simulator'))
from verify_demo import RATE, SCORE, audit_export


def reference_project():
    project = {'sources': [], 'tracks': [], 'clips': [], 'masterGain': 1}
    for filename, track_name, gain, parts in SCORE:
        project['sources'].append({'name': filename})
        project['tracks'].append({'id': track_name, 'gain': gain})
        for _, start, end, fade_in, fade_out in parts:
            project['clips'].append({
                'trackId': track_name, 'start': round(start * RATE), 'inFrame': round(start * RATE),
                'outFrame': round(end * RATE), 'gain': 1, 'fadeIn': round(fade_in * RATE),
                'fadeOut': round(fade_out * RATE),
            })
    return project


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('wav', type=Path)
    parser.add_argument('--normalize', action='store_true')
    args = parser.parse_args()
    print(json.dumps(audit_export(reference_project(), args.wav, args.normalize), indent=2))
