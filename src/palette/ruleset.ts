// Rule-set validation and wildness resolution (spec §4.2, §6). Pure, no DOM.
import { BANDS, LAYERS, MID_BANDS } from './types';
import type { Band, Layer, Loosen, Range, Resolved, RuleSet, Wildness } from './types';

export class RuleSetError extends Error {
  constructor(path: string, msg: string) { super(`rule-set ${path}: ${msg}`); this.name = 'RuleSetError'; }
}

const COLOUR_STRING = /#[0-9a-f]{3,8}\b|\b(rgb|hsl|hwb|lab|lch|oklch|oklab)a?\(/i;

/** No colour literals anywhere (spec §8.5): colour-like strings and any 3-number array fail. */
function scanColours(v: unknown, path: string): void {
  if (typeof v === 'string') { if (COLOUR_STRING.test(v)) throw new RuleSetError(path, 'looks like a colour value; rule-sets hold no colours'); return; }
  if (Array.isArray(v)) {
    if (v.length === 3 && v.every(x => typeof x === 'number')) throw new RuleSetError(path, 'a 3-number array looks like a colour; rule-sets hold no colours');
    v.forEach((x, i) => scanColours(x, `${path}[${i}]`)); return;
  }
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) scanColours(x, path ? `${path}.${k}` : k);
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
function range(v: unknown, path: string, lo = -Infinity, hi = Infinity): Range {
  if (!Array.isArray(v) || v.length !== 2 || !isNum(v[0]) || !isNum(v[1]) || v[0] > v[1]) throw new RuleSetError(path, 'expected [min, max]');
  if (v[0] < lo || v[1] > hi) throw new RuleSetError(path, `must lie within [${lo}, ${hi}]`);
  return [v[0], v[1]];
}
function loosenRange(v: any, path: string, lo?: number, hi?: number): Loosen<Range> {
  if (!v || typeof v !== 'object') throw new RuleSetError(path, 'expected { strict, loose }');
  const s = range(v.strict, `${path}.strict`, lo, hi), l = range(v.loose, `${path}.loose`, lo, hi);
  if (s[0] < l[0] || s[1] > l[1]) throw new RuleSetError(path, 'strict must lie inside loose');
  return { strict: s, loose: l };
}
function loosenNum(v: any, path: string): Loosen<number> {
  if (!v || !isNum(v.strict) || !isNum(v.loose)) throw new RuleSetError(path, 'expected { strict, loose } numbers');
  return { strict: v.strict, loose: v.loose };
}
function band(v: unknown, path: string): Band {
  if (!BANDS.includes(v as Band)) throw new RuleSetError(path, `unknown band "${String(v)}"`);
  return v as Band;
}

