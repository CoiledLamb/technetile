// The sidebar's material section (plan 4a §5.7): none or veined marble, and marble's few controls.
// Sliders and swatches preview while they move and commit once on release; the number fields preview
// a valid value and commit on change, an error showing under the row and nothing stored.

import { MARBLE_DEFAULT, MARBLE_PRESETS, presetOf, setMaterial, type Finish, type Marble, type PresetName } from '../editor/material';
import type { Look } from '../editor/look';
import type { Recipe } from '../editor/recipe';
import { icon } from './icons';

export interface MaterialPanelDeps { recipe(): Recipe; commit(r: Recipe): void; preview(l: Look): void; focusCanvas(): void }

type Slider = 'veins' | 'branching' | 'alignment' | 'cloud' | 'grain' | 'contrast' | 'fracture' | 'wash' | 'streak' | 'swirl' | 'balance' | 'busy' | 'variation';
type Field = 'widthMm' | 'flowDeg';
type Colour = keyof Marble['colours'];

const fmt = (x: number): string => String(Math.round(x * 1000) / 1000);

export function createMaterialPanel(host: HTMLElement, d: MaterialPanelDeps): { sync(r: Recipe): void } {
  const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    if (tag === 'button') (e as HTMLButtonElement).type = 'button';
    return e;
  };
  const row = (label: string, kids: HTMLElement[]): HTMLElement => {
    const r = mk('div', kids.length === 2 ? 'row two' : 'row');
    r.append(mk('span', '', label), ...kids);
    return r;
  };
  const seg = <T>(items: [T, string][], on: (v: T) => void): { el: HTMLElement; btns: [T, HTMLButtonElement][] } => {
    const el = mk('div', 'k-seg');
    const btns = items.map(([v, t]): [T, HTMLButtonElement] => {
      const b = mk('button', 'k-btn', t);
      b.addEventListener('click', () => { on(v); d.focusCanvas(); });
      el.append(b);
      return [v, b];
    });
    return { el, btns };
  };
  const err = mk('div', 'sd-err');
  err.hidden = true;
  const show = (text: string): void => { err.textContent = text; err.hidden = text === ''; };

  const look = (r: Recipe): Look => ({ surface: r.surface, material: r.material ?? null });
  /** Commit an edit, or show its error and go back from any preview to what is stored. */
  const apply = (out: { recipe: Recipe } | { error: string }): void => {
    show('');
    if ('error' in out) { show(out.error); d.preview(look(d.recipe())); return; }
    d.commit(out.recipe);
  };
  const preview = (out: { recipe: Recipe } | { error: string }): void => { if ('recipe' in out) d.preview(look(out.recipe)); };

  const type = seg<'none' | 'marble'>([['none', 'none'], ['marble', 'marble']], v => {
    const r = d.recipe();
    if (v === 'none') apply(setMaterial(r, null));
    else if (!r.material) apply({ recipe: { ...r, material: structuredClone(MARBLE_DEFAULT) } });
  });
  type.el.setAttribute('aria-label', 'material');

  // Presets: choosing one sets every look field (seed and flow stay); any later edit shows 'custom'.
  const presetSel = mk('select', '');
  presetSel.setAttribute('aria-label', 'preset');
  const option = (v: string, t: string): HTMLOptionElement => { const o = mk('option', '', t); o.value = v; return o; };
  presetSel.append(option('', 'custom'), ...Object.keys(MARBLE_PRESETS).map(n => option(n, n)));
  presetSel.addEventListener('change', () => {
    const name = presetSel.value as PresetName | '';
    // tones spelled out, so a preset without its own ramp drops the last one's.
    if (name !== '') apply(setMaterial(d.recipe(), { ...structuredClone(MARBLE_PRESETS[name]), tones: MARBLE_PRESETS[name].tones?.slice() }));
    d.focusCanvas();
  });

  const sliders = {} as Record<Slider, HTMLInputElement>;
  for (const k of ['veins', 'branching', 'alignment', 'cloud', 'grain', 'contrast', 'fracture', 'wash', 'streak', 'swirl', 'balance', 'busy', 'variation'] as Slider[]) {
    const i = mk('input', '');
    i.type = 'range'; i.min = '0'; i.max = '1'; i.step = '0.01';
    i.setAttribute('aria-label', k); i.title = k;
    i.addEventListener('input', () => preview(setMaterial(d.recipe(), { [k]: Number(i.value) })));
    i.addEventListener('change', () => apply(setMaterial(d.recipe(), { [k]: Number(i.value) })));
    sliders[k] = i;
  }

  /** A number field with its unit inside, as the surface fields. */
  const fields = {} as Record<Field, HTMLInputElement>;
  const field = (k: Field, name: string, unit: string, min: number, max: number, step: string): HTMLElement => {
    const i = mk('input', '');
    i.type = 'number'; i.min = String(min); i.max = String(max); i.step = step;
    i.setAttribute('aria-label', name);
    const parse = (): number => (i.value === '' ? NaN : Number(i.value));
    i.addEventListener('input', () => preview(setMaterial(d.recipe(), { [k]: parse() })));
    i.addEventListener('change', () => apply(setMaterial(d.recipe(), { [k]: parse() })));
    fields[k] = i;
    const w = mk('span', 'pre u');
    w.append(i, mk('i', '', unit));
    w.setAttribute('style', `--u: ${unit.length}`);
    return w;
  };

  const finish = seg<Finish>([['polished', 'polished'], ['honed', 'honed']], v => apply(setMaterial(d.recipe(), { finish: v })));
  finish.el.setAttribute('aria-label', 'finish');

  const swatches = {} as Record<Colour, HTMLInputElement>;
  const swatchRow = mk('div', 'swatches');
  for (const k of ['base', 'vein', 'fine'] as Colour[]) {
    const i = mk('input', '');
    i.type = 'color';
    i.setAttribute('aria-label', `${k} colour`); i.title = k;
    i.addEventListener('input', () => preview(setMaterial(d.recipe(), { colours: { [k]: i.value } })));
    i.addEventListener('change', () => apply(setMaterial(d.recipe(), { colours: { [k]: i.value } })));
    swatches[k] = i;
    swatchRow.append(i);
  }

  // A swirl stone's ramp: one swatch per tone, darkest first (only with tones of its own).
  const toneRow = mk('div', 'swatches');
  const toneEdit = (i: number, v: string): Partial<Marble> => {
    const t = [...(d.recipe().material?.tones ?? [])];
    t[i] = v;
    return { tones: t };
  };
  const toneInputs: HTMLInputElement[] = [];
  const syncTones = (tones: string[]): void => {
    while (toneInputs.length < tones.length) {
      const idx = toneInputs.length;
      const i = mk('input', '');
      i.type = 'color';
      i.setAttribute('aria-label', `tone ${idx + 1}`); i.title = `tone ${idx + 1}`;
      i.addEventListener('input', () => preview(setMaterial(d.recipe(), toneEdit(idx, i.value))));
      i.addEventListener('change', () => apply(setMaterial(d.recipe(), toneEdit(idx, i.value))));
      toneInputs.push(i);
    }
    toneRow.replaceChildren(...toneInputs.slice(0, tones.length));
    tones.forEach((t, i) => { toneInputs[i].value = t; });
  };

  const reroll = mk('button', 'k-btn reroll');
  reroll.append(icon('dice'));
  reroll.setAttribute('aria-label', 'reroll'); reroll.title = 'reroll';
  reroll.addEventListener('click', () => {
    const cur = d.recipe().material?.seed;
    let seed = cur ?? 0;
    while (seed === cur) seed = crypto.getRandomValues(new Uint32Array(1))[0];
    apply(setMaterial(d.recipe(), { seed }));
    d.focusCanvas();
  });
  const rerollSeg = mk('div', 'k-seg');
  rerollSeg.append(reroll);

  const balanceRow = row('dark↔light', [sliders.balance]);
  const busyRow = row('calm↔busy', [sliders.busy]);
  const tonesRow = row('tones', [toneRow]);
  const coloursRow = row('colours', [swatchRow]);
  const marbleRows = [
    row('preset', [presetSel]),
    row('veins', [sliders.veins]),
    row('contrast', [sliders.contrast]),
    row('width', [field('widthMm', 'vein width', 'mm', 0.2, 40, '0.1')]),
    row('branch', [sliders.branching]),
    row('flow', [field('flowDeg', 'flow', '°', 0, 179.9, '1')]),
    row('align', [sliders.alignment]),
    row('fracture', [sliders.fracture]),
    row('wash', [sliders.wash]),
    row('streak', [sliders.streak]),
    row('swirl', [sliders.swirl]),
    balanceRow,
    busyRow,
    row('cloud', [sliders.cloud]),
    row('grain', [sliders.grain]),
    row('variation', [sliders.variation]),
    row('finish', [finish.el]),
    coloursRow,
    tonesRow,
    row('', [rerollSeg]),
  ];
  host.replaceChildren(row('type', [type.el]), ...marbleRows, err);

  function sync(r: Recipe): void {
    const m = r.material;
    for (const [v, b] of type.btns) b.setAttribute('aria-pressed', String(v === (m ? 'marble' : 'none')));
    for (const el of marbleRows) el.hidden = !m;
    if (!m) return;
    presetSel.value = presetOf(m) ?? '';
    for (const k of Object.keys(sliders) as Slider[]) sliders[k].value = String(m[k]);
    fields.widthMm.value = fmt(m.widthMm);
    fields.flowDeg.value = fmt(m.flowDeg);
    for (const [v, b] of finish.btns) b.setAttribute('aria-pressed', String(v === m.finish));
    for (const k of Object.keys(swatches) as Colour[]) swatches[k].value = m.colours[k];
    syncTones(m.tones ?? []);
    // Swirl-only rows show with a swirl; tones replace the three colours when the stone has its own ramp.
    balanceRow.hidden = busyRow.hidden = !(m.swirl > 0);
    tonesRow.hidden = !(m.swirl > 0 && m.tones !== undefined);
    coloursRow.hidden = !tonesRow.hidden;
  }

  sync(d.recipe());
  return { sync };
}
