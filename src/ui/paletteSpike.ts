// SPIKE (palette UX, 2026-12-10): throwaway, to feel the flow in the real app. Not for merge.
// - Sidebar row: the current palette (name + swatches); click opens the picker flyout beside the sidebar.
// - Flyout: starters by group; hover previews on the floor (once the pattern is painted), click applies.
//   Applying to an unpainted pattern fills it: biggest piece class gets swatch 1 (ground), and so on.
// - Strip under the 2D canvas: the swatches (keys 1–9). Click picks the slot for painting and opens a
//   popover: lightness / hue / strength / hex, variation 1–5 and lock (both inert here), remove.
//   Drag a swatch onto another to swap. + adds one.
// - Copy-on-edit: once a colour differs from the starter, the row reads "yours · from <starter>".

import type { Arrangement } from '../kernel/index';
import { addSlot, markSeq, nearOfPoint, removeSlot, setSlot, swapSlots, MAX_SLOTS, type Mark, type Paint } from '../editor/paint';
import { lookOf, type Look } from '../editor/look';
import type { Recipe } from '../editor/recipe';
import { linearSrgbToOklab, oklabToOklch, srgbToLinear, toSrgb8 } from '../palette/colour';
import type { OKLCH } from '../palette/types';
import { GROUPS, STARTERS, type StarterPalette } from '../palette/library';
import { button, el, seg, slider } from './kit';
import './paletteSpike.css';

export interface PaletteSpikeDeps {
  rowHost: HTMLElement;
  stage: HTMLElement;
  recipe(): Recipe;
  arrangement(): Arrangement | null;
  commit(r: Recipe): void;
  preview(l: Look): void;
  activeSlot(): string | null;
  pickSlot(id: string): void;
  focusCanvas(): void;
}
export interface PaletteSpike { sync(r: Recipe): void }

const hexOf = (rgb: [number, number, number]): string => '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
function toOklch(hex: string): OKLCH {
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => srgbToLinear(v / 255)) as [number, number, number];
  return oklabToOklch(linearSrgbToOklab(rgb));
}
const fromOklch = (c: OKLCH): string => hexOf(toSrgb8(c).srgb8 as [number, number, number]);

/** The recipe with `pal`'s colours on its slots; an unpainted pattern gets one class mark per piece class, biggest first. */
export function applyPalette(r: Recipe, pal: StarterPalette, arr: Arrangement | null): Recipe {
  let out = r;
  const before = r.paint?.slots ?? [];
  pal.swatches.forEach((hex, i) => {
    out = i < before.length ? setSlot(out, before[i].id, { colour: hex }) : addSlot(out, hex);
  });
  for (const s of before.slice(pal.swatches.length)) out = removeSlot(out, s.id);
  const p = out.paint as Paint;
  if (p.marks.length > 0 || !arr) return out;
  // Area per face class, and one face of each to mark.
  const byClass = new Map<number, { area: number; face: number }>();
  arr.torus.faces.forEach(f => {
    const c = arr.classified.faceClass[f.id];
    const e = byClass.get(c) ?? { area: 0, face: f.id };
    e.area += f.areaMm2;
    if (f.areaMm2 > arr.torus.faces[e.face].areaMm2) e.face = f.id;
    byClass.set(c, e);
  });
  const classes = [...byClass.values()].sort((a, b) => b.area - a.area);
  const marks: Mark[] = [];
  let seq = markSeq(out);
  classes.forEach((c, k) => {
    const slot = p.slots[k % p.slots.length].id;
    marks.push({ at: { near: nearOfPoint(out, arr, arr.torus.faces[c.face].interiorPoint), seq: seq++ }, slot });
  });
  return { ...out, paint: { ...p, marks } };
}

