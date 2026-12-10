import { mulberry32 } from '../kernel/fuzz';

/** A seeded stream per layer (spec §5): FNV-1a 32-bit of `name`, XOR `seed`, fed to mulberry32. */
export function layerRng(seed: number, name: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return mulberry32((h ^ (seed | 0)) | 0);
}
