/// <reference types="vite/client" />
// The sidebar: the presets panel (its host), then the skeleton (lattice, rotation, cell, drop and intervals, repeat, snap density),
// the surface, and the material (ui/materialPanel.ts). The
// edits are editor/skeletonEdits.ts; this file only draws, listens and commits (one commit per
// control change). An error shows under its control and changes nothing.

import { periodNotice } from '../editor/bakePack';
import type { Built, Failed } from '../editor/kernelClient';
import { lookOf, type Look } from '../editor/look';
import { latticeCircleSteps, MAX_CIRCLE_STEPS, MIN_CIRCLE_STEPS, type Recipe } from '../editor/recipe';
import { BEVELS, DEFAULT_SURFACE, extentOf, setSurface, texelDensity, type Bevel } from '../editor/surface';
import {
  failedRepeat, presentRepeat, requestRepeat, retryRepeat, setCircleSteps, setSkeleton, setSnapDensity, type PendingRepeat,
} from '../editor/skeletonEdits';
import { MAX_REPEAT, type LatticeType, type Rat, type Skeleton, type SnapDensity } from '../kernel/index';
import { clearSkeleton } from '../editor/tools/erase';
import { icon } from './icons';
import { createMaterialPanel } from './materialPanel';
import { createPaintPanel } from './paintPanel';

export interface SidebarDeps {
  host: HTMLElement;
  recipe(): Recipe;
  built(): Built | null;
  commit(r: Recipe): void;
  preview(l: Look): void;          // a live surface or material value that is not committed
  rect(): { wMm: number; hMm: number } | null; // the built texture period, null when there is none
  focusCanvas(): void; // focus returns here after a button click
  activeSlot(): string | null;     // the paint tool's slot
  pickSlot(id: string): void;      // a slot picked in the paint section
}
export interface Sidebar {
  presetsHost: HTMLElement;        // the presets panel draws here (ui/presets.ts)
  paletteHost: HTMLElement;        // SPIKE: the palette row draws here
  sync(r: Recipe): void;           // the present changed (edit, undo, redo)
  setBuilt(b: Built): void;        // a build landed
  setFailed(f: Failed): void;      // a build failed
  clearErrors(): void;             // a different slot is showing: the old error lines go
  syncPaint(): void;               // the paint tool's slot changed
}

const LATTICES: LatticeType[] = ['square', 'triangle', 'hexagon'];
const DROPS: [Rat, string][] = [[[0, 1], '0'], [[1, 2], '1/2'], [[1, 3], '1/3'], [[1, 4], '1/4']];
const SNAPS: [SnapDensity, string][] = [[2, '1/2'], [3, '1/3'], [4, '1/4'], [5, '1/5'], [6, '1/6']];
const SPLITS: [Rat | null, string][] = [[null, '–'], [[1, 4], '¼'], [[1, 3], '⅓'], [[1, 2], '½'], [[2, 3], '⅔'], [[3, 4], '¾']];

const ratKey = (r: Rat | undefined | null): string => (r ? `${r[0]}/${r[1]}` : '');
const sameRat = (a: Rat, b: Rat): boolean => a[0] * b[1] === b[0] * a[1];
const fmt = (x: number): string => String(Math.round(x * 1000) / 1000);

