// A test-only PNG reader for the files our writer makes (and any non-interlaced PNG): checks every
// chunk's CRC and undoes all five row filters.

import { unzlibSync } from 'fflate';
import { crc32 } from '../../src/export/png';

export interface Decoded { w: number; h: number; bits: number; colourType: number; channels: number; data: Uint8Array | Uint16Array }

export function decodePng(bytes: Uint8Array): Decoded {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  sig.forEach((b, i) => { if (bytes[i] !== b) throw new Error('bad signature'); });
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8, w = 0, h = 0, bits = 0, colourType = 0;
  const idat: Uint8Array[] = [];
  for (;;) {
    const len = v.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + len);
    if ((crc32(bytes.subarray(at + 4, at + 8 + len)) ^ 0xffffffff) >>> 0 !== v.getUint32(at + 8 + len)) throw new Error(`bad CRC in ${type}`);
    if (type === 'IHDR') { w = v.getUint32(at + 8); h = v.getUint32(at + 12); bits = body[8]; colourType = body[9]; if (body[12] !== 0) throw new Error('interlaced'); }
    if (type === 'IDAT') idat.push(body);
    at += 12 + len;
    if (type === 'IEND') break;
  }
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[colourType];
  const z = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of idat) { z.set(c, o); o += c.length; }
  const raw = unzlibSync(z);
  const bpp = channels * bits / 8, stride = w * bpp;
  const px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= bpp ? px[y * stride + i - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + i] : 0;
      const c = i >= bpp && y > 0 ? px[(y - 1) * stride + i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * stride + i] = (x + pred) & 0xff;
    }
  }
  if (bits === 8) return { w, h, bits, colourType, channels, data: px };
  const d16 = new Uint16Array(w * h * channels);
  for (let i = 0; i < d16.length; i++) d16[i] = (px[2 * i] << 8) | px[2 * i + 1];
  return { w, h, bits, colourType, channels, data: d16 };
}
