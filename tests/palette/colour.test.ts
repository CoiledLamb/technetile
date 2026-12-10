import { describe, expect, test } from 'vitest';
import { layerRng } from '../../src/palette/rng';
import { deltaE, fitGamut, inGamut, linearSrgbToOklab, oklabToOklch, oklchToOklab, oklabToLinearSrgb, srgbToLinear, linearToSrgb, toSrgb8 } from '../../src/palette/colour';
import { mulberry32 } from '../../src/kernel/fuzz';

describe('OKLab maths', () => {
  test('sRGB white → OKLab ≈ (1, 0, 0)', () => {
    const [L, a, b] = linearSrgbToOklab([1, 1, 1]);
    expect(L).toBeCloseTo(1, 4); expect(a).toBeCloseTo(0, 4); expect(b).toBeCloseTo(0, 4);
  });
  test('sRGB red (1,0,0) → OKLab ≈ (0.62796, 0.22486, 0.12585)', () => {
    const [L, a, b] = linearSrgbToOklab([1, 0, 0]);
    expect(Math.abs(L - 0.62796)).toBeLessThan(1e-4);
    expect(Math.abs(a - 0.22486)).toBeLessThan(1e-4);
    expect(Math.abs(b - 0.12585)).toBeLessThan(1e-4);
  });
  test('round-trip OKLCH → sRGB → OKLCH', () => {
    const rng = mulberry32(5);
    let n = 0;
    while (n < 200) {
      const rgb: [number, number, number] = [rng(), rng(), rng()];
      const c = oklabToOklch(linearSrgbToOklab(rgb.map(srgbToLinear) as [number, number, number]));
      const back = oklabToLinearSrgb(oklchToOklab(c)).map(linearToSrgb);
      for (let i = 0; i < 3; i++) expect(Math.abs(back[i] - rgb[i])).toBeLessThan(1e-5);
      n++;
    }
  });
  test('fitGamut keeps L and h, lowers C', () => {
    const f = fitGamut({ L: 0.7, C: 0.4, h: 150 });
    expect(inGamut(f)).toBe(true);
    expect(Math.abs(f.L - 0.7)).toBeLessThan(1e-9); expect(Math.abs(f.h - 150)).toBeLessThan(1e-9);
    expect(f.C).toBeLessThan(0.4);
  });
  test('toSrgb8 clamps white', () => {
    const r = toSrgb8({ L: 1, C: 0, h: 0 });
    for (const ch of r.srgb8) expect(ch).toBeLessThanOrEqual(240);
    expect(r.movedL).toBe(true);
  });
  test('toSrgb8 clamps black', () => {
    for (const ch of toSrgb8({ L: 0, C: 0, h: 0 }).srgb8) expect(ch).toBeGreaterThanOrEqual(30);
  });
  test('toSrgb8 every output in 30–240', () => {
    const rng = mulberry32(9);
    for (let i = 0; i < 1000; i++) {
      const r = toSrgb8({ L: rng(), C: rng() * 0.4, h: rng() * 360 });
      for (const ch of r.srgb8) { expect(ch).toBeGreaterThanOrEqual(30); expect(ch).toBeLessThanOrEqual(240); expect(Number.isInteger(ch)).toBe(true); }
    }
  });
  test('deltaE is 0 for equal colours', () => expect(deltaE({ L: 0.5, C: 0.1, h: 20 }, { L: 0.5, C: 0.1, h: 20 })).toBe(0));
  test('layerRng streams differ by name and repeat by seed', () => {
    expect(layerRng(1, 'L')()).not.toBe(layerRng(1, 'h')());
    const a = layerRng(1, 'L'), b = layerRng(1, 'L');
    for (let i = 0; i < 5; i++) expect(a()).toBe(b());
  });
});
