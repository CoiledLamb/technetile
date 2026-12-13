/// <reference types="vite/client" />
import './ui/style.css';
import { builtIsPresent, fitAfterStarter, onBuild, onPresent, type Tied } from './editor/deferred';
import { createKernelClient, type Built, type WorkerLike } from './editor/kernelClient';
import type { History } from './editor/history';
import { builtinSlots, type SlotId } from './editor/slots';
import { sameRecipe, type Recipe } from './editor/recipe';
import { bakeNote, bakeRect } from './editor/bakePack';
import { createBakeQueue, type BakeQueue } from './editor/bakeQueue';
import type { Channel } from './editor/channels';
import { lookOf, sameLook, type Look } from './editor/look';
import { faceSlots, markRefs, piecePaint, slotsOfBuild } from './editor/paint';
import { extentOf, heightRange, type Surface } from './editor/surface';
import type { BakedMaps, Baker } from './bake/baker';
import type { Floor } from './ui/floor3d';
import { buildLayout } from './ui/layout';
import { createCanvas } from './ui/canvas';
import { createInput, type Input } from './ui/input';
import { createSidebar, type Sidebar } from './ui/sidebar';
import { createPaletteSpike, type PaletteSpike } from './ui/paletteSpike';
import { createPresets, type Presets } from './ui/presets';
import { createThumbs } from './ui/thumbs';
import { createStatusbar } from './ui/statusbar';
import { createPersistence, loadInitial, onPageHide, SAVE_DEBOUNCE_MS } from './ui/persistence';
import { loadEntries } from './ui/library';
import { createSlotStore } from './ui/slotStore';
import { createSession, type Session } from './ui/session';
import { askToKeep, loadPresetsFile, presetsFile, PRESET_FILE_NAME } from './ui/presetFile';
import { createExportPanel, type ExportInfo } from './ui/exportPanel';
import { PRESETS } from './export/presets';
import { exportSize, squareFit } from './export/size';
import { encodeRecipe } from './ui/hashCodec';
import { slotName } from './editor/slots';
import pkg from '../package.json';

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
  mapsHost: layout.head3d,
  onTool: t => input?.setTool(t),
  onGuide: () => input?.toggleGuide(),
  onHideGuides: () => input?.toggleHideGuides(),
  onTidyGuides: () => input?.tidyGuides(),
  onSym: () => input?.cycleSym(),
  onUndo: () => input?.undo(),
  onRedo: () => input?.redo(),
  onFit: () => { if (layout.only3d()) floor3d?.floor.resetView(); else view2d.fit(); },
  onChannel: c => setChannel(c),
  onWarning: (w, b) => { // the class selects through Task 10's selection (one mechanism), then the view centres on it
    input?.clearPick();
    const faces = b.arrangement.torus.faces.filter(f => b.arrangement.classified.faceClass[f.id] === w.cls).map(f => f.id);
    view2d.setDrawState({ selection: { faces, edges: [] } });
    view2d.centreOn(b.arrangement.torus.faces[w.face].centroid);
  },
  focusCanvas: () => focusStage(),
});

/** Focus back to the stage that has the keys: the 2D canvas, or the 3D floor while it is the only stage showing. */
function focusStage(): void {
  (layout.only3d() ? layout.view3d : layout.canvas).focus({ preventScroll: true });
}

// The 3D floor and its baker: three.js loads after the first 2D draw, and the editor never waits for it.
// Until then (or when the floor can't run) the channel and bake calls below change nothing on screen.
let floor3d: { floor: Floor; baker: Baker; queue: BakeQueue<Look> } | null = null;
let loading3d = false;
let channel: Channel = 'lit';
/** The look (surface and material) of the last bake asked for: a commit or preview equal to it bakes nothing new. */
let bakedLook: Look | null = null;
let lastBakeMs = NaN; // dev: the last bake's wall time after gl.finish()

function setChannel(c: Channel): void {
  channel = c;
  statusbar.setChannel(c);
  floor3d?.floor.setChannel(c);
}

/** Bakes `l` on the latest build in the next frame; requests in one frame run one bake. */
function requestBake(l: Look): void {
  if (!floor3d) return;
  bakedLook = l;
  floor3d.queue.request(l);
}
/** A surface or material edit, preview or slot switch: a bake only when the look differs from the last one asked for. */
function lookShown(l: Look): void {
  if (bakedLook === null || !sameLook(l, bakedLook)) requestBake(l);
}

