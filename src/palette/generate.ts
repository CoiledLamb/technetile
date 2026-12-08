// generate(): the layers composed (spec §5, §7). Pure and deterministic.
import { accentInterval, assignChroma, pickAccents } from './chroma';
import { deltaE, toSrgb8 } from './colour';
import { enforceMinDE, type SlotLimits } from './distinct';
import { pickGround } from './ground';
import { assignHues, familyCentres, familyCount } from './hues';
import { assignLightness, findGaps, nearestBand } from './lightness';
import { layerRng } from './rng';
import { resolveRuleSet } from './ruleset';
import type { GenerateOptions, OKLCH, PaletteResult, PlacementInfo, Range, RuleSet } from './types';

export class PaletteInputError extends Error {
  constructor(msg: string) { super(msg); this.name = 'PaletteInputError'; }
}

const fin = (x: unknown) => typeof x === 'number' && Number.isFinite(x);

export function validatePlacement(p: PlacementInfo): void {
  const ids = new Set<string>();
  for (const s of p.slots) {
    if (typeof s.id !== 'string' || !s.id) throw new PaletteInputError('slot id must be a non-empty string');
    if (ids.has(s.id)) throw new PaletteInputError(`duplicate slot id "${s.id}"`);
    ids.add(s.id);
    if (!fin(s.area) || s.area < 0) throw new PaletteInputError(`slot "${s.id}": area must be a finite number ≥ 0`);
    if (!fin(s.pieceSize) || s.pieceSize < 0) throw new PaletteInputError(`slot "${s.id}": pieceSize must be a finite number ≥ 0`);
  }
  for (const e of p.adjacency) {
    for (const k of [e.a, e.b]) if (!ids.has(k)) throw new PaletteInputError(`adjacency names unknown slot "${k}"`);
    if (e.a === e.b) throw new PaletteInputError(`adjacency pairs slot "${e.a}" with itself`);
    if (!fin(e.length) || e.length < 0) throw new PaletteInputError(`adjacency ${e.a}–${e.b}: length must be a finite number ≥ 0`);
  }
}

export const DEFAULTS: GenerateOptions = { wildness: 0, hueGrowth: true, accent: true, accentLoudness: 0.5 };

/** One roll at exactly `seed` (no `avoid` handling). */
export function generateOnce(rule: RuleSet, p: PlacementInfo, seed: number, opts: Partial<GenerateOptions> = {}): PaletteResult {
  validatePlacement(p);
  const o = { ...DEFAULTS, ...opts };
  const r = resolveRuleSet(rule, o.wildness);
  const lockedMap = Object.fromEntries(Object.entries(o.locked ?? {}).filter(([id]) => p.slots.some(s => s.id === id)));
  const locked = new Set(Object.keys(lockedMap));
  const notes: string[] = [];
  const slotById = new Map(p.slots.map(s => [s.id, s]));
  const isSep = (id: string) => slotById.get(id)?.role === 'separator';

  const ground = pickGround(p, locked);
  const acc = pickAccents(p, r, ground, o.accent, locked, layerRng(seed, 'accent'));
  if (acc.note) notes.push(acc.note);
  const accents = acc.accents;

  const bandL = assignLightness(p, r, ground, new Map(accents.map(a => [a, accentInterval(r)])), lockedMap, layerRng(seed, 'L'));
  const L: Record<string, number> = Object.fromEntries(Object.entries(bandL).map(([k, v]) => [k, v.L]));

  // hues
  const hrng = layerRng(seed, 'hues');
  const nonGround = p.slots.filter(s => s.id !== ground && !isSep(s.id));
  const k = familyCount(r, nonGround.length, o.hueFamilies, hrng);
  const existing = [...locked].map(id => lockedMap[id].h);
  const centres = familyCentres(Math.max(k, existing.length ? Math.min(k, existing.length) : k), r, o.hueGrowth, existing, hrng);
  const free = p.slots.filter(s => !locked.has(s.id) && s.id !== ground && !isSep(s.id)).sort((a, b) => b.area - a.area).map(s => s.id);
  const hues = assignHues(free, centres, r.familyWidth, hrng);
  const farIdx = (r.spacing === 'opposed' || r.spacing === 'split') && centres.length === r.families[1] && centres.length >= 2 ? centres.length - 1 : -1;
  const groundHue = centres[0] ?? 0;
  for (const a of accents) {
    if (r.accentHueRange) { const [lo, hi] = r.accentHueRange; hues[a] = { family: -1, hue: lo + hrng() * ((hi >= lo ? hi : hi + 360) - lo) }; }
    else if (o.hueGrowth && farIdx >= 0) hues[a] = { family: farIdx, hue: centres[farIdx] };
  }

  // chroma
  const chroma = assignChroma(p.slots.map(s => s.id), r, ground, accents, o.accentLoudness, layerRng(seed, 'chroma'));

  // compose, clamp
  const clamped: string[] = [];
  const oklch: Record<string, OKLCH> = {};
  const limits: Record<string, SlotLimits> = {};
  for (const s of p.slots) {
    const id = s.id;
    if (locked.has(id)) { oklch[id] = lockedMap[id]; }
    else {
      const sep = isSep(id);
      const h = id === ground || sep ? groundHue : hues[id]?.hue ?? groundHue;
      const C = sep ? Math.min(chroma[id], r.groundChroma[1]) : chroma[id];
      const fitted = toSrgb8({ L: L[id], C, h });
      if (fitted.movedL) clamped.push(id);
      oklch[id] = fitted.oklch;
    }
    if (!isSep(id)) {
      const isAcc = accents.includes(id);
      const band = isAcc ? accentInterval(r) : r.bands[bandL[id]?.band ?? nearestBand(r, oklch[id].L)]!;
      const fam = hues[id];
      limits[id] = {
        L: band as Range, C: id === ground ? r.groundChroma : isAcc ? [r.accentChroma[0], r.accentChroma[1]] : r.body,
        hueCentre: fam && fam.family >= 0 ? centres[fam.family] : oklch[id].h, width: r.familyWidth,
      };
    }
  }
  // locked colours: reported if the clamp would move them, never changed
  for (const id of locked) { const f = toSrgb8(oklch[id]); if (f.movedL || Math.abs(f.oklch.C - oklch[id].C) > 1e-9) clamped.push(id); }

  const d = enforceMinDE(oklch, r.minDE, limits, locked);
  const colours: PaletteResult['colours'] = {};
  for (const s of p.slots) {
    const id = s.id;
    if (locked.has(id)) { colours[id] = { oklch: lockedMap[id], srgb8: toSrgb8(lockedMap[id]).srgb8 }; continue; }
    const f = toSrgb8(d.colours[id]);
    if (f.movedL && !clamped.includes(id)) clamped.push(id);
    colours[id] = { oklch: f.oklch, srgb8: f.srgb8 };
  }
  const ids = Object.keys(limits);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
    if (deltaE(colours[ids[i]].oklch, colours[ids[j]].oklch) < r.minDE) notes.push(`slots ${ids[i]} and ${ids[j]} are closer than the minimum difference`);
  const finalL = Object.fromEntries(Object.entries(colours).map(([id, c]) => [id, c.oklch.L]));
  return { colours, seed, ground, accents, report: { unmetGaps: findGaps(p, finalL, r), clamped, notes } };
}

export function generate(rule: RuleSet, p: PlacementInfo, seed: number, opts: Partial<GenerateOptions> = {}): PaletteResult {
  return generateOnce(rule, p, seed, opts);
}
