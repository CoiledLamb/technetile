// The page frame: sidebar | stages, the 2D tool bar under them. The stages' head carries the 2D/3D tabs
// and the 3D channel buttons, over the 3D stage. Below 900 px the sidebar and the bar's edit buttons
// are hidden by CSS and the canvas is view-only. Later tasks write into the handles.

import { ICON, WORDMARK } from './wordmark';

export const NARROW_QUERY = '(max-width: 899px)';
/** From this width the 2D and 3D stages sit side by side; below it one shows at a time, chosen by the tabs. */
export const WIDE_QUERY = '(min-width: 1400px)';

export interface Layout {
  root: HTMLElement;
  sidebar: HTMLElement; // the sidebar's sections, under its header
  stage: HTMLElement;   // the 2D pane: the canvas's positioned parent
  view3d: HTMLElement;  // the 3D floor's host
  tabs: HTMLElement;    // the 2D and 3D buttons, shown below WIDE_QUERY
  head3d: HTMLElement;  // the 3D stage's buttons in the head: over the 3D stage when wide, beside the tabs while 3D shows
  showStage(which: '2d' | '3d'): void;
  only3d(): boolean;    // the 3D stage is the only one showing (the 2D one is hidden)
  setNote3d(text: string | null): void; // a short note in the 3D pane; null hides it
  canvas: HTMLCanvasElement;
  bar: HTMLElement;     // the tool bar and the status readout
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, id?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (id) e.id = id;
  return e;
}

export function buildLayout(host: HTMLElement): Layout {
  const root = el('div', 'frame');
  const side = el('aside', 'side');
  const header = el('header', '');
  const h1 = el('h1', '');
  h1.innerHTML = ICON + WORDMARK + '<span class="vh">technetile</span>'; // the outline shows; the text is for readers
  header.append(h1);
  const sidebar = el('div', 'sidebar', 'sidebar');
  side.append(header, sidebar);
  const stages = el('main', 'stages');
  const stage = el('div', 'stage', 'stage');
  const canvas = el('canvas', 'view2d', 'view2d');
  const bar = el('footer', 'bar', 'bar');
  canvas.tabIndex = 0;
  stage.append(canvas);
  const pane3d = el('div', 'pane3d');
  const view3d = el('div', 'view3d', 'view3d');
  view3d.tabIndex = 0;
  const note = el('div', 'note3d');
  note.hidden = true;
  pane3d.append(view3d, note);
  const head = el('div', 'stage-head');
  const tabs = el('div', 'stage-tabs');
  const head3d = el('div', 'head3d');
  head.append(tabs, head3d);
  const tabBtns = new Map<'2d' | '3d', HTMLButtonElement>();
  const wide = (): boolean => window.matchMedia(WIDE_QUERY).matches;
  const only3d = (): boolean => !wide() && stages.dataset.show === '3d';
  /** Below WIDE_QUERY the shown stage is the only one, so it takes focus and its keys (channels 1–6) keep working. */
  const showStage = (which: '2d' | '3d'): void => {
    stages.dataset.show = which;
    for (const [w, b] of tabBtns) b.setAttribute('aria-pressed', String(w === which));
    if (!wide()) (only3d() ? view3d : canvas).focus({ preventScroll: true });
  };
  for (const w of ['2d', '3d'] as const) {
    const b = el('button', '');
    b.type = 'button';
    b.textContent = w.toUpperCase();
    b.addEventListener('click', () => showStage(w));
    tabBtns.set(w, b);
    tabs.append(b);
  }
  showStage('2d');
  stages.append(head, stage, pane3d);
  root.append(side, stages, bar);
  host.replaceChildren(root);
  const setNote3d = (text: string | null): void => { note.textContent = text ?? ''; note.hidden = text === null; };
  return { root, sidebar, stage, view3d, tabs, head3d, showStage, only3d, setNote3d, canvas, bar };
}

/** True while the sidebar is hidden and the canvas must not edit. */
export function isViewOnly(): boolean {
  return window.matchMedia(NARROW_QUERY).matches;
}
