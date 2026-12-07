// normalizeSeq never changes the arrangement (plan 2 Global Constraints; final review I2). Fuzzed
// recipes, each with 2–4 unstamped erasures at real edge midpoints (so they interact), build the
// same before and after normalising: hash, face areas and edge count compared.

import { expect, test } from 'vitest';
import type { Curve } from '../../src/kernel/curves';
import { FUZZ_PRESETS, mulberry32, randomGeometry } from '../../src/kernel/fuzz';
import { buildArrangement, GeometryError, normalizeSeq, toLattice, type EdgeRef, type Geometry, type Vec2 } from '../../src/kernel/index';

const COUNT = 140;

const mid = (c: Curve): Vec2 => {
  if (c.kind === 'seg') return [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2];
  const t = (c.t0 + c.t1) / 2;
  return [c.c[0] + c.r * Math.cos(t), c.c[1] + c.r * Math.sin(t)];
};
const sig = (g: Geometry): string => {
  const a = buildArrangement(g);
  return `${a.hash}|${a.torus.faces.map(f => f.areaMm2.toFixed(3)).sort().join(',')}|${a.torus.edges.length}`;
};

test(`normalizeSeq keeps the arrangement: ${COUNT} fuzzed recipes with unstamped erasures`, () => {
  const rng = mulberry32(7);
  const diffs: number[] = [];
  let tried = 0;
  for (let k = 0; k < COUNT; k++) {
    const g0 = randomGeometry(rng, FUZZ_PRESETS[k % FUZZ_PRESETS.length]);
    const base: Geometry = { ...g0, erasures: [] };
    let a;
    try { a = buildArrangement(base); } catch (e) { if (e instanceof GeometryError) continue; throw e; }
    const real = a.planar.edges.filter(e => !e.virtual);
    if (real.length < 3) continue;
    const n = 2 + Math.floor(rng() * 3);
    const erasures: EdgeRef[] = [];
    for (let i = 0; i < n; i++) {
      const e = real[Math.floor(rng() * real.length)];
      erasures.push({ stroke: e.stroke, near: toLattice(g0.skeleton, mid(e.curve)) });
    }
    const g: Geometry = { ...base, erasures };
    let before: string;
    try { before = sig(g); } catch (e) { if (e instanceof GeometryError) continue; throw e; }
    tried++;
    if (sig(normalizeSeq(g)) !== before) diffs.push(k);
  }
  expect(tried).toBeGreaterThan(COUNT / 2);
  expect(diffs).toEqual([]);
});
