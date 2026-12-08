// The URL form of a recipe: 'r=' + base64url(deflate-raw(JSON)). DOM lib (Compression streams).

import { parseRecipe, sameRecipe, type Recipe } from '../editor/recipe';
import { DEFAULT_SURFACE } from '../editor/surface';

export const MAX_DECODED_BYTES = 1024 * 1024;

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}

export async function encodeRecipe(r: Recipe): Promise<string> {
  // A default surface is left out (decode refills it), which keeps share links short.
  const { surface, ...rest } = r;
  const slim = sameRecipe(r, { ...r, surface: DEFAULT_SURFACE }) ? rest : r;
  const json = new TextEncoder().encode(JSON.stringify(slim));
  const packed = new Blob([json as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return 'r=' + toBase64Url(new Uint8Array(await new Response(packed).arrayBuffer()));
}

/** Inflate, aborting as soon as the output passes the limit. null → corrupt, 'big' → too large. */
async function inflate(bytes: Uint8Array): Promise<Uint8Array | 'big' | null> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_DECODED_BYTES) { await reader.cancel().catch(() => {}); return 'big'; }
      chunks.push(value);
    }
  } catch { return null; }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** `hash` may carry the leading '#'. Never throws. */
export async function decodeRecipe(hash: string): Promise<{ recipe: Recipe } | { error: string }> {
  try {
    const h = hash.startsWith('#') ? hash.slice(1) : hash;
    if (!h.startsWith('r=')) return { error: 'bad payload' };
    const packed = fromBase64Url(h.slice(2));
    if (!packed || packed.length === 0) return { error: 'bad payload' };
    const raw = await inflate(packed);
    if (raw === 'big') return { error: 'too large' };
    if (!raw) return { error: 'bad payload' };
    let json: unknown;
    try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { return { error: 'bad payload' }; }
    return parseRecipe(json);
  } catch {
    return { error: 'bad payload' };
  }
}
