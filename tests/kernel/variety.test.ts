// The variety gate (spec §7.5): a release gate. Seed 7, up to 20000 fuzzed recipes across the six
// presets; count the distinct variety hashes of arrangements in which no face is a sliver. The
// guards and the hash are frozen: the gate is never met by loosening them or by special cases.
// Runs in the full tier only (TEST_TIER=full: nightly, manual runs and pushes to main).

import { expect, test } from 'vitest';
import { FUZZ_PRESETS, mulberry32, randomGeometry } from '../../src/kernel/fuzz';
import { buildArrangement, isSliver } from '../../src/kernel/index';
import { FULL_TIER } from '../tier';

const COUNT = 20000;
const TIMEOUT_MS = 90_000;
const BUDGET_MS = 80_000; // stop generating here, leaving headroom inside the test timeout

test.runIf(FULL_TIER)('variety gate: ≥ 300 distinct sliver-free structures', () => {
  const rng = mulberry32(7);
  const start = performance.now();
  const all = new Set<string>();
  const perPreset = FUZZ_PRESETS.map(() => new Set<string>());
  let ran = 0, built = 0, slivered = 0, withNotices = 0;
  for (let k = 0; k < COUNT; k++) {
    if (performance.now() - start > BUDGET_MS) break;
    const p = k % FUZZ_PRESETS.length;
    const geom = randomGeometry(rng, FUZZ_PRESETS[p]);
    ran++;
    const a = buildArrangement(geom);
    built++;
    if (a.notices.length > 0) withNotices++;
    if (a.torus.faces.some(isSliver)) { slivered++; continue; }
    all.add(a.hash);
    perPreset[p].add(a.hash);
  }
  const s = ((performance.now() - start) / 1000).toFixed(1);
  if (ran < COUNT) console.warn(`variety: the ${BUDGET_MS / 1000} s budget truncated the run at ${ran}/${COUNT} recipes; the count covers only those`);
  console.log(`variety: ${all.size} distinct sliver-free hashes; ran ${ran}/${COUNT} in ${s} s, built ${built}, sliver-rejected ${slivered}, with notices ${withNotices}; per preset [${perPreset.map(x => x.size).join(', ')}]`);
  expect(all.size).toBeGreaterThanOrEqual(300);
}, TIMEOUT_MS);
