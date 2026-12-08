// The material of a recipe: one veined marble for every piece (plan 4a). Pure, no DOM.

import type { Recipe } from './recipe';
import { srgbToLinear } from './srgb';

export type Finish = 'polished' | 'honed';
export interface Marble {
  type: 'marble';
  seed: number;
  veins: number;
  widthMm: number;
  branching: number;
  flowDeg: number;
  alignment: number;
  cloud: number;
  /** Fine speckle in the ground, 0–1. */
  grain: number;
  /** How hard the veins read against the ground, 0–1. */
  contrast: number;
  finish: Finish;
  colours: { base: string; vein: string; fine: string };
}

export const MARBLE_DEFAULT: Marble = {
  type: 'marble',
  seed: 1,
  veins: 0.35,
  widthMm: 4,
  branching: 0.4,
  flowDeg: 30,
  alignment: 0.5,
  cloud: 0.4,
  grain: 0.3,
  contrast: 0.5,
  finish: 'polished',
  colours: { base: '#dcd9d3', vein: '#82807d', fine: '#a9a8a5' },
};

export const WIDTH_MM: [number, number] = [0.2, 40];

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const unit = (x: unknown): x is number => isNum(x) && x >= 0 && x <= 1;
const isColour = (x: unknown): x is string => typeof x === 'string' && /^#[0-9a-fA-F]{6}$/.test(x);

/** `undefined` is no material; anything malformed is refused. Never throws. */
export function parseMaterial(x: unknown): { material: Marble | null } | { error: string } {
  const bad = { error: 'bad material' };
  if (x === undefined) return { material: null };
  if (!isObject(x) || x.type !== 'marble') return bad;
  const { seed, veins, widthMm, branching, flowDeg, alignment, cloud, finish, colours } = x;
  // grain and contrast came after the first marble recipes: absent reads as the default.
  const grain = x.grain === undefined ? MARBLE_DEFAULT.grain : x.grain;
  const contrast = x.contrast === undefined ? MARBLE_DEFAULT.contrast : x.contrast;
  if (!isNum(seed) || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return bad;
  if (!unit(veins) || !unit(branching) || !unit(alignment) || !unit(cloud)) return bad;
  if (!unit(grain) || !unit(contrast)) return bad;
  if (!isNum(widthMm) || widthMm < WIDTH_MM[0] || widthMm > WIDTH_MM[1]) return bad;
  if (!isNum(flowDeg) || flowDeg < 0 || flowDeg >= 180) return bad;
  if (finish !== 'polished' && finish !== 'honed') return bad;
  if (!isObject(colours) || !isColour(colours.base) || !isColour(colours.vein) || !isColour(colours.fine)) return bad;
  return {
    material: {
      type: 'marble', seed, veins, widthMm, branching, flowDeg, alignment, cloud, grain, contrast, finish,
      colours: { base: colours.base.toLowerCase(), vein: colours.vein.toLowerCase(), fine: colours.fine.toLowerCase() },
    },
  };
}

export function sameMaterial(a: Marble | null, b: Marble | null): boolean {
  if (a === null || b === null) return a === b;
  return a.seed === b.seed && a.veins === b.veins && a.widthMm === b.widthMm && a.branching === b.branching
    && a.flowDeg === b.flowDeg && a.alignment === b.alignment && a.cloud === b.cloud
    && a.grain === b.grain && a.contrast === b.contrast && a.finish === b.finish
    && a.colours.base === b.colours.base && a.colours.vein === b.colours.vein && a.colours.fine === b.colours.fine;
}

/** What the vein network depends on: a change elsewhere reuses the grown network. */
export type VeinParams = Pick<Marble, 'seed' | 'veins' | 'widthMm' | 'branching'>;
export function veinParams(m: Marble): VeinParams {
  return { seed: m.seed, veins: m.veins, widthMm: m.widthMm, branching: m.branching };
}

/** '#rrggbb' → linear RGB, each channel clamped to the PBR-valid sRGB 30–240 first (parent §5.6). */
export function linearColour(hex: string): [number, number, number] {
  const ch = (i: number): number => {
    const v = Math.min(240, Math.max(30, parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16)));
    return srgbToLinear(v / 255);
  };
  return [ch(0), ch(1), ch(2)];
}

/** The patch a material control commits; `null` removes the material (type none). Errors are terse, for under the row. */
export function setMaterial(r: Recipe, patch: Partial<Omit<Marble, 'type' | 'colours'>> & { colours?: Partial<Marble['colours']> } | null): { recipe: Recipe } | { error: string } {
  if (patch === null) { const { material: _m, ...rest } = r; return { recipe: rest }; }
  const cur = r.material ?? MARBLE_DEFAULT;
  const next: Marble = { ...cur, ...patch, type: 'marble', colours: { ...cur.colours, ...patch.colours } };
  if (patch.widthMm !== undefined && !(isNum(patch.widthMm) && patch.widthMm >= WIDTH_MM[0] && patch.widthMm <= WIDTH_MM[1])) return { error: `${WIDTH_MM[0]}–${WIDTH_MM[1]} mm` };
  if (patch.flowDeg !== undefined && !(isNum(patch.flowDeg) && patch.flowDeg >= 0 && patch.flowDeg < 180)) return { error: '0–180°' };
  const parsed = parseMaterial(next);
  if ('error' in parsed || parsed.material === null) return { error: 'bad material' };
  return { recipe: { ...r, material: parsed.material } };
}
