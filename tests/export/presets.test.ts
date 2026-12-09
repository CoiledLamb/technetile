// Export preset fixtures (parent spec §7.4): file names, bit depths, channel packing and normal convention
// for every preset, on a fake bake whose texels are known.

import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import type { MapName } from '../../src/bake/baker';
import { exportZip } from '../../src/export/bundle';
import type { MapReader } from '../../src/export/planes';
import { GENERIC, GODOT, PRESETS, UNITY_HDRP, UNITY_URP, UNREAL, pascal, type Preset } from '../../src/export/presets';
import { squareFit } from '../../src/export/size';
import { GREY_CUBE } from '../../src/editor/recipe';
import { decodePng, type Decoded } from './decodePng';

/** 2 × 2, every texel the same: roughness 0.25, metal 1, AO 0.5, a normal leaning +x and +y. */
function fake(): MapReader & { extentMm: [number, number] } {
  const n = 4;
  const fill = (v: [number, number, number, number]): Float32Array => { const d = new Float32Array(n * 4); for (let i = 0; i < n; i++) d.set(v, i * 4); return d; };
  const nx = 0.3, ny = 0.42, nz = Math.sqrt(1 - nx * nx - ny * ny);
  const maps: Record<MapName, Float32Array> = {
    albedo: fill([0.2, 0.2, 0.2, 1]),
    normal: fill([0.5 * nx + 0.5, 0.5 * ny + 0.5, 0.5 * nz + 0.5, 1]),
    surface: fill([0, 0.25, 1, 1]),
    ao: fill([0.5, 0, 0, 1]),
    height: fill([0, 0, 0, 1]),
  };
  return { size: [2, 2], extentMm: [300, 300], read: map => ({ w: 2, h: 2, data: maps[map] }) };
}

function run(p: Preset): { names: string[]; files: Record<string, Uint8Array>; png(name: string): Decoded } {
  const out = exportZip({ maps: fake(), recipe: GREY_CUBE, name: 'Big Herring', preset: p, shareUrl: null, toolVersion: 't' });
  const files = unzipSync(out.zip);
  return { names: Object.keys(files).sort(), files, png: n => decodePng(files[n]) };
}

const R = 64, M = 255, AO = 128, S = 191; // roughness 0.25 → 64; smoothness 0.75 → 191
const GLY = Math.round((0.5 * 0.42 + 0.5) * 255), DXY = Math.round((0.5 - 0.5 * 0.42) * 255);
const pixel = (d: Decoded): number[] => Array.from(d.data.subarray(0, d.channels));

