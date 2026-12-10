// The material of a recipe: one veined marble for every piece (plan 4a). Pure, no DOM.

import type { Recipe } from './recipe';
import { srgbToLinear } from './srgb';
import { parseTerrazzo, sameTerrazzo, type Terrazzo } from './terrazzo';

/** A recipe's material: veined marble or terrazzo. */
export type Material = Marble | Terrazzo;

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
  /** A network of fractures over the whole stone, densest along the main veins: 0 none, low a few thin
   *  cracks between large plates, high a shattered stone of small clasts in a thick vein-coloured fill. */
  fracture: number;
  /** Large soft patches of vein colour, stretched along the flow, sized by the vein width, 0–1. */
  wash: number;
  /** How far the wash, cloud and fill stretch along the flow, 0 (round) – 1 (long streaks). */
  streak: number;
  /** Swirl stone: 0 off, else the stone is folded layers (Cleo's swirl engine) at this energy, 0–1. */
  swirl: number;
  /** How much each piece differs from the next in lightness, chroma, hue and roughness, 0 (identical) – 1. */
  variation: number;
  /** Swirl only: dark ↔ light, 0–1 (0.5 even): deeper valleys toward 0, more and wider pale threads toward 1. */
  balance: number;
  /** Swirl only: calm ↔ busy, 0–1: how strongly quiet masses and busy knots separate. */
  busy: number;
  /** Swirl only: the grade's ramp, 2–8 colours darkest first; absent reads vein → base → fine. */
  tones?: string[];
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
  fracture: 0,
  wash: 0,
  streak: 0.3,
  swirl: 0,
  balance: 0.5,
  busy: 0.54,
  variation: 0.4,
  finish: 'polished',
  colours: { base: '#dcd9d3', vein: '#82807d', fine: '#a9a8a5' },
};

