"""Builds technetile's placeholder favicon set (public/) and README banner (assets/banner.svg) from the
tumbling-blocks cube mark: three rhombi per hexagon on the triangle lattice, the 3D look only from per-face colour.
A stand-in until the real logo lands. Needs cairosvg and Pillow: python3 assets/build_brand.py
It also writes a 16/32 px legibility sheet to $TMPDIR/technetile-favicon-check.png (not committed)."""
import io, math, re, tempfile
from pathlib import Path
import cairosvg
from PIL import Image

repo = Path(__file__).resolve().parent.parent
GROUND, LINE, TEAL, TEXT = '#1E1E1E', '#858585', '#2AA198', '#CCCCCC'

def cube(cx, cy, s, sx=None, seam=0, faces=(GROUND, TEAL, LINE)):
    shade, top_c, left_c = faces
    """Pointy-top hexagon of side s split into three rhombi meeting at the centre. sx overrides the half-width."""
    hw = s * math.sqrt(3) / 2 if sx is None else sx
    top, ur, lr, bot, ll, ul = (cx, cy - s), (cx + hw, cy - s / 2), (cx + hw, cy + s / 2), (cx, cy + s), (cx - hw, cy + s / 2), (cx - hw, cy - s / 2)
    c = (cx, cy)
    p = lambda *pts: ' '.join(f'{round(x, 3):g},{round(y, 3):g}' for x, y in pts)
    # seam > 0 strokes each lit face in its own colour, hiding the anti-aliasing hairlines between tiled faces.
    st = lambda col: f' stroke="{col}" stroke-width="{seam}" stroke-linejoin="round"' if seam else ''
    return (f'<polygon points="{p(top,ur,lr,bot,ll,ul)}" fill="{shade}"/>'
            f'<polygon points="{p(top,ur,c,ul)}" fill="{top_c}"{st(top_c)}/>'
            f'<polygon points="{p(ul,c,bot,ll)}" fill="{left_c}"{st(left_c)}/>')

# Favicon: hexagon 16 tall, 14 wide so every vertex sits on a whole pixel at 16 px (1% wider than regular).
fav = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">'
       '<!-- technetile placeholder mark: tumbling-blocks cube, faces teal / line / ground. -->'
       + cube(8, 8, 8, sx=7) + '</svg>\n')

# Apple touch icon: iOS paints transparency black, so the cube sits on a ground tile with line-grey edges to keep its dark face.
touch = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">'
         f'<rect width="180" height="180" fill="{GROUND}"/>'
         + cube(90, 90, 70) +
         f'<polygon points="{90},{20} {90+70*math.sqrt(3)/2:.3f},{55} {90+70*math.sqrt(3)/2:.3f},{125} 90,160 {90-70*math.sqrt(3)/2:.3f},125 {90-70*math.sqrt(3)/2:.3f},55" fill="none" stroke="{LINE}" stroke-width="3" stroke-linejoin="round"/>'
         f'<path d="M90,90 L{90+70*math.sqrt(3)/2:.3f},55 M90,90 V160" stroke="{LINE}" stroke-width="3" stroke-linecap="round"/>'
         '</svg>')

# Banner: the mark tiled (tumbling blocks is the rhombille tiling) in faint shades of GitHub's own page background.
# Three cubes of the field are lit in the real palette, in the app icon's arrangement (two over one), with the app's
# glazed wordmark under them. One file per GitHub theme; the README swaps them with <picture>.
# Page colours are Primer's bgColor-default / bgColor-muted (@primer/primitives 11.10.1); the third shade is ours.
THEMES = {   # (shaded face = page, top face, left face), wordmark ink
    'dark': (('#0D1117', '#1A212B', '#151B23'), TEXT),
    'light': (('#E9EDF1', '#FFFFFF', '#F6F8FA'), GROUND),   # the wordmark's light ink inverted
}
W, H, s = 1280, 320, 36
hw = s * math.sqrt(3) / 2
# The app's wordmark outlines (Modulotile Solid), lifted from src/ui/wordmark.ts: ink, then the teal glaze.
wm = (repo / 'src/ui/wordmark.ts').read_text().split('const CUBE')[0]
paths = re.findall(r' d="([^"]+)"', wm)
assert len(paths) == 2, len(paths)
wm_h, gap = 64, 28
k = wm_h / 822
wm_w = 4907 * k
top = (H - (3.5 * s + gap + wm_h)) / 2          # the cubes stand 3.5 s tall, the wordmark sits under them
X, Y = W / 2 - hw, top + s                       # the top-left lit cube; the lattice is pinned to it
lit = {(0, 0), (1, 0), (0, 1)}                   # (column, row): two cubes on row 0, one centred under them
wx, wy = (W - wm_w) / 2, top + 3.5 * s + gap

def banner(faces, ink):
    field, glow = [], []
    for r in range(-4, 5):
        for c in range(-int(X / (2 * hw)) - 2, int((W - X) / (2 * hw)) + 2):
            x, y = X + c * 2 * hw + (hw if r % 2 else 0), Y + r * 1.5 * s
            if -2 * hw < x < W + 2 * hw and -2 * s < y < H + 2 * s:
                if (c, r) in lit:
                    glow.append(cube(x, y, s, seam=0.8))
                else:
                    field.append(cube(x, y, s, seam=0.8, faces=faces))
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" role="img" aria-label="technetile">' % (W, H, W, H)
            + f'<rect width="{W}" height="{H}" fill="{faces[0]}"/>' + ''.join(field) + ''.join(glow)
            + f'<g transform="translate({wx:.2f} {wy:.2f}) scale({k:.6f}) translate(-71 831)">'
            + f'<path fill="{ink}" d="{paths[0]}"/><path fill="{TEAL}" d="{paths[1]}"/></g></svg>\n')

pub = repo / 'public'; pub.mkdir(exist_ok=True)
assets = repo / 'assets'; assets.mkdir(exist_ok=True)
(pub / 'favicon.svg').write_text(fav)
for name, (faces, ink) in THEMES.items():
    (assets / f'banner-{name}.svg').write_text(banner(faces, ink))
    cairosvg.svg2png(bytestring=banner(faces, ink).encode(), write_to=str(Path(tempfile.gettempdir()) / f'banner-{name}.png'))

def png(svg, size):
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=size, output_height=size))).convert('RGBA')

ico = [png(fav, n) for n in (16, 32, 48)]
ico[2].save(pub / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)], append_images=ico[:2])
png(touch, 180).save(pub / 'apple-touch-icon.png', optimize=True)

# Legibility check sheet (not committed): 16 and 32 px, nearest-neighbour x8, on light and dark tab colours.
sheet = Image.new('RGBA', (4 * 200, 2 * 200), 'white')
for i, bg in enumerate(['#FFFFFF', '#DEE1E6', '#35363A', '#202124']):
    for j, n in enumerate((16, 32)):
        cell = Image.new('RGBA', (n, n), bg); cell.alpha_composite(png(fav, n))
        tile = Image.new('RGBA', (200, 200), bg)
        big = cell.resize((n * (8 if n == 16 else 4),) * 2, Image.NEAREST)
        tile.paste(big, ((200 - big.width) // 2, (200 - big.height) // 2)); tile.paste(cell, (4, 4))
        sheet.paste(tile, (i * 200, j * 200))
sheet.save(Path(tempfile.gettempdir()) / 'technetile-favicon-check.png')
