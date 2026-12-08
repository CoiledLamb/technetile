import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import type { MapName } from '../../src/bake/baker';
import { CC0_URL, exportZip, slug } from '../../src/export/bundle';
import { interleave, planesOf, type MapReader } from '../../src/export/planes';
import { GENERIC } from '../../src/export/presets';
import { aspectError, exportSize, pxPerMetre } from '../../src/export/size';
import { linearToSrgb, srgbToLinear } from '../../src/editor/srgb';
import { GREY_CUBE, parseRecipe, sameRecipe } from '../../src/editor/recipe';
import { createSlotStore } from '../../src/ui/slotStore';
import { loadPresetsFile } from '../../src/ui/presetFile';
import { decodePng } from './decodePng';

class FakeStorage {
  m = new Map<string, string>();
  get length(): number { return this.m.size; }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.m.set(k, v); }
  removeItem(k: string): void { this.m.delete(k); }
}

/** A 3 × 2 fake bake. Baker row 0 is mm y 0 (the image's bottom); texel (x, y) carries x + 10y in its values. */
function fake(w = 3, h = 2): MapReader & { extentMm: [number, number]; reads: MapName[] } {
  const reads: MapName[] = [];
  const at = (x: number, y: number): number => x + 10 * y;
  const fill = (f: (x: number, y: number) => [number, number, number, number]): Float32Array => {
    const d = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4);
    return d;
  };
  const maps: Record<MapName, Float32Array> = {
    albedo: fill((x, y) => [srgbToLinear(at(x, y) / 255), 0.5, 1, 1]),
    // a slope rising toward +y: the normal leans to -y
    normal: fill(() => [0.5, 0.5 - 0.5 * Math.SQRT1_2, 0.5 + 0.5 * Math.SQRT1_2, 1]),
    surface: fill((x, y) => [0, at(x, y) / 100, y === 0 ? 0 : 1, 1]),
    ao: fill((x, y) => [at(x, y) / 100, 0, 0, 1]),
    height: fill((x, y) => [y === 0 ? -2 : 0, 0, 0, 1]),
  };
  return {
    size: [w, h], extentMm: [600, 400], reads,
    read(map, level) { expect(level).toBe(0); reads.push(map); return { w, h, data: maps[map] }; },
  };
}

describe('planes', () => {
  test('rows flip once: image row 0 is the top (mm y max)', () => {
    const p = planesOf(fake());
    // top-left texel is baker (0, 1): at = 10
    expect(Array.from(p.get('albedo.r'))).toEqual([10, 11, 12, 0, 1, 2]);
    expect(Array.from(p.get('metalness'))).toEqual([255, 255, 255, 0, 0, 0]);
  });

  test('albedo is the exact piecewise sRGB of the linear value', () => {
    const p = planesOf(fake());
    expect(p.get('albedo.g')[0]).toBe(Math.round(linearToSrgb(0.5) * 255));
    expect(p.get('albedo.b')[0]).toBe(255);
  });

  test('GL keeps green, DX inverts it; X and Z are shared', () => {
    const p = planesOf(fake());
    const gl = p.get('normal.y.gl')[0], dx = p.get('normal.y.dx')[0];
    expect(gl).toBeLessThan(128);   // leans to -y
    expect(dx).toBeGreaterThan(128);
    expect(gl + dx).toBe(255);
    expect(p.get('normal.x')[0]).toBe(128);
  });

  test('smoothness is one minus roughness', () => {
    const p = planesOf(fake());
    const r = p.get('roughness'), s = p.get('smoothness');
    for (let i = 0; i < r.length; i++) expect(r[i] + s[i]).toBe(255);
  });

  test('height spans 0..65535 over its own range, which is reported in mm', () => {
    const p = planesOf(fake());
    expect(Array.from(p.get('height'))).toEqual([65535, 65535, 65535, 0, 0, 0]);
    expect(p.heightRange()).toEqual({ minMm: -2, maxMm: 0 });
  });

  test('each map is read once, only when needed', () => {
    const f = fake();
    const p = planesOf(f);
    p.get('roughness'); p.get('smoothness'); p.get('metalness'); p.get('albedo.r'); p.get('albedo.b');
    expect(f.reads).toEqual(['surface', 'albedo']);
  });

  test('interleave packs planes in channel order', () => {
    const p = planesOf(fake());
    const d = interleave(p, ['metalness', 'ao', 'one', 'smoothness']);
    expect(Array.from(d.subarray(0, 4))).toEqual([255, 26, 255, 255 - 26]);
  });
});

