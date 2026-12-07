/// <reference types="vite/client" />
import './ui/style.css';
import { createKernelClient, type Built, type WorkerLike } from './editor/kernelClient';
import { createHistory, type History } from './editor/history';
import type { Recipe } from './editor/recipe';
import { buildLayout } from './ui/layout';
import { createCanvas } from './ui/canvas';
import { createInput, type Input } from './ui/input';
import { createSidebar, type Sidebar } from './ui/sidebar';
import { createStatusbar } from './ui/statusbar';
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

// Status bar: tool keys, symmetry label, warnings, notices, build time. Startup notices stay in the panel.
let startupNotices: string[] = [];
let symNote: string | null = null; // `mirror: 1 skipped` until the next stroke commit
/** The one writer of the status bar's editor notes. */
const showNotes = (): void => statusbar.setNotes(symNote ? [...startupNotices, symNote] : startupNotices);
const statusbar = createStatusbar({
  host: layout.status,
  onTool: t => input?.setTool(t),
  onGuide: () => input?.toggleGuide(),
  onWarning: (w, b) => { // the class selects through Task 10's selection (one mechanism), then the view centres on it
    input?.clearPick();
    const faces = b.arrangement.torus.faces.filter(f => b.arrangement.classified.faceClass[f.id] === w.cls).map(f => f.id);
    view2d.setDrawState({ selection: { faces, edges: [] } });
    view2d.centreOn(b.arrangement.torus.faces[w.face].centroid);
  },
  focusCanvas: () => layout.canvas.focus({ preventScroll: true }),
});

const view2d = createCanvas(layout.canvas);
/** Every finished build repaints the 2D view; a failed build leaves the last drawing alone. */
let latestBuilt: Built | null = null;
let input: Input | null = null;
let sidebar: Sidebar | null = null;
let fitNext = false; // a starter was loaded: fit the view to its build
function redraw(b: Built): void {
  latestBuilt = b;
  view2d.setArrangement(b.arrangement);
  if (fitNext) { fitNext = false; view2d.fit(); }
  input?.rebuilt();
}

kernel.onBuilt(b => { statusbar.setFailure(null); statusbar.setBuilt(b); redraw(b); sidebar?.setBuilt(b); });
kernel.onFailed(f => { statusbar.setFailure({ code: f.code, message: f.message }); sidebar?.setFailed(f); });

async function start(): Promise<void> {
  const loaded = await loadInitial();
  startupNotices = loaded.notices;
  showNotes();

  const history: History = createHistory(loaded.recipe);
  const persistence = createPersistence(line => { startupNotices = [...startupNotices, line]; showNotes(); });

  // The present changed by an edit, undo or redo: rebuild, then save.
  const changed = (): void => {
    const r = history.present();
    kernel.request(r.geometry);
    persistence.changed(r);
    sidebar?.sync(r);
  };
  const commit = (r: Recipe): void => { if (history.commit(r)) changed(); };
  const focusCanvas = (): void => layout.canvas.focus({ preventScroll: true });

  // Skeleton, repeat, snap density and starters: one commit per control change.
  sidebar = createSidebar({
    host: layout.sidebar,
    recipe: () => history.present(),
    built: () => latestBuilt,
    commit,
    commitStarter: r => { if (history.commit(r)) { fitNext = true; changed(); } },
    focusCanvas,
  });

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
    onTool: (tool, guide) => statusbar.setTool(tool, guide),
    onSym: m => statusbar.setSymMode(m),
    onSymNote: n => { if (n !== symNote) { symNote = n; showNotes(); } },
  });
  layout.canvas.focus({ preventScroll: true });
  window.addEventListener('pagehide', () => persistence.flush());

  if (import.meta.env.DEV) (window as unknown as { __tt: unknown }).__tt = { history, commit, redrawMs: () => view2d.redrawMs() };
}

void start();
