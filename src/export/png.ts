// A small PNG writer: 8- or 16-bit, grey/RGB/RGBA, never premultiplied or colour-managed. Canvas
// toBlob can't write 16 bits, and it premultiplies alpha, which would wreck packed channels (a
// smoothness map in alpha). Pure, no DOM.

import { zlibSync } from 'fflate';

export interface Image {
  w: number; h: number;
  channels: 1 | 3 | 4;
  bits: 8 | 16;
  /** Row-major from the top row, `channels` samples per pixel: 0–255 for 8 bits, 0–65535 for 16. */
  data: Uint8Array | Uint16Array;
}

const COLOUR_TYPE = { 1: 0, 3: 2, 4: 6 } as const; // grey, RGB, RGBA

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  v.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)) ^ 0xffffffff);
  return out;
}

/** The PNG file's bytes. Rows use the Up filter: maps are smooth, so it packs well for no search cost. */
export function encodePng(img: Image, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6): Uint8Array {
  const { w, h, channels, bits, data } = img;
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) throw new RangeError(`size ${w}×${h}`);
  if (data.length !== w * h * channels) throw new RangeError(`${data.length} samples for ${w}×${h}×${channels}`);
  const bpp = channels * (bits / 8);
  const stride = w * bpp;
  const raw = new Uint8Array(h * (stride + 1));
  const row = new Uint8Array(stride), prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const base = y * w * channels;
    if (bits === 8) row.set(data.subarray(base, base + w * channels));
    else for (let i = 0; i < w * channels; i++) { const s = data[base + i]; row[2 * i] = s >> 8; row[2 * i + 1] = s & 0xff; } // big-endian
    const o = y * (stride + 1);
    raw[o] = 2; // Up
    for (let i = 0; i < stride; i++) raw[o + 1 + i] = (row[i] - prev[i]) & 0xff;
    prev.set(row);
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w); v.setUint32(4, h);
  ihdr[8] = bits; ihdr[9] = COLOUR_TYPE[channels]; // compression, filter, interlace: 0
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlibSync(raw, { level })),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