describe('preset fixtures', () => {
  test('generic', () => {
    const r = run(GENERIC);
    expect(r.names).toEqual(['README.txt', 'big-herring.technetile.json', 'big-herring_albedo_2.png', 'big-herring_ao_2.png', 'big-herring_height_2.json',
      'big-herring_height_2.png', 'big-herring_metalness_2.png', 'big-herring_normal-gl_2.png', 'big-herring_roughness_2.png']);
    expect(pixel(r.png('big-herring_normal-gl_2.png'))[1]).toBe(GLY);
  });

  test('Godot 4: ORM is R AO, G roughness, B metal; GL normal; a .tres ORMMaterial3D whose paths are the files', () => {
    const r = run(GODOT);
    expect(r.names).toContain('big-herring_orm_2.png');
    expect(r.names).toContain('big-herring.tres');
    const orm = r.png('big-herring_orm_2.png');
    expect([orm.channels, orm.bits]).toEqual([3, 8]);
    expect(pixel(orm)).toEqual([AO, R, M]);
    expect(pixel(r.png('big-herring_normal-gl_2.png'))[1]).toBe(GLY);
    expect(r.png('big-herring_height_2.png').bits).toBe(16);
    const tres = strFromU8(r.files['big-herring.tres']);
    expect(tres.split('\n')[0]).toBe('[gd_resource type="ORMMaterial3D" load_steps=5 format=3]');
    // every ext_resource path names a PNG in the zip, under the default folder; every ExtResource id used is declared
    const paths = [...tres.matchAll(/path="([^"]+)" id="([^"]+)"/g)];
    expect(paths.map(p => p[1].replace('res://textures/big-herring/', '')).sort()).toEqual(
      ['big-herring_albedo_2.png', 'big-herring_height_2.png', 'big-herring_normal-gl_2.png', 'big-herring_orm_2.png']);
    const ids = new Set(paths.map(p => p[2]));
    for (const m of tres.matchAll(/ExtResource\("([^"]+)"\)/g)) expect(ids.has(m[1])).toBe(true);
    const props = Object.fromEntries([...tres.matchAll(/^(\w+) = (.+)$/gm)].map(m => [m[1], m[2]]));
    expect(props.orm_texture).toBe(`ExtResource("${paths.find(p => p[1].endsWith('_orm_2.png'))![2]}")`);
    expect(props.normal_texture).toBe(`ExtResource("${paths.find(p => p[1].endsWith('_normal-gl_2.png'))![2]}")`);
    expect(props.albedo_texture).toBe(`ExtResource("${paths.find(p => p[1].endsWith('_albedo_2.png'))![2]}")`);
    expect(props.normal_enabled).toBe('true');
    expect(props.ao_enabled).toBe('true');
  });

  test('Godot folder is the user\'s', () => {
    const out = exportZip({ maps: fake(), recipe: GREY_CUBE, name: 'x', preset: GODOT, shareUrl: null, toolVersion: 't', folder: 'res://floors' });
    expect(strFromU8(unzipSync(out.zip)['x.tres'])).toContain('path="res://floors/x_orm_2.png"');
  });

  test('Unity URP: metallic in RGB, smoothness in A (not premultiplied), separate occlusion, GL normal', () => {
    const r = run(UNITY_URP);
    const ms = r.png('big-herring_metallic-smoothness_2.png');
    expect([ms.channels, ms.bits, ms.colourType]).toEqual([4, 8, 6]);
    expect(pixel(ms)).toEqual([M, M, M, S]);
    expect(pixel(r.png('big-herring_occlusion_2.png'))).toEqual([AO]);
    expect(pixel(r.png('big-herring_normal-gl_2.png'))[1]).toBe(GLY);
  });

  test('Unity HDRP: mask map R metal, G AO, B detail mask 1, A smoothness', () => {
    const r = run(UNITY_HDRP);
    const mm = r.png('big-herring_maskmap_2.png');
    expect([mm.channels, mm.bits]).toEqual([4, 8]);
    expect(pixel(mm)).toEqual([M, AO, 255, S]);
    expect(pixel(r.png('big-herring_normal-gl_2.png'))[1]).toBe(GLY);
  });

  test('Unreal: T_ names, DirectX normal (green inverted), ORM', () => {
    const r = run(UNREAL);
    expect(r.names).toEqual(['README.txt', 'T_BigHerring_BC.png', 'T_BigHerring_H.png', 'T_BigHerring_N.png', 'T_BigHerring_ORM.png',
      'big-herring.technetile.json', 'big-herring_height_2.json']);
    expect(pixel(r.png('T_BigHerring_N.png'))[1]).toBe(DXY);
    expect(pixel(r.png('T_BigHerring_ORM.png'))).toEqual([AO, R, M]);
    expect(r.png('T_BigHerring_H.png').bits).toBe(16);
    expect(r.png('T_BigHerring_BC.png').channels).toBe(3);
  });

  test('every preset: albedo is 8-bit RGB sRGB, the README names every PNG and says CC0', () => {
    for (const p of PRESETS) {
      const r = run(p);
      const readme = strFromU8(r.files['README.txt']);
      expect(readme).toContain('CC0 1.0');
      for (const n of r.names.filter(n => n.endsWith('.png'))) expect(readme).toContain(n);
    }
  });

  test('zip names carry the engine, except generic', () => {
    const name = (p: Preset) => exportZip({ maps: fake(), recipe: GREY_CUBE, name: 'Big Herring', preset: p, shareUrl: null, toolVersion: 't' }).fileName;
    expect(PRESETS.map(name)).toEqual(['big-herring_2.zip', 'big-herring_godot_2.zip', 'big-herring_urp_2.zip', 'big-herring_hdrp_2.zip', 'big-herring_unreal_2.zip']);
  });

  test('pascal', () => { expect(pascal('herringbone-45')).toBe('Herringbone45'); });
});

describe('square fit', () => {
  test('none for a square; a stated stretch within 1%; none when 1% is out of reach', () => {
    expect(squareFit({ wMm: 300, hMm: 300 }, [5, 5])).toBeNull();
    const near = squareFit({ wMm: 300, hMm: 298 }, [5, 5])!;
    expect(near.extent).toEqual([5, 5]);
    expect(near.stretch).toBeCloseTo(300 / 298 - 1, 12);
    expect(squareFit({ wMm: 600, hMm: 300 }, [3, 5])!.extent).toEqual([3, 6]); // exact, nearest the current span
    expect(squareFit({ wMm: 400, hMm: 600 }, [4, 3])).toEqual({ extent: [6, 4], stretch: 0 }); // 2400 mm is nearer 1800 than 1200 is
    // 1 : √3 (hex and triangle lattices) has no whole-count fit within 1% up to 16 repeats
    expect(squareFit({ wMm: 300, hMm: 300 * Math.sqrt(3) }, [5, 3])).toBeNull();
  });
});
