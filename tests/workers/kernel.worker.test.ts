import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { greyCube } from '../kernel/helpers';
import type { Geometry } from '../../src/kernel';

const bond = Object.values(import.meta.glob<{ geometry: Geometry }>('../../starters/geometry/running-bond.json', { eager: true, import: 'default' }))[0].geometry;

const posted: unknown[] = [];
const fakeSelf: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: unknown) => void } = { onmessage: null, postMessage: m => posted.push(m) };

beforeAll(async () => {
  vi.stubGlobal('self', fakeSelf);
  await import('../../src/workers/kernel.worker');
});
afterAll(() => vi.unstubAllGlobals());

const send = (data: unknown): unknown => {
  posted.length = 0;
  fakeSelf.onmessage!({ data });
  expect(posted).toHaveLength(1);
  return posted[0];
};

test('replies with the arrangement, echoing the id', () => {
  const r = send({ id: 7, geometry: greyCube() }) as { id: number; ok: boolean; arrangement: { torus: { faces: unknown[] } } };
  expect(r.id).toBe(7);
  expect(r.ok).toBe(true);
  expect(r.arrangement.torus.faces).toHaveLength(1);
});
test('a GeometryError becomes { ok: false, error: { code, message } }', () => {
  expect(send({ id: 'a', geometry: { ...greyCube(), repeat: [9, 1] } })).toEqual({ id: 'a', ok: false, error: { code: 'repeat-range', message: expect.stringMatching(/^repeat-range/) } });
  expect(send({ id: 2, geometry: null })).toMatchObject({ id: 2, ok: false, error: { code: 'recipe-invalid' } });
});
test('a malformed message never throws out of the worker', () => {
  expect(send(null)).toMatchObject({ ok: false, error: { code: 'recipe-invalid' } });
  expect(send('hello')).toMatchObject({ ok: false, error: { code: 'recipe-invalid' } });
});

test('the reply carries intersection snaps and the cell symmetries', () => {
  const r = send({ id: 1, geometry: bond }) as { ok: boolean; snaps: { ref: { k: string }; p: number[] }[]; cellSymmetries: unknown[] };
  expect(r.ok).toBe(true);
  expect(r.snaps.length).toBeGreaterThan(0);
  expect(r.snaps[0].ref.k).toBe('x');
  const cube = send({ id: 2, geometry: greyCube() }) as { cellSymmetries: unknown[] };
  expect(cube.cellSymmetries).toHaveLength(8);
  // Repeat calls on the same skeleton answer from the cache with the same list.
  const again = send({ id: 3, geometry: bond }) as { cellSymmetries: unknown[] };
  expect(again.cellSymmetries.length).toBeGreaterThan(0);
  expect(again.cellSymmetries).toEqual((send({ id: 4, geometry: bond }) as { cellSymmetries: unknown[] }).cellSymmetries);
});
