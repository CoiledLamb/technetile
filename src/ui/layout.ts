// The page frame: sidebar | 2D canvas, the tool bar under the canvas. Below 900 px the sidebar and
// the bar's edit buttons are hidden by CSS and the canvas is view-only. Later tasks write into the handles.

export const NARROW_QUERY = '(max-width: 899px)';

export interface Layout {
  root: HTMLElement;
  sidebar: HTMLElement; // the sidebar's sections, under its header
  stage: HTMLElement;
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
  h1.textContent = 'technetile';
  header.append(h1);
  const sidebar = el('div', 'sidebar', 'sidebar');
  side.append(header, sidebar);
  const stage = el('main', 'stage', 'stage');
  const canvas = el('canvas', 'view2d', 'view2d');
  const bar = el('footer', 'bar', 'bar');
  canvas.tabIndex = 0;
  stage.append(canvas);
  root.append(side, stage, bar);
  host.replaceChildren(root);
  return { root, sidebar, stage, canvas, bar };
}

/** True while the sidebar is hidden and the canvas must not edit. */
export function isViewOnly(): boolean {
  return window.matchMedia(NARROW_QUERY).matches;
}
