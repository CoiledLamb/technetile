import { afterAll, describe, expect, test } from 'vitest';
import { createBaker, type PiecePaint } from '../../src/bake/baker';
import { instanceAt, packPieces } from '../../src/bake/pieces';
import { slabSize } from '../../src/bake/veins';
import { linearColour, MARBLE_DEFAULT, type Marble } from '../../src/editor/material';
import { DEFAULT_SURFACE, PLACEHOLDER, type Surface } from '../../src/editor/surface';
import { srgbToLinear } from '../../src/editor/srgb';
import { builtOf, GREY_CUBE, renderer, texel, withMaps } from './fixtures';

const baker = createBaker(renderer());
afterAll(() => { baker.dispose(); renderer().dispose(); renderer().forceContextLoss(); });

const T = 120_000;
const surf = (patch: Partial<Surface> = {}): Surface => ({ ...DEFAULT_SURFACE, extent: [1, 1], ...patch });
const plainStone: Marble = { ...MARBLE_DEFAULT, veins: 0, branching: 0, cloud: 0, grain: 0 };
/** Four 300 mm squares in a 2×2 period: four physical pieces. */
const grid = builtOf({ ...GREY_CUBE.geometry, repeat: [2, 2] });
const RED = '#c03020';
const grey = srgbToLinear(PLACEHOLDER.piece.srgb / 255);

/** Albedo at the centre of the 150 mm-inset piece centres, keyed by physical piece. */
function centres(paint: PiecePaint[], material: Marble | null): Map<number, [number, number, number]> {
  return withMaps(baker.bake({ built: grid, surface: surf(), sizePx: [64, 64], material, paint }), m => {
    const l = m.read('albedo', 0);
    const pk = packPieces(grid.arrangement, m.extentMm, material ?? MARBLE_DEFAULT, slabSize(m.extentMm));
    const out = new Map<number, [number, number, number]>();
    for (const [x, y] of [[150, 150], [450, 150], [150, 450], [450, 450]]) {
      const i = Math.floor(x / m.extentMm[0] * l.w), j = Math.floor(y / m.extentMm[1] * l.h);
      const pp = pk.pieceOfInstance[instanceAt(pk, [x, y])!.inst];
      out.set(pp, [texel(l, i, j, 0), texel(l, i, j, 1), texel(l, i, j, 2)]);
    }
    return out;
  });
}

describe('baker: paint', () => {
  test('a plain slot is its flat colour; unpainted pieces stay grey without a material', () => {
    const n = grid.arrangement.classified.physicalPieces.length;
    expect(n).toBe(4);
    const paint: PiecePaint[] = [{ colour: RED, material: 'plain' }, null, null, null];
    const c = centres(paint, null);
    const red = linearColour(RED);
    for (let k = 0; k < 3; k++) expect(Math.abs(c.get(0)![k] - red[k])).toBeLessThan(2e-3);
    for (const pp of [1, 2, 3]) for (let k = 0; k < 3; k++) expect(Math.abs(c.get(pp)![k] - grey)).toBeLessThan(2e-3);
  }, T);

  test('under a material: plain slots flat, stone slots and unpainted pieces the stone', () => {
    const paint: PiecePaint[] = [{ colour: RED, material: 'plain' }, { colour: plainStone.colours.base, material: 'stone' }, null, null];
    const c = centres(paint, plainStone);
    const red = linearColour(RED), base = linearColour(plainStone.colours.base);
    for (let k = 0; k < 3; k++) expect(Math.abs(c.get(0)![k] - red[k])).toBeLessThan(2e-3);
    // Stone pieces: the plain stone's base, within its per-piece tone (±6 %).
    for (const pp of [1, 2, 3]) for (let k = 0; k < 3; k++) expect(Math.abs(c.get(pp)![k] / base[k] - 1)).toBeLessThan(0.07);
  }, T);

  test('a stone slot\'s colour tints the stone', () => {
    const tint = '#6f9a5c';
    const paint: PiecePaint[] = [{ colour: tint, material: 'stone' }, null, null, null];
    const c = centres(paint, plainStone);
    const want = linearColour(tint);
    // The plain stone's ground is its base colour, so tinted it is the slot colour (within the piece tone).
    for (let k = 0; k < 3; k++) expect(Math.abs(c.get(0)![k] / want[k] - 1)).toBeLessThan(0.07);
  }, T);

  test('a stone slot without a material uses the default stone', () => {
    const paint: PiecePaint[] = [null, { colour: RED, material: 'stone' }, null, null];
    const c = centres(paint, null);
    for (const pp of [0, 2, 3]) for (let k = 0; k < 3; k++) expect(Math.abs(c.get(pp)![k] - grey)).toBeLessThan(2e-3);
    const s = c.get(1)!;
    expect(Math.abs(s[0] - grey) + Math.abs(s[1] - grey) + Math.abs(s[2] - grey)).toBeGreaterThan(0.01);
  }, T);
});