describe('sizes', () => {
  test('long side is the resolution, short side a multiple of 4 near the aspect', () => {
    expect(exportSize([1500, 1500], 2048)).toEqual([2048, 2048]);
    const s = exportSize([1800, 1039.23], 2048); // a hex-ish √3 aspect
    expect(s[0]).toBe(2048);
    expect(s[1] % 4).toBe(0);
    expect(aspectError([1800, 1039.23], s)).toBeLessThan(0.005);
    expect(exportSize([400, 1200], 1024)).toEqual([340, 1024]);
    expect(pxPerMetre([1500, 1500], [2048, 2048])).toBe(1365);
  });
});

describe('zip', () => {
  const out = exportZip({ maps: fake(), recipe: GREY_CUBE, name: 'Mine 3: Ögee!', preset: GENERIC, shareUrl: 'https://x.test/#r=abc', toolVersion: '1.0.0' });
  const files = unzipSync(out.zip);

  test('names and contents', () => {
    expect(out.fileName).toBe('mine-3-ogee_3.zip');
    expect(Object.keys(files).sort()).toEqual([
      'README.txt', 'mine-3-ogee.technetile.json',
      'mine-3-ogee_albedo_3.png', 'mine-3-ogee_ao_3.png', 'mine-3-ogee_height_3.json', 'mine-3-ogee_height_3.png',
      'mine-3-ogee_metalness_3.png', 'mine-3-ogee_normal-gl_3.png', 'mine-3-ogee_roughness_3.png',
    ]);
  });

  test('bit depths and channel counts', () => {
    const d = (m: string) => decodePng(files[`mine-3-ogee_${m}_3.png`]);
    expect([d('albedo').channels, d('albedo').bits]).toEqual([3, 8]);
    expect([d('normal-gl').channels, d('normal-gl').bits]).toEqual([3, 8]);
    expect([d('height').channels, d('height').bits]).toEqual([1, 16]);
    for (const m of ['roughness', 'metalness', 'ao']) expect([d(m).channels, d(m).bits]).toEqual([1, 8]);
    expect(d('albedo').w).toBe(3);
  });

  test('README declares CC0 and states the height range and real size', () => {
    const r = strFromU8(files['README.txt']);
    expect(r).toContain('CC0 1.0');
    expect(r).toContain(CC0_URL);
    expect(r).toContain('range 2 mm');
    expect(r).toContain('600 × 400 mm');
    expect(r).toContain('https://x.test/#r=abc');
    expect(JSON.parse(strFromU8(files['mine-3-ogee_height_3.json']))).toMatchObject({ minMm: -2, maxMm: 0, rangeMm: 2 });
  });

  test('the recipe file loads back through "load presets" as the same recipe', () => {
    const j = JSON.parse(strFromU8(files['mine-3-ogee.technetile.json']));
    expect(j.presets[0].name).toBe('Mine 3: Ögee!');
    const back = parseRecipe(j.presets[0].recipe);
    expect('recipe' in back && sameRecipe(back.recipe, GREY_CUBE)).toBe(true);
    const store = createSlotStore(new FakeStorage() as unknown as Storage, [], () => {}, undefined);
    expect(loadPresetsFile(store, strFromU8(files['mine-3-ogee.technetile.json']))).toEqual({ added: 1, skipped: 0 });
  });

  test('slug', () => {
    expect(slug('  ')).toBe('technetile');
    expect(slug('Herringbone 45°')).toBe('herringbone-45');
  });
});
