import { describe, expect, test } from 'vitest';
import { sceneOf } from '../../src/editor/scene';
import { buildArrangement } from '../../src/kernel';
import { arc, circleInTile, g, greyCube, poured, runningBond, seg, withStrokes } from '../kernel/helpers';
import { starters } from './starters';

describe('sceneOf', () => {
  test('running bond: one face, its 3 torus edges (kernel truth; the brief said 2), no guides', () => {
    const s = sceneOf(buildArrangement(runningBond()));
    expect(s.faces).toHaveLength(1);
    expect(s.edges).toHaveLength(3);
    expect(s.guides).toEqual([]);
    expect(s.outline).toHaveLength(4);
  });
  test('a guide stroke is in guides, not edges', () => {
    const geom = withStrokes(greyCube(), [{ ...seg('gd', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 1])), guide: true }]);
    const plain = sceneOf(buildArrangement(greyCube()));
    const s = sceneOf(buildArrangement(geom));
    expect(s.guides).toHaveLength(1);
    expect(s.edges).toHaveLength(plain.edges.length);
  });
  test('virtual edges never appear', () => {
    for (const st of starters) {
      const arr = buildArrangement(st.geometry);
      const real = new Set(arr.planar.edges.filter(e => !e.virtual).map(e => e.curve));
      for (const e of sceneOf(arr).edges) for (const c of e.curves) expect(real.has(c)).toBe(true);
    }
  });
  test('poured with an r145 circle: the face is a sliver', () => {
    const geom = { ...circleInTile(145), erasures: poured().erasures };
    const s = sceneOf(buildArrangement(geom));
    expect(s.faces.some(f => f.sliver)).toBe(true);
    expect(sceneOf(buildArrangement({ ...circleInTile(75), erasures: poured().erasures })).faces.every(f => !f.sliver)).toBe(true);
    void arc;
  });
  test('every face of every starter has rings, and a role per edge', () => {
    for (const st of starters) {
      const s = sceneOf(buildArrangement(st.geometry));
      expect(s.faces.length).toBeGreaterThan(0);
      for (const f of s.faces) { expect(f.rings.length).toBeGreaterThan(0); for (const r of f.rings) expect(r.length).toBeGreaterThan(2); }
      for (const e of s.edges) expect(['joint', 'inlay', 'groove']).toContain(e.role);
    }
  });
});
