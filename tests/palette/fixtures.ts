// Hand-written placements (spec §8.4) and a test rule-set builder. No colours.
import type { PlacementInfo, RuleSet } from '../../src/palette/types';
import { validateRuleSet } from '../../src/palette/ruleset';

export const checker2: PlacementInfo = {
  slots: [{ id: 'a', area: 0.5, pieceSize: 300 }, { id: 'b', area: 0.5, pieceSize: 300 }],
  adjacency: [{ a: 'a', b: 'b', length: 600 }],
};
export const runningBond3: PlacementInfo = {
  slots: [{ id: 'field', area: 0.7, pieceSize: 200 }, { id: 'half', area: 0.3, pieceSize: 200 }, { id: 'grout', area: 0, pieceSize: 0, role: 'separator' }],
  adjacency: [{ a: 'field', b: 'half', length: 400 }],
};
const ring = ['s1', 's2', 's3', 's4', 's5', 's6'];
export const star: PlacementInfo = {
  slots: [{ id: 'ground', area: 0.55, pieceSize: 150 }, ...ring.map(id => ({ id, area: 0.075, pieceSize: 60 }))],
  adjacency: [
    ...ring.map(id => ({ a: 'ground', b: id, length: 200 })),
    ...ring.map((id, i) => { const n = ring[(i + 1) % 6]; return id < n ? { a: id, b: n, length: 80 } : { a: n, b: id, length: 80 }; }),
  ],
};
const ids4 = ['c1', 'c2', 'c3', 'c4'];
const complete = (ids: string[], length: number) => ids.flatMap((a, i) => ids.slice(i + 1).map(b => ({ a, b, length })));
export const chips: PlacementInfo = {
  slots: ids4.map((id, i) => ({ id, area: i === 0 ? 0.4 : 0.2, pieceSize: 12 })),
  adjacency: complete(ids4, 50),
};
export const clique4: PlacementInfo = {
  slots: ['q1', 'q2', 'q3', 'q4'].map(id => ({ id, area: 0.25, pieceSize: 100 })),
  adjacency: complete(['q1', 'q2', 'q3', 'q4'], 100),
};
export const bare: PlacementInfo = {
  slots: ['x', 'y', 'z'].map(id => ({ id, area: 0, pieceSize: 0 })),
  adjacency: [],
};
export const FIXTURES = { checker2, runningBond3, star, chips, clique4, bare };

/** A 3-band test rule-set (light / mid / dark), minDL 0.2, with overrides merged shallowly. */
export function testRule(over: Record<string, unknown> = {}): RuleSet {
  return validateRuleSet({
    id: 'test', name: 'test', about: 'test rule-set', version: 1, evidence: [],
    ground: { band: 'light', chroma: { strict: [0, 0.02], loose: [0, 0.04] } },
    bands: {
      light: { strict: [0.85, 0.95], loose: [0.8, 0.96] },
      mid: { strict: [0.55, 0.65], loose: [0.5, 0.7] },
      dark: { strict: [0.2, 0.3], loose: [0.15, 0.35] },
    },
    hues: { families: { strict: [2, 3], loose: [1, 4] }, spacing: 'free', familyWidth: { strict: 12, loose: 30 } },
    chroma: { body: { strict: [0.06, 0.12], loose: [0.02, 0.16] } },
    accent: { count: { strict: [1, 1], loose: [0, 2] }, band: 'mid', chroma: [0.12, 0.2] },
    neighbours: { minDL: { strict: 0.2, loose: 0.12 } },
    ...over,
  });
}
