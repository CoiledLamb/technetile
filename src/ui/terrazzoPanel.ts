// The material section's terrazzo rows (terrazzo v1 spec): a few stone-person controls up front, the rest
// under "more". Built from the UI kit (kit.ts). Sliders and swatches preview while they move and commit
// once on release, as marble's.

import type { Recipe } from '../editor/recipe';
import { add, button, el, item, seg, slider, swatch, type Slider } from './kit';
import { MARBLE_PRESETS, type PresetName } from '../editor/material';
import {
  CHIPS, setChip, setTerrazzo, TERRAZZO_PRESETS, terrazzoPresetOf,
  type ChipSlot, type Terrazzo, type TerrazzoPatch, type TerrazzoPresetName,
} from '../editor/terrazzo';

type Out = { recipe: Recipe } | { error: string };
export interface TerrazzoCtx {
  row(label: string, kids: HTMLElement[]): HTMLElement;
  recipe(): Recipe;
  apply(out: Out): void;
  preview(out: Out): void;
  focusCanvas(): void;
  reroll(): void;
}

type SliderKey = 'spread' | 'density' | 'shape' | 'polish' | 'scatter' | 'dust' | 'variation' | 'relief';
type BinderSlider = 'cloud' | 'grain' | 'holes';
const fmt = (x: number): string => String(Math.round(x * 1000) / 1000);
const two = (v: number): string => v.toFixed(2);

