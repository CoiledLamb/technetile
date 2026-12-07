// The page frame: sidebar | 2D canvas, status bar below. Below 900 px the sidebar (and so
// the tools) is hidden by CSS and the canvas is view-only. Later tasks write into the handles.

export const NARROW_QUERY = '(max-width: 899px)';

export interface Layout {
  root: HTMLElement;
  sidebar: HTMLElement;
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  status: HTMLElement;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, id?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (id) e.id = id;
  return e;
}

export function buildLayout(host: HTMLElement): Layout {
  const root = el('div', 'frame');
  const sidebar = el('aside', 'sidebar', 'sidebar');
  const stage = el('main', 'stage', 'stage');
  const canvas = el('canvas', 'view2d', 'view2d');
  const status = el('footer', 'status', 'status');
  canvas.tabIndex = 0;
  stage.append(canvas);
  root.append(sidebar, stage, status);
  host.replaceChildren(root);
  return { root, sidebar, stage, canvas, status };
}

/** True while the sidebar is hidden and the canvas must not edit. */
export function isViewOnly(): boolean {
  return window.matchMedia(NARROW_QUERY).matches;
}
