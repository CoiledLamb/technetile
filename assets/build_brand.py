"""Builds technetile's favicon set (public/), README banner (assets/banner-*.svg) and social preview from the app's own mark: the
open isometric boxes of ICON in src/ui/wordmark.ts, read straight from that file so the two never drift.
Needs cairosvg and Pillow: python3 assets/build_brand.py
It also writes a 16/32 px legibility sheet to $TMPDIR/technetile-favicon-check.png (not committed)."""
import io, math, re, tempfile
from pathlib import Path
import cairosvg
from PIL import Image

repo = Path(__file__).resolve().parent.parent
GROUND, TEAL, TEXT = '#1E1E1E', '#2AA198', '#CCCCCC'

src = (repo / 'src/ui/wordmark.ts').read_text()
# One open box (side 100, centred on its inner corner) and the icon's three box offsets, as the app draws them.
CUBE = ''.join(re.findall(r"'([^']*)'", re.search(r"const CUBE =\s*([\s\S]*?);\n", src).group(1)))
OFFSETS = re.findall(r"'([\d.]+ [\d.]+)'", re.search(r"\[('[\d. ']+(?:, '[\d. ']+)*)\]\.map", src).group(1))
assert CUBE.count('<') == 4 and len(OFFSETS) == 3, (CUBE, OFFSETS)
ICON_BODY = ''.join(f'<g transform="translate({t})">{CUBE}</g>' for t in OFFSETS)
# The wordmark outlines (Modulotile Solid): ink, then the teal glaze.
WORDMARK = re.findall(r' d="([^"]+)"', src.split('const CUBE')[0])
assert len(WORDMARK) == 2

def svg(viewbox, body, colour, extra=''):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{viewbox}" fill="none" color="{colour}"{extra}>'
            + body + '</svg>\n')

# Favicon: one box of the mark. All three boxes turn into a teal blob at 16 px (checked); one box keeps its outline,
# solid floor and hatched wall. The viewBox hugs the box's stroke, so it fills the tab slot.
fav = svg('-94 -106 188 212', '<!-- technetile: one open box of the app icon (src/ui/wordmark.ts). -->' + CUBE, TEAL)

# Apple touch icon: the whole three-box icon on a ground tile (iOS paints transparency black anyway).
touch = svg('-40 -40 450 450', f'<rect x="-40" y="-40" width="450" height="450" fill="{GROUND}"/>' + ICON_BODY, TEAL)

# Banner: the open box tessellated (its boxes sit on the triangle lattice, side s) in faint shades of GitHub's own
# page background; three boxes of the field are lit teal in the icon's arrangement, the glazed wordmark under them.
# One file per GitHub theme; the README swaps them with <picture>. Page colours are Primer's bgColor-default
# (@primer/primitives 11.10.1); the faint box colour is ours.
THEMES = {   # page, faint box, wordmark ink
    'dark': ('#0D1117', '#1A212B', TEXT),
    'light': ('#FFFFFF', '#E9EDF1', GROUND),   # the wordmark's light ink inverted
}
def banner(page, faint, ink, W=1280, H=320, s=36, wm_h=77, gap=26):
    hw = s * math.sqrt(3) / 2
    k_box = s / 100
    k = wm_h / 822
    wm_w = 4907 * k
    top = (H - (3.5 * s + gap + wm_h)) / 2      # the boxes stand 3.5 s tall, the wordmark sits under them
    X, Y = W / 2 - hw, top + s                   # the top-left lit box; the lattice is pinned to it
    lit = {(0, 0), (1, 0), (0, 1)}               # (column, row): two boxes on row 0, one centred under them
    wx, wy = (W - wm_w) / 2, top + 3.5 * s + gap
    field, glow = [], []
    for r in range(-int(Y / (1.5 * s)) - 2, int((H - Y) / (1.5 * s)) + 3):
        for c in range(-int(X / (2 * hw)) - 2, int((W - X) / (2 * hw)) + 2):
            x, y = X + c * 2 * hw + (hw if r % 2 else 0), Y + r * 1.5 * s
            if -2 * hw < x < W + 2 * hw and -2 * s < y < H + 2 * s:
                (glow if (c, r) in lit else field).append(f'<g transform="translate({x:.2f} {y:.2f}) scale({k_box})">{CUBE}</g>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" fill="none" role="img" aria-label="technetile">'
            + f'<rect width="{W}" height="{H}" fill="{page}"/>'
            + f'<g color="{faint}">' + ''.join(field) + '</g>'
            + f'<g color="{TEAL}">' + ''.join(glow) + '</g>'
            + f'<g transform="translate({wx:.2f} {wy:.2f}) scale({k:.6f}) translate(-71 831)">'
            + f'<path fill="{ink}" d="{WORDMARK[0]}"/><path fill="{TEAL}" d="{WORDMARK[1]}"/></g></svg>\n')

pub = repo / 'public'; pub.mkdir(exist_ok=True)
assets = repo / 'assets'; assets.mkdir(exist_ok=True)
tmp = Path(tempfile.gettempdir())
(pub / 'favicon.svg').write_text(fav)
for name, colours in THEMES.items():
    (assets / f'banner-{name}.svg').write_text(banner(*colours))
    cairosvg.svg2png(bytestring=banner(*colours).encode(), write_to=str(tmp / f'banner-{name}.png'))
# GitHub's social preview (Settings > Social preview; 1280 x 640, uploaded by hand): the dark banner, taller and larger.
cairosvg.svg2png(bytestring=banner(*THEMES['dark'], W=1280, H=640, s=60, wm_h=128, gap=44).encode(),
                 write_to=str(assets / 'social-preview.png'))

def png(svg_text, w, h=None):
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg_text.encode(), output_width=w, output_height=h or w))).convert('RGBA')

# The box is 188 x 212, so square raster sizes centre it on a transparent square.
def square(n):
    h = n; w = round(n * 188 / 212)
    out = Image.new('RGBA', (n, n)); out.alpha_composite(png(fav, w, h), ((n - w) // 2, 0))
    return out

ico = [square(n) for n in (16, 32, 48)]
ico[2].save(pub / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)], append_images=ico[:2])
png(touch, 180).save(pub / 'apple-touch-icon.png', optimize=True)

# Legibility check sheet: 16 and 32 px, nearest-neighbour enlarged, on light and dark tab colours.
sheet = Image.new('RGBA', (4 * 200, 2 * 200), 'white')
for i, bg in enumerate(['#FFFFFF', '#DEE1E6', '#35363A', '#202124']):
    for j, n in enumerate((16, 32)):
        cell = Image.new('RGBA', (n, n), bg); cell.alpha_composite(square(n))
        tile = Image.new('RGBA', (200, 200), bg)
        big = cell.resize((128, 128), Image.NEAREST)
        tile.paste(big, (36, 36)); tile.paste(cell, (4, 4))
        sheet.paste(tile, (i * 200, j * 200))
sheet.save(tmp / 'technetile-favicon-check.png')
