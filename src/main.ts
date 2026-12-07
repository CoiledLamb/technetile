/// <reference types="vite/client" />
import './ui/style.css';
import { createKernelClient, type Built, type WorkerLike } from './editor/kernelClient';
import { createHistory, type History } from './editor/history';
import type { Recipe } from './editor/recipe';
import { buildLayout } from './ui/layout';
import { createCanvas } from './ui/canvas';
import { createInput, type Input } from './ui/input';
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

// Status line: tool letter, startup notices (they stay), and the kernel's own line (it comes and goes with the builds).
let startupNotices: string[] = [];
let kernelNotice = '';
let toolLabel = ''; // the tool's key letter, plus G while guide mode is on
const showStatus = (): void => { layout.status.textContent = [toolLabel, ...startupNotices, kernelNotice].filter(Boolean).join('  '); };

const view2d = createCanvas(layout.canvas);
/** Every finished build repaints the 2D view; a failed build leaves the last drawing alone. */
let latestBuilt: Built | null = null;
let input: Input | null = null;
function redraw(b: Built): void { latestBuilt = b; view2d.setArrangement(b.arrangement); input?.rebuilt(); }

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

  // Tools, snap markers and the single keydown listener.
  input = createInput({
    view: view2d,
    stage: layout.stage,
    recipe: () => history.present(),
    built: () => latestBuilt,
    commit,
    begin: () => history.begin(),
    end: () => history.end(),
    undo: () => { if (history.undo()) changed(); },
    redo: () => { if (history.redo()) changed(); },
    onTool: label => { toolLabel = label; showStatus(); },
  });
  layout.canvas.focus({ preventScroll: true });
  window.addEventListener('pagehide', () => persistence.flush());

  if (import.meta.env.DEV) (window as unknown as { __tt: unknown }).__tt = { history, commit, redrawMs: () => view2d.redrawMs() };
}

void start();
