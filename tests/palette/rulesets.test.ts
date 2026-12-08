import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { paletteDistance, rerollFloor } from '../../src/palette/distance';
import { generate } from '../../src/palette/generate';
import { validateRuleSet } from '../../src/palette/ruleset';
import { RULESETS } from '../../src/palette/rulesets/index';
import type { OKLCH, PaletteResult, PlacementInfo, RuleSet } from '../../src/palette/types';
import { FIXTURES, runningBond3, star } from './fixtures';

const DIR = new URL('../../src/palette/rulesets/', import.meta.url);
const GOLDEN = new URL('golden.json', import.meta.url);
/** Frozen 2026-12-08 from the first passing run: measured minimum ÷ 1.25 (see commit message). */
const RULESET_FLOOR = 0.053; // 0.0672 (ink-and-kin ~ bimodal-mosaic) ÷ 1.25, after the colour tuning pass
const pal = (r: PaletteResult): Record<string, OKLCH> => Object.fromEntries(Object.entries(r.colours).map(([k, v]) => [k, v.oklch]));

const vector = (r: RuleSet) => JSON.stringify([r.ground.band, Object.keys(r.bands).sort(), r.mids?.strict, r.hues.families.strict, r.hues.spacing,
  r.accent?.count.strict ?? null, r.separator ?? 'ground-like', !!r.hues.range, r.minDE ?? 0.04]);

describe('authored rule-sets', () => {
  test('there are seven', () => expect(RULESETS).toHaveLength(7));
  test('every rule-set validates and ids are unique', () => {
    for (const f of readdirSync(DIR).filter(f => f.endsWith('.json'))) expect(() => validateRuleSet(JSON.parse(readFileSync(new URL(f, DIR), 'utf8')))).not.toThrow();
    expect(new Set(RULESETS.map(r => r.id)).size).toBe(RULESETS.length);
  });
  test('no colour literals', () => {
    for (const f of readdirSync(DIR).filter(f => f.endsWith('.json'))) {
      const raw = readFileSync(new URL(f, DIR), 'utf8');
      expect(raw).not.toMatch(/#[0-9a-f]{3,8}\b|\b(rgb|hsl|hwb|lab|lch|oklch|oklab)a?\(/i);
    }
  });
  test('structure vectors are pairwise distinct', () => expect(new Set(RULESETS.map(vector)).size).toBe(RULESETS.length));

  test('rule-sets roll apart', () => {
    const rolls = RULESETS.map(r => Array.from({ length: 50 }, (_, i) => pal(generate(r, star, i + 1))));
    let min = Infinity, pair = '';
    for (let i = 0; i < RULESETS.length; i++) for (let j = i + 1; j < RULESETS.length; j++) {
      let s = 0; for (let k = 0; k < 50; k++) s += paletteDistance(rolls[i][k], rolls[j][k]);
      if (s / 50 < min) { min = s / 50; pair = `${RULESETS[i].id} ~ ${RULESETS[j].id}`; }
    }
    console.log(`rule-sets roll apart: min mean distance ${min.toFixed(4)} (${pair})`);
    expect(min).toBeGreaterThan(RULESET_FLOOR);
  });

  test('consecutive rerolls differ', () => {
    const fx: [string, PlacementInfo][] = Object.entries(FIXTURES);
    for (const r of RULESETS) for (const [name, p] of fx) {
      const ds: number[] = [];
      let prev = pal(generate(r, p, 1));
      for (let n = 2; n <= 101; n++) { const cur = pal(generate(r, p, n)); ds.push(paletteDistance(prev, cur)); prev = cur; }
      ds.sort((a, b) => a - b);
      const floor = rerollFloor(p.slots.filter(s => s.role !== 'separator').length, r);
      expect(ds[50], `${r.id} on ${name}`).toBeGreaterThan(floor);
      let last = generate(r, p, 1);
      for (let n = 2; n <= 21; n++) {
        const cur = generate(r, p, last.seed + 1, { avoid: [pal(last)] });
        if (!cur.report.notes.includes('reroll stayed close to a recent palette')) expect(paletteDistance(pal(cur), pal(last)), `${r.id} on ${name} avoid`).toBeGreaterThanOrEqual(floor);
        last = cur;
      }
    }
  });

  test('golden', () => {
    const now: Record<string, [number, number, number][]> = {};
    for (const r of RULESETS) for (const seed of [1, 2, 3]) for (const [fname, p] of [['star', star], ['runningBond3', runningBond3]] as const) {
      const res = generate(r, p, seed);
      now[`${r.id}/${seed}/${fname}`] = p.slots.map(s => res.colours[s.id].srgb8);
    }
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
    if (env.UPDATE_GOLDEN || !existsSync(GOLDEN)) writeFileSync(GOLDEN, JSON.stringify(now, null, 0).replace(/\],"/g, '],\n"') + '\n');
    expect(now).toEqual(JSON.parse(readFileSync(GOLDEN, 'utf8')));
  });

  test('speed', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const p: PlacementInfo = { slots: ids.map((id, i) => ({ id, area: (12 - i) / 78, pieceSize: 80 })), adjacency: [] };
    for (let i = 0; i < 12 && p.adjacency.length < 30; i++) for (let j = i + 1; j < 12 && p.adjacency.length < 30; j++) if ((i + j) % 3 !== 0) p.adjacency.push({ a: ids[i], b: ids[j], length: 50 });
    const r = RULESETS.find(x => x.id === 'high-fire-five')!;
    const t: number[] = [];
    for (let k = 0; k < 200; k++) { const t0 = performance.now(); generate(r, p, k + 1); t.push(performance.now() - t0); }
    t.sort((a, b) => a - b);
    console.log(`generate 12 slots / 30 edges: median ${t[100].toFixed(3)} ms`);
    expect(t[100]).toBeLessThan(16);
  });
});