/** Starting points along the white-marble range, quiet to loud; each sets everything but seed and flow. */
export type PresetName = 'crema' | 'thassos' | 'carrara' | 'bianco' | 'calacatta' | 'arabescato' | 'grigio' | 'verde' | 'azul' | 'oro' | 'portoro' | 'rosso';
export type MarblePreset = Omit<Marble, 'type' | 'seed' | 'flowDeg'>;
export const MARBLE_PRESETS: Record<PresetName, MarblePreset> = {
  crema: { veins: 0.03, widthMm: 2, branching: 0.15, alignment: 0.5, cloud: 0.12, grain: 0.6, contrast: 0.3, fracture: 0, wash: 0, streak: 0, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'honed', colours: { base: '#cec2b2', vein: '#a99a85', fine: '#bdb1a0' } },
  thassos: { veins: 0, widthMm: 2, branching: 0, alignment: 0.5, cloud: 0.15, grain: 0.15, contrast: 0.3, fracture: 0, wash: 0, streak: 0.3, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#ebeae6', vein: '#b9b9b6', fine: '#d0d0cd' } },
  carrara: { veins: 0.4, widthMm: 2.5, branching: 0.6, alignment: 0.4, cloud: 0.5, grain: 0.3, contrast: 0.5, fracture: 0.15, wash: 0.3, streak: 0.5, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#d5d5d3', vein: '#7f8081', fine: '#b3b4b5' } },
  bianco: { veins: 0.3, widthMm: 0.8, branching: 0.7, alignment: 0.4, cloud: 0.1, grain: 0.3, contrast: 0.85, fracture: 0.3, wash: 0, streak: 0.2, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#d0d0d1', vein: '#4f5052', fine: '#9a9b9d' } },
  calacatta: { veins: 0.55, widthMm: 12, branching: 0.4, alignment: 0.6, cloud: 0.3, grain: 0.2, contrast: 0.7, fracture: 0, wash: 0, streak: 0.6, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#e6e3dc', vein: '#6f6a62', fine: '#b0a796' } },
  arabescato: { veins: 0.14, widthMm: 8, branching: 0.4, alignment: 0.6, cloud: 0.5, grain: 0.15, contrast: 0.75, fracture: 0.4, wash: 0.62, streak: 0.55, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#d6d5d1', vein: '#55544f', fine: '#9d9c98' } },
  grigio: { veins: 0.15, widthMm: 0.6, branching: 0.6, alignment: 0.3, cloud: 1, grain: 1, contrast: 0.55, fracture: 0, wash: 0.4, streak: 0.1, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'honed', colours: { base: '#6b6862', vein: '#f3f0ea', fine: '#ebe7df' } },
  // Cleo's locked Emerald Swirl (v10.0): energy 0.96, grade cloud 0.64, contrast 0.84, no grain; tones hand-authored.
  verde: { veins: 0, widthMm: 4, branching: 0, alignment: 0.5, cloud: 0.64, grain: 0, contrast: 0.84, fracture: 0, wash: 0, streak: 0.6, swirl: 0.648, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#44895c', vein: '#1a4f30', fine: '#bad0b2' }, tones: ['#1a4f30', '#2b6e45', '#44895c', '#74a87f', '#bad0b2'] },
  azul: { veins: 0, widthMm: 3, branching: 0, alignment: 0.5, cloud: 0.8, grain: 0.1, contrast: 0.6, fracture: 0, wash: 0, streak: 0.5, swirl: 0.648, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#5d7690', vein: '#22364c', fine: '#c9d3dc' } },
  oro: { veins: 0.1, widthMm: 5, branching: 0.5, alignment: 0.3, cloud: 0.5, grain: 0.1, contrast: 0.9, fracture: 0.45, wash: 0, streak: 0.5, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#d9d8d4', vein: '#a8782e', fine: '#7d7c7a' } },
  portoro: { veins: 0.1, widthMm: 4, branching: 0.5, alignment: 0.3, cloud: 0.2, grain: 0.1, contrast: 0.8, fracture: 0.45, wash: 0, streak: 0.5, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#0e0d0c', vein: '#b08a4a', fine: '#2a2724' } },
  rosso: { veins: 0.9, widthMm: 1.2, branching: 1, alignment: 0.3, cloud: 0.9, grain: 0.3, contrast: 0.9, fracture: 0, wash: 0, streak: 0.5, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#8a1a14', vein: '#f2ece6', fine: '#4a0c0a' } },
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
export function parseMaterial(x: unknown): { material: Material | null } | { error: string } {
  const bad = { error: 'bad material' };
  if (x === undefined) return { material: null };
  if (isObject(x) && x.type === 'terrazzo') { const t = parseTerrazzo(x); return t ? { material: t } : bad; }
  if (!isObject(x) || x.type !== 'marble') return bad;
  const { seed, veins, widthMm, branching, flowDeg, alignment, cloud, finish, colours } = x;
  // grain, contrast, fracture, wash, streak, swirl, balance, busy, variation and tones came after the first marble recipes: absent reads as the default.
  const grain = x.grain === undefined ? MARBLE_DEFAULT.grain : x.grain;
  const contrast = x.contrast === undefined ? MARBLE_DEFAULT.contrast : x.contrast;
  const fracture = x.fracture === undefined ? MARBLE_DEFAULT.fracture : x.fracture;
  const wash = x.wash === undefined ? MARBLE_DEFAULT.wash : x.wash;
  const streak = x.streak === undefined ? MARBLE_DEFAULT.streak : x.streak;
  const swirl = x.swirl === undefined ? MARBLE_DEFAULT.swirl : x.swirl;
  const balance = x.balance === undefined ? MARBLE_DEFAULT.balance : x.balance;
  const busy = x.busy === undefined ? MARBLE_DEFAULT.busy : x.busy;
  const variation = x.variation === undefined ? MARBLE_DEFAULT.variation : x.variation;
  const tones = x.tones;
  if (tones !== undefined && !(Array.isArray(tones) && tones.length >= 2 && tones.length <= 8 && tones.every(isColour))) return bad;
  if (!isNum(seed) || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return bad;
  if (!unit(veins) || !unit(branching) || !unit(alignment) || !unit(cloud)) return bad;
  if (!unit(grain) || !unit(contrast) || !unit(fracture) || !unit(wash) || !unit(streak) || !unit(swirl) || !unit(balance) || !unit(busy) || !unit(variation)) return bad;
  if (!isNum(widthMm) || widthMm < WIDTH_MM[0] || widthMm > WIDTH_MM[1]) return bad;
  if (!isNum(flowDeg) || flowDeg < 0 || flowDeg >= 180) return bad;
  if (finish !== 'polished' && finish !== 'honed') return bad;
  if (!isObject(colours) || !isColour(colours.base) || !isColour(colours.vein) || !isColour(colours.fine)) return bad;
  return {
    material: {
      type: 'marble', seed, veins, widthMm, branching, flowDeg, alignment, cloud, grain, contrast, fracture, wash, streak, swirl, balance, busy, variation, finish,
      colours: { base: colours.base.toLowerCase(), vein: colours.vein.toLowerCase(), fine: colours.fine.toLowerCase() },
      ...(tones === undefined ? {} : { tones: (tones as string[]).map(t => t.toLowerCase()) }),
    },
  };
}

export function sameMaterial(a: Material | null, b: Material | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.type !== b.type) return false;
  if (a.type === 'terrazzo' || b.type === 'terrazzo') return sameTerrazzo(a as Terrazzo, b as Terrazzo);
  return a.seed === b.seed && a.veins === b.veins && a.widthMm === b.widthMm && a.branching === b.branching
    && a.flowDeg === b.flowDeg && a.alignment === b.alignment && a.cloud === b.cloud
    && a.grain === b.grain && a.contrast === b.contrast && a.fracture === b.fracture && a.wash === b.wash && a.streak === b.streak && a.swirl === b.swirl && a.balance === b.balance && a.busy === b.busy && a.variation === b.variation && a.finish === b.finish
    && (a.tones ?? []).join() === (b.tones ?? []).join()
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
  const cur = r.material?.type === 'marble' ? r.material : MARBLE_DEFAULT;
  const next: Marble = { ...cur, ...patch, type: 'marble', colours: { ...cur.colours, ...patch.colours } };
  if (patch.widthMm !== undefined && !(isNum(patch.widthMm) && patch.widthMm >= WIDTH_MM[0] && patch.widthMm <= WIDTH_MM[1])) return { error: `${WIDTH_MM[0]}–${WIDTH_MM[1]} mm` };
  if (patch.flowDeg !== undefined && !(isNum(patch.flowDeg) && patch.flowDeg >= 0 && patch.flowDeg < 180)) return { error: '0–180°' };
  const parsed = parseMaterial(next);
  if ('error' in parsed || parsed.material === null) return { error: 'bad material' };
  return { recipe: { ...r, material: parsed.material } };
}