export function createPaletteSpike(d: PaletteSpikeDeps): PaletteSpike {
  let base: StarterPalette | null = null;       // the starter the present palette came from
  const variation = new Map<string, number>();  // inert in the spike
  const locked = new Set<string>();             // inert in the spike
  let openPop: string | null = null;

  // --- sidebar row -----------------------------------------------------------------------------
  const row = el('button', 'k-btn pal-row');
  row.type = 'button';
  row.title = 'palette: pick a starter';
  row.setAttribute('aria-expanded', 'false');
  const rowName = el('span', 'pal-name');
  const rowSw = el('span', 'pal-mini');
  row.append(rowName, rowSw, el('span', 'pal-caret', '▸'));
  d.rowHost.replaceChildren(row);

  // --- flyout ----------------------------------------------------------------------------------
  const fly = el('div', 'pal-fly');
  fly.hidden = true;
  document.body.append(fly);
  const card = (pal: StarterPalette): HTMLElement => {
    const c = el('button', 'pal-card');
    c.type = 'button';
    c.title = pal.name;
    const strip = el('span', 'pal-strip');
    pal.swatches.forEach((hex, i) => {
      const s = el('span', '');
      s.style.background = hex;
      s.style.flex = i === 0 ? '3' : '1'; // ground reads biggest
      strip.append(s);
    });
    c.append(strip, el('span', 'pal-card-name', pal.name));
    c.addEventListener('mouseenter', () => d.preview(lookOf(applyPalette(d.recipe(), pal, d.arrangement()))));
    c.addEventListener('mouseleave', () => d.preview(lookOf(d.recipe())));
    c.addEventListener('click', () => {
      base = pal;
      d.commit(applyPalette(d.recipe(), pal, d.arrangement()));
      close();
      d.focusCanvas();
    });
    return c;
  };
  for (const g of GROUPS) {
    fly.append(el('div', 'pal-group', g));
    const grid = el('div', 'pal-grid');
    grid.append(...STARTERS.filter(p => p.group === g).map(card));
    fly.append(grid);
  }
  const open = (): void => { fly.hidden = false; row.setAttribute('aria-expanded', 'true'); };
  const close = (): void => { if (fly.hidden) return; fly.hidden = true; row.setAttribute('aria-expanded', 'false'); d.preview(lookOf(d.recipe())); };
  row.addEventListener('click', () => (fly.hidden ? open() : close()));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { close(); closePop(); } });
  document.addEventListener('pointerdown', e => {
    const t = e.target as Node;
    if (!fly.hidden && !fly.contains(t) && !row.contains(t)) close();
    if (openPop && !pop.contains(t) && !strip.contains(t)) closePop();
  });

  // --- strip + popover -------------------------------------------------------------------------
  const strip = el('div', 'pal-bar');
  d.stage.append(strip);
  const pop = el('div', 'pal-pop');
  pop.hidden = true;
  d.stage.append(pop);
  const closePop = (): void => { openPop = null; pop.hidden = true; };

  function showPop(id: string): void {
    const r = d.recipe(), s = r.paint?.slots.find(x => x.id === id);
    if (!s) return;
    openPop = id;
    let c = toOklch(s.colour);
    const hex = el('input', 'pal-hex');
    hex.value = s.colour;
    hex.setAttribute('aria-label', 'hex'); hex.title = 'hex';
    const live = (cc: OKLCH, commit: boolean): void => {
      const h = fromOklch(cc);
      hex.value = h;
      const next = setSlot(d.recipe(), id, { colour: h });
      if (commit) d.commit(next); else d.preview(lookOf(next));
    };
    const L = slider({ name: 'lightness', min: 0.2, max: 0.97, step: 0.005, fmt: v => `${Math.round(v * 100)}`, onInput: v => live({ ...c, L: v }, false), onChange: v => { c = { ...c, L: v }; live(c, true); } });
    const H = slider({ name: 'hue', min: 0, max: 360, step: 1, fmt: v => `${Math.round(v)}°`, onInput: v => live({ ...c, h: v }, false), onChange: v => { c = { ...c, h: v }; live(c, true); } });
    const C = slider({ name: 'colour strength', min: 0, max: 0.2, step: 0.002, fmt: v => `${Math.round(v * 500)}`, onInput: v => live({ ...c, C: v }, false), onChange: v => { c = { ...c, C: v }; live(c, true); } });
    L.set(c.L); H.set(c.h); C.set(c.C);
    hex.addEventListener('change', () => {
      if (!/^#[0-9a-f]{6}$/i.test(hex.value)) { hex.value = s.colour; return; }
      c = toOklch(hex.value.toLowerCase());
      L.set(c.L); H.set(c.h); C.set(c.C);
      d.commit(setSlot(d.recipe(), id, { colour: hex.value.toLowerCase() }));
    });
    const v = seg<number>([1, 2, 3, 4, 5].map(n => [n, { text: String(n), tip: `variation ${n} of 5 (piece to piece; inert in this spike)` }]), n => { variation.set(id, n); v.set(n); }, { label: 'variation' });
    v.set(variation.get(id) ?? 2);
    const lock = button({ text: locked.has(id) ? 'locked' : 'lock', tip: 'keep this colour when rerolling (reroll comes later)', onClick: () => {
      if (locked.has(id)) locked.delete(id); else locked.add(id);
      lock.querySelector('span')!.textContent = locked.has(id) ? 'locked' : 'lock';
      lock.setAttribute('aria-pressed', String(locked.has(id)));
      sync(d.recipe());
    } });
    lock.setAttribute('aria-pressed', String(locked.has(id)));
    const del = button({ text: 'remove', tip: 'remove this colour (its pieces go back to unpainted)', onClick: () => { closePop(); d.commit(removeSlot(d.recipe(), id)); } });
    const line = (name: string, ctl: HTMLElement): HTMLElement => { const r = el('div', 'pal-line'); r.append(el('span', 'pal-lab', name), ctl); return r; };
    pop.replaceChildren(line('light', L.el), line('hue', H.el), line('strength', C.el), line('hex', hex), line('vary', v.el), el('div', 'pal-acts'));
    (pop.lastChild as HTMLElement).append(lock, del);
    pop.hidden = false;
    const anchor = strip.querySelector<HTMLElement>(`[data-id="${id}"]`) ?? strip;
    const sr = d.stage.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(sr.width - 268, ar.left - sr.left - 110))}px`;
  }

  let dragFrom: string | null = null;
  function sync(r: Recipe): void {
    const slots = r.paint?.slots ?? [];
    // row
    const edited = base !== null && (slots.length !== base.swatches.length || slots.some((s, i) => s.colour !== base!.swatches[i]));
    rowName.textContent = base === null ? (slots.length ? 'yours' : 'pick a palette') : edited ? `yours · from ${base.name}` : base.name;
    rowSw.replaceChildren(...slots.map(s => { const x = el('span', ''); x.style.background = s.colour; return x; }));
    // strip
    const active = d.activeSlot();
    const kids: HTMLElement[] = slots.map((s, i) => {
      const b = el('button', 'pal-sw');
      b.type = 'button';
      b.style.background = s.colour;
      b.dataset.id = s.id;
      b.title = `colour ${i + 1} (${i + 1} while painting); click to edit, drag onto another to swap`;
      b.setAttribute('aria-pressed', String(s.id === active));
      b.append(el('kbd', '', String(i + 1)));
      if (locked.has(s.id)) b.append(el('span', 'pal-lock', '•'));
      b.draggable = true;
      b.addEventListener('click', () => { d.pickSlot(s.id); if (openPop === s.id) closePop(); else showPop(s.id); });
      b.addEventListener('dragstart', e => { dragFrom = s.id; e.dataTransfer?.setData('text/plain', s.id); });
      b.addEventListener('dragend', () => { dragFrom = null; });
      b.addEventListener('dragover', e => { if (dragFrom && dragFrom !== s.id) e.preventDefault(); });
      b.addEventListener('drop', e => { e.preventDefault(); if (dragFrom && dragFrom !== s.id) d.commit(swapSlots(d.recipe(), dragFrom, s.id)); dragFrom = null; });
      return b;
    });
    const plus = button({ text: '+', tip: 'add a colour', onClick: () => {
      const r2 = d.recipe(), next = addSlot(r2);
      if (next === r2) return;
      d.commit(next);
      d.pickSlot(next.paint!.slots[next.paint!.slots.length - 1].id);
    } });
    plus.disabled = slots.length >= MAX_SLOTS;
    const grout = button({ text: 'grout · auto', tip: 'grout colour: follows the ground until you set it (not wired in this spike)' });
    grout.disabled = true;
    strip.replaceChildren(...kids, plus, grout);
    if (openPop && !slots.some(s => s.id === openPop)) closePop();
  }

  return { sync };
}
