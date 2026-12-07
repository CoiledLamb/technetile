/// <reference types="vite/client" />
// The sidebar: lattice, rotation, cell, drop and intervals, repeat, snap density, starters. The
// edits are editor/skeletonEdits.ts; this file only draws, listens and commits (one commit per
// control change). An error shows under its control and changes nothing.

import type { Built, Failed } from '../editor/kernelClient';
import type { Recipe } from '../editor/recipe';
import {
  aspectOnList, failedRepeat, nearestAspectH, presentRepeat, requestRepeat, retryRepeat, setSkeleton,
  setSnapDensity, type PendingRepeat,
} from '../editor/skeletonEdits';
import type { LatticeType, Rat, Skeleton } from '../kernel/index';
import { loadLibrary, menuSections } from './library';

export interface SidebarDeps {
  host: HTMLElement;
  recipe(): Recipe;
  built(): Built | null;
  commit(r: Recipe): void;
  commitStarter(r: Recipe): void; // a starter: one commit, and the view fits its build
  focusCanvas(): void; // focus returns here after a button click
}
export interface Sidebar {
  sync(r: Recipe): void;           // the present changed (edit, undo, redo)
  setBuilt(b: Built): void;        // a build landed
  setFailed(f: Failed): void;      // a build failed
}

const LATTICES: [LatticeType, string][] = [['square', '□'], ['triangle', '△'], ['hexagon', '⬡']];
const DROPS: [Rat, string][] = [[[0, 1], '0'], [[1, 2], '½'], [[1, 3], '⅓']];
const SNAPS: [2 | 3 | 4, string][] = [[2, '½'], [3, '⅓'], [4, '¼']];
const SPLITS: [Rat | null, string][] = [[null, '–'], [[1, 4], '¼'], [[1, 3], '⅓'], [[1, 2], '½'], [[2, 3], '⅔'], [[3, 4], '¾']];
const PERIOD_NOTICE = /texture period/;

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
  const row = (label: string, ...kids: HTMLElement[]): HTMLElement => {
    const r = mk('div', 'sd-row');
    r.append(mk('span', 'sd-label', label), ...kids);
    return r;
  };
  const group = <T>(items: [T, string][], on: (v: T) => void): { el: HTMLElement; btns: [T, HTMLButtonElement][] } => {
    const el = mk('span', 'sd-group');
    const btns = items.map(([v, t]): [T, HTMLButtonElement] => {
      const b = mk('button', 'sd-btn', t);
      b.addEventListener('click', () => { on(v); d.focusCanvas(); });
      el.append(b);
      return [v, b];
    });
    return { el, btns };
  };
  const num = (min: number, max: number, step: string): HTMLInputElement => {
    const i = mk('input', 'sd-num');
    i.type = 'number'; i.min = String(min); i.max = String(max); i.step = step;
    return i;
  };
  const errLine = (): HTMLElement => { const e = mk('div', 'sd-err'); e.hidden = true; return e; };
  const show = (el: HTMLElement, text: string): void => { el.textContent = text; el.hidden = text === ''; };

  const latErr = errLine(), cellErr = errLine(), dropErr = errLine(), repErr = errLine(), repNote = errLine();
  const errors = [latErr, cellErr, dropErr, repErr];
  const clearErrors = (): void => { for (const e of errors) show(e, ''); };

  /** Run an edit: an error shows at `where`, a recipe commits (a no-op commit changes nothing). */
  const apply = (out: { recipe: Recipe } | { error: string }, where: HTMLElement): void => {
    clearErrors();
    if ('error' in out) { show(where, out.error); return; }
    d.commit(out.recipe);
  };
  const skel = (patch: Partial<Skeleton>, where: HTMLElement): void => apply(setSkeleton(d.recipe(), patch), where);

  const lat = group(LATTICES, v => skel({ lattice: v }, latErr));
  const rotEl = mk('span', 'sd-group');
  const rot0 = mk('button', 'sd-btn', '0°'), rotX = mk('button', 'sd-btn');
  rot0.addEventListener('click', () => { skel({ rotationDeg: 0 }, latErr); d.focusCanvas(); });
  rotX.addEventListener('click', () => { skel({ rotationDeg: d.recipe().geometry.skeleton.lattice === 'square' ? 45 : 30 }, latErr); d.focusCanvas(); });
  rotEl.append(rot0, rotX);

  const cw = num(1, 100000, 'any'), ch = num(1, 100000, 'any');
  const times = mk('span', 'sd-x', '×'), mm = mk('span', 'sd-unit', 'mm');
  const onCell = (): void => {
    const w = Number(cw.value), sk = d.recipe().geometry.skeleton;
    const h = sk.lattice === 'square' ? Number(ch.value) : w;
    skel({ cellMm: [w, h] }, cellErr);
  };
  cw.addEventListener('change', onCell);
  ch.addEventListener('change', onCell);
  const aspectFix = mk('button', 'sd-btn sd-fix');
  aspectFix.addEventListener('click', () => { skel({ rotationDeg: 45 }, cellErr); d.focusCanvas(); });

  const drop = group(DROPS, v => skel({ drop: v }, dropErr));
  const splitSel = (axis: 'x' | 'y'): HTMLSelectElement => {
    const s = mk('select', 'sd-sel');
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
  const rn = num(1, 4, '1'), rm = num(1, 4, '1');
  const onRepeat = (): void => {
    const req = requestRepeat(d.recipe(), Number(rn.value), Number(rm.value), d.built(), failed);
    pending = req.pending;
    if (req.result) apply(req.result, repErr);
    else if (!pending) sync(d.recipe());
  };
  rn.addEventListener('change', onRepeat);
  rm.addEventListener('change', onRepeat);

  const snap = group(SNAPS, v => d.commit(setSnapDensity(d.recipe(), v)));

  // The library (starters/library): "plain" first, then one optgroup per group. Each starter is a
  // whole recipe, its own snap density included; loading it is one commit.
  const starters = loadLibrary();
  const start = mk('select', 'sd-sel sd-start');
  start.append(mk('option', '', '–'));
  for (const sec of menuSections(starters)) {
    const opts = sec.items.map(({ at, name }) => { const o = mk('option', '', name); o.value = String(at); return o; });
    if (sec.label === null) { start.append(...opts); continue; }
    const g = mk('optgroup', '');
    g.label = sec.label;
    g.append(...opts);
    start.append(g);
  }
  start.addEventListener('change', () => {
    const s = start.value === '' ? undefined : starters[Number(start.value)];
    start.value = '';
    if (!s) return;
    clearErrors();
    d.commitStarter(s.recipe);
    d.focusCanvas();
  });
  start.value = '';

  const cellRow = row('cell', cw, times, ch, mm);
  const dropRow = row('drop', drop.el);
  const splitRow = row('split', mk('span', 'sd-unit', 'x'), ix, mk('span', 'sd-unit', 'y'), iy);
  d.host.replaceChildren(
    row('', lat.el), latErr,
    row('rotate', rotEl),
    cellRow, aspectFix, cellErr,
    dropRow, splitRow, dropErr,
    row('repeat', rn, mk('span', 'sd-x', '×'), rm), repErr, repNote,
    row('snap', snap.el),
    row('starter', start),
  );

  const fillSplit = (s: HTMLSelectElement, cur: Rat | undefined): void => {
    const opts: [string, string][] = SPLITS.map(([v, t]) => [ratKey(v), t]);
    if (cur && !SPLITS.some(([v]) => v && sameRat(v, cur))) opts.push([ratKey(cur), `${cur[0]}/${cur[1]}`]);
    s.replaceChildren(...opts.map(([v, t]) => { const o = mk('option', '', t); o.value = v; return o; }));
    const hit = cur ? SPLITS.find(([v]) => v && sameRat(v, cur)) : undefined;
    s.value = cur ? ratKey(hit ? hit[0] : cur) : '';
  };

  function sync(r: Recipe): void {
    pending = presentRepeat(pending, r);
    const sk = r.geometry.skeleton, square = sk.lattice === 'square';
    for (const [v, b] of lat.btns) b.setAttribute('aria-pressed', String(v === sk.lattice));
    rotX.textContent = square ? '45°' : '30°';
    rot0.setAttribute('aria-pressed', String(sk.rotationDeg === 0));
    rotX.setAttribute('aria-pressed', String(sk.rotationDeg !== 0));
    cw.value = fmt(sk.cellMm[0]);
    ch.value = fmt(sk.cellMm[1]);
    ch.hidden = !square; times.hidden = !square;
    const off = square && sk.rotationDeg === 45 && !aspectOnList(sk.cellMm[0], sk.cellMm[1]);
    aspectFix.hidden = !off;
    if (off) aspectFix.textContent = `${fmt(sk.cellMm[0])} × ${fmt(nearestAspectH(sk.cellMm[0], sk.cellMm[1]))} mm`;
    dropRow.hidden = !square; splitRow.hidden = !square;
    for (const [v, b] of drop.btns) b.setAttribute('aria-pressed', String(sameRat(v, sk.drop)));
    fillSplit(ix, sk.intervals?.x);
    fillSplit(iy, sk.intervals?.y);
    if (!pending) { rn.value = String(r.geometry.repeat[0]); rm.value = String(r.geometry.repeat[1]); }
    for (const [v, b] of snap.btns) b.setAttribute('aria-pressed', String(v === r.snapDensity));
  }

  function setBuilt(b: Built): void {
    failed = null;
    show(repNote, b.arrangement.notices.find(n => PERIOD_NOTICE.test(n)) ?? '');
    const retry = retryRepeat(pending, d.recipe(), b);
    pending = retry.pending;
    if (retry.result) apply(retry.result, repErr);
    if (!pending) sync(d.recipe());
  }

  function setFailed(f: Failed): void {
    failed = f.geometry;
    if (!pending) return;
    pending = failedRepeat(pending, d.recipe(), f.geometry);
    if (!pending) sync(d.recipe());
  }

  sync(d.recipe());
  return { sync, setBuilt, setFailed };
}
