/// <reference types="vite/client" />
import './ui/style.css';
import { builtIsPresent, fitAfterStarter, onBuild, onPresent, type Tied } from './editor/deferred';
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

// Tool bar: tools, guide, symmetry mode, undo, redo, fit; then the readout (symmetry label, warnings,
// notices, build time). Startup notices stay in the panel.
let startupNotices: string[] = [];
// `mirror: 1 skipped`, tied to the recipe its stroke committed (editor/deferred.ts): undo, redo,
// any other commit and a symmetry mode change clear it.
let symNote: (Tied & { text: string }) | null = null;
let symMode: string | null = null;
/** The one writer of the status bar's editor notes. */
const showNotes = (): void => statusbar.setNotes(symNote ? [...startupNotices, symNote.text] : startupNotices);
const statusbar = createStatusbar({
  host: layout.bar,
  onTool: t => input?.setTool(t),
  onGuide: () => input?.toggleGuide(),
  onSym: () => input?.cycleSym(),
  onUndo: () => input?.undo(),
  onRedo: () => input?.redo(),
  onFit: () => view2d.fit(),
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
let history: History | null = null;
let fitNext: Tied | null = null; // a starter was loaded: fit the view to its build (editor/deferred.ts)
function redraw(b: Built): void {
  latestBuilt = b;
  view2d.setArrangement(b.arrangement);
  if (history) {
    const next = onBuild(fitNext, history.present(), b.geometry, true);
    if (next !== 'wait') fitNext = null;
    if (next === 'fire') view2d.fit();
  }
  input?.rebuilt();
}

kernel.onBuilt(b => { statusbar.setFailure(null); statusbar.setBuilt(b); redraw(b); sidebar?.setBuilt(b); });
kernel.onFailed(f => {
  statusbar.setFailure({ code: f.code, message: f.message });
  if (history && onBuild(fitNext, history.present(), f.geometry, false) !== 'wait') fitNext = null;
  sidebar?.setFailed(f);
});

async function start(): Promise<void> {
  const loaded = await loadInitial();
  startupNotices = loaded.notices;
  showNotes();

  const h: History = createHistory(loaded.recipe);
  history = h;
  const persistence = createPersistence(line => { startupNotices = [...startupNotices, line]; showNotes(); });

  // The present changed by an edit, undo or redo: rebuild, then save.
  const changed = (): void => {
    const r = h.present();
    fitNext = onPresent(fitNext, r);
    if (symNote && !onPresent(symNote, r)) { symNote = null; showNotes(); }
    if (builtIsPresent(latestBuilt, r)) statusbar.setFailure(null); // back to the last good build: no build comes
    kernel.request(r.geometry);
    persistence.changed(r);
    sidebar?.sync(r);
  };
  const commit = (r: Recipe): void => { if (h.commit(r)) changed(); };
  const focusCanvas = (): void => layout.canvas.focus({ preventScroll: true });

  // Skeleton, repeat, snap density and starters: one commit per control change.
  sidebar = createSidebar({
    host: layout.sidebar,
    recipe: () => h.present(),
    built: () => latestBuilt,
    commit,
    commitStarter: r => {
      if (!h.commit(r)) return;
      changed();
      const fit = fitAfterStarter(h.present(), latestBuilt);
      if (fit === 'now') view2d.fit(); else fitNext = fit;
    },
    focusCanvas,
  });

  kernel.request(h.present().geometry);

  // Tools, snap markers and the single keydown listener.
  input = createInput({
    view: view2d,
    stage: layout.stage,
    recipe: () => h.present(),
    built: () => latestBuilt,
    commit,
    begin: () => h.begin(),
    end: () => h.end(),
    undo: () => { if (h.undo()) changed(); },
    redo: () => { if (h.redo()) changed(); },
    onTool: (tool, guide) => statusbar.setTool(tool, guide),
    onSym: m => {
      if (symMode !== null && m !== symMode && symNote) { symNote = null; showNotes(); }
      symMode = m;
      statusbar.setSymMode(m);
    },
    onSymNote: n => { // right after a stroke commit: the note belongs to the recipe it committed
      const shown = symNote?.text ?? null;
      symNote = n === null ? null : { base: h.present(), text: n };
      if (n !== shown) showNotes();
    },
  });
  layout.canvas.focus({ preventScroll: true });
  window.addEventListener('pagehide', () => persistence.flush());

  if (import.meta.env.DEV) (window as unknown as { __tt: unknown }).__tt = { history: h, commit, redrawMs: () => view2d.redrawMs() };
}

void start();
