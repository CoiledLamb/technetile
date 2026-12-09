// The UI kit, with a minimal fake DOM (the suite runs in node).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { add, button, item, seg, slider } from '../../src/ui/kit';

type L = (e: unknown) => void;
class FakeEl {
  tag: string; className = ''; textContent = ''; innerHTML = ''; title = ''; type = ''; value = ''; min = ''; max = ''; step = '';
  children: FakeEl[] = []; listeners: Record<string, L[]> = {}; attrs: Record<string, string> = {};
  constructor(tag: string) { this.tag = tag; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener(t: string, f: L) { (this.listeners[t] ??= []).push(f); }
  append(...c: FakeEl[]) { this.children.push(...c); }
  fire(t: string) { for (const f of this.listeners[t] ?? []) f({}); }
}
beforeEach(() => { vi.stubGlobal('document', { createElement: (t: string) => new FakeEl(t) }); });
afterEach(() => vi.unstubAllGlobals());

const fake = (e: unknown): FakeEl => e as FakeEl;

test('a button names itself in its tooltip, shows its key, and is named by the tooltip when it has no text', () => {
  const b = fake(button({ icon: 'segment', tip: 'segment', key: 'S' }));
  expect(b.className).toBe('k-btn');
  expect(b.type).toBe('button');
  expect(b.title).toBe('segment (S)');
  expect(b.getAttribute('aria-label')).toBe('segment');
  expect(b.children.at(-1)).toMatchObject({ tag: 'kbd', textContent: 'S' });
  const t = fake(button({ text: 'polished', tip: 'a mirror finish' }));
  expect(t.getAttribute('aria-label')).toBeNull();
});

test('a segmented control presses exactly the chosen value and reports clicks', () => {
  const picked: number[] = [];
  const s = seg<number>([[1, { text: 'one' }], [2, { text: 'two' }]], v => picked.push(v));
  s.set(2);
  expect(s.btns.map(([, b]) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  fake(s.btns[0][1]).fire('click');
  expect(picked).toEqual([1]);
});

test('a slider always shows its value, unit included, and previews then commits', () => {
  const seen: string[] = [];
  const s = slider({ name: 'width', min: 0, max: 10, step: 0.5, fmt: v => `${v} mm`, onInput: v => seen.push(`in ${v}`), onChange: v => seen.push(`ch ${v}`) });
  const [input, out] = fake(s.el).children;
  s.set(4);
  expect(out.textContent).toBe('4 mm');
  input.value = '6.5';
  input.fire('input');
  input.fire('change');
  expect(out.textContent).toBe('6.5 mm');
  expect(seen).toEqual(['in 6.5', 'ch 6.5']);
});

test('a list entry ends in its remove button on the same line; add says what it adds', () => {
  let removed = false;
  const r = fake(item([fake(button({ text: 'a' })) as unknown as HTMLElement], { tip: 'remove chip', onClick: () => { removed = true; } }));
  const x = r.children.at(-1)!;
  expect(x.title).toBe('remove chip');
  x.fire('click');
  expect(removed).toBe(true);
  expect(fake(add('chip', () => {})).title).toBe('add a chip');
});