function bakeNow({ surface: s, material, paint: pt }: Look): void {
  const f = floor3d, b = latestBuilt;
  if (!f || !b) return;
  const gl = f.floor.renderer.getContext();
  if (gl.isContextLost()) return; // the restore bakes again
  const t0 = performance.now();
  let maps: BakedMaps | null;
  try {
    const paint = pt ? piecePaint(pt, slotsOfBuild(pt, b)) : undefined;
    maps = f.baker.bake({ built: b, surface: s, material, paint }); // null: no rectangular period, the floor shows nothing
  } catch (e) {
    console.error(e);
    f.floor.setMaps(null, heightRange(s)); // never the last bake's maps under this recipe
    layout.setNote3d(null);
    return;
  }
  if (import.meta.env.DEV) { gl.finish(); lastBakeMs = performance.now() - t0; }
  f.floor.setMaps(maps, heightRange(s));
  layout.setNote3d(maps === null ? bakeNote(b) : null); // the kernel's notice says why the floor is empty
}

function load3d(): void {
  if (loading3d) return;
  loading3d = true;
  void Promise.all([import('./ui/floor3d'), import('./bake/baker')]).then(([{ createFloor }, { createBaker }]) => {
    const floor = createFloor(layout.view3d);
    if ('error' in floor) { layout.setNote3d('3D needs WebGL2 float render targets'); return; }
    // The baker keeps no GL objects of its own between bakes (its materials and quad are rebuilt by three
    // after a restore), so it survives a lost context; only the maps need baking again.
    let baker: Baker;
    try { baker = createBaker(floor.renderer); } catch (e) { floor.dispose(); throw e; } // no dead pane left behind
    floor3d = { floor, baker, queue: createBakeQueue(bakeNow, fn => void requestAnimationFrame(() => fn())) };
    // Marble's programs take seconds to link on some drivers; start that now, off the main thread where it can be.
    baker.warm().catch((e: unknown) => console.warn('marble warm-up failed', e));
    floor.setChannel(channel);
    floor.onRestored(() => { if (bakedLook) requestBake(bakedLook); });
    new ResizeObserver(() => floor.resize()).observe(layout.view3d);
    const r = session?.history().present();
    if (r) requestBake(lookOf(r));
  }).catch((e: unknown) => console.error(e));
}

const view2d = createCanvas(layout.canvas);
/** Every finished build repaints the 2D view; a failed build leaves the last drawing alone. */
let latestBuilt: Built | null = null;
let input: Input | null = null;
let sidebar: Sidebar | null = null;
let palette: PaletteSpike | null = null; // SPIKE
let session: Session | null = null;
let fitNext: Tied | null = null; // a starter was loaded: fit the view to its build (editor/deferred.ts)
/** The paint tool's slot: the paint section's pick, a number key's or the eyedropper's. */
let activeSlot: string | null = null;
/** The 2D view's flat tones: each face in its piece's slot colour, for the present paint on the latest build. */
function refreshFill(): void {
  const b = latestBuilt, paint = session?.history().present().paint;
  if (!b || !paint) { view2d.setFaceFill(null); return; }
  const colour = new Map(paint.slots.map(s => [s.id, s.colour]));
  view2d.setFaceFill(faceSlots(b.arrangement, slotsOfBuild(paint, b)).map(id => (id === null ? null : colour.get(id) ?? null)));
}
function redraw(b: Built): void {
  latestBuilt = b;
  view2d.setArrangement(b.arrangement);
  refreshFill();
  if (session) {
    const next = onBuild(fitNext, session.history().present(), b.geometry, true);
    if (next !== 'wait') fitNext = null;
    if (next === 'fire') view2d.fit();
  }
  input?.rebuilt();
}

kernel.onBuilt(b => {
  statusbar.setFailure(null); statusbar.setBuilt(b); redraw(b); sidebar?.setBuilt(b);
  // A new build bakes with the present look; the first one, once drawn, loads the floor.
  const r = session?.history().present();
  if (floor3d && r) requestBake(lookOf(r)); else load3d();
});
kernel.onFailed(f => {
  statusbar.setFailure({ code: f.code, message: f.message });
  if (session && onBuild(fitNext, session.history().present(), f.geometry, false) !== 'wait') fitNext = null;
  sidebar?.setFailed(f);
});

