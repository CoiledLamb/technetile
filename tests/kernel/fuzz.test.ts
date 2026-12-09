// Robustness (spec §7.5, plan Task 10): 5000 fuzzed recipes, seed 1, across the six presets. Every
// one must build, stay JSON-lossless, tile the period exactly, satisfy the torus Euler relation and
// locate each face's interior point to that face. A failure prints the index and the recipe JSON.
// The fast tier checks the first 1000 of the same sequence; the full tier (TEST_TIER=full) all 5000.

import { expect, test } from 'vitest';
import { FUZZ_PRESETS, mulberry32, randomGeometry } from '../../src/kernel/fuzz';
import { buildArrangement, locateFace, type Arrangement, type Geometry, type TorusFace } from '../../src/kernel/index';
import { cleanDeep } from './helpers';
import { FULL_TIER } from '../tier';

const COUNT = FULL_TIER ? 5000 : 1000;
const chi = (f: TorusFace) => (f.wraps.length === 0 ? 1 : 0) - f.holeCount;

function check(geom: Geometry): string | null {
  let a: Arrangement;
  try { a = buildArrangement(geom); } catch (e) { return `throws: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`; }
  if (!cleanDeep(a)) return 'non-finite number or −0 in the output';
  const { A, B } = a.period;
  const period = Math.abs(A[0] * B[1] - A[1] * B[0]);
  const sum = a.torus.faces.reduce((s, f) => s + f.areaMm2, 0);
  if (!(Math.abs(sum - period) <= 1e-9 * period)) return `face areas sum to ${sum}, period area ${period}`;
  const t = a.torus;
  const euler = t.eulerVertexCount - t.edges.length + t.faces.reduce((s, f) => s + chi(f), 0);
  if (euler !== 0) return `Euler V − E + Σχ = ${euler}`;
  for (const f of t.faces) {
    const k = locateFace(a, f.interiorPoint);
    if (k !== f.id) return `face ${f.id}: interiorPoint [${f.interiorPoint}] locates to ${k}`;
  }
  return null;
}

test(`robustness: ${COUNT} fuzzed recipes build and pass the invariants`, () => {
  const rng = mulberry32(1);
  const failures: string[] = [];
  const times: { k: number; ms: number }[] = [];
  for (let k = 0; k < COUNT; k++) {
    const geom = randomGeometry(rng, FUZZ_PRESETS[k % FUZZ_PRESETS.length]);
    const t0 = performance.now();
    const why = check(geom);
    times.push({ k, ms: performance.now() - t0 });
    if (why) failures.push(`#${k}: ${why}\n${JSON.stringify(geom)}`);
  }
  times.sort((x, y) => y.ms - x.ms);
  const total = times.reduce((s, x) => s + x.ms, 0);
  console.log(`robustness: ${COUNT} recipes, ${failures.length} failures, ${(total / 1000).toFixed(1)} s checking; slowest: ${times.slice(0, 5).map(x => `#${x.k} ${x.ms.toFixed(1)} ms`).join(', ')}`);
  for (const f of failures.slice(0, 10)) console.log(f);
  expect(failures).toEqual([]);
}, 600_000);
