// The material section's terrazzo rows (terrazzo v1 spec): a few stone-person controls up front, the rest
// under "more". Sliders and swatches preview while they move and commit once on release, as marble's.

import type { Recipe } from '../editor/recipe';
import { MARBLE_PRESETS, type PresetName } from '../editor/material';
import {
  CHIPS, setChip, setTerrazzo, TERRAZZO_PRESETS, terrazzoPresetOf,
  type ChipSlot, type Terrazzo, type TerrazzoPatch, type TerrazzoPresetName,
} from '../editor/terrazzo';

type Out = { recipe: Recipe } | { error: string };
export interface TerrazzoCtx {
  mk<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K];
  row(label: string, kids: HTMLElement[]): HTMLElement;
  seg<T>(items: [T, string][], on: (v: T) => void): { el: HTMLElement; btns: [T, HTMLButtonElement][] };
  recipe(): Recipe;
  apply(out: Out): void;
  preview(out: Out): void;
  focusCanvas(): void;
  reroll: HTMLElement;
}

type Slider = 'spread' | 'density' | 'shape' | 'polish' | 'scatter' | 'dust' | 'variation' | 'relief';
type BinderSlider = 'cloud' | 'grain' | 'holes';
const fmt = (x: number): string => String(Math.round(x * 1000) / 1000);