function storageOrNull(): Storage | null {
  try { return localStorage; } catch { return null; }
}

function reloadStorage(): Storage | null {
  try { return sessionStorage; } catch { return null; }
}

function spawnThumb(): WorkerLike {
  const w = new Worker(new URL('./workers/thumb.worker.ts', import.meta.url), { type: 'module' });
  const like: WorkerLike = {
    postMessage: m => w.postMessage(m),
    terminate: () => w.terminate(),
    onmessage: null,
  };
  w.onmessage = e => like.onmessage?.({ data: e.data });
  w.onerror = e => like.onerror?.({ message: e.message });
  w.onmessageerror = () => like.onerror?.({ message: 'messageerror' });
  return like;
}

let presetsPanel: Presets | null = null;

/** Saves text as a file through the browser's own download. */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function start(): Promise<void> {
  const builtins = builtinSlots(loadEntries());
  const notice = (line: string): void => { startupNotices = [...startupNotices, line]; showNotes(); };
  const store = createSlotStore(storageOrNull(), builtins, notice);
  const sess = createSession(store, builtins);
  session = sess;
  const loaded = await loadInitial(store, sess, builtins, reloadStorage());
  for (const n of loaded.notices) notice(n);
  const keep = askToKeep();
  const keepIfWork = (): void => keep(navigator, store.yours().size > 0);
  keepIfWork();

  const hist = (): History => sess.history();
  const persistence = createPersistence(store, sess, reloadStorage());

  /** Undo and redo dim when there is nothing to step (a pending undo-remove counts as something). */
  const refreshHistory = (): void => statusbar.setHistory(sess.canUndoRemove() || hist().canUndo(), hist().canRedo());

  // The present changed by an edit, undo or redo: rebuild, then save.
  const changed = (): void => {
    const r = hist().present();
    fitNext = onPresent(fitNext, r);
    if (symNote && !onPresent(symNote, r)) { symNote = null; showNotes(); }
    if (builtIsPresent(latestBuilt, r)) statusbar.setFailure(null); // back to the last good build: no build comes
    kernel.request(r.geometry, markRefs(r));
    lookShown(lookOf(r)); // on the last build; a build on its way bakes again
    refreshFill();
    persistence.changed();
    sidebar?.sync(r); palette?.sync(r);
    refreshHistory();
  };
  /** Every commit into the open history (sidebar fields, strokes, erasing) comes through here. The first
   *  change to a built-in or plain makes an own copy and lands there; a no-change commit never forks. */
  const commit = (r: Recipe): void => {
    if (!sameRecipe(r, hist().present()) && sess.forkForEdit()) forked();
    if (hist().commit(r)) { sess.noteCommit(); changed(); }
  };
  const focusCanvas = focusStage;

  /** A different slot is showing: the hash follows, its recipe builds and the view fits to that build. */
  const shown = (): void => {
    const r = hist().present();
    persistence.opened();
    sidebar?.clearErrors();
    symNote = null;
    showNotes();
    statusbar.setFailure(null);
    kernel.request(r.geometry, markRefs(r));
    if (builtIsPresent(latestBuilt, r)) lookShown(lookOf(r)); // no build comes, so the look bakes here
    refreshFill();
    sidebar?.sync(r); palette?.sync(r);
    syncPresets(); // the tab follows a slot switch (never an in-place edit)
    const fit = fitAfterStarter(r, latestBuilt);
    if (fit === 'now') view2d.fit(); else fitNext = fit;
    refreshHistory();
  };
  /** The open slot became a fresh copy of the one before: same post-switch path, no flush and the gesture stays. */
  function forked(): void {
    persistence.opened();
    syncPresets();
    refreshHistory();
  }
  /** The open slot's tab and the panel follow it. */
  function syncPresets(): void {
    const open = sess.openId();
    presetsPanel?.setTab(builtins.find(b => b.id === open)?.tab ?? store.index().own.find(o => o.id === open)?.tab ?? 'square');
  }
  /** The opening sequence. Opening never writes the slot it opens. */
  const switchSlot = (act: () => boolean): void => {
    persistence.flush();
    input?.cancelGesture();
    if (act()) shown();
  };
  // The material follows the user from pattern to pattern (built-ins only; own slots keep theirs).
  const openSlot = (id: SlotId): void => { const carry = hist().present().material ?? null; switchSlot(() => sess.open(id, carry)); };
  // Ctrl+Z brings back a removed slot first, else steps the open history.
  const undo = (): void => {
    if (sess.canUndoRemove()) { switchSlot(() => sess.undoRemove()); return; }
    if (hist().undo()) changed();
  };

  // Skeleton, repeat and snap density: one commit per control change.
  sidebar = createSidebar({
    host: layout.sidebar,
    recipe: () => hist().present(),
    built: () => latestBuilt,
    commit,
    preview: l => lookShown(l),
    rect: () => (latestBuilt ? bakeRect(latestBuilt) : null), // null whenever the baker can't bake
    focusCanvas,
    activeSlot: () => activeSlot,
    pickSlot: id => { activeSlot = id; input?.setTool('paint'); sidebar?.syncPaint(); palette?.sync(hist().present()); },
  });

  palette = createPaletteSpike({ // SPIKE
    rowHost: sidebar.paletteHost,
    stage: layout.stage,
    recipe: () => hist().present(),
    arrangement: () => latestBuilt?.arrangement ?? null,
    commit,
    preview: l => lookShown(l),
    activeSlot: () => activeSlot,
    pickSlot: id => { activeSlot = id; input?.setTool('paint'); sidebar?.syncPaint(); palette?.sync(hist().present()); },
    focusCanvas,
  });
  palette.sync(hist().present());

  // Export: bakes the present floor at the chosen size in the preview's own context, then zips it.
  const exportInfo = (): ExportInfo & { rect: { wMm: number; hMm: number }; squareExtent: [number, number] | null } | null => {
    const b = latestBuilt, rect = b ? bakeRect(b) : null;
    if (!b || !rect || !floor3d) return null;
    const ext = extentOf(hist().present().surface, rect);
    const open = sess.openId();
    const slot = builtins.find(x => x.id === open) ?? store.index().own.find(o => o.id === open);
    const sq = squareFit(rect, ext);
    return {
      rect, extentMm: [rect.wMm * ext[0], rect.hMm * ext[1]], name: slot ? slotName(slot) : 'technetile',
      square: sq && { extentMm: [rect.wMm * sq.extent[0], rect.hMm * sq.extent[1]], stretch: sq.stretch },
      squareExtent: sq && sq.extent,
    };
  };
  const exporter = createExportPanel({
    head: layout.head3d,
    pane: layout.view3d.parentElement ?? layout.view3d,
    presets: PRESETS,
    info: exportInfo,
    focusBack: focusCanvas,
    async run(preset, res, o) {
      const r = hist().present(), b = latestBuilt, f = floor3d, info = exportInfo();
      if (!f || !b || !info) throw new Error('nothing to export');
      if (!builtIsPresent(b, r)) throw new Error('still building, try again in a moment');
      if (f.floor.renderer.getContext().isContextLost()) throw new Error('the 3D view lost its GPU context; try again');
      const [{ exportZip }, hash] = await Promise.all([import('./export/bundle'), encodeRecipe(r)]);
      // The bake below blocks the main thread for a second or two at large sizes: let the panel paint its
      // "exporting…" state first (a frame, then a task after it).
      await new Promise<void>(res => requestAnimationFrame(() => setTimeout(res, 0)));
      let maps: BakedMaps | null = null;
      try {
        const sq = o.square && info.square && info.squareExtent ? { ...info.square, extent: info.squareExtent } : null;
        // A square fit bakes more whole repeats and stretches them to res × res; the recipe itself is unchanged.
        const surface: Surface = sq ? { ...r.surface, extent: sq.extent } : r.surface;
        maps = f.baker.bake({ built: b, surface, material: r.material, paint: r.paint ? piecePaint(r.paint, slotsOfBuild(r.paint, b)) : undefined, sizePx: sq ? [res, res] : exportSize(info.extentMm, res) });
        if (!maps) throw new Error('nothing to export');
        return exportZip({
          maps, recipe: r, name: info.name, preset, folder: o.folder || undefined, stretch: sq?.stretch,
          shareUrl: `${location.origin}${location.pathname}#${hash}`, toolVersion: pkg.version,
        });
      } catch (e) {
        console.error(e);
        if (f.floor.renderer.getContext().isContextLost()) throw new Error(`${res} didn't fit in this GPU's memory; try a smaller size`);
        throw e instanceof Error && e.message === 'nothing to export' ? e : new Error(`export failed at ${res}; try a smaller size`);
      } finally {
        maps?.dispose();
      }
    },
  });
  kernel.onBuilt(() => exporter.refresh());

  // Presets: thumbnails come from a worker of their own; the open slot's picture is the editor's own build.
  const thumbs = createThumbs(spawnThumb, {
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: h => window.clearTimeout(h as number),
  });
  const presets = createPresets({
    host: sidebar.presetsHost,
    store,
    session: sess,
    thumbs,
    builtins,
    onOpen: openSlot,
    onAction: a => {
      if (a === 'save') switchSlot(() => { sess.saveAsNew(); return true; });
      else if (a === 'remove') switchSlot(() => { sess.remove(); return true; });
      else if (a === 'backup') {
        persistence.flush(); // the last edit's debounced save goes in too
        const f = presetsFile(store, builtins);
        if (f.left > 0) notice(`backup: ${f.left} unreadable left out`);
        download(PRESET_FILE_NAME, f.text);
      }
      else if ('load' in a) {
        const r = loadPresetsFile(store, a.load, id => sess.mayDiscard(id));
        if ('error' in r) notice(`load: ${r.error}`);
        else if (r.skipped > 0) notice(`load: ${r.skipped} unreadable`);
        presets.sync();
        keepIfWork();
      } else { sess.rename(a.rename); presets.sync(); }
    },
    focusCanvas,
  });
  presetsPanel = presets;
  // The open slot's picture is the editor's own latest build, 400 ms after it lands (the autosave's beat).
  let thumbTimer: number | undefined;
  kernel.onBuilt(b => {
    window.clearTimeout(thumbTimer);
    thumbTimer = window.setTimeout(() => {
      thumbs.put({ ...hist().present(), geometry: b.geometry }, b.arrangement);
      presets.sync();
      keepIfWork();
    }, SAVE_DEBOUNCE_MS);
  });

  kernel.request(hist().present().geometry, markRefs(hist().present()));
  if (!loaded.linkFailed) persistence.opened(); // a link that failed to decode stays in the URL until the user edits
  refreshHistory();

  // Tools, snap markers and the single keydown listener.
  input = createInput({
    view: view2d,
    stage: layout.stage,
    view3d: layout.view3d,
    onChannel: c => setChannel(c),
    onFit3d: () => floor3d?.floor.resetView(),
    recipe: () => hist().present(),
    built: () => latestBuilt,
    commit,
    begin: () => hist().begin(),
    end: () => { hist().end(); refreshHistory(); },
    undo,
    redo: () => { if (hist().redo()) changed(); },
    onTool: (tool, guide) => statusbar.setTool(tool, guide),
    onGuidesHidden: h => statusbar.setGuidesHidden(h),
    onSym: m => {
      if (symMode !== null && m !== symMode && symNote) { symNote = null; showNotes(); }
      symMode = m;
      statusbar.setSymMode(m);
    },
    activeSlot: () => activeSlot,
    setActiveSlot: id => { activeSlot = id; sidebar?.syncPaint(); palette?.sync(hist().present()); },
    onSymNote: n => { // right after a stroke commit: the note belongs to the recipe it committed
      const shown = symNote?.text ?? null;
      symNote = n === null ? null : { base: hist().present(), text: n };
      if (n !== shown) showNotes();
    },
  });
  layout.canvas.focus({ preventScroll: true });
  window.addEventListener('pagehide', e => onPageHide(e, persistence, sess));

  if (import.meta.env.DEV) (window as unknown as { __tt: unknown }).__tt = { history: () => hist(), openSlot, commit, redrawMs: () => view2d.redrawMs(), bakeMs: () => lastBakeMs };
}

void start();
