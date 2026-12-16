"""Writes the app-icon options (108x108 adaptive-icon grid, content kept in the
central 66x66 safe zone) as SVGs, plus preview.html showing them under the
circle and rounded-square masks Pixel launchers use."""
import pathlib
OUT = pathlib.Path(__file__).parent

# a stylised knight head, drawn for this app, in a 100x100 box
KNIGHT = ("M31 86 H71 V79 L67 75 C70 61 71 48 67 36 C63 24 53 16 41 14 L39 7 L34 14 "
          "C28 17 23 23 21 29 L14 43 C13 47 15 50 19 50 L23 49 C25 52 29 53 32 51 L39 46 "
          "C41 53 37 60 31 66 L33 74 L31 79 Z")
def knight(x, y, s, fill='none', stroke='none', sw=0, eye='#000'):
    k = s / 100
    return (f'<g transform="translate({x} {y}) scale({k})">'
            f'<path d="{KNIGHT}" fill="{fill}" stroke="{stroke}" stroke-width="{sw / k if sw else 0}" stroke-linejoin="round"/>'
            f'<circle cx="38" cy="27" r="3.2" fill="{eye}"/></g>')

def svg(body, bg):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">'
            f'<rect width="108" height="108" fill="{bg}"/>{body}</svg>')

ICONS = {}

# 1 knight on an open book
ICONS['knight-book'] = svg(
    '<path d="M24 76 Q39 69 54 76 Q69 69 84 76 V83 Q69 76 54 83 Q39 76 24 83 Z" fill="#6680f0"/>'
    '<path d="M54 76 V83" stroke="#0e0e10" stroke-width="1.2"/>' + knight(31.1, 18.9, 54, fill='#ececef', eye='#0e0e10'), '#0e0e10')

# 2 solid knight on accent
ICONS['knight-solid'] = svg(knight(22.6, 19.6, 74, fill='#0b0d1a', eye='#6680f0'), '#6680f0')

# 3 line knight
ICONS['knight-line'] = svg(knight(24.2, 21.5, 70, stroke='#6680f0', sw=3, eye='#6680f0'), '#0e0e10')

# 4 book whose page is a chessboard
cells = ''.join(f'<rect x="{40 + c * 7}" y="{34 + r * 7}" width="7" height="7" fill="#0e0e10"/>'
                for r in range(4) for c in range(4) if (r + c) % 2)
ICONS['board-page'] = svg(
    '<rect x="34" y="28" width="40" height="52" rx="4" fill="#ececef"/>'
    '<rect x="34" y="28" width="6" height="52" rx="2" fill="#6680f0"/>'
    '<rect x="40" y="34" width="28" height="28" fill="none" stroke="#0e0e10" stroke-width="1"/>' + cells +
    '<rect x="44" y="67" width="20" height="2" rx="1" fill="#8a8a93"/><rect x="44" y="72" width="14" height="2" rx="1" fill="#8a8a93"/>',
    '#151518')

# 5 knight with a bookmark ribbon
ICONS['knight-bookmark'] = svg(
    '<path d="M64 21 H78 V48 L71 42 L64 48 Z" fill="#f0b45a"/>' + knight(22.8, 26.2, 64, fill='#ececef', eye='#0e0e10'), '#1c1c20')

# 6 four squares and a knight (sand)
ICONS['quad'] = svg(
    '<rect x="21" y="21" width="33" height="33" fill="#c9b99f"/><rect x="54" y="54" width="33" height="33" fill="#c9b99f"/>'
    '<rect x="54" y="21" width="33" height="33" fill="#efe9df"/><rect x="21" y="54" width="33" height="33" fill="#efe9df"/>'
    + knight(28.5, 26.1, 60, fill='#1c1c20', eye='#efe9df'), '#efe9df')

for name, s in ICONS.items():
    (OUT / f'{name}.svg').write_text(s, encoding='utf-8')

cards = ''.join(
    f'<figure><div class="pair"><img class="circle" src="{n}.svg"><img class="squircle" src="{n}.svg"></div>'
    f'<figcaption><b>{i}</b> {n}</figcaption></figure>' for i, n in enumerate(ICONS, 1))
(OUT / 'preview.html').write_text(f'''<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Chess Books icon options</title>
<style>body{{margin:0;padding:24px;background:#2b2d31;color:#ececef;font:15px system-ui,sans-serif}}
h1{{font-size:20px;font-weight:600;margin:0 0 4px}}p{{color:#a0a0a8;margin:0 0 20px}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:18px}}
figure{{margin:0;background:#1f2024;border-radius:18px;padding:18px;text-align:center}}
.pair{{display:flex;gap:14px;justify-content:center}}img{{width:88px;height:88px}}
.circle{{border-radius:50%}}.squircle{{border-radius:26%}}figcaption{{margin-top:10px;color:#c8c8cf}}
figcaption b{{color:#6680f0;margin-right:4px}}</style></head><body>
<h1>Chess Books: icon options</h1><p>Each shown as a circle and a rounded square, the two shapes Pixel launchers use.</p>
<div class="grid">{cards}</div></body></html>''', encoding='utf-8')
print('ok', list(ICONS))

