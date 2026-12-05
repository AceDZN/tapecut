"""Compare utility flow captures with approved iOS crops, excluding illustrative system chrome."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
REFS = HERE.parents[3] / 'docs/native-design/cook/refs'
STILLS = HERE.parent / 'stills/utilities'
COMPARE = HERE.parent / 'compare/utilities'
COMPARE.mkdir(parents=True, exist_ok=True)
# x/y coordinates are in the original, full-resolution design rasters.
triplets = ((11, 54, 508, 976), (524, 54, 1022, 976), (1037, 54, 1534, 976))
pairs = {
    'add-audio': ('R03-library', (10, 59, 505, 974)),
    'library': ('R03-library', (520, 59, 1017, 974)),
    'inspector': ('R04-precision', (521, 57, 1017, 977)),
    'trim': ('R04-precision', (1032, 57, 1529, 977)),
    'multiselect': ('R05-mix', (637, 61, 1245, 1194)),
    'settings': ('R07-storage', triplets[0]),
    'storage-unavailable': ('R07-storage', triplets[1]),
    'trash': ('R07-storage', triplets[2]),
    'project-actions': ('R12-project-actions', triplets[0]),
    'portable-backup': ('R12-project-actions', triplets[1]),
    'help': ('R13-help', (11, 58, 624, 1198)),
    'privacy': ('R13-help', (636, 58, 1250, 1198)),
    'settings-text-200': ('R14-states', (1061, 55, 1532, 980)),
    'position': ('R16-clip-tools', triplets[0]),
    'fades': ('R16-clip-tools', triplets[1]),
    'gain': ('R16-clip-tools', triplets[2]),
    'source-actions': ('R18-source-actions', triplets[0]),
    'source-impact': ('R18-source-actions', triplets[1]),
    'track-options': ('R21-utilities', triplets[0]),
    'rename-project': ('R21-utilities', triplets[1]),
    'diagnostics': ('R21-utilities', triplets[2]),
}

for name, (board, crop) in pairs.items():
    capture = STILLS / (name + '.png')
    if not capture.exists():
        continue
    images = [Image.open(REFS / (board + '.png')).convert('RGB').crop(crop),
              Image.open(capture).convert('RGB')]
    height = 800
    images = [im.resize((round(im.width / im.height * height), height), Image.Resampling.LANCZOS)
              for im in images]
    sheet = Image.new('RGB', (sum(im.width for im in images) + 48, height + 48), '#242129')
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=15)
    x = 16
    for image, title in zip(images, ('Approved ' + board[:3], 'RN web host · iOS styles')):
        draw.text((x, 9), title, fill='#fff6e5', font=font)
        sheet.paste(image, (x, 32))
        x += image.width + 16
    sheet.save(COMPARE / (name + '.jpg'), quality=91, optimize=True)
