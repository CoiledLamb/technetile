// The material section's terrazzo rows (terrazzo v1 spec): a few stone-person controls up front, the rest
// under "more". Sliders and swatches preview while they move and commit once on release, as marble's.

import type { Recipe } from '../editor/recipe';
import { MARBLE_PRESETS, type PresetName } from '../editor/material';
import {
  CHIPS, setChip, setTerrazzo, TERRAZZO_PRESETS, terrazzoPresetOf,
  type ChipSlot, type ChipSource, type Terrazzo, type TerrazzoPatch, type TerrazzoPresetName,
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
  const range = (label: string, min: number, patch: (v: number) => TerrazzoPatch): HTMLInputElement => {
    const i = mk('input', '');
    i.type = 'range'; i.min = String(min); i.max = '1'; i.step = '0.01';
    i.setAttribute('aria-label', label); i.title = label;
    i.addEventListener('input', () => c.preview(set(patch(Number(i.value)))));
    i.addEventListener('change', () => c.apply(set(patch(Number(i.value)))));
    return i;
  };
  const sliders = {} as Record<Slider, HTMLInputElement>;
  for (const k of ['spread', 'density', 'shape', 'polish', 'scatter', 'dust', 'variation'] as Slider[]) sliders[k] = range(k, 0, v => ({ [k]: v }));
  sliders.relief = range('relief', -1, v => ({ relief: v }));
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

  const binderColour = mk('input', '');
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

  // Chips: one line per slot (colour, source, its marble, a paint-slot link, share, remove), then "add".
  const chipBox = mk('div', 'chips');
  interface ChipRow { el: HTMLElement; colour: HTMLInputElement; source: HTMLSelectElement; marble: HTMLSelectElement; paint: HTMLSelectElement; share: HTMLInputElement }
  const chipRows: ChipRow[] = [];
  const chipEdit = (i: number, p: Partial<ChipSlot> | null): Out => setChip(c.recipe(), i, p);
  const makeChipRow = (i: number): ChipRow => {
    const el = mk('div', 'chip');
    const colour = mk('input', '');
    colour.type = 'color';
    colour.setAttribute('aria-label', `chip ${i + 1} colour`); colour.title = `chip ${i + 1}`;
    colour.addEventListener('input', () => c.preview(chipEdit(i, { colour: colour.value })));
    colour.addEventListener('change', () => c.apply(chipEdit(i, { colour: colour.value })));
    const source = mk('select', '');
    source.setAttribute('aria-label', `chip ${i + 1} source`);
    source.append(option('colour', 'colour'), option('marble', 'marble'), option('tile', 'your tile'));
    source.addEventListener('change', () => { c.apply(chipEdit(i, { source: source.value as ChipSource })); c.focusCanvas(); });
    const marble = mk('select', '');
    marble.setAttribute('aria-label', `chip ${i + 1} marble`);
    marble.append(...Object.keys(MARBLE_PRESETS).map(n => option(n, n)));
    marble.addEventListener('change', () => { c.apply(chipEdit(i, { marble: marble.value as PresetName })); c.focusCanvas(); });
    const paint = mk('select', '');
    paint.setAttribute('aria-label', `chip ${i + 1} paint slot`);
    paint.title = 'take this chip’s colour from a paint slot';
    paint.addEventListener('change', () => { c.apply(chipEdit(i, { paint: paint.value === '' ? undefined : paint.value })); c.focusCanvas(); });
    const share = mk('input', '');
    share.type = 'range'; share.min = '0.05'; share.max = '1'; share.step = '0.01';
    share.setAttribute('aria-label', `chip ${i + 1} share`); share.title = 'share of the chips';
    share.addEventListener('input', () => c.preview(chipEdit(i, { share: Number(share.value) })));
    share.addEventListener('change', () => c.apply(chipEdit(i, { share: Number(share.value) })));
    const del = mk('button', 'chip-del', '×');
    del.setAttribute('aria-label', `remove chip ${i + 1}`); del.title = 'remove';
    del.addEventListener('click', () => { c.apply(chipEdit(i, null)); c.focusCanvas(); });
    el.append(colour, source, marble, paint, share, del);
    return { el, colour, source, marble, paint, share };
  };
  const addChip = mk('button', '', '+ chip');
  addChip.setAttribute('aria-label', 'add chip');
  addChip.addEventListener('click', () => { const t = c.recipe().material; if (t?.type === 'terrazzo') c.apply(chipEdit(t.chips.length, {})); c.focusCanvas(); });

  const moreBtn = mk('button', 'more', 'more');
  moreBtn.setAttribute('aria-label', 'more terrazzo controls');

  const front = [
    row('preset', [presetSel]),
    row('binder', [binderColour]),
    row('chips', [chipBox]),
    row('', [addChip]),
    row('size', [size.el]),
    row('spread', [sliders.spread]),
    row('density', [sliders.density]),
    row('shard↔pebble', [sliders.shape]),
    row('polish', [sliders.polish]),
    row('scatter', [sliders.scatter]),
    row('layout', [layout.el]),
    row('', [moreBtn]),
  ];
  const more = [
    row('gap', [gap.el]),
    row('dust', [sliders.dust]),
    row('cloud', [binder.cloud]),
    row('grain', [binder.grain]),
    row('air holes', [binder.holes]),
    row('relief', [sliders.relief]),
    row('variation', [sliders.variation]),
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
    t.chips.forEach((ch, i) => {
      const x = chipRows[i];
      x.colour.value = (ch.paint && slots.find(s => s.id === ch.paint)?.colour) || ch.colour;
      x.source.value = ch.source;
      x.marble.hidden = ch.source !== 'marble';
      if (ch.marble) x.marble.value = ch.marble;
      x.paint.replaceChildren(option('', 'own'), ...slots.map((s, k) => option(s.id, `slot ${k + 1}`)));
      x.paint.value = ch.paint ?? '';
      x.paint.hidden = slots.length === 0 && !ch.paint;
      x.share.value = String(ch.share);
    });
    addChip.hidden = t.chips.length >= CHIPS[1];
    moreBtn.setAttribute('aria-pressed', String(moreOpen));
    for (const el of more) el.hidden = !moreOpen;
  }

  return { front, more, moreBtn, sync };
}
