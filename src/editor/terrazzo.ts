// Terrazzo: chips of stone, colour or a shattered tile set in a binder (terrazzo v1 spec, 2026-12-09). Pure, no DOM.
//
// Chips come in three size tiers packed without overlap (the baker's chip field), each chip from one of 2–4
// slots: a flat colour, a marble preset tinted toward the slot's colour, or the recipe's own tile. The scatter
// dial runs from a slab broken in place (one source, veins line up across the cracks) through crazy
// paving to terrazzo (chips shuffled, turned and mixed between slots).

import { MARBLE_PRESETS, type PresetName } from './material';
import type { Recipe } from './recipe';

export type ChipSource = 'colour' | 'marble' | 'tile';
export interface ChipSlot {
  /** '#rrggbb'; a marble chip is its preset tinted toward this colour. */
  colour: string;
  /** This slot's part of the chips, > 0 (normalised over the slots). */
  share: number;
  source: ChipSource;
  /** source 'marble': which preset. */
  marble?: PresetName;
  /** A paint slot id ('s1'…): the chip takes that slot's colour while it exists (the modular colour rule). */
  paint?: string;
}
export interface Binder {
  colour: string;
  /** Large soft clouds in the binder, 0–1. */
  cloud: number;
  /** Fine sand grain in the binder, 0–1. */
  grain: number;
  /** Air holes (pinholes) in the binder, 0–1. */
  holes: number;
}
export interface Terrazzo {
  type: 'terrazzo';
  seed: number;
  /** The biggest chips' size, mm (the tier that holds most of the chip area); the middle tier is 0.55×, the small 0.27×. */
  sizeMm: number;
  /** 0 every chip big – 1 many middle and small chips between them. */
  spread: number;
  /** How many chips survive, 0 (bare binder) – 1 (packed). */
  density: number;
  /** 0 sharp shards – 1 round pebbles. */
  shape: number;
  /** Binder between neighbouring chips, mm. */
  gapMm: number;
  /** Fine chip dust in the binder, 0–1. */
  dust: number;
  /** 0 broken in place – 0.5 crazy paving – 1 terrazzo (shuffled). */
  scatter: number;
  /** One slab poured across the joints (true), or each tile its own window (false). */
  poured: boolean;
  binder: Binder;
  /** 0 rough honed – 1 mirror polish. */
  polish: number;
  /** −1 binder proud of the chips (worn chips) – 0 flush – 1 chips proud (worn binder); 1.5·|relief|^1.5 mm deep (0.5 mm at ±0.5). */
  relief: number;
  /** How much each piece differs from the next, 0–1 (as marble's). */
  variation: number;
  chips: ChipSlot[];
}

export const SIZE_MM: [number, number] = [1, 60];
export const GAP_MM: [number, number] = [0, 10];
export const CHIPS: [number, number] = [2, 4];

export const TERRAZZO_DEFAULT: Terrazzo = {
  type: 'terrazzo', seed: 1, sizeMm: 11, spread: 0.7, density: 1, shape: 0.25, gapMm: 0.5, dust: 0.4, scatter: 1, poured: false,
  binder: { colour: '#9d9a93', cloud: 0.25, grain: 0.5, holes: 0.3 },
  polish: 0.45, relief: 0, variation: 0.35,
  chips: [
    { colour: '#ece8df', share: 0.45, source: 'colour' },
    { colour: '#5d5b58', share: 0.3, source: 'colour' },
    { colour: '#b98f66', share: 0.25, source: 'colour' },
  ],
};

/** Named starting points; each sets everything but the seed. Names are ours (no store listing's). */
export type TerrazzoPresetName = 'classic' | 'venetian' | 'cement' | 'cream concrete' | 'salt and pepper' | 'exposed aggregate' | 'granite' | 'palladiana' | 'trencadis';
export type TerrazzoPreset = Omit<Terrazzo, 'type' | 'seed'>;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const chip = (colour: string, share: number, source: ChipSource = 'colour', marble?: PresetName): ChipSlot =>
  marble ? { colour, share, source, marble } : { colour, share, source };