export function createTerrazzoRows(c: TerrazzoCtx): { front: HTMLElement[]; more: HTMLElement[]; moreBtn: HTMLElement; sync(t: Terrazzo, r: Recipe, moreOpen: boolean): void } {
  const { row } = c;
  const mk = el;
  const set = (p: TerrazzoPatch): Out => setTerrazzo(c.recipe(), p);
  // Kit sliders: value always beside them; preview while moving, commit on release.
  const range = (name: string, min: number, patch: (v: number) => TerrazzoPatch, tip?: string): Slider => {
    const s = slider({ name, min, max: 1, step: 0.01, fmt: two, onInput: v => c.preview(set(patch(v))), onChange: v => c.apply(set(patch(v))) });
    if (tip) s.input.title = tip;
    return s;
  };
  const sliders = {} as Record<SliderKey, Slider>;
  for (const k of ['spread', 'density', 'shape', 'polish', 'scatter', 'dust', 'variation'] as SliderKey[]) sliders[k] = range(k, 0, v => ({ [k]: v }));
  sliders.relief = range('relief', -1, v => ({ relief: v }), 'relief: binder proud (\u2212) \u2194 chips proud (+)');
  sliders.shape.input.title = 'shard \u2194 pebble';
  sliders.variation.input.title = 'how much each piece differs from the next';
  sliders.scatter.input.title = 'scatter: broken in place (0) \u2194 crazy paving \u2194 terrazzo (1)';
  const binder = {} as Record<BinderSlider, Slider>;
  for (const k of ['cloud', 'grain', 'holes'] as BinderSlider[]) binder[k] = range(k === 'holes' ? 'air holes' : k, 0, v => ({ binder: { [k]: v } }));

  const field = (k: 'sizeMm' | 'gapMm', name: string, min: number, max: number): { el: HTMLElement; i: HTMLInputElement } => {
    const i = mk('input', '');
    i.type = 'number'; i.min = String(min); i.max = String(max); i.step = '0.1';
    i.setAttribute('aria-label', name); i.title = name;
    const parse = (): number => (i.value === '' ? NaN : Number(i.value));
    i.addEventListener('input', () => c.preview(set({ [k]: parse() })));
    i.addEventListener('change', () => c.apply(set({ [k]: parse() })));
    const w = mk('span', 'pre u');
    w.append(i, mk('i', '', 'mm'));
    w.setAttribute('style', '--u: 2');
    return { el: w, i };
  };
  const size = field('sizeMm', 'chip size', 1, 60), gap = field('gapMm', 'gap', 0, 10);

  const binderColour = swatch({
    name: 'binder colour',
    onInput: v => c.preview(set({ binder: { colour: v } })),
    onChange: v => c.apply(set({ binder: { colour: v } })),
  });

  const layout = seg<boolean>([
    [false, { text: 'per tile', tip: 'each tile its own slab' }],
    [true, { text: 'poured', tip: 'one pour across the whole floor' }],
  ], v => { c.apply(set({ poured: v })); c.focusCanvas(); }, { label: 'layout' });

  const rerollBtn = button({ icon: 'dice', tip: 'reroll', onClick: () => c.reroll() });
  rerollBtn.setAttribute('aria-label', 'reroll terrazzo');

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

  // Chips: one line per slot: swatch, what it is (a colour, your tile or a marble), its share in %, ×. Then "+ chip".
  const chipBox = mk('div', 'chips');
  interface ChipRow { el: HTMLElement; colour: HTMLInputElement; kind: HTMLSelectElement; share: HTMLInputElement }
  const chipRows: ChipRow[] = [];
  const chipEdit = (i: number, p: Partial<ChipSlot> | null): Out => setChip(c.recipe(), i, p);
  const kindPatch = (v: string): Partial<ChipSlot> => {
    if (v === 'tile') return { source: 'tile' };
    if (v.startsWith('marble:')) return { source: 'marble', marble: v.slice(7) as PresetName };
    return { source: 'colour' };
  };
  const kindOf = (ch: ChipSlot): string => (ch.source === 'tile' ? 'tile' : ch.source === 'marble' ? `marble:${ch.marble}` : 'colour');
  const makeChipRow = (i: number): ChipRow => {
    const colour = swatch({
      name: `chip ${i + 1} colour`,
      onInput: v => c.preview(chipEdit(i, { colour: v })),
      onChange: v => c.apply(chipEdit(i, { colour: v })),
    });
    const kind = mk('select', '');
    kind.setAttribute('aria-label', `chip ${i + 1} source`);
    kind.title = 'what the chip is: a colour, your tile broken up, or a marble';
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
    const line = item([colour, kind, shareW], { tip: `remove chip ${i + 1}`, onClick: () => { c.apply(chipEdit(i, null)); c.focusCanvas(); } });
    line.lastElementChild?.setAttribute('aria-label', `remove chip ${i + 1}`);
    return { el: line, colour, kind, share };
  };
  const addChip = add('chip', () => { const t = c.recipe().material; if (t?.type === 'terrazzo') c.apply(chipEdit(t.chips.length, {})); c.focusCanvas(); });
  addChip.setAttribute('aria-label', 'add chip');

  const moreBtn = button({ text: 'more', tip: 'gap, dust, cloud, grain, air holes, relief, variation' });
  moreBtn.setAttribute('aria-label', 'more terrazzo controls');

  const front = [
    row('preset', [presetSel]),
    row('binder', [binderColour]),
    row('chips', []),
    chipBox,
    row('', [addChip]),
    row('size', [size.el]),
    row('spread', [sliders.spread.el]),
    row('density', [sliders.density.el]),
    row('shape', [sliders.shape.el]),
    row('polish', [sliders.polish.el]),
    row('scatter', [sliders.scatter.el]),
    row('layout', [layout.el]),
    row('', [moreBtn]),
  ];
  const more = [
    row('gap', [gap.el]),
    row('dust', [sliders.dust.el]),
    row('cloud', [binder.cloud.el]),
    row('grain', [binder.grain.el]),
    row('holes', [binder.holes.el]),
    row('relief', [sliders.relief.el]),
    row('variety', [sliders.variation.el]),
    row('', [rerollBtn]),
  ];

  for (const el of [...front, ...more]) el.setAttribute('data-material', 'terrazzo');

  function sync(t: Terrazzo, r: Recipe, moreOpen: boolean): void {
    presetSel.value = terrazzoPresetOf(t) ?? '';
    for (const k of Object.keys(sliders) as SliderKey[]) sliders[k].set(t[k]);
    for (const k of Object.keys(binder) as BinderSlider[]) binder[k].set(t.binder[k]);
    size.i.value = fmt(t.sizeMm); gap.i.value = fmt(t.gapMm);
    binderColour.value = t.binder.colour;
    layout.set(t.poured);
    while (chipRows.length < t.chips.length) chipRows.push(makeChipRow(chipRows.length));
    chipBox.replaceChildren(...chipRows.slice(0, t.chips.length).map(x => x.el));
    const total = t.chips.reduce((a, ch) => a + ch.share, 0);
    t.chips.forEach((ch, i) => {
      const x = chipRows[i];
      x.colour.value = ch.colour;
      const group = (label: string, opts: HTMLOptionElement[]): HTMLOptGroupElement => { const g = mk('optgroup', ''); g.setAttribute('label', label); g.append(...opts); return g; };
      x.kind.replaceChildren(
        option('colour', 'colour'),
        option('tile', 'your tile'),
        group('marble', Object.keys(MARBLE_PRESETS).map(n => option(`marble:${n}`, n))),
      );
      x.kind.value = kindOf(ch);
      x.share.value = String(Math.round((100 * ch.share) / total));
    });
    addChip.hidden = t.chips.length >= CHIPS[1];
    moreBtn.setAttribute('aria-expanded', String(moreOpen));
    for (const el of more) el.hidden = !moreOpen;
  }

  return { front, more, moreBtn, sync };
}
