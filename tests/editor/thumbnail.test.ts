import { describe, expect, test } from 'vitest';
import { sceneOf } from '../../src/editor/scene';
import { thumbnailSvg } from '../../src/editor/thumbnail';
import { GREY_CUBE } from '../../src/editor/recipe';
import { buildArrangement } from '../../src/kernel';
import type { Geometry } from '../../src/kernel';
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

  test('spanCells and sizePx are honoured', () => {
    const g = GREY_CUBE.geometry;
    const svg = thumbnailSvg(buildArrangement(g), g.skeleton, { sizePx: 96, spanCells: 3 });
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
});
