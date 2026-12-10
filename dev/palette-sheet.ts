// Eye-check contact sheet for the palette rule-sets (spec §9). Not a test: run `npm run palette:sheet`.
// Rows = rule-sets; columns = 6 seeds × the star, runningBond3 and checker2 fixtures. Each cell is
// 96 × 96 px, drawn as the fixture's shape; a 2 px red border marks a roll with unmet lightness gaps.
// Writes dev/out/palette-sheet.ppm (binary P6, no dependency).
import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { generate } from '../src/palette/generate';
import { RULESETS } from '../src/palette/rulesets/index';
import type { PaletteResult } from '../src/palette/types';
import { checker2, runningBond3, star } from '../tests/palette/fixtures';

const CELL = 96, SEEDS = 6;
type RGB = [number, number, number];

function paint(img: Uint8Array, W: number, x0: number, y0: number, f: (x: number, y: number) => RGB) {
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
    const c = f(x, y), i = ((y0 + y) * W + x0 + x) * 3;
    img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2];
  }
}

const drawers: [string, (res: PaletteResult) => (x: number, y: number) => RGB][] = [
  ['star', res => {
    const c = (id: string) => res.colours[id].srgb8;
    return (x, y) => {
      // ground square with six small squares in a ring touching it
      const cx = x - 48, cy = y - 48, a = Math.atan2(cy, cx), r = Math.hypot(cx, cy);
      if (r > 22 && r < 40) { const k = Math.floor(((a + Math.PI) / (2 * Math.PI)) * 6) % 6; if (Math.abs(((a + Math.PI) * 6 / (2 * Math.PI)) % 1 - 0.5) < 0.38) return c(`s${k + 1}`); }
      return c('ground');
    };
  }],
  ['runningBond3', res => {
    const f = res.colours.field.srgb8, h = res.colours.half.srgb8, g = res.colours.grout.srgb8;
    return (x, y) => {
      const row = Math.floor(y / 24), off = row % 2 ? 32 : 0;
      if (y % 24 < 3 || (x + off) % 64 < 3) return g;
      return (Math.floor((x + off) / 64) + row) % 3 === 0 ? h : f;
    };
  }],
  ['checker2', res => (x, y) => ((Math.floor(x / 24) + Math.floor(y / 24)) % 2 ? res.colours.b.srgb8 : res.colours.a.srgb8)],
];
const fixtures = { star, runningBond3, checker2 };

export function main(): string {
  const W = drawers.length * SEEDS * CELL, H = RULESETS.length * CELL;
  const img = new Uint8Array(W * H * 3);
  RULESETS.forEach((rule, row) => drawers.forEach(([name, draw], fi) => {
    for (let s = 0; s < SEEDS; s++) {
      const res = generate(rule, fixtures[name as keyof typeof fixtures], s + 1);
      const x0 = (fi * SEEDS + s) * CELL, y0 = row * CELL, inner = draw(res), bad = res.report.unmetGaps.length > 0;
      paint(img, W, x0, y0, (x, y) => (bad && (x < 2 || y < 2 || x >= CELL - 2 || y >= CELL - 2)) ? [255, 0, 0] : (x === CELL - 1 || y === CELL - 1) ? [255, 255, 255] : inner(x, y));
    }
  }));
  const header = `P6\n${W} ${H}\n255\n`;
  const out = new Uint8Array(header.length + img.length);
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
  out.set(img, header.length);
  mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
  const path = new URL('./out/palette-sheet.ppm', import.meta.url);
  writeFileSync(path, out);
  console.log(`palette sheet: ${W}×${H} → ${path.pathname} (rows: ${RULESETS.map(r => r.id).join(', ')})`);
  return path.pathname;
}

test('palette sheet', () => { main(); });
