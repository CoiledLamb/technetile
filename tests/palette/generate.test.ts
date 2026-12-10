import { describe, expect, test } from 'vitest';
import { generate, PaletteInputError } from '../../src/palette/generate';
import { deltaE } from '../../src/palette/colour';
import type { PlacementInfo } from '../../src/palette/types';
import { FIXTURES, star, testRule } from './fixtures';

const rule = testRule();

describe('generate', () => {
  test('single slot', () => {
    const res = generate(rule, { slots: [{ id: 'a', area: 1, pieceSize: 0 }], adjacency: [] }, 1);
    expect(res.ground).toBe('a'); expect(res.accents).toEqual([]);
    expect(Object.keys(res.colours)).toEqual(['a']);
    expect(res.report.notes).toContain('too few slots for an accent');
  });
  test('all locked', () => {
    const locked = Object.fromEntries(star.slots.map((s, i) => [s.id, { L: 0.3 + i * 0.08, C: 0.05, h: i * 40 }]));
    const res = generate(rule, star, 3, { locked });
    for (const [id, c] of Object.entries(locked)) {
      const o = res.colours[id].oklch;
      expect(Math.abs(o.L - c.L)).toBeLessThan(1e-12); expect(Math.abs(o.C - c.C)).toBeLessThan(1e-12); expect(Math.abs(o.h - c.h)).toBeLessThan(1e-12);
    }
    for (const g of res.report.unmetGaps) expect(Math.abs(locked[g.a].L - locked[g.b].L)).toBeCloseTo(g.dL, 12);
  });
  test('unknown slot in adjacency', () => {
    const p: PlacementInfo = { slots: [{ id: 'a', area: 1, pieceSize: 0 }], adjacency: [{ a: 'a', b: 'ghost', length: 1 }] };
    expect(() => generate(rule, p, 1)).toThrow(PaletteInputError);
    expect(() => generate(rule, p, 1)).toThrow(/ghost/);
  });
  test('duplicate slot id and NaN are rejected', () => {
    expect(() => generate(rule, { slots: [{ id: 'a', area: 1, pieceSize: 0 }, { id: 'a', area: 0, pieceSize: 0 }], adjacency: [] }, 1)).toThrow(PaletteInputError);
    expect(() => generate(rule, { slots: [{ id: 'a', area: NaN, pieceSize: 0 }], adjacency: [] }, 1)).toThrow(PaletteInputError);
  });
  test('no area numbers in output', () => {
    expect(JSON.stringify(generate(rule, star, 1))).not.toMatch(/"(area|share)"/);
  });
  test('every srgb8 channel in 30–240', () => {
    for (const p of Object.values(FIXTURES)) for (let seed = 1; seed <= 50; seed++) for (const w of [0, 1]) {
      const res = generate(rule, p, seed, { wildness: w });
      expect(Object.keys(res.colours).sort()).toEqual(p.slots.map(s => s.id).sort());
      for (const c of Object.values(res.colours)) for (const ch of c.srgb8) { expect(ch).toBeGreaterThanOrEqual(30); expect(ch).toBeLessThanOrEqual(240); }
    }
  });
  test('deterministic', () => expect(generate(rule, star, 7)).toEqual(generate(rule, star, 7)));
  test('changing hueFamilies keeps L', () => {
    // the mineral envelope is hue-dependent and can make minDE nudge L, so it's off for this layer check
    const a = generate(rule, star, 5, { hueFamilies: 2, mineralEnvelope: false }), b = generate(rule, star, 5, { hueFamilies: 3, mineralEnvelope: false });
    const moved = new Set([...a.report.clamped, ...b.report.clamped, ...a.report.notes.join(' ').split(' '), ...b.report.notes.join(' ').split(' ')]);
    for (const id of Object.keys(a.colours)) if (!moved.has(id)) expect(Math.abs(a.colours[id].oklch.L - b.colours[id].oklch.L)).toBeLessThan(1e-12);
  });
  test('minDE respected or noted', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const res = generate(rule, star, seed), ids = Object.keys(res.colours);
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const d = deltaE(res.colours[ids[i]].oklch, res.colours[ids[j]].oklch);
        if (d < 0.04) expect(res.report.notes.some(n => n.includes(ids[i]) && n.includes(ids[j]))).toBe(true);
      }
    }
  });
  test('gaps are reported after clamping', () => {
    const hot = testRule({ ground: { band: 'very-light', chroma: { strict: [0, 0.01], loose: [0, 0.01] } },
      bands: { 'very-light': { strict: [0.97, 0.99], loose: [0.97, 0.99] }, light: { strict: [0.8, 0.85], loose: [0.8, 0.85] } },
      neighbours: { minDL: { strict: 0.1, loose: 0.1 } }, accent: undefined });
    const p: PlacementInfo = { slots: [{ id: 'g', area: 0.8, pieceSize: 100 }, { id: 'f', area: 0.2, pieceSize: 100 }], adjacency: [{ a: 'f', b: 'g', length: 100 }] };
    const res = generate(hot, p, 1);
    expect(res.report.clamped).toContain('g');
    const dL = Math.abs(res.colours.g.oklch.L - res.colours.f.oklch.L);
    expect(res.report.unmetGaps.length > 0).toBe(dL < 0.1);
  });
  test('accent off: no accents', () => expect(generate(rule, star, 1, { accent: false }).accents).toEqual([]));
  test('star strict meets gaps for most seeds', () => {
    let ok = 0; for (let s = 1; s <= 50; s++) if (!generate(rule, star, s).report.unmetGaps.length) ok++;
    expect(ok).toBeGreaterThanOrEqual(45);
  });
});