export const TERRAZZO_PRESETS: Record<TerrazzoPresetName, TerrazzoPreset> = {
  classic: { ...withoutType(TERRAZZO_DEFAULT) },
  venetian: {
    sizeMm: 20, spread: 0.6, density: 1, shape: 0.08, gapMm: 0.4, dust: 0.5, scatter: 1, poured: true,
    binder: { colour: '#cbbfa8', cloud: 0.3, grain: 0.45, holes: 0.15 }, polish: 0.85, relief: 0, variation: 0.25,
    chips: [chip('#efe6d6', 0.35, 'marble', 'crema'), chip('#8f4a3e', 0.2, 'marble', 'rosso'), chip('#2f4a3a', 0.25, 'marble', 'verde'), chip('#2a2724', 0.2)],
  },
  cement: {
    sizeMm: 9, spread: 0.5, density: 0.9, shape: 0.2, gapMm: 1.5, dust: 0.5, scatter: 1, poured: false,
    binder: { colour: '#6f706d', cloud: 0.25, grain: 0.5, holes: 0.4 }, polish: 0.55, relief: -0.3, variation: 0.15,
    chips: [chip('#c4c4bf', 0.4), chip('#626366', 0.35), chip('#a3a4a1', 0.25)],
  },
  'cream concrete': {
    sizeMm: 4, spread: 0.4, density: 0.15, shape: 0.6, gapMm: 1, dust: 0.3, scatter: 1, poured: true,
    binder: { colour: '#c9c4b9', cloud: 0.6, grain: 0.6, holes: 0.5 }, polish: 0.15, relief: 0, variation: 0.1,
    chips: [chip('#d8d3c8', 0.6), chip('#9c968b', 0.4)],
  },
  'salt and pepper': {
    sizeMm: 3, spread: 0.5, density: 0.4, shape: 0.5, gapMm: 1.2, dust: 0.2, scatter: 1, poured: true,
    binder: { colour: '#c4c0b8', cloud: 0.4, grain: 0.6, holes: 0.4 }, polish: 0.45, relief: 0, variation: 0.1,
    chips: [chip('#efeee9', 0.5), chip('#2d2d2e', 0.35), chip('#8a8782', 0.15)],
  },
  'exposed aggregate': {
    sizeMm: 12, spread: 0.7, density: 1, shape: 0.45, gapMm: 0.3, dust: 0.5, scatter: 1, poured: true,
    binder: { colour: '#8f8b84', cloud: 0.3, grain: 0.8, holes: 0.3 }, polish: 0, relief: 1, variation: 0.15,
    chips: [chip('#b59f84', 0.4), chip('#6e6862', 0.35), chip('#d8cdbd', 0.25)],
  },
  granite: {
    sizeMm: 6, spread: 0.5, density: 1, shape: 0.05, gapMm: 0, dust: 0.1, scatter: 1, poured: false,
    binder: { colour: '#8c8580', cloud: 0.1, grain: 0.8, holes: 0 }, polish: 0.9, relief: 0, variation: 0.1,
    chips: [chip('#c9c5c0', 0.4), chip('#1f1f20', 0.35), chip('#8c8580', 0.25)],
  },
  // Palladiana: big broken marble pieces in a coloured matrix. (True breccia, marble clasts in a veined marble
  // matrix, is the marble side's.)
  palladiana: {
    sizeMm: 40, spread: 0.7, density: 1, shape: 0.05, gapMm: 1, dust: 0.2, scatter: 0.15, poured: true,
    binder: { colour: '#5e4a3e', cloud: 0.3, grain: 0.3, holes: 0.05 }, polish: 0.9, relief: 0, variation: 0.15,
    chips: [chip('#dedbd4', 0.85, 'marble', 'calacatta'), chip('#6b6862', 0.15, 'marble', 'grigio')],
  },
  trencadis: {
    sizeMm: 45, spread: 0.3, density: 1, shape: 0, gapMm: 2.5, dust: 0, scatter: 0.45, poured: true,
    binder: { colour: '#d8d5cd', cloud: 0.15, grain: 0.3, holes: 0.05 }, polish: 0.85, relief: 0.3, variation: 0.1,
    chips: [chip('#ffffff', 0.85, 'tile'), chip('#2f5d8a', 0.15)],
  },
};

