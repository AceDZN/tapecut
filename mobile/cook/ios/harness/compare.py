"""Place native or host captures beside the corresponding approved viewport."""
import json
import argparse
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
RUN = HERE.parent
REFS = HERE.parents[3] / 'docs/native-design/cook/refs'

# Tight crop boxes around each app viewport, excluding system chrome shown on the boards.
PAIRS = {
    'projects-empty': ('R02-projects', (11, 61, 624, 1207)),
    'projects-populated': ('R02-projects', (638, 61, 1253, 1207)),
    'arrange': ('R01-editor', (10, 61, 624, 1207)),
    'sampler': ('R01-editor', (638, 61, 1253, 1207)),
    'sampler-3s-6s': ('R01-editor', (638, 61, 1253, 1207)),
    'mix': ('R05-mix', (11, 61, 620, 1194)),
    'export-settings': ('R06-export', (10, 52, 508, 980)),
    'export-ready': ('R06-export', (1038, 52, 1539, 980)),
    'placement': ('R04-precision', (9, 57, 505, 977)),
    'placement-result': ('R22-placement-result', (10, 61, 624, 1200)),
    'move': ('R22-placement-result', (639, 61, 1253, 1200)),
    'tablet': ('R10-expanded', (0, 34, 1448, 1074)),
    'sampler-text-200': ('R14-states', (535, 55, 1039, 980)),
    'landscape': ('R19-landscape', (8, 76, 1788, 832)),
}


def compare(name, board, box, round_name):
    capture = RUN / 'stills' / round_name / f'{name}.png'
    if not capture.exists():
        return
    reference = Image.open(REFS / f'{board}.png').convert('RGB')
    simulator = round_name.startswith('iphone-simulator')
    # Original simctl captures include the system bars. Keep those rows on the board too.
    target = reference.crop((box[0], 0, box[2], reference.height) if simulator else box)
    current = Image.open(capture).convert('RGB')
    height_limit = {'tablet': 760, 'landscape': 430}.get(name, 825)

    def fit(image):
        return image.resize((round(image.width * height_limit / image.height), height_limit), Image.Resampling.LANCZOS)

    target, current = fit(target), fit(current)
    gap, title = 16, 34
    sheet = Image.new('RGB', (target.width + current.width + gap * 3, height_limit + title + gap), '#242129')
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=15)
    draw.text((gap, 10), f'Approved {board[:3]}', fill='#fff6e5', font=font)
    running = 'Native UIKit · Mac Catalyst' if round_name.startswith('catalyst') else 'Host presentation · iOS styles'
    if simulator:
        host = json.loads((capture.parent / 'host.json').read_text())
        running = host['device']['name'] + ' · iPhone Simulator'
    draw.text((target.width + gap * 2, 10), running, fill='#fff6e5', font=font)
    sheet.paste(target, (gap, title))
    sheet.paste(current, (target.width + gap * 2, title))
    output = RUN / 'compare' / round_name
    output.mkdir(parents=True, exist_ok=True)
    sheet.save(output / f'{name}.jpg', quality=91, optimize=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('round', default='r01', nargs='?')
    round_name = parser.parse_args().round
    pairs = PAIRS
    if round_name.startswith('iphone-simulator'):
        aliases = {
            'projects': 'projects-populated', 'arrange-night-bus': 'arrange',
            'sampler-station-3s-6s': 'sampler-3s-6s', 'placement-result': 'placement-result',
            'mix': 'mix', 'export-ready': 'export-ready',
        }
        if (RUN / 'stills' / round_name / 'demo-arrange.png').exists():
            aliases = {'demo-projects': 'projects-populated', 'demo-arrange': 'arrange',
                       'demo-sampler': 'sampler', 'placement-result': 'placement-result',
                       'demo-mix': 'mix', 'demo-export-ready': 'export-ready'}
        pairs = {shot: PAIRS[ref] for shot, ref in aliases.items()}
    for title, (reference, bounds) in pairs.items():
        compare(title, reference, bounds, round_name)
