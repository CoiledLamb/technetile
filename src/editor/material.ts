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
  /** Shattered bands along the main veins, clasts of stone in a grey matrix, and braided sibling veins, 0–1. */
  breccia: number;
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
  breccia: 0,
  finish: 'polished',
  colours: { base: '#dcd9d3', vein: '#82807d', fine: '#a9a8a5' },
};

/** Starting points along the white-marble range, quiet to loud; each sets everything but seed and flow. */
export type PresetName = 'crema' | 'thassos' | 'carrara' | 'calacatta' | 'arabescato';
export type MarblePreset = Omit<Marble, 'type' | 'seed' | 'flowDeg'>;
export const MARBLE_PRESETS: Record<PresetName, MarblePreset> = {
  crema: { veins: 0.05, widthMm: 2, branching: 0.2, alignment: 0.5, cloud: 0.35, grain: 1, contrast: 0.3, breccia: 0, finish: 'honed', colours: { base: '#d2c4b2', vein: '#a8977f', fine: '#bcae9b' } },
  thassos: { veins: 0, widthMm: 2, branching: 0, alignment: 0.5, cloud: 0.15, grain: 0.15, contrast: 0.3, breccia: 0, finish: 'polished', colours: { base: '#ebeae6', vein: '#b9b9b6', fine: '#d0d0cd' } },
  carrara: { veins: 0.45, widthMm: 2.5, branching: 0.6, alignment: 0.4, cloud: 0.6, grain: 0.3, contrast: 0.45, breccia: 0, finish: 'polished', colours: { base: '#d5d5d3', vein: '#8b8c8d', fine: '#a9aaab' } },
  calacatta: { veins: 0.5, widthMm: 8, branching: 0.5, alignment: 0.6, cloud: 0.3, grain: 0.2, contrast: 0.85, breccia: 0, finish: 'polished', colours: { base: '#e6e3dc', vein: '#6f6a62', fine: '#a39a8a' } },
  arabescato: { veins: 0.9, widthMm: 9, branching: 0.6, alignment: 0.6, cloud: 0.4, grain: 0.15, contrast: 0.9, breccia: 1, finish: 'polished', colours: { base: '#d9d8d4', vein: '#5e5d5a', fine: '#8f8e8a' } },
};

/** The preset m matches exactly (seed and flow aside), if any. */
export function presetOf(m: Marble): PresetName | null {
  for (const [name, p] of Object.entries(MARBLE_PRESETS) as [PresetName, MarblePreset][]) {
    if (sameMaterial(m, { ...p, type: 'marble', seed: m.seed, flowDeg: m.flowDeg })) return name;
  }
  return null;
}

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
  // grain, contrast and breccia came after the first marble recipes: absent reads as the default.
  const grain = x.grain === undefined ? MARBLE_DEFAULT.grain : x.grain;
  const contrast = x.contrast === undefined ? MARBLE_DEFAULT.contrast : x.contrast;
  const breccia = x.breccia === undefined ? MARBLE_DEFAULT.breccia : x.breccia;
  if (!isNum(seed) || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return bad;
  if (!unit(veins) || !unit(branching) || !unit(alignment) || !unit(cloud)) return bad;
  if (!unit(grain) || !unit(contrast) || !unit(breccia)) return bad;
  if (!isNum(widthMm) || widthMm < WIDTH_MM[0] || widthMm > WIDTH_MM[1]) return bad;
  if (!isNum(flowDeg) || flowDeg < 0 || flowDeg >= 180) return bad;
  if (finish !== 'polished' && finish !== 'honed') return bad;
  if (!isObject(colours) || !isColour(colours.base) || !isColour(colours.vein) || !isColour(colours.fine)) return bad;
  return {
    material: {
      type: 'marble', seed, veins, widthMm, branching, flowDeg, alignment, cloud, grain, contrast, breccia, finish,
      colours: { base: colours.base.toLowerCase(), vein: colours.vein.toLowerCase(), fine: colours.fine.toLowerCase() },
    },
  };
}

export function sameMaterial(a: Marble | null, b: Marble | null): boolean {
  if (a === null || b === null) return a === b;
  return a.seed === b.seed && a.veins === b.veins && a.widthMm === b.widthMm && a.branching === b.branching
    && a.flowDeg === b.flowDeg && a.alignment === b.alignment && a.cloud === b.cloud
    && a.grain === b.grain && a.contrast === b.contrast && a.breccia === b.breccia && a.finish === b.finish
    && a.colours.base === b.colours.base && a.colours.vein === b.colours.vein && a.colours.fine === b.colours.fine;
}

/** What the vein network depends on: a change elsewhere reuses the grown network. */
export type VeinParams = Pick<Marble, 'seed' | 'veins' | 'widthMm' | 'branching' | 'breccia'>;
export function veinParams(m: Marble): VeinParams {
  return { seed: m.seed, veins: m.veins, widthMm: m.widthMm, branching: m.branching, breccia: m.breccia };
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