export function validateRuleSet(json: unknown): RuleSet {
  scanColours(json, '');
  const j = json as any;
  if (!j || typeof j !== 'object') throw new RuleSetError('', 'expected an object');
  for (const k of ['id', 'name', 'about'] as const) if (typeof j[k] !== 'string' || !j[k]) throw new RuleSetError(k, 'expected a non-empty string');
  if (!Number.isInteger(j.version)) throw new RuleSetError('version', 'expected an integer');
  if (!Array.isArray(j.evidence)) throw new RuleSetError('evidence', 'expected an array of strings');
  const bands: RuleSet['bands'] = {};
  for (const [k, v] of Object.entries(j.bands ?? {})) bands[band(k, `bands.${k}`)] = loosenRange(v, `bands.${k}`, 0, 1);
  if (!Object.keys(bands).length) throw new RuleSetError('bands', 'at least one band');
  const groundBand = band(j.ground?.band, 'ground.band');
  if (!bands[groundBand]) throw new RuleSetError('ground.band', `"${groundBand}" is not listed in bands`);
  const families = loosenRange(j.hues?.families, 'hues.families', 1, 5);
  if (!['analogous', 'split', 'opposed', 'free'].includes(j.hues?.spacing)) throw new RuleSetError('hues.spacing', 'unknown spacing');
  const out: RuleSet = {
    id: j.id, name: j.name, about: j.about, version: j.version, evidence: j.evidence,
    ground: { band: groundBand, chroma: loosenRange(j.ground.chroma, 'ground.chroma', 0, 0.4) },
    bands,
    hues: { families, spacing: j.hues.spacing, familyWidth: loosenNum(j.hues.familyWidth, 'hues.familyWidth') },
    chroma: { body: loosenRange(j.chroma?.body, 'chroma.body', 0, 0.4) },
    neighbours: { minDL: loosenNum(j.neighbours?.minDL, 'neighbours.minDL') },
  };
  if (out.neighbours.minDL.loose > out.neighbours.minDL.strict) throw new RuleSetError('neighbours.minDL', 'loose must not exceed strict');
  if (j.hues.range !== undefined) out.hues.range = range(j.hues.range, 'hues.range', 0, 360);
  if (j.hues.wells !== undefined) { if (!isNum(j.hues.wells) || j.hues.wells < 0 || j.hues.wells > 1) throw new RuleSetError('hues.wells', 'expected a strength 0–1'); out.hues.wells = j.hues.wells; }
  if (j.hues.farSecond !== undefined) { if (!isNum(j.hues.farSecond) || j.hues.farSecond < 0 || j.hues.farSecond > 1) throw new RuleSetError('hues.farSecond', 'expected a chance 0–1'); out.hues.farSecond = j.hues.farSecond; }
  if (j.mids !== undefined) out.mids = loosenRange(j.mids, 'mids', 0, 64);
  if (j.caps !== undefined) {
    out.caps = {};
    for (const [k, v] of Object.entries(j.caps)) {
      if (k !== 'farFamily') band(k, `caps.${k}`);
      if (!Number.isInteger(v) || (v as number) < 0) throw new RuleSetError(`caps.${k}`, 'expected a non-negative integer');
      (out.caps as any)[k] = v;
    }
  }
  if (j.accent !== undefined) {
    out.accent = { count: loosenRange(j.accent.count, 'accent.count', 0, 8), band: band(j.accent.band, 'accent.band'), chroma: range(j.accent.chroma, 'accent.chroma', 0, 0.4) };
    if (j.accent.hueRange !== undefined) out.accent.hueRange = range(j.accent.hueRange, 'accent.hueRange', 0, 360);
  }
  if (j.neighbours.smallPiece !== undefined) {
    const sp = j.neighbours.smallPiece;
    if (!isNum(sp.belowMm) || !isNum(sp.factor) || sp.factor < 0 || sp.factor > 1) throw new RuleSetError('neighbours.smallPiece', 'expected { belowMm, factor 0–1 }');
    out.neighbours.smallPiece = { belowMm: sp.belowMm, factor: sp.factor };
  }
  if (j.neighbours.bodyDL !== undefined) { if (!isNum(j.neighbours.bodyDL) || j.neighbours.bodyDL < 0 || j.neighbours.bodyDL > 1) throw new RuleSetError('neighbours.bodyDL', 'expected 0–1'); out.neighbours.bodyDL = j.neighbours.bodyDL; }
  if (j.neighbours.bodyDE !== undefined) { if (!isNum(j.neighbours.bodyDE) || j.neighbours.bodyDE < 0) throw new RuleSetError('neighbours.bodyDE', 'expected ≥ 0'); out.neighbours.bodyDE = j.neighbours.bodyDE; }
  if (j.separatorDL !== undefined) { if (!isNum(j.separatorDL) || Math.abs(j.separatorDL) > 0.5) throw new RuleSetError('separatorDL', 'expected −0.5 to 0.5'); out.separatorDL = j.separatorDL; }
  if (j.minDE !== undefined) { if (!isNum(j.minDE) || j.minDE < 0) throw new RuleSetError('minDE', 'expected ≥ 0'); out.minDE = j.minDE; }
  if (j.neutralDark !== undefined) { if (!Number.isInteger(j.neutralDark) || j.neutralDark < 0) throw new RuleSetError('neutralDark', 'expected a non-negative integer'); out.neutralDark = j.neutralDark; }
  if (j.separator !== undefined) {
    if (!['ground-like', 'dark', 'none'].includes(j.separator)) throw new RuleSetError('separator', 'unknown separator mode');
    out.separator = j.separator;
  }
  return out;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lr = (l: Loosen<Range>, t: number): Range => [lerp(l.strict[0], l.loose[0], t), lerp(l.strict[1], l.loose[1], t)];
const roundR = (r: Range): Range => [Math.round(r[0]), Math.round(r[1])];

export function layerWildness(w: Wildness): Record<Layer, number> {
  const out = {} as Record<Layer, number>;
  for (const l of LAYERS) out[l] = clamp01(typeof w === 'number' ? w : (w[l] ?? 0));
  return out;
}

export function resolveRuleSet(rule: RuleSet, wildness: Wildness): Resolved {
  const w = layerWildness(wildness);
  const bands: Resolved['bands'] = {};
  for (const [k, v] of Object.entries(rule.bands)) bands[k as Band] = lr(v!, w.lightness);
  const listedMids = MID_BANDS.filter(b => bands[b]).length;
  const midsMax = rule.mids ? Math.round(lerp(rule.mids.strict[1], rule.mids.loose[1], w.lightness)) : (listedMids ? Infinity : 0);
  const out: Resolved = {
    groundBand: rule.ground.band, groundChroma: lr(rule.ground.chroma, w.ground),
    bands, midsMax, caps: { ...(rule.caps ?? {}) },
    families: roundR(lr(rule.hues.families, w.hue)), familiesLoose: [...rule.hues.families.loose] as Range, spacing: rule.hues.spacing,
    familyWidth: lerp(rule.hues.familyWidth.strict, rule.hues.familyWidth.loose, w.hue),
    wells: (rule.hues.wells ?? 0) * (1 - 0.5 * w.hue),
    // far second families only on neutral grounds (Gemini review): on a coloured ground they clash
    farSecond: rule.ground.chroma.strict[1] > 0.03 ? 0 : rule.hues.farSecond ?? 0,
    body: lr(rule.chroma.body, w.chroma),
    accentCount: rule.accent ? roundR(lr(rule.accent.count, w.chroma)) : [0, 0],
    accentChroma: rule.accent ? [...rule.accent.chroma] as Range : [0, 0],
    minDL: lerp(rule.neighbours.minDL.strict, rule.neighbours.minDL.loose, w.contrast),
    smallPiece: rule.neighbours.smallPiece ?? { belowMm: 20, factor: 0.5 },
    minDE: (rule.minDE ?? 0.04) * (1 - 0.5 * w.contrast),
    separator: rule.separator ?? 'ground-like',
    separatorDL: rule.separatorDL,
    bodyDL: 0, bodyDE: rule.neighbours.bodyDE ?? 0.06,
    neutralDark: rule.neutralDark ?? 0,
  };
  if (rule.hues.range) out.hueRange = [...rule.hues.range] as Range;
  if (rule.accent) { out.accentBand = rule.accent.band; if (rule.accent.hueRange) out.accentHueRange = [...rule.accent.hueRange] as Range; }
  out.bodyDL = Math.min(out.minDL, rule.neighbours.bodyDL ?? out.minDL * 0.5);
  return out;
}