export function createTerrazzoRows(c: TerrazzoCtx): { front: HTMLElement[]; more: HTMLElement[]; moreBtn: HTMLElement; sync(t: Terrazzo, r: Recipe, moreOpen: boolean): void } {
  const { mk, row, seg } = c;
  const set = (p: TerrazzoPatch): Out => setTerrazzo(c.recipe(), p);
  // A slider with its value beside it (Cleo's rule: sliders show values).
  const values = new Map<HTMLInputElement, HTMLElement>();
  const shown = (i: HTMLInputElement): void => { values.get(i)!.textContent = Number(i.value).toFixed(2); };
  const range = (label: string, min: number, patch: (v: number) => TerrazzoPatch): HTMLInputElement => {
    const i = mk('input', '');
    i.type = 'range'; i.min = String(min); i.max = '1'; i.step = '0.01';
    i.setAttribute('aria-label', label); i.title = label;
    i.addEventListener('input', () => { shown(i); c.preview(set(patch(Number(i.value)))); });
    i.addEventListener('change', () => c.apply(set(patch(Number(i.value)))));
    values.set(i, mk('span', 'val'));
    return i;
  };
  const slider = (i: HTMLInputElement): HTMLElement => { const w = mk('span', 'slider'); w.append(i, values.get(i)!); return w; };
  const sliders = {} as Record<Slider, HTMLInputElement>;
  for (const k of ['spread', 'density', 'shape', 'polish', 'scatter', 'dust', 'variation'] as Slider[]) sliders[k] = range(k, 0, v => ({ [k]: v }));
  sliders.relief = range('relief', -1, v => ({ relief: v }));
  sliders.shape.title = 'shard \u2194 pebble';
  sliders.relief.title = 'relief: binder proud (\u2212) \u2194 chips proud (+)';
  sliders.variation.title = 'how much each piece differs from the next';
  sliders.scatter.title = 'scatter: broken in place (0) \u2194 crazy paving \u2194 terrazzo (1)';
  const binder = {} as Record<BinderSlider, HTMLInputElement>;
  for (const k of ['cloud', 'grain', 'holes'] as BinderSlider[]) binder[k] = range(k === 'holes' ? 'air holes' : k, 0, v => ({ binder: { [k]: v } }));

  const field = (k: 'sizeMm' | 'gapMm', name: string, min: number, max: number): { el: HTMLElement; i: HTMLInputElement } => {
    const i = mk('input', '');
    i.type = 'number'; i.min = String(min); i.max = String(max); i.step = '0.1';
    i.setAttribute('aria-label', name);
    const parse = (): number => (i.value === '' ? NaN : Number(i.value));
    i.addEventListener('input', () => c.preview(set({ [k]: parse() })));
    i.addEventListener('change', () => c.apply(set({ [k]: parse() })));
    const w = mk('span', 'pre u');
    w.append(i, mk('i', '', 'mm'));
    w.setAttribute('style', '--u: 2');
    return { el: w, i };
  };
  const size = field('sizeMm', 'chip size', 1, 60), gap = field('gapMm', 'gap', 0, 10);

  const binderColour = mk('input', 'sw');
  binderColour.type = 'color';
  binderColour.setAttribute('aria-label', 'binder colour'); binderColour.title = 'binder';
  binderColour.addEventListener('input', () => c.preview(set({ binder: { colour: binderColour.value } })));
  binderColour.addEventListener('change', () => c.apply(set({ binder: { colour: binderColour.value } })));

  const layout = seg<boolean>([[false, 'per tile'], [true, 'poured']], v => c.apply(set({ poured: v })));
  layout.el.setAttribute('aria-label', 'layout');

  const presetSel = mk('select', '');
  presetSel.setAttribute('aria-label', 'terrazzo preset');
  const option = (v: string, t: string): HTMLOptionElement => { const o = mk('option', '', t); o.value = v; return o; };
  presetSel.append(option('', 'custom'), ...Object.keys(TERRAZZO_PRESETS).map(n => option(n, n)));
  presetSel.addEventListener('change', () => {
    const name = presetSel.value as TerrazzoPresetName | '';
    if (name !== '') {
      const cur = c.recipe().material;
      const seed = cur?.type === 'terrazzo' ? cur.seed : 1;
      c.apply({ recipe: { ...c.recipe(), material: { ...structuredClone(TERRAZZO_PRESETS[name]), type: 'terrazzo', seed } } });
    }
    c.focusCanvas();
  });

  // Chips: one line per slot, as paint slots: swatch, what it is (a colour, a paint slot's colour, your tile or a
  // marble), its share in %, ×. Then "+ chip".
  const chipBox = mk('div', 'chips');
  interface ChipRow { el: HTMLElement; colour: HTMLInputElement; kind: HTMLSelectElement; share: HTMLInputElement }
  const chipRows: ChipRow[] = [];
  const chipEdit = (i: number, p: Partial<ChipSlot> | null): Out => setChip(c.recipe(), i, p);
  const kindPatch = (v: string): Partial<ChipSlot> => {
    if (v === 'tile') return { source: 'tile', paint: undefined };
    if (v.startsWith('marble:')) return { source: 'marble', marble: v.slice(7) as PresetName, paint: undefined };
    if (v.startsWith('paint:')) return { source: 'colour', paint: v.slice(6) };
    return { source: 'colour', paint: undefined };
  };
  const kindOf = (ch: ChipSlot): string => (ch.source === 'tile' ? 'tile' : ch.source === 'marble' ? `marble:${ch.marble}` : ch.paint ? `paint:${ch.paint}` : 'colour');
  const segBtn = (text: string, label: string, title: string, on: () => void): { seg: HTMLElement; b: HTMLButtonElement } => {
    const seg = mk('div', 'seg'), b = mk('button', '', text);
    b.setAttribute('aria-label', label); b.title = title;
    b.addEventListener('click', () => { on(); c.focusCanvas(); });
    seg.append(b);
    return { seg, b };
  };
  const makeChipRow = (i: number): ChipRow => {
    const el = mk('div', 'chip');
    const colour = mk('input', 'sw');
    colour.type = 'color';
    colour.setAttribute('aria-label', `chip ${i + 1} colour`); colour.title = `chip ${i + 1}`;
    colour.addEventListener('input', () => c.preview(chipEdit(i, { colour: colour.value })));
    colour.addEventListener('change', () => c.apply(chipEdit(i, { colour: colour.value })));
    const kind = mk('select', '');
    kind.setAttribute('aria-label', `chip ${i + 1} source`);
    kind.title = 'what the chip is: a colour, a paint slot\u2019s colour, your tile broken up, or a marble';
    kind.addEventListener('change', () => { c.apply(chipEdit(i, kindPatch(kind.value))); c.focusCanvas(); });
    const share = mk('input', '');
    share.type = 'number'; share.min = '1'; share.max = '100'; share.step = '1';
    share.setAttribute('aria-label', `chip ${i + 1} share`); share.title = 'share of the chips';
    const parse = (): number => Math.max(1, Math.min(100, Number(share.value) || 1)) / 100;
    share.addEventListener('input', () => c.preview(chipEdit(i, { share: parse() })));
    share.addEventListener('change', () => c.apply(chipEdit(i, { share: parse() })));
    const shareW = mk('span', 'pre u');
    shareW.append(share, mk('i', '', '%'));
    shareW.setAttribute('style', '--u: 1');
    const del = segBtn('\u00d7', `remove chip ${i + 1}`, 'remove', () => c.apply(chipEdit(i, null)));
    el.append(colour, kind, shareW, del.seg);
    return { el, colour, kind, share };
  };
  const addChip = segBtn('+ chip', 'add chip', 'add a chip', () => { const t = c.recipe().material; if (t?.type === 'terrazzo') c.apply(chipEdit(t.chips.length, {})); });

  const more$ = segBtn('more', 'more terrazzo controls', 'gap, dust, cloud, grain, air holes, relief, variation', () => undefined);
  const moreBtn = more$.b;

  const front = [
    row('preset', [presetSel]),
    row('binder', [binderColour]),
    row('chips', []),
    chipBox,
    addChip.seg,
    row('size', [size.el]),
    row('spread', [slider(sliders.spread)]),
    row('density', [slider(sliders.density)]),
    row('shape', [slider(sliders.shape)]),
    row('polish', [slider(sliders.polish)]),
    row('scatter', [slider(sliders.scatter)]),
    row('layout', [layout.el]),
    more$.seg,
  ];
  const more = [
    row('gap', [gap.el]),
    row('dust', [slider(sliders.dust)]),
    row('cloud', [slider(binder.cloud)]),
    row('grain', [slider(binder.grain)]),
    row('holes', [slider(binder.holes)]),
    row('relief', [slider(sliders.relief)]),
    row('variety', [slider(sliders.variation)]),
    row('', [c.reroll]),
  ];

  for (const el of [...front, ...more]) el.setAttribute('data-material', 'terrazzo');

  function sync(t: Terrazzo, r: Recipe, moreOpen: boolean): void {
    presetSel.value = terrazzoPresetOf(t) ?? '';
    for (const k of Object.keys(sliders) as Slider[]) sliders[k].value = String(t[k]);
    for (const k of Object.keys(binder) as BinderSlider[]) binder[k].value = String(t.binder[k]);
    size.i.value = fmt(t.sizeMm); gap.i.value = fmt(t.gapMm);
    binderColour.value = t.binder.colour;
    for (const [v, b] of layout.btns) b.setAttribute('aria-pressed', String(v === t.poured));
    while (chipRows.length < t.chips.length) chipRows.push(makeChipRow(chipRows.length));
    chipBox.replaceChildren(...chipRows.slice(0, t.chips.length).map(x => x.el));
    const slots = r.paint?.slots ?? [];
    const total = t.chips.reduce((a, ch) => a + ch.share, 0);
    t.chips.forEach((ch, i) => {
      const x = chipRows[i];
      x.colour.value = (ch.paint && slots.find(s => s.id === ch.paint)?.colour) || ch.colour;
      const group = (label: string, opts: HTMLOptionElement[]): HTMLOptGroupElement => { const g = mk('optgroup', ''); g.setAttribute('label', label); g.append(...opts); return g; };
      x.kind.replaceChildren(
        option('colour', 'colour'),
        ...(slots.length ? [group('paint slot', slots.map((s, k) => option(`paint:${s.id}`, `slot ${k + 1}`)))] : []),
        option('tile', 'your tile'),
        group('marble', Object.keys(MARBLE_PRESETS).map(n => option(`marble:${n}`, n))),
      );
      x.kind.value = kindOf(ch);
      x.share.value = String(Math.round((100 * ch.share) / total));
    });
    addChip.seg.hidden = t.chips.length >= CHIPS[1];
    for (const i of values.keys()) shown(i);
    moreBtn.setAttribute('aria-pressed', String(moreOpen));
    for (const el of more) el.hidden = !moreOpen;
  }

  return { front, more, moreBtn, sync };
}