function withoutType(t: Terrazzo): TerrazzoPreset {
  const { type: _t, seed: _s, ...rest } = t;
  return clone(rest);
}

/** The preset t matches exactly (seed aside), if any. */
export function terrazzoPresetOf(t: Terrazzo): TerrazzoPresetName | null {
  for (const [name, p] of Object.entries(TERRAZZO_PRESETS) as [TerrazzoPresetName, TerrazzoPreset][]) {
    if (sameTerrazzo(t, { ...clone(p), type: 'terrazzo', seed: t.seed })) return name;
  }
  return null;
}

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const unit = (x: unknown): x is number => isNum(x) && x >= 0 && x <= 1;
const signed = (x: unknown): x is number => isNum(x) && x >= -1 && x <= 1;
const isColour = (x: unknown): x is string => typeof x === 'string' && /^#[0-9a-fA-F]{6}$/.test(x);
const inRange = (x: unknown, r: [number, number]): x is number => isNum(x) && x >= r[0] && x <= r[1];

function parseChip(x: unknown): ChipSlot | null {
  if (!isObject(x)) return null;
  const { colour, share, source, marble, paint } = x;
  if (!isColour(colour) || !isNum(share) || !(share > 0) || share > 1000) return null;
  if (source !== 'colour' && source !== 'marble' && source !== 'tile') return null;
  if (marble !== undefined && !(typeof marble === 'string' && marble in MARBLE_PRESETS)) return null;
  if (source === 'marble' && marble === undefined) return null;
  if (paint !== undefined && !(typeof paint === 'string' && /^s[1-9]$/.test(paint))) return null;
  const c: ChipSlot = { colour: colour.toLowerCase(), share, source };
  if (source === 'marble') c.marble = marble as PresetName;
  if (paint !== undefined) c.paint = paint;
  return c;
}

