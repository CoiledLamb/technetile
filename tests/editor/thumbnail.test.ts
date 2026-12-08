import { describe, expect, test } from 'vitest';
import { sceneOf } from '../../src/editor/scene';
import { bbox } from '../../src/kernel/curves';
import { periodCopies } from '../../src/editor/copies';
import { loadLibrary } from '../../src/ui/library';
import { curveD, stabiliserOrder, thumbnailCentre, thumbnailSvg } from '../../src/editor/thumbnail';
import { GREY_CUBE } from '../../src/editor/recipe';
import { buildArrangement } from '../../src/kernel';
import type { Geometry, Skeleton, Vec2 } from '../../src/kernel';
import { starters } from './starters';

const viewBoxOf = (svg: string): number[] => svg.match(/viewBox="([^"]+)"/)![1].split(' ').map(Number);
const commands = (svg: string): number => (svg.match(/d="([^"]*)"/)![1].match(/M/g) ?? []).length;

describe('thumbnailSvg', () => {
  test('a square grey cube: one viewBox, square, centred on the cell', () => {
    const svg = thumbnailSvg(buildArrangement(GREY_CUBE.geometry), GREY_CUBE.geometry.skeleton);
    const [x, y, w, h] = viewBoxOf(svg);
    expect(w).toBe(h);
    expect(w).toBeCloseTo(600, 6);
    expect(x + w / 2).toBeCloseTo(150, 6);
    expect(-(y + h / 2)).toBeCloseTo(150, 6);
  });

  test('spanPeriods and sizePx are honoured', () => {
    const g = GREY_CUBE.geometry;
    const svg = thumbnailSvg(buildArrangement(g), g.skeleton, { sizePx: 96, spanPeriods: 3 });
    expect(viewBoxOf(svg)[2]).toBeCloseTo(900, 6);
    expect(svg).toContain('width="96" height="96"');
  });

  test('every starter renders: one <svg>, at least one path, currentColor, no NaN', () => {
    expect(starters.length).toBeGreaterThan(0);
    for (const s of starters) {
      const svg = thumbnailSvg(buildArrangement(s.geometry), s.geometry.skeleton);
      expect(svg.match(/<svg/g), s.name).toHaveLength(1);
      expect(svg, s.name).toContain('<path');
      expect(svg, s.name).toContain('stroke="currentColor"');
      expect(svg, s.name).toContain('fill="none"');
      expect(svg, s.name).toContain('vector-effect="non-scaling-stroke"');
      expect(svg, s.name).not.toMatch(/NaN|Infinity|undefined/);
      expect(commands(svg), s.name).toBeGreaterThan(0);
    }
  });

  test('the window holds whole neighbours: a hexagon starter draws edges from more than one period copy', () => {
    const hex = starters.filter(s => s.geometry.skeleton.lattice === 'hexagon');
    expect(hex.length).toBeGreaterThan(0);
    for (const s of hex) {
      const g: Geometry = s.geometry;
      const arr = buildArrangement(g);
      const oneCopy = sceneOf(arr).edges.reduce((n, e) => n + e.curves.length, 0); // every copy draws all of these
      expect(commands(thumbnailSvg(arr, g.skeleton)), s.name).toBeGreaterThan(oneCopy);
    }
  });
  test('the window is covered: every edge piece meeting it is drawn at its translate (plain hexagon, large-period starters)', () => {
    const plainHex: Geometry = { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, lattice: 'hexagon' } };
    const cases = [{ name: 'plain hexagon', geometry: plainHex }, ...starters.filter(s => s.geometry.repeat[0] > 1 || s.geometry.repeat[1] > 1)];
    expect(cases.length).toBeGreaterThan(1);
    for (const { name, geometry: g } of cases) {
      const arr = buildArrangement(g);
      const svg = thumbnailSvg(arr, g.skeleton);
      const d = svg.match(/d="([^"]*)"/)![1];
      const [x, y, w] = viewBoxOf(svg);
      const lo: [number, number] = [x, -(y + w)], hi: [number, number] = [x + w, -y];
      const { A, B } = arr.period;
      let needed = 0;
      for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
        const dx = i * A[0] + j * B[0], dy = i * A[1] + j * B[1];
        for (const e of sceneOf(arr).edges) for (const c of e.curves) {
          const [bl, bh] = bbox(c);
          if (bh[0] + dx < lo[0] || bl[0] + dx > hi[0] || bh[1] + dy < lo[1] || bl[1] + dy > hi[1]) continue;
          needed++;
          expect(d.includes(curveD(c, dx, dy)), `${name}: copy ${i},${j}`).toBe(true);
        }
      }
      expect(needed, name).toBeGreaterThan(0);
      // and the copies drawn are exactly the ones periodCopies reports for the window
      const drawn = periodCopies(arr.period, lo, hi).length * sceneOf(arr).edges.reduce((n, e) => n + e.curves.length, 0);
      expect(commands(svg), name).toBe(drawn);
    }
  });

  test.each<[string, Skeleton, number, number, number, [number, number]?]>([
    ['oblong 600x300', { lattice: 'square', cellMm: [600, 300], rotationDeg: 0, drop: [0, 1] }, 300, 150, 1200],
    ['rotated 45 degrees', { lattice: 'square', cellMm: [300, 300], rotationDeg: 45, drop: [0, 1] }, 0, 300 * Math.SQRT1_2, 600],
    ['repeat 4x4 of a 100 mm cell (period 400)', { lattice: 'square', cellMm: [100, 100], rotationDeg: 0, drop: [0, 1] }, 200, 200, 800, [4, 4]],
  ])('%s: viewBox is is centred on the middle of the period at the lattice origin, side 2 x its longer side', (_n, skeleton, cx, cy, side, repeat) => {
    const g: Geometry = { ...GREY_CUBE.geometry, skeleton, repeat: repeat ?? [1, 1] };
    const [x, y, w, h] = viewBoxOf(thumbnailSvg(buildArrangement(g), skeleton));
    expect(w).toBeCloseTo(side, 6);
    expect(h).toBeCloseTo(side, 6);
    expect(x + w / 2).toBeCloseTo(cx, 5);
    expect(-(y + h / 2)).toBeCloseTo(cy, 5);
  });

  test('arcs become A commands: radius, large-arc flag, sweep 0 (y flip); a full circle is two halves', () => {
    expect(curveD({ kind: 'arc', c: [0, 0], r: 10, t0: 0, t1: Math.PI / 2 }, 0, 0)).toBe('M10 0A10 10 0 0 0 0 -10');
    expect(curveD({ kind: 'arc', c: [0, 0], r: 10, t0: 0, t1: 1.5 * Math.PI }, 0, 0)).toBe('M10 0A10 10 0 1 0 0 10');
    expect(curveD({ kind: 'arc', c: [5, 5], r: 10, t0: 0, t1: 2 * Math.PI }, 1, 2)).toBe('M16 -7A10 10 0 1 0 -4 -7A10 10 0 1 0 16 -7');
    expect(curveD({ kind: 'seg', a: [1, 2], b: [3, 4] }, 10, 20)).toBe('M11 -22L13 -24');
    expect(starters.some(s => thumbnailSvg(buildArrangement(s.geometry), s.geometry.skeleton).includes('A'))).toBe(true);
  });
  describe('the centre is the most symmetric motif', () => {
    const lib = loadLibrary();
    const geom = (name: string): Geometry => lib.find(s => s.name === name)!.recipe.geometry;
    const plainHex: Geometry = { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, lattice: 'hexagon' } };
    const cases: [string, Geometry, 'face' | 'vertex'][] = [
      ['grey cube', GREY_CUBE.geometry, 'face'],
      ['plain hexagon', plainHex, 'face'],
      ['Hexagon', geom('Hexagon'), 'face'],
      ['Hex and penny', geom('Hex and penny'), 'face'],
      ['Interlaced circles', geom('Interlaced circles'), 'face'],
      ['Tumbling blocks', geom('Tumbling blocks'), 'vertex'],
    ];
    // p is the lattice translate of some point in `pts`
    const isLatticeCopy = (arr: ReturnType<typeof buildArrangement>, p: Vec2, pts: Vec2[]): boolean => {
      const { A, B } = arr.period;
      const det = A[0] * B[1] - A[1] * B[0];
      return pts.some(q => {
        const dx = p[0] - q[0], dy = p[1] - q[1];
        const u = (dx * B[1] - dy * B[0]) / det, v = (A[0] * dy - A[1] * dx) / det;
        return Math.abs(u - Math.round(u)) < 1e-6 && Math.abs(v - Math.round(v)) < 1e-6;
      });
    };
    test.each(cases.map(([name, g, kind]) => ({ name, g, kind })))('$name: fixed by the maximum stabiliser order, and a $kind centre', ({ g, kind }) => {
      const arr = buildArrangement(g);
      const c = thumbnailCentre(arr);
      const faces = arr.torus.faces.map(f => f.centroid), verts = arr.torus.realVertices;
      const best = Math.max(...[...faces, ...verts].map(p => stabiliserOrder(arr, p)));
      expect(stabiliserOrder(arr, c)).toBe(best);
      expect(isLatticeCopy(arr, c, kind === 'face' ? faces : verts)).toBe(true);
      if (kind === 'vertex') expect(isLatticeCopy(arr, c, faces) && stabiliserOrder(arr, c) === best).toBe(false); // a face with the same order would have won
    });
    test('grey cube: the centre of the square; Hex and penny: the corner-free penny', () => {
      const cube = thumbnailCentre(buildArrangement(GREY_CUBE.geometry));
      expect(cube[0]).toBeCloseTo(150, 6);
      expect(cube[1]).toBeCloseTo(150, 6);
      const arr = buildArrangement(geom('Hex and penny'));
      const c = thumbnailCentre(arr);
      expect(arr.torus.faces.some(f => f.minAngleDeg === 180 && isLatticeCopy(arr, c, [f.centroid]))).toBe(true); // a circle: no corners
    });
    test('the thumbnail is framed on that centre', () => {
      const g = geom('Hex and penny');
      const arr = buildArrangement(g);
      const [x, y, w, h] = viewBoxOf(thumbnailSvg(arr, g.skeleton));
      const c = thumbnailCentre(arr);
      expect(x + w / 2).toBeCloseTo(c[0], 6);
      expect(-(y + h / 2)).toBeCloseTo(c[1], 6);
    });
  });
});
