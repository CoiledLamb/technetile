import { describe, expect, test } from 'vitest';
import { commandOf, blockedBySpace, type KeyLike } from '../../src/editor/keys';

const k = (key: string, o: Partial<KeyLike> = {}): KeyLike =>
  ({ key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, ...o });

describe('bindings', () => {
  test.each([['s', 'segment'], ['l', 'line'], ['c', 'circle'], ['a', 'arc'], ['e', 'erase'], ['v', 'select']])('%s selects %s', (key, tool) => {
    expect(commandOf(k(key), false)).toEqual({ kind: 'tool', tool });
    expect(commandOf(k(key.toUpperCase()), false)).toEqual({ kind: 'tool', tool });
  });
  test('g, f, m, Escape', () => {
    expect(commandOf(k('g'), false)).toEqual({ kind: 'guide' });
    expect(commandOf(k('h'), false)).toEqual({ kind: 'hideGuides' });
    expect(commandOf(k('f'), false)).toEqual({ kind: 'fit' });
    expect(commandOf(k('m'), false)).toEqual({ kind: 'symmetry' });
    expect(commandOf(k('Escape'), false)).toEqual({ kind: 'cancel' });
  });
  test('digits pick channels', () => {
    expect(commandOf(k('4'), false)).toEqual({ kind: 'channel', ch: 'height' });
    expect(commandOf(k('1'), false)).toEqual({ kind: 'channel', ch: 'lit' });
    expect(commandOf(k('6'), false)).toEqual({ kind: 'channel', ch: 'ao' });
    expect(commandOf(k('7'), false)).toBeNull();
  });
  test('Digit codes pick channels on other layouts', () => {
    expect(commandOf(k('ç', { code: 'Digit9' }), false)).toBeNull();
    expect(commandOf(k('"', { code: 'Digit3' }), false)).toEqual({ kind: 'channel', ch: 'normal' });
  });
  test('shift+digit is not a channel', () => {
    expect(commandOf(k('4', { shiftKey: true }), false)).toBeNull();
    expect(commandOf(k('$', { code: 'Digit4', shiftKey: true }), false)).toBeNull();
    expect(commandOf(k('4', { ctrlKey: true }), false)).toBeNull();
    expect(commandOf(k('4', { altKey: true }), false)).toBeNull();
    expect(commandOf(k('4', { metaKey: true }), true)).toBeNull();
  });
  test('erase keys; shift means whole line', () => {
    for (const key of ['x', 'Delete', 'Backspace']) {
      expect(commandOf(k(key), false)).toEqual({ kind: 'erase', whole: false });
      expect(commandOf(k(key, { shiftKey: true }), false)).toEqual({ kind: 'erase', whole: true });
    }
    expect(commandOf(k('X', { shiftKey: true }), false)).toEqual({ kind: 'erase', whole: true });
  });
  test('unbound keys and shifted letters', () => {
    expect(commandOf(k('q'), false)).toBeNull();
    expect(commandOf(k(' '), false)).toBeNull();
    expect(commandOf(k('s', { shiftKey: true }), false)).toBeNull();
    expect(commandOf(k('s', { altKey: true }), false)).toBeNull();
  });
});

describe('undo and redo', () => {
  test('non-Mac', () => {
    expect(commandOf(k('z', { ctrlKey: true }), false)).toEqual({ kind: 'undo' });
    expect(commandOf(k('z', { ctrlKey: true, shiftKey: true }), false)).toEqual({ kind: 'redo' });
    expect(commandOf(k('y', { ctrlKey: true }), false)).toEqual({ kind: 'redo' });
    expect(commandOf(k('z', { metaKey: true }), false)).toBeNull();
  });
  test('Mac', () => {
    expect(commandOf(k('z', { metaKey: true }), true)).toEqual({ kind: 'undo' });
    expect(commandOf(k('z', { metaKey: true, shiftKey: true }), true)).toEqual({ kind: 'redo' });
    expect(commandOf(k('z', { ctrlKey: true }), true)).toEqual({ kind: 'undo' });
  });
  test('repeat is allowed', () => {
    expect(commandOf(k('z', { ctrlKey: true, repeat: true }), false)).toEqual({ kind: 'undo' });
  });
});

describe('etiquette', () => {
  test('modifier combos never reach tool letters', () => {
    expect(commandOf(k('s', { ctrlKey: true }), false)).toBeNull();
    expect(commandOf(k('s', { metaKey: true }), true)).toBeNull();
    expect(commandOf(k('f', { ctrlKey: true }), false)).toBeNull();
    expect(commandOf(k('x', { ctrlKey: true }), false)).toBeNull();
  });
  test('composing ignores everything', () => {
    expect(commandOf(k('s', { isComposing: true }), false)).toBeNull();
    expect(commandOf(k('z', { ctrlKey: true, isComposing: true }), false)).toBeNull();
    expect(commandOf(k('Escape', { isComposing: true }), false)).toBeNull();
  });
  test('repeat ignores tool letters', () => {
    expect(commandOf(k('s', { repeat: true }), false)).toBeNull();
    expect(commandOf(k('g', { repeat: true }), false)).toBeNull();
  });
  test('non-Latin layouts fall back to code', () => {
    expect(commandOf(k('ы', { code: 'KeyS' }), false)).toEqual({ kind: 'tool', tool: 'segment' });
    expect(commandOf(k('ф', { code: 'KeyA' }), false)).toEqual({ kind: 'tool', tool: 'arc' });
    expect(commandOf(k('я', { code: 'KeyZ', ctrlKey: true }), false)).toEqual({ kind: 'undo' });
  });
  test('Latin key wins over code (AZERTY)', () => {
    expect(commandOf(k('q', { code: 'KeyA' }), false)).toBeNull();
    expect(commandOf(k('a', { code: 'KeyQ' }), false)).toEqual({ kind: 'tool', tool: 'arc' });
  });
});

describe('code fallback only for non-Latin letters', () => {
  test('symbols on other layouts do not borrow code', () => {
    expect(commandOf(k(',', { code: 'KeyM' }), false)).toBeNull();
    expect(commandOf(k(';', { code: 'KeyZ', ctrlKey: true }), false)).toBeNull();
  });
  test('Cyrillic still maps', () => {
    expect(commandOf(k('ы', { code: 'KeyS' }), false)).toEqual({ kind: 'tool', tool: 'segment' });
  });
});

describe('held Space', () => {
  test('blocks erase and tool, not undo, redo or cancel', () => {
    expect(blockedBySpace({ kind: 'erase', whole: false })).toBe(true);
    expect(blockedBySpace({ kind: 'tool', tool: 'arc' })).toBe(true);
    expect(blockedBySpace({ kind: 'undo' })).toBe(false);
    expect(blockedBySpace({ kind: 'redo' })).toBe(false);
    expect(blockedBySpace({ kind: 'cancel' })).toBe(false);
  });
});

test('P picks the paint tool; digitOf reads 1–9 by key or code', async () => {
  const { digitOf } = await import('../../src/editor/keys');
  const k = (key: string, code = ''): Parameters<typeof digitOf>[0] => ({ key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false });
  expect(commandOf(k('p', 'KeyP'), false)).toEqual({ kind: 'tool', tool: 'paint' });
  expect(digitOf(k('7', 'Digit7'))).toBe(7);
  expect(digitOf(k('&', 'Digit1'))).toBe(1);
  expect(digitOf(k('0', 'Digit0'))).toBe(0);
  expect(digitOf(k('a', 'KeyA'))).toBe(0);
});
