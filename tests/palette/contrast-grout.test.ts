// Role-aware contrast and grout as a ground offset (Gemini review, 2026-12-08).
import { describe, expect, test } from 'vitest';
import { generate } from '../../src/palette/generate';
import { deltaE } from '../../src/palette/colour';
import { RULESET_BY_ID } from '../../src/palette/rulesets';
import { resolveRuleSet, RuleSetError } from '../../src/palette/ruleset';
import { star, runningBond3, testRule } from './fixtures';

const twoBand = () => testRule({
  bands: { light: { strict: [0.86, 0.92], loose: [0.8, 0.94] }, dark: { strict: [0.32, 0.4], loose: [0.28, 0.44] } },
  hues: { families: { strict: [3, 3], loose: [1, 4] }, spacing: 'free', familyWidth: { strict: 10, loose: 20 } },
  accent: { count: { strict: [0, 0], loose: [0, 0] }, band: 'dark', chroma: [0.1, 0.12] },
  chroma: { body: { strict: [0.1, 0.13], loose: [0.06, 0.16] } },
});

describe('role-aware contrast', () => {
  test('body↔body defaults to half of minDL, ground↔body keeps it', () => {
    const r = resolveRuleSet(testRule(), 0);
    expect(r.bodyDL).toBeCloseTo(0.1, 12); expect(r.bodyDE).toBeGreaterThan(0);
  });
  test('a two-band set on the star mostly passes: touching wedges may share lightness if their hue differs', () => {
    const rule = twoBand(); const r = resolveRuleSet(rule, 0); let pass = 0;
    for (let s = 1; s <= 100; s++) {
      const res = generate(rule, star, s); if (!res.report.unmetGaps.length) pass++;
      for (const e of star.adjacency) {
        const a = res.colours[e.a].oklch, b = res.colours[e.b].oklch;
        if (e.a === res.ground || e.b === res.ground) continue;
        if (Math.abs(a.L - b.L) < r.bodyDL - 1e-9 && !res.report.unmetGaps.some(g => (g.a === e.a && g.b === e.b) || (g.a === e.b && g.b === e.a)))
          expect(deltaE(a, b)).toBeGreaterThanOrEqual(r.bodyDE - 1e-9);
      }
    }
    expect(pass).toBeGreaterThanOrEqual(80);
  });
  test('ground↔body pairs still need the full minDL', () => {
    const rule = twoBand(); const r = resolveRuleSet(rule, 0);
    for (let s = 1; s <= 50; s++) {
      const res = generate(rule, star, s), g = res.colours[res.ground].oklch;
      for (const e of star.adjacency) if (e.a === res.ground || e.b === res.ground) {
        const o = res.colours[e.a === res.ground ? e.b : e.a].oklch;
        if (Math.abs(o.L - g.L) < r.minDL - 1e-9) expect(res.report.unmetGaps.length).toBeGreaterThan(0);
      }
    }
  });
  test('bodyDL validates', () => expect(() => testRule({ neighbours: { minDL: { strict: 0.2, loose: 0.12 }, bodyDL: -1 } })).toThrow(RuleSetError));
});

describe('grout as a ground offset', () => {
  const sepGap = (id: string, s: number) => { const res = generate(RULESET_BY_ID[id], runningBond3, s); return res.colours.grout.oklch.L - res.colours[res.ground].oklch.L; };
  test('ground-like grout on a light ground sits visibly darker, every roll', () => {
    for (let s = 1; s <= 40; s++) expect(sepGap('high-fire-five', s)).toBeLessThanOrEqual(-0.08);
  });
  test('"none" no longer drops grout into a random band', () => {
    const d = Array.from({ length: 40 }, (_, i) => sepGap('one-ink', i + 1));
    for (const x of d) { expect(x).toBeLessThanOrEqual(-0.08); expect(x).toBeGreaterThanOrEqual(-0.25); }
  });
  test('dark grout on an already-dark ground goes lighter instead of vanishing', () => {
    for (let s = 1; s <= 40; s++) expect(Math.abs(sepGap('inverted-mosaic', s))).toBeGreaterThanOrEqual(0.08);
  });
  test('an explicit separatorDL is used', () => {
    const rule = testRule({ separator: 'ground-like', separatorDL: -0.15 });
    const res = generate(rule, runningBond3, 3);
    expect(res.colours.grout.oklch.L - res.colours[res.ground].oklch.L).toBeCloseTo(-0.15, 2);
  });
  test('grout too close to the ground is reported', () => {
    const res = generate(testRule({ separator: 'ground-like', separatorDL: -0.02 }), runningBond3, 3);
    expect(res.report.notes.some(n => n.includes('grout'))).toBe(true);
  });
});
