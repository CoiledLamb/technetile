import { describe, expect, test } from 'vitest';
import { decodeRecipe, encodeRecipe, MAX_DECODED_BYTES } from '../../src/ui/hashCodec';
import { GREY_CUBE, parseRecipe, sameRecipe } from '../../src/editor/recipe';
import { starters } from '../editor/starters';

const b64url = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

describe('hashCodec', () => {
  test.each(starters)('round-trips $name', async ({ geometry }) => {
    const parsed = parseRecipe({ version: 1, geometry, snapDensity: 3 });
    if (!('recipe' in parsed)) throw new Error(parsed.error);
    const hash = await encodeRecipe(parsed.recipe);
    expect(hash.startsWith('r=')).toBe(true);
    expect(hash).toMatch(/^r=[A-Za-z0-9_-]+$/);
    const back = await decodeRecipe('#' + hash);
    expect(back).toEqual({ recipe: parsed.recipe });
  });
  test('the encoded grey cube is under 200 characters', async () => {
    expect((await encodeRecipe(GREY_CUBE)).length).toBeLessThan(200);
  });
  test('a non-default surface round-trips', async () => {
    const r = { ...GREY_CUBE, surface: { ...GREY_CUBE.surface, groutMm: 5, extent: [2, 3] as [number, number] } };
    const back = await decodeRecipe(await encodeRecipe(r));
    if (!('recipe' in back)) throw new Error(back.error);
    expect(sameRecipe(back.recipe, r)).toBe(true);
  });
  test('garbage gives an error', async () => {
    expect('error' in await decodeRecipe('r=%%%')).toBe(true);
    expect('error' in await decodeRecipe('')).toBe(true);
    expect('error' in await decodeRecipe('x=abc')).toBe(true);
  });
  test('non-deflate payload gives an error', async () => {
    const r = await decodeRecipe('r=' + b64url(new TextEncoder().encode('hello world, not deflate at all')));
    expect('error' in r).toBe(true);
  });
  test('valid deflate of non-JSON gives an error', async () => {
    const r = await decodeRecipe('r=' + b64url(await deflate(new TextEncoder().encode('not json'))));
    expect('error' in r).toBe(true);
  });
  test('2 MB payload is rejected while streaming', async () => {
    const big = new Uint8Array(2 * MAX_DECODED_BYTES).fill(32);
    const packed = await deflate(big);
    expect(packed.length).toBeLessThan(10_000);
    expect(await decodeRecipe('r=' + b64url(packed))).toEqual({ error: 'too large' });
  });
  test('a recipe that fails validation reports it', async () => {
    const packed = await deflate(new TextEncoder().encode(JSON.stringify({ version: 2 })));
    expect(await decodeRecipe('r=' + b64url(packed))).toEqual({ error: 'newer version' });
  });
});
