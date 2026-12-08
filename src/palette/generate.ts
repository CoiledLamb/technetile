// generate(): the layers composed (spec §5, §7). Pure and deterministic.
import { accentInterval, assignChroma, pickAccents } from './chroma';
import { deltaE, toSrgb8 } from './colour';
import { enforceMinDE, type SlotLimits } from './distinct';
import { pickGround } from './ground';
import { assignHues, circDist, familyCentres, familyCount, mod360 } from './hues';
import { paletteDistance, rerollFloor } from './distance';
import { assignLightness, findGaps, listedBands, nearestBand } from './lightness';

/** OKLab L for near-black pieces: just above the 30/255 floor, so they stay neutral, not clamped. */
const NEAR_BLACK: [number, number] = [0.26, 0.3];
import { layerRng } from './rng';
import { pullToWells } from './wells';
import { mineralEnvelope } from './envelope';
import { resolveRuleSet } from './ruleset';
import type { GenerateOptions, OKLCH, PaletteResult, PlacementInfo, Range, RuleSet } from './types';

export class PaletteInputError extends Error {
  constructor(msg: string) { super(msg); this.name = 'PaletteInputError'; }
}

const fin = (x: unknown) => typeof x === 'number' && Number.isFinite(x);

/** Names that ordinary JS objects already carry; as slot ids they'd read inherited values. */
const RESERVED = new Set([...Object.getOwnPropertyNames(Object.prototype), '__proto__']);

export function validatePlacement(p: PlacementInfo): void {
  const ids = new Set<string>();
  for (const s of p.slots) {
    if (typeof s.id !== 'string' || !s.id) throw new PaletteInputError('slot id must be a non-empty string');
    if (RESERVED.has(s.id)) throw new PaletteInputError(`slot id "${s.id}" is a reserved name; rename the slot`);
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
  if (o.hueFamilies !== undefined && !Number.isFinite(o.hueFamilies)) o.hueFamilies = undefined;
  if (!Number.isFinite(o.accentLoudness)) o.accentLoudness = DEFAULTS.accentLoudness;
  for (const [id, c] of Object.entries(o.locked ?? {})) {
    if (!c || ![c.L, c.C, c.h].every(Number.isFinite) || c.L < 0 || c.L > 1 || c.C < 0) throw new PaletteInputError(`locked colour for slot "${id}" must have finite L in 0–1, C ≥ 0 and h`);
  }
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
  // locked chromatic colours seed the families (merged within familyWidth); near-greys carry no hue
  const existing: number[] = [];
  for (const id of locked) {
    const c = lockedMap[id];
    if (c.C >= 0.03 && existing.every(h => circDist(h, c.h) > r.familyWidth)) existing.push(c.h);
  }
  const wells = o.pigmentWells === false ? 0 : r.wells;
  const centres = pullToWells(familyCentres(Math.max(k, existing.length), r, o.hueGrowth, existing, hrng), existing.length, wells, layerRng(seed, 'wells'));
  const free = p.slots.filter(s => !locked.has(s.id) && s.id !== ground && !isSep(s.id)).sort((a, b) => b.area - a.area).map(s => s.id);
  const hues = assignHues(free, centres, r.familyWidth, hrng);
  // Two touching body slots that share a lightness band have to differ by hue: give the smaller one a
  // family none of its close-lightness body neighbours uses (Gemini review, role-aware contrast).
  if (centres.length > 1) {
    const drng = layerRng(seed, 'dedup');
    const body = (id: string) => id !== ground && !isSep(id) && !locked.has(id) && hues[id] && hues[id].family >= 0 && !accents.includes(id);
    for (const e of p.adjacency) {
      if (!body(e.a) || !body(e.b) || hues[e.a].family !== hues[e.b].family) continue;
      if (Math.abs(L[e.a] - L[e.b]) >= r.bodyDL) continue;
      const [mv] = [e.a, e.b].sort((x, y) => (slotById.get(x)!.area - slotById.get(y)!.area) || (x < y ? -1 : 1));
      const close = p.adjacency.filter(f => f.a === mv || f.b === mv).map(f => (f.a === mv ? f.b : f.a))
        .filter(n => hues[n] && Math.abs(L[n] - L[mv]) < r.bodyDL).map(n => hues[n].family);
      const options = centres.map((_, i) => i).filter(i => !close.includes(i));
      if (!options.length) continue;
      const fam = options[Math.floor(drng() * options.length)];
      hues[mv] = { family: fam, hue: mod360(centres[fam] + (drng() * 2 - 1) * r.familyWidth) };
    }
  }
  const farIdx = (r.spacing === 'opposed' || r.spacing === 'split') && centres.length >= r.families[1] && centres.length >= 2 ? centres.length - 1 : -1;
  // A near-white ground is tinted toward the main family, but only as cream (85°) or blue-white
  // (250°): tin glazes go warm or cool, never pink or lilac.
  const mainHue = centres[0] ?? 0;
  const groundHue = r.groundChroma[1] <= 0.03 ? (circDist(mainHue, 85) <= circDist(mainHue, 250) ? 85 : 250) : mainHue;
  for (const a of accents) {
    if (r.accentHueRange) { const [lo, hi] = r.accentHueRange; hues[a] = { family: -1, hue: lo + hrng() * ((hi >= lo ? hi : hi + 360) - lo) }; }
    else if (o.hueGrowth && farIdx >= 0) hues[a] = { family: farIdx, hue: centres[farIdx] };
  }

  // chroma
  const chroma = assignChroma(p.slots.map(s => s.id), r, ground, accents, o.accentLoudness, layerRng(seed, 'chroma'));

  // near-black, near-neutral darks: the smallest unlocked non-accent slots in the darkest band
  if (r.neutralDark > 0) {
    const darkest = listedBands(r).at(-1)!;
    const nrng = layerRng(seed, 'neutralDark');
    const chromatic = p.slots.filter(s => s.id !== ground && !isSep(s.id) && !accents.includes(s.id));
    // never take the last chromatic slot: a near-black only works beside colour
    const n = Math.min(r.neutralDark, chromatic.length - 1);
    const picks = chromatic.filter(s => !locked.has(s.id) && bandL[s.id]?.band === darkest).sort((a, b) => a.area - b.area).slice(0, Math.max(0, n));
    for (const s of picks) { L[s.id] = NEAR_BLACK[0] + nrng() * (NEAR_BLACK[1] - NEAR_BLACK[0]); chroma[s.id] = Math.min(chroma[s.id], 0.012); }
  }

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
      const env = o.mineralEnvelope === false ? (x: OKLCH) => x : mineralEnvelope;
      const fitted = toSrgb8(env({ L: L[id], C, h }));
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
    const f = toSrgb8(o.mineralEnvelope === false ? d.colours[id] : mineralEnvelope(d.colours[id]));
    if (f.movedL && !clamped.includes(id)) clamped.push(id);
    colours[id] = { oklch: f.oklch, srgb8: f.srgb8 };
  }
  const ids = Object.keys(limits);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
    if (deltaE(colours[ids[i]].oklch, colours[ids[j]].oklch) < r.minDE) notes.push(`slots ${ids[i]} and ${ids[j]} are closer than the minimum difference`);
  const finalL = Object.fromEntries(Object.entries(colours).map(([id, c]) => [id, c.oklch.L]));
  for (const s of p.slots) if (isSep(s.id) && colours[ground] && Math.abs(finalL[s.id] - finalL[ground]) < 0.06) notes.push(`grout ${s.id} nearly vanishes against the ground`);
  const finalC = Object.fromEntries(Object.entries(colours).map(([id, c]) => [id, c.oklch]));
  return { colours, seed, ground, accents, report: { unmetGaps: findGaps(p, finalL, r, ground, finalC), clamped, notes } };
}

