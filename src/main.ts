/// <reference types="vite/client" />
import './ui/style.css';
import { createKernelClient, type Built, type WorkerLike } from './editor/kernelClient';
import { createHistory, type History } from './editor/history';
import type { Recipe } from './editor/recipe';
import { buildLayout, isViewOnly } from './ui/layout';
import { createCanvas } from './ui/canvas';
import { snapsNear } from './editor/snaps';
import { createPersistence, loadInitial } from './ui/persistence';

const host = document.getElementById('app');
if (!host) throw new Error('#app missing');
export const layout = buildLayout(host);

const spawn = (): WorkerLike => {
  const w = new Worker(new URL('./workers/kernel.worker.ts', import.meta.url), { type: 'module' });
  const like: WorkerLike = {
    postMessage: m => w.postMessage(m),
    terminate: () => w.terminate(),
    onmessage: null,
  };
  w.onmessage = e => like.onmessage?.({ data: e.data });
  w.onerror = e => like.onerror?.({ message: e.message });
  w.onmessageerror = () => like.onerror?.({ message: 'messageerror' });
  return like;
};
export const kernel = createKernelClient(spawn, {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: h => window.clearTimeout(h as number),
});

// Status line: startup notices stay; the kernel's own line comes and goes with the builds.
let startupNotices: string[] = [];
let kernelNotice = '';
const showStatus = (): void => { layout.status.textContent = [...startupNotices, kernelNotice].filter(Boolean).join('  '); };

const view2d = createCanvas(layout.canvas);
/** Every finished build repaints the 2D view; a failed build leaves the last drawing alone. */
let latestBuilt: Built | null = null;
function redraw(b: Built): void { latestBuilt = b; view2d.setArrangement(b.arrangement); }

kernel.onBuilt(b => { kernelNotice = ''; showStatus(); redraw(b); });
kernel.onFailed(f => { kernelNotice = f.code; showStatus(); });

async function start(): Promise<void> {
  const loaded = await loadInitial();
  startupNotices = loaded.notices;
  showStatus();

  const history: History = createHistory(loaded.recipe);
  const persistence = createPersistence(line => { startupNotices = [...startupNotices, line]; showStatus(); });

  // The present changed by an edit, undo or redo: rebuild, then save.
  const changed = (): void => {
    const r = history.present();
    kernel.request(r.geometry);
    persistence.changed(r);
  };
  const commit = (r: Recipe): void => { if (history.commit(r)) changed(); };

  kernel.request(history.present().geometry);

  // Snap markers follow the cursor from the latest build: no worker round trip, none while view-only.
  view2d.setSnapSource((cursor, radiusMm) => {
    const b = latestBuilt;
    if (!b) return [];
    const r: Recipe = { version: 1, geometry: b.geometry, snapDensity: history.present().snapDensity };
    return snapsNear(r, b, cursor, radiusMm);
  });

  window.addEventListener('keydown', e => {
    if (e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    if (k === 'f' && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); view2d.fit(); return; } // also view-only
    if (!(e.ctrlKey || e.metaKey) || isViewOnly()) return;
    let moved: Recipe | null;
    if (k === 'z' && !e.shiftKey) moved = history.undo();
    else if ((k === 'z' && e.shiftKey) || k === 'y') moved = history.redo();
    else return;
    e.preventDefault();
    if (moved) changed();
  });
  window.addEventListener('pagehide', () => persistence.flush());

  if (import.meta.env.DEV) (window as unknown as { __tt: unknown }).__tt = { history, commit, redrawMs: () => view2d.redrawMs() };
}

void start();
