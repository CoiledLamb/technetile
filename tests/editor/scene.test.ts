import { readFileSync } from 'node:fs';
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
  test('the outline is the repeat unit at the lattice origin, not the kernel\'s offset frame F', () => {
    const arr = buildArrangement(runningBond());
    const { A, B, O } = arr.period;
    expect(Math.hypot(O[0], O[1])).toBeGreaterThan(1); // F sits off the origin on purpose
    const o = sceneOf(arr).outline;
    expect(o[0]).toEqual([0, 0]); // a brick corner: every corner is a lattice node
    expect(o[1]).toEqual([A[0], A[1]]);
    expect(o[2]).toEqual([A[0] + B[0], A[1] + B[1]]);
    expect(o[3]).toEqual([B[0], B[1]]);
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
  test('Hex Truchet on the triangle lattice: wide pieces, their 0° cusps marked as points, not whole pieces', () => {
    const truchet = JSON.parse(readFileSync(new URL('../../starters/library/hex-truchet.json', import.meta.url), 'utf8')).recipe.geometry;
    const arr = buildArrangement({ ...truchet, skeleton: { ...truchet.skeleton, lattice: 'triangle' } });
    const s = sceneOf(arr);
    expect(s.faces.filter(f => f.sliver)).toHaveLength(6); // the warning still counts them
    expect(s.faces.filter(f => f.thin)).toEqual([]);       // but none is thin: the tint stays off
    const cusps = arr.torus.faces.flatMap(f => f.corners.filter(c => c.angleDeg < 15).map(c => ({ face: f.id, at: c.at })));
    expect(cusps.length).toBeGreaterThan(0);
    expect(s.sharp).toEqual(cusps);
    expect(new Set(s.sharp.map(c => c.face))).toEqual(new Set(s.faces.filter(f => f.sliver).map(f => f.id)));
  });
  test('the grey cube has no sharp corners; the r145 pour is thin', () => {
    expect(sceneOf(buildArrangement(greyCube())).sharp).toEqual([]);
    const pour = sceneOf(buildArrangement({ ...circleInTile(145), erasures: poured().erasures }));
    expect(pour.faces.some(f => f.thin)).toBe(true);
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