const AVOID_TRIES = 8;

/** generateOnce, re-seeded (seed + 1 … + 8) while the roll is closer than rerollFloor to a palette in `avoid` (spec §5.10). */
export function generate(rule: RuleSet, p: PlacementInfo, seed: number, opts: Partial<GenerateOptions> = {}): PaletteResult {
  const first = generateOnce(rule, p, seed, opts);
  const avoid = opts.avoid ?? [];
  if (!avoid.length) return first;
  const floor = rerollFloor(p.slots.filter(s => s.role !== 'separator').length, rule);
  const gap = (res: PaletteResult) => Math.min(...avoid.map(a => paletteDistance(asOklch(res), a)));
  let best = first, bestD = gap(first);
  for (let i = 1; bestD < floor && i <= AVOID_TRIES; i++) {
    const res = generateOnce(rule, p, seed + i, opts), d = gap(res);
    if (d > bestD) { best = res; bestD = d; }
  }
  if (bestD < floor) best.report.notes.push('reroll stayed close to a recent palette');
  return best;
}

const asOklch = (res: PaletteResult) => Object.fromEntries(Object.entries(res.colours).map(([k, v]) => [k, v.oklch]));

/** The next colour for "add a colour" (spec §5.8). Through the gamut fit and clamp. */
export function proposeColour(rule: RuleSet, current: Record<string, OKLCH>, p: PlacementInfo | undefined, seed: number, opts: Partial<GenerateOptions> & { far?: boolean } = {}): OKLCH {
  const o = { ...DEFAULTS, ...opts };
  const r = resolveRuleSet(rule, o.wildness);
  const rng = layerRng(seed, 'propose');
  const cur = Object.values(current);
  // lightness: the candidate across the listed bands farthest from every existing L
  const Ls = cur.map(c => c.L);
  let L = 0.5, bestD = -1;
  for (const [lo, hi] of Object.values(r.bands)) for (let i = 0; i <= 40; i++) {
    const c = lo! + (hi! - lo!) * i / 40, d = Ls.length ? Math.min(...Ls.map(v => Math.abs(v - c))) : rng();
    if (d > bestD + 1e-12) { bestD = d; L = c; }
  }
  // hue
  const hs = cur.filter(c => c.C > 0.03).map(c => c.h);
  const fam = hs.length ? hs : cur.map(c => c.h);
  let h: number;
  if (!fam.length) h = rng() * 360;
  else if (o.far) {
    let best = 0, bd = -1;
    for (let i = 0; i < 360; i += 2) { const d = Math.min(...fam.map(f => circDist(f, i))); if (d > bd) { bd = d; best = i; } }
    h = best;
  } else if (o.hueGrowth) {
    let best = fam[0], bd = -1;
    for (const f of fam) for (let off = 30; off <= 70; off += 5) for (const sgn of [-1, 1]) {
      const c = mod360(f + sgn * off), d = Math.min(...fam.map(x => circDist(x, c))) + rng() * 1e-6;
      if (d > bd) { bd = d; best = c; }
    }
    h = best;
  } else {
    let best = rng() * 360, bd = -1;
    for (let t = 0; t < 72; t++) { const c = rng() * 360, d = Math.min(...fam.map(x => circDist(x, c))); if (d > bd) { bd = d; best = c; } }
    h = best;
  }
  if (r.hueRange && !o.far) { const [lo, hi] = r.hueRange; if (lo <= hi && (h < lo || h > hi)) h = circDist(h, lo) < circDist(h, hi) ? lo : hi; }
  const C = r.body[0] + rng() * (r.body[1] - r.body[0]);
  void p;
  return toSrgb8({ L, C, h }).oklch;
}
