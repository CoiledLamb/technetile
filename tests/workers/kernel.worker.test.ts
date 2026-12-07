import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { greyCube } from '../kernel/helpers';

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