# ---- knight-bookmark with different knights (all in the same 100x100 box, facing left)
KNIGHTS = {
    'classic': (KNIGHT, (38, 27)),
    'geometric': ('M30 86 H70 L66 70 L68 40 L58 22 L42 12 L40 5 L34 13 L22 26 L13 44 L22 50 L36 44 L28 64 Z', (36, 26)),
    'rounded': ('M32 86 H70 C70 76 66 72 66 66 C66 52 70 40 64 30 C58 20 48 14 38 14 L36 8 C34 10 33 12 33 15 '
                'C24 19 18 28 15 38 C13 44 16 49 22 48 C28 47 33 45 38 44 C38 54 30 60 30 70 C30 76 32 80 32 86 Z', (34, 27)),
    'mane': ('M31 86 H71 V79 L67 75 L71 68 L66 62 L71 55 L66 48 L70 41 L64 35 L67 28 L59 23 L57 17 L48 15 L41 14 L39 7 '
             'L34 14 C28 17 23 23 21 29 L14 43 C13 47 15 50 19 50 L23 49 C25 52 29 53 32 51 L39 46 C41 53 37 60 31 66 L33 74 L31 79 Z', (37, 27)),
    'staunton': ('M26 89 H74 V83 H70 V78 H30 V83 H26 Z M34 76 H66 C68 62 69 50 65 39 C61 28 52 21 42 19 L40 12 L36 19 '
                 'C30 22 25 28 23 34 L17 46 C16 50 18 52 21 52 L25 51 C27 54 31 54 34 52 L40 48 C41 55 37 62 33 68 Z', (38, 31)),
    'minimal': ('M34 86 H68 C68 64 70 44 60 30 C52 19 40 15 30 18 L18 40 C16 45 20 49 25 47 L40 42 C40 56 34 66 34 86 Z', (33, 28)),
}

def knight_path(d, eye, x, y, s, fill, eye_fill, stroke=None):
    k = s / 100
    paint = f'fill="none" stroke="{stroke}" stroke-width="{3 / k}" stroke-linejoin="round"' if stroke else f'fill="{fill}"'
    return (f'<g transform="translate({x} {y}) scale({k})"><path d="{d}" {paint}/>'
            f'<circle cx="{eye[0]}" cy="{eye[1]}" r="3.2" fill="{eye_fill}"/></g>')

BM = '<path d="M64 21 H78 V48 L71 42 L64 48 Z" fill="#f0b45a"/>'
x, y, z = round(54 - 42.5 * .64, 1) - 4, round(56 - 46.5 * .64, 1), 64
VARIANTS = {}
for name, (d, eye) in KNIGHTS.items():
    VARIANTS[f'bm-{name}'] = svg(BM + knight_path(d, eye, x, y, z, '#ececef', '#1c1c20'), '#1c1c20')
VARIANTS['bm-rounded-line'] = svg(BM + knight_path(KNIGHTS['rounded'][0], KNIGHTS['rounded'][1], x, y, z, None, '#ececef', stroke='#ececef'), '#1c1c20')
VARIANTS['bm-classic-light'] = svg(BM.replace('#f0b45a', '#d9534f') + knight_path(KNIGHT, (38, 27), x, y, z, '#1c1c20', '#f4f2ee'), '#f4f2ee')
VARIANTS['bm-geometric-blue'] = svg(BM + knight_path(KNIGHTS['geometric'][0], KNIGHTS['geometric'][1], x, y, z, '#0b0d1a', '#6680f0'), '#6680f0')
for name, s in VARIANTS.items():
    (OUT / f'{name}.svg').write_text(s, encoding='utf-8')

cards = ''.join(
    f'<figure><div class="pair"><img class="circle" src="{n}.svg"><img class="squircle" src="{n}.svg"></div>'
    f'<figcaption><b>{chr(65 + i)}</b> {n[3:]}</figcaption></figure>' for i, n in enumerate(VARIANTS))
html = (OUT / 'preview.html').read_text(encoding='utf-8')
(OUT / 'bookmark-knights.html').write_text(
    html.replace('Chess Books: icon options', 'Knight + bookmark: knight options')
        .split('<div class="grid">')[0] + f'<div class="grid">{cards}</div></body></html>', encoding='utf-8')