export function createSidebar(d: SidebarDeps): Sidebar {
  const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    if (tag === 'button') (e as HTMLButtonElement).type = 'button';
    return e;
  };
  /** A `label | control(s)` row; `.two` when it holds two controls. Units sit inside the fields (`pre`). */
  const row = (label: string, kids: HTMLElement[], two = kids.length === 2): HTMLElement => {
    const r = mk('div', two ? 'row two' : 'row');
    r.append(mk('span', '', label), ...kids);
    return r;
  };
  /** A section whose title folds it away and back (memory only). */
  const section = (title: string, ...kids: HTMLElement[]): HTMLElement => {
    const s = mk('section', 'grp'), h = mk('h2', ''), fold = mk('button', 'fold', title);
    let folded = false;
    fold.setAttribute('aria-expanded', 'true');
    fold.addEventListener('click', () => {
      folded = !folded;
      s.classList.toggle('shut', folded);
      fold.setAttribute('aria-expanded', String(!folded));
    });
    h.append(fold);
    s.append(h, ...kids);
    return s;
  };
  const group = <T>(items: [T, string][], on: (v: T) => void, cls = ''): { el: HTMLElement; btns: [T, HTMLButtonElement][] } => {
    const el = mk('div', `k-seg ${cls}`.trim());
    const btns = items.map(([v, t]): [T, HTMLButtonElement] => {
      const b = mk('button', 'k-btn');
      // 'n/d' draws as one stacked fraction of our own: the font has ½ ⅓ ¼ but not ⅕ ⅙, and mixing looks off.
      const f = /^(\d+)\/(\d+)$/.exec(t);
      if (f) { const fr = mk('span', 'fr'); fr.append(mk('sup', '', f[1]), mk('span', 'sl', '/'), mk('sub', '', f[2])); b.append(fr); b.setAttribute('aria-label', t); } else b.textContent = t;
      b.addEventListener('click', () => { on(v); d.focusCanvas(); });
      el.append(b);
      return [v, b];
    });
    return { el, btns };
  };
  const num = (min: number, max: number, step: string): HTMLInputElement => {
    const i = mk('input', '');
    i.type = 'number'; i.min = String(min); i.max = String(max); i.step = step;
    return i;
  };
  /** A field with a dim one-letter prefix (w/h, x/y), shown only in a two-field row, and a dim unit
   *  suffix; the suffix of a two-field row's first field hides, so one unit closes the row. */
  const pre = (p: string, field: HTMLInputElement | HTMLSelectElement, name: string, unit = ''): HTMLElement => {
    const w = mk('span', unit ? 'pre u' : 'pre');
    field.setAttribute('aria-label', name);
    if (p) w.append(mk('b', '', p));
    w.append(field);
    if (unit) { w.append(mk('i', '', unit)); w.setAttribute('style', `--u: ${unit.length}`); }
    return w;
  };
  const errLine = (): HTMLElement => { const e = mk('div', 'sd-err'); e.hidden = true; return e; };
  const show = (el: HTMLElement, text: string): void => { el.textContent = text; el.hidden = text === ''; };

  const latErr = errLine(), cellErr = errLine(), dropErr = errLine(), repErr = errLine(), repNote = errLine();
  const surfErr = errLine();
  const errors = [latErr, cellErr, dropErr, repErr, surfErr];
  const clearErrors = (): void => { for (const e of errors) show(e, ''); };

  /** Run an edit: an error shows at `where`, a recipe commits (a no-op commit changes nothing). */
  const apply = (out: { recipe: Recipe } | { error: string }, where: HTMLElement): void => {
    clearErrors();
    if ('error' in out) { show(where, out.error); return; }
    d.commit(out.recipe);
  };
  const skel = (patch: Partial<Skeleton>, where: HTMLElement): void => apply(setSkeleton(d.recipe(), patch), where);

  const lat = group(LATTICES.map((l): [LatticeType, string] => [l, '']), v => skel({ lattice: v }, latErr));
  for (const [v, b] of lat.btns) { b.append(icon(`lat-${v}`)); b.setAttribute('aria-label', v); b.title = v; }
  const rotEl = mk('div', 'k-seg');
  // The degree sign hangs past the number (CSS .deg), so the number itself sits centred.
  const deg = (b: HTMLButtonElement, n: string): void => { b.replaceChildren(mk('span', 'deg', n)); b.setAttribute('aria-label', `${n}°`); };
  const rot0 = mk('button', 'k-btn'), rotX = mk('button', 'k-btn');
  deg(rot0, '0');
  rot0.addEventListener('click', () => { skel({ rotationDeg: 0 }, latErr); d.focusCanvas(); });
  rotX.addEventListener('click', () => { skel({ rotationDeg: d.recipe().geometry.skeleton.lattice === 'square' ? 45 : 30 }, latErr); d.focusCanvas(); });
  rotEl.append(rot0, rotX);

  const cw = num(1, 100000, 'any'), ch = num(1, 100000, 'any');
  const onCell = (): void => {
    const w = Number(cw.value), sk = d.recipe().geometry.skeleton;
    const h = sk.lattice === 'square' ? Number(ch.value) : w;
    skel({ cellMm: [w, h] }, cellErr);
  };
  cw.addEventListener('change', onCell);
  ch.addEventListener('change', onCell);

  const drop = group(DROPS, v => skel({ drop: v }, dropErr), 'frac');
  const splitSel = (axis: 'x' | 'y'): HTMLSelectElement => {
    const s = mk('select', 'frac');
    s.addEventListener('change', () => {
      const cur = d.recipe().geometry.skeleton.intervals ?? {};
      const [n, dd] = s.value.split('/').map(Number);
      const v: Rat | undefined = s.value ? [n, dd] : undefined;
      skel({ intervals: { ...cur, [axis]: v } }, dropErr);
    });
    return s;
  };
  const ix = splitSel('x'), iy = splitSel('y');

  // A repeat change waiting for a build (skeletonEdits: requestRepeat). While it waits the fields
  // show what was asked; once it is dropped they show the present's counts again.
  let pending: PendingRepeat | null = null;
  let failed: Failed['geometry'] | null = null; // the last failed build, until a build lands
  const rn = num(1, MAX_REPEAT, '1'), rm = num(1, MAX_REPEAT, '1');
  const onRepeat = (): void => {
    const req = requestRepeat(d.recipe(), Number(rn.value), Number(rm.value), d.built(), failed);
    pending = req.pending;
    if (req.result) apply(req.result, repErr);
    else if (!pending) sync(d.recipe());
  };
  rn.addEventListener('change', onRepeat);
  rm.addEventListener('change', onRepeat);

  const snap = group(SNAPS, v => d.commit(setSnapDensity(d.recipe(), v)), 'frac');
  // Polar snaps: points round every full circle. A value out of range shows the present's again.
  // Clear every skeleton line in one edit; grid snaps stay (they come from the lattice).
  const clearBtn = mk('button', 'k-btn', 'clear lines');
  const clearSeg = mk('div', 'k-seg');
  clearSeg.append(clearBtn);
  clearBtn.title = 'Erase every skeleton line (snaps stay)';
  clearBtn.addEventListener('click', () => {
    const b = d.built(), r = d.recipe();
    // Only against a build of the present: erasures found on an older arrangement could miss lines.
    if (b && JSON.stringify(b.geometry) === JSON.stringify(r.geometry)) {
      const next = clearSkeleton(r, b.arrangement);
      if (next !== r) d.commit(next);
    }
    d.focusCanvas();
  });
  const cs = num(MIN_CIRCLE_STEPS, MAX_CIRCLE_STEPS, '1');
  cs.addEventListener('change', () => {
    const next = setCircleSteps(d.recipe(), Number(cs.value));
    if (next !== d.recipe()) d.commit(next); else sync(d.recipe());
  });

  // Surface: `input` previews a valid value, `change` commits it (an error shows and nothing is stored).
  const gw = num(0, 20, '0.5'), gd = num(0, 10, '0.5'), bs = num(0, 20, '0.5');
  const tx = num(1, 16, '1'), ty = num(1, 16, '1');
  // The bevel profiles as glyphs: the piece's top on the left, the drop into the joint on the right.
  // One button shows the current glyph and opens the menu of all of them; a pick, Esc or focus leaving closes it.
  const bevBtn = mk('button', 'k-btn bevpick'), bevCur = mk('span', 'cur');
  bevBtn.append(bevCur, mk('i', '', '▾'));
  const bev = group(BEVELS.map((b): [Bevel, string] => [b, '']), v => { openBev(false); apply(setSurface(d.recipe(), { bevel: v }), surfErr); }, 'bevels');
  bev.el.setAttribute('role', 'group');
  bev.el.setAttribute('aria-label', 'bevel profile');
  bev.el.id = 'bevel-menu';
  bevBtn.setAttribute('aria-controls', 'bevel-menu');
  for (const [v, b] of bev.btns) { b.append(icon(`bev-${v}`)); b.setAttribute('aria-label', v); b.title = v; }
  const bevParts = [bevBtn, ...bev.btns.map(([, b]) => b)];
  let bevOpen = false;
  const openBev = (open: boolean): void => { bevOpen = open; bev.el.hidden = !open; bevBtn.setAttribute('aria-expanded', String(open)); };
  openBev(false);
  bevBtn.addEventListener('click', () => { openBev(!bevOpen); bevBtn.focus(); }); // Safari and Mac Firefox don't focus a clicked button: closing needs focus here
  bev.el.addEventListener('pointerdown', e => e.preventDefault()); // a click on the menu keeps focus where it is
  for (const el of bevParts) {
    el.addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Escape' && bevOpen) { openBev(false); bevBtn.focus(); } });
    el.addEventListener('focusout', e => { if (!bevParts.includes((e as FocusEvent).relatedTarget as HTMLButtonElement)) openBev(false); });
  }
  const autoBtn = mk('button', 'k-btn', 'auto');
  autoBtn.title = 'automatic texture size';
  const autoSeg = mk('div', 'k-seg');
  autoSeg.append(autoBtn);
  const density = mk('span', '');
  const surfaceEdit = (field: 'groutMm' | 'groutDepthMm' | 'bevelMm' | 'extent', commit: boolean): void => {
    const parse = (i: HTMLInputElement): number => (i.value === '' ? NaN : Number(i.value));
    const patch: Parameters<typeof setSurface>[1] = field === 'extent' ? { extent: [parse(tx), parse(ty)] }
      : { [field]: parse(field === 'groutMm' ? gw : field === 'groutDepthMm' ? gd : bs) };
    const out = setSurface(d.recipe(), patch);
    const look = (r: Recipe): Look => lookOf(r);
    if (!commit) { if ('recipe' in out) d.preview(look(out.recipe)); return; }
    apply(out, surfErr);
    if ('error' in out) d.preview(look(d.recipe())); // refused: back from any preview to what is stored
  };
  for (const [el, f] of [[gw, 'groutMm'], [gd, 'groutDepthMm'], [bs, 'bevelMm'], [tx, 'extent'], [ty, 'extent']] as const) {
    el.addEventListener('input', () => surfaceEdit(f, false));
    el.addEventListener('change', () => surfaceEdit(f, true));
  }
  // A toggle: off keeps the counts auto chose as fixed ones (none to keep without a period).
  autoBtn.addEventListener('click', () => {
    const r = d.recipe(), sf = r.surface ?? DEFAULT_SURFACE, rect = d.rect();
    if (sf.extent) apply(setSurface(r, { extent: null }), surfErr);
    else if (rect) apply(setSurface(r, { extent: extentOf(sf, rect) }), surfErr);
    d.focusCanvas();
  });

  const presetsHost = mk('section', 'grp presets');
  // The menu follows its button in the tab order; it is positioned, so it takes no grid cell.
  const bevRow = row('bevel', [bevBtn, bev.el, pre('', bs, 'bevel size', 'mm')], true);
  bevRow.className += ' bevrow';

  const chPre = pre('h', ch, 'cell h', 'mm');
  const cellRow = row('cell', [pre('w', cw, 'cell w', 'mm'), chPre]);
  const dropRow = row('drop', [drop.el]);
  const splitRow = row('split', [pre('x', ix, 'split x'), pre('y', iy, 'split y')]);
  const materialHost = mk('div', '');
  const material = createMaterialPanel(materialHost, { recipe: d.recipe, commit: d.commit, preview: d.preview, focusCanvas: d.focusCanvas });
  const paintHost = mk('div', '');
  const paletteHost = mk('div', 'pal-host');
  const paint = createPaintPanel(paintHost, { recipe: d.recipe, commit: d.commit, preview: d.preview, focusCanvas: d.focusCanvas, activeSlot: d.activeSlot, pickSlot: d.pickSlot });
  d.host.replaceChildren(
    presetsHost,
    section('skeleton',
      row('lattice', [lat.el]), latErr,
      row('rotate', [rotEl]),
      cellRow, cellErr,
      dropRow, splitRow, dropErr,
      row('repeat', [pre('x', rn, 'repeat x'), pre('y', rm, 'repeat y', 'cells')]), repErr, repNote,
      row('snap', [snap.el]),
      row('circle', [pre('', cs, 'points round a circle', 'pts')]),
      row('', [clearSeg]),
    ),
    section('surface',
      row('grout', [pre('w', gw, 'grout width'), pre('d', gd, 'grout depth', 'mm')]),
      bevRow,
      row('texture', [pre('x', tx, 'texture x'), pre('y', ty, 'texture y', 'reps')]), surfErr,
      row('', [autoSeg, density]),
    ),
    section('palette', paletteHost),
    section('paint', paintHost),
    section('material', materialHost),
  );

  const fillSplit = (s: HTMLSelectElement, cur: Rat | undefined): void => {
    const opts: [string, string][] = SPLITS.map(([v, t]) => [ratKey(v), t]);
    if (cur && !SPLITS.some(([v]) => v && sameRat(v, cur))) opts.push([ratKey(cur), `${cur[0]}/${cur[1]}`]);
    s.replaceChildren(...opts.map(([v, t]) => { const o = mk('option', '', t); o.value = v; return o; }));
    const hit = cur ? SPLITS.find(([v]) => v && sameRat(v, cur)) : undefined;
    s.value = cur ? ratKey(hit ? hit[0] : cur) : '';
  };

  /** The surface fields and the px/m readout from `r`; the texture counts are the auto ones while none are stored. */
  function fillSurface(r: Recipe): void {
    const sf = r.surface ?? DEFAULT_SURFACE, rect = d.rect();
    gw.value = fmt(sf.groutMm); gd.value = fmt(sf.groutDepthMm); bs.value = fmt(sf.bevelMm);
    for (const [v, b] of bev.btns) b.setAttribute('aria-pressed', String(v === sf.bevel));
    bevCur.replaceChildren(icon(`bev-${sf.bevel}`));
    bevBtn.setAttribute('aria-label', `bevel: ${sf.bevel}`); bevBtn.title = sf.bevel;
    const ext = rect ? extentOf(sf, rect) : sf.extent;
    tx.value = ext ? String(ext[0]) : ''; ty.value = ext ? String(ext[1]) : '';
    autoBtn.setAttribute('aria-pressed', String(!sf.extent));
    density.textContent = rect && ext ? `${texelDensity(rect, ext)} px/m` : '–';
  }

  function sync(r: Recipe): void {
    fillSurface(r);
    material.sync(r);
    paint.sync(r);
    pending = presentRepeat(pending, r);
    const sk = r.geometry.skeleton, square = sk.lattice === 'square';
    for (const [v, b] of lat.btns) b.setAttribute('aria-pressed', String(v === sk.lattice));
    deg(rotX, square ? '45' : '30');
    rot0.setAttribute('aria-pressed', String(sk.rotationDeg === 0));
    rotX.setAttribute('aria-pressed', String(sk.rotationDeg !== 0));
    cw.value = fmt(sk.cellMm[0]);
    ch.value = fmt(sk.cellMm[1]);
    chPre.hidden = !square; cellRow.classList.toggle('two', square);
    dropRow.hidden = !square; splitRow.hidden = !square;
    for (const [v, b] of drop.btns) b.setAttribute('aria-pressed', String(sameRat(v, sk.drop)));
    fillSplit(ix, sk.intervals?.x);
    fillSplit(iy, sk.intervals?.y);
    if (!pending) { rn.value = String(r.geometry.repeat[0]); rm.value = String(r.geometry.repeat[1]); }
    for (const [v, b] of snap.btns) b.setAttribute('aria-pressed', String(v === r.snapDensity));
    cs.value = String(r.circleSteps ?? latticeCircleSteps(sk.lattice));
  }

  function setBuilt(b: Built): void {
    failed = null;
    show(repNote, periodNotice(b.arrangement) ?? '');
    const retry = retryRepeat(pending, d.recipe(), b);
    pending = retry.pending;
    if (retry.result) apply(retry.result, repErr);
    if (!pending) sync(d.recipe());
    fillSurface(d.recipe());
  }

  function setFailed(f: Failed): void {
    failed = f.geometry;
    if (!pending) return;
    pending = failedRepeat(pending, d.recipe(), f.geometry);
    if (!pending) sync(d.recipe());
  }

  sync(d.recipe());
  return { presetsHost, paletteHost, sync, setBuilt, setFailed, clearErrors, syncPaint: () => paint.sync(d.recipe()) };
}