/** A terrazzo material, or null for anything malformed. Never throws. */
export function parseTerrazzo(x: unknown): Terrazzo | null {
  if (!isObject(x) || x.type !== 'terrazzo') return null;
  const { seed, sizeMm, spread, density, shape, gapMm, dust, scatter, poured, binder, polish, relief, variation, chips } = x;
  if (!isNum(seed) || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return null;
  if (!inRange(sizeMm, SIZE_MM) || !inRange(gapMm, GAP_MM)) return null;
  if (![spread, density, shape, dust, scatter, polish, variation].every(unit) || !signed(relief)) return null;
  if (typeof poured !== 'boolean') return null;
  if (!isObject(binder) || !isColour(binder.colour) || !unit(binder.cloud) || !unit(binder.grain) || !unit(binder.holes)) return null;
  if (!Array.isArray(chips) || chips.length < CHIPS[0] || chips.length > CHIPS[1]) return null;
  const cs = chips.map(parseChip);
  if (cs.some(c => c === null)) return null;
  return {
    type: 'terrazzo', seed, sizeMm, spread: spread as number, density: density as number, shape: shape as number, gapMm, dust: dust as number,
    scatter: scatter as number, poured,
    binder: { colour: binder.colour.toLowerCase(), cloud: binder.cloud, grain: binder.grain, holes: binder.holes },
    polish: polish as number, relief: relief as number, variation: variation as number, chips: cs as ChipSlot[],
  };
}

const sameChip = (a: ChipSlot, b: ChipSlot): boolean =>
  a.colour === b.colour && a.share === b.share && a.source === b.source && a.marble === b.marble && a.paint === b.paint;

export function sameTerrazzo(a: Terrazzo, b: Terrazzo): boolean {
  return a.seed === b.seed && a.sizeMm === b.sizeMm && a.spread === b.spread && a.density === b.density && a.shape === b.shape
    && a.gapMm === b.gapMm && a.dust === b.dust && a.scatter === b.scatter && a.poured === b.poured
    && a.binder.colour === b.binder.colour && a.binder.cloud === b.binder.cloud && a.binder.grain === b.binder.grain && a.binder.holes === b.binder.holes
    && a.polish === b.polish && a.relief === b.relief && a.variation === b.variation
    && a.chips.length === b.chips.length && a.chips.every((c, i) => sameChip(c, b.chips[i]));
}

/** What the chip field depends on: a change elsewhere (colours, binder, finish, scatter) reuses it. */
export function chipFieldKey(t: Terrazzo): string {
  return JSON.stringify([t.seed, t.sizeMm, t.spread, t.density, t.shape, t.gapMm]);
}

export type TerrazzoPatch = Partial<Omit<Terrazzo, 'type' | 'binder' | 'chips'>> & { binder?: Partial<Binder> };

/** Applies a patch to the recipe's terrazzo (the default when it has none); errors are terse, for under the row. */
export function setTerrazzo(r: Recipe, patch: TerrazzoPatch): { recipe: Recipe } | { error: string } {
  const cur = r.material?.type === 'terrazzo' ? r.material : TERRAZZO_DEFAULT;
  if (patch.sizeMm !== undefined && !inRange(patch.sizeMm, SIZE_MM)) return { error: `${SIZE_MM[0]}–${SIZE_MM[1]} mm` };
  if (patch.gapMm !== undefined && !inRange(patch.gapMm, GAP_MM)) return { error: `${GAP_MM[0]}–${GAP_MM[1]} mm` };
  const next = { ...clone(cur), ...patch, type: 'terrazzo', binder: { ...cur.binder, ...patch.binder } };
  const t = parseTerrazzo(next);
  return t ? { recipe: { ...r, material: t } } : { error: 'bad material' };
}

/** Replaces chip slot i (or appends at i = length, or removes with null); keeps 2–4 slots. */
export function setChip(r: Recipe, i: number, chipPatch: Partial<ChipSlot> | null): { recipe: Recipe } | { error: string } {
  const cur = r.material?.type === 'terrazzo' ? r.material : TERRAZZO_DEFAULT;
  const chips = clone(cur.chips);
  if (chipPatch === null) {
    if (chips.length <= CHIPS[0]) return { error: `at least ${CHIPS[0]} chips` };
    chips.splice(i, 1);
  } else if (i === chips.length) {
    if (chips.length >= CHIPS[1]) return { error: `at most ${CHIPS[1]} chips` };
    chips.push({ colour: '#808080', share: 0.25, source: 'colour', ...chipPatch });
  } else {
    const c: ChipSlot = { ...chips[i], ...chipPatch };
    if (c.source === 'marble') c.marble ??= 'carrara';
    else delete c.marble;
    if (chipPatch.paint === undefined && 'paint' in chipPatch) delete c.paint;
    chips[i] = c;
  }
  const t = parseTerrazzo({ ...cur, chips });
  return t ? { recipe: { ...r, material: t } } : { error: 'bad chip' };
}

/** The material the baker gets: a terrazzo's paint-linked chips take their slot's colour now. */
export function bakeMaterial<M extends { type: string }>(m: M | null | undefined, paint: { slots: { id: string; colour: string }[] } | null | undefined): M | null {
  if (!m || m.type !== 'terrazzo') return m ?? null;
  const t = m as unknown as Terrazzo;
  if (!t.chips.some(c => c.paint)) return m;
  const cols = chipColours(t, paint?.slots);
  return { ...t, chips: t.chips.map((c, i) => ({ ...c, colour: cols[i] })) } as unknown as M;
}

/** Each chip's colour after its paint-slot link (a missing slot keeps the chip's own colour). */
export function chipColours(t: Terrazzo, paintSlots: { id: string; colour: string }[] | undefined): string[] {
  return t.chips.map(c => (c.paint && paintSlots?.find(s => s.id === c.paint)?.colour) || c.colour);
}

/** How far below the piece top a material's surface reaches (mm): terrazzo's relief, plus its air holes' 0.5 mm. */
export function materialDepthMm(m: { type: string } | null | undefined): number {
  if (m?.type !== 'terrazzo') return 0;
  const t = m as Terrazzo;
  return 1.5 * Math.abs(t.relief) ** 1.5 + (t.binder.holes > 0 ? 0.5 : 0);
}
