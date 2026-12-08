import { describe, expect, test } from 'vitest';
import { encodePng } from '../../src/export/png';
import { decodePng } from './decodePng';

const rand = (n: number, max: number): number[] => { let s = 7; return Array.from({ length: n }, () => (s = (s * 1103515245 + 12345) >>> 0) % (max + 1)); };

describe('png writer', () => {
  test.each([[1, 8], [3, 8], [4, 8], [1, 16]] as const)('%i channels at %i bits round-trip exactly', (channels, bits) => {
    const w = 13, h = 7;
    const samples = rand(w * h * channels, bits === 8 ? 255 : 65535);
    const data = bits === 8 ? Uint8Array.from(samples) : Uint16Array.from(samples);
    const d = decodePng(encodePng({ w, h, channels, bits, data }));
    expect([d.w, d.h, d.bits, d.channels]).toEqual([w, h, bits, channels]);
    expect(Array.from(d.data)).toEqual(samples);
  });

  test('colour types: grey 0, RGB 2, RGBA 6 (alpha kept as written, never premultiplied)', () => {
    const one = (channels: 1 | 3 | 4) => decodePng(encodePng({ w: 1, h: 1, channels, bits: 8, data: new Uint8Array(channels).fill(10) }));
    expect([one(1).colourType, one(3).colourType, one(4).colourType]).toEqual([0, 2, 6]);
    const rgba = decodePng(encodePng({ w: 1, h: 1, channels: 4, bits: 8, data: Uint8Array.from([200, 100, 50, 3]) }));
    expect(Array.from(rgba.data)).toEqual([200, 100, 50, 3]);
  });

  test('refuses a sample count that does not match the size', () => {
    expect(() => encodePng({ w: 2, h: 2, channels: 3, bits: 8, data: new Uint8Array(11) })).toThrow(RangeError);
  });
});
