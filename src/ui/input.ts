// Pointer and keyboard input for the tools. The state machine itself is pure (editor/tools/draw.ts);
// this wires it to the canvas and owns the one keydown listener.

import { cancel, cycleSym, dropCursor, drawClick, drawMove, initDraw, isDrawingTool, lineThrough, preview, setTool, toggleGuide, type DrawState, type Tool } from '../editor/tools/draw';
import type { Built } from '../editor/kernelClient';
import { createEraseTracker, type EraseTarget } from '../editor/eraseTracker';
import { spanPieces, type EdgeHit, type GuideHit } from '../editor/hit';
import { sameRecipe, type Recipe } from '../editor/recipe';
import { eraseEdge, eraseWhole, tidyGuides } from '../editor/tools/erase';
import { locateFace, type Arrangement, type EdgeRole } from '../kernel/index';
import { mergeFaces, selectAt, setRole, rearm, toggleGuide as toggleStrokeGuide, type Selection } from '../editor/tools/select';
import { toPx } from '../editor/view';
import { snapsNear, type Snap } from '../editor/snaps';
import type { SymMode } from '../editor/status';
import { previewCopies, replicate } from '../editor/symmetry';
import type { Curve, Vec2 } from '../kernel/index';
import type { CanvasHandle, SnapSource } from './canvas';
import { isViewOnly } from './layout';
import { createPopover, type PopoverModel } from './popover';
import { isMac } from './platform';
import type { Channel } from '../editor/channels';
import { blockedBySpace, commandOf, digitOf, needsFocus } from '../editor/keys';
import { addSlot, paintAt, pieceOfFace, slotAt, slotsOfBuild } from '../editor/paint';

export interface InputDeps {
  view: CanvasHandle;
  stage: HTMLElement;     // positioned parent of the canvas: the popover goes in it
  view3d: HTMLElement;    // the 3D floor's host: the channel keys also work while it has focus
  onChannel(c: Channel): void; // a digit key picked a map
  onFit3d(): void;        // F while the 3D floor has focus: its camera back to the start view
  recipe(): Recipe;       // the present recipe
  built(): Built | null;  // the latest build: its snaps and tolerance
  commit(r: Recipe): void; // one finished stroke = one commit
  begin(): void;          // a gesture (erase scrub): its commits make one undo step until end()
  end(): void;
  undo(): void;
  redo(): void;
  onTool(tool: Tool, guide: boolean): void; // the tool and guide state changed (status bar)
  onSym(mode: SymMode): void;              // the symmetry mode changed (status bar)
  onSymNote(note: string | null): void;    // after each stroke commit: `mirror: 1 skipped`, or null to clear
  activeSlot(): string | null;             // the paint tool's slot (the slot panel's pick)
  setActiveSlot(id: string): void;         // a number key or the eyedropper picked one
  onGuidesHidden?(hidden: boolean): void;  // H or the bar button toggled the guides' visibility (status bar)
}
export interface Input { tool(): Tool; setTool(t: Tool): void; toggleGuide(): void; toggleHideGuides(): void; tidyGuides(): void; cycleSym(): void; undo(): void; redo(): void; clearPick(): void; cancelGesture(): void /* drop a half-made stroke and end an erase scrub: the slot is about to change */; rebuilt(): void /* a new build is on screen: re-resolve the selection */; dispose(): void }

const FALLBACK_TOL_MM = 1e-3;
const REACH_PX = 8; // erase hit reach
const GRID_MIN_PX = 10; // grid snaps closer than this on screen thin to a coarser density
const SELECT_REACH_PX = 4; // select: an edge within this wins over the face

export function createInput(d: InputDeps): Input {
  let state: DrawState = initDraw('segment'); // default tool on load
  let cursor: Vec2 | null = null;
  let hoverSnap: Snap | null = null; // the snap under the cursor, for redrawing the preview on M

  let guidesHidden = false; // view only: hidden guides are neither drawn nor hit (their snaps stay)
  const tracker = createEraseTracker(() => guidesHidden);
  let scrub: { t: EraseTarget; whole: boolean } | null = null;

  /** What erasing aims at: the last good build (what is on screen), never waiting for the present's. */
  const target = (): EraseTarget | null => {
    const b = d.built();
    return b ? tracker.target(b.arrangement, b.geometry, d.recipe()) : null;
  };
  const reachMm = (): number => REACH_PX / d.view.view().pxPerMm;
  const reachMmNow = (): number => SELECT_REACH_PX / d.view.view().pxPerMm;
  /** Erase what a hit names: the edge, or with `whole` its line; a guide goes whole. */
  const apply = (hit: EdgeHit | GuideHit, arr: Arrangement, whole: boolean): void => {
    const r = d.recipe();
    const next = hit.kind === 'edge' && !whole ? eraseEdge(r, hit, arr) : eraseWhole(r, arr, hit);
    if (!sameRecipe(next, r)) d.commit(next);
    d.view.setEdgeHover(null);
  };
  /** The highlight (and, erasing, the ×) on the hovered edge or guide; select shows the highlight alone, at its own reach. */
  const showHover = (): void => {
    const t = cursor && (state.tool === 'erase' || state.tool === 'select') && !scrub ? target() : null;
    const selecting = state.tool === 'select';
    const hit = t && cursor ? tracker.peek(t, cursor, selecting ? reachMmNow() : reachMm()) : null;
    if (!t || !hit) { d.view.setEdgeHover(null); return; }
    if (hit.kind === 'guide') { d.view.setEdgeHover({ curves: hit.curves, mid: hit.mid, mark: !selecting }); return; }
    // The whole span goes, not just the piece under the cursor.
    const curves = selecting ? t.arr.torus.edges[hit.torusEdge].pieces.map(q => t.arr.planar.edges[q.edge]).filter(q => !q.virtual).map(q => q.curve) : spanPieces(t.arr, hit).map(id => t.arr.planar.edges[id].curve);
    d.view.setEdgeHover({ curves, mid: hit.mid, mark: !selecting });
  };

  // Select: what was picked, where, and a face waiting for its merge neighbour.
  interface Pick { cursor: Vec2; at: [number, number]; reachMm: number; sel: Selection; armed: number | null }
  let pick: Pick | null = null;
  const builtRecipe = (b: Built): Recipe => ({ ...d.recipe(), geometry: b.geometry });
  const modelOf = (p: Pick, arr: Arrangement): PopoverModel | null => {
    const { sel } = p;
    if (sel.faces.length > 0) return { kind: 'face', count: sel.faces.length, single: sel.single, merging: p.armed !== null };
    if (sel.edges.length === 0 && sel.stroke === undefined) return null;
    const roles = new Set<EdgeRole>(sel.edges.map(e => arr.classified.edgeRoles[e]));
    const s = sel.stroke === undefined ? undefined : d.recipe().geometry.strokes.find(x => x.id === sel.stroke);
    return { kind: 'edge', role: roles.size === 1 ? [...roles][0] : null, roles: sel.edges.length > 0, guide: s ? s.guide === true : null };
  };
  const closePick = (): void => {
    if (!pick && !popover.isOpen()) return;
    pick = null;
    popover.hide();
    d.view.setDrawState({ selection: null });
  };
  const present = (): void => {
    const b = d.built();
    const model = pick && b ? modelOf(pick, b.arrangement) : null;
    if (!pick || !model) { closePick(); return; }
    d.view.setDrawState({ selection: { faces: pick.sel.faces, edges: pick.sel.edges } });
    popover.show(pick.at, model);
  };
  const reselect = (single: boolean): void => {
    const b = d.built();
    if (!pick || !b) return;
    pick.sel = selectAt(b.arrangement, builtRecipe(b), pick.cursor, single, pick.reachMm, guidesHidden);
    pick.armed = rearm(pick.armed, pick.sel);
    present();
  };
  const commitIf = (next: Recipe): void => { if (!sameRecipe(next, d.recipe())) d.commit(next); };
  const popover = createPopover(d.stage, d.view.canvas, {
    single() { reselect(true); },
    merge() { if (pick && pick.sel.face !== undefined) { pick.armed = pick.sel.face; present(); } },
    role(role) {
      const b = d.built();
      if (pick && b) commitIf(setRole(d.recipe(), b.arrangement, pick.sel.edges, role));
    },
    guide() { if (pick?.sel.stroke !== undefined) commitIf(toggleStrokeGuide(d.recipe(), pick.sel.stroke)); },
  });
  /** A select press: pick what is under it, or with a merge armed, the neighbour. */
  const selectDown = (c: Vec2, shift: boolean): void => {
    const b = d.built();
    if (!b) return;
    if (pick?.armed != null) {
      const other = locateFace(b.arrangement, c);
      const a = pick.armed;
      closePick();
      if (other >= 0) commitIf(mergeFaces(d.recipe(), b.arrangement, a, other));
      return;
    }
    const reachMm = reachMmNow();
    const sel = selectAt(b.arrangement, builtRecipe(b), c, shift, reachMm, guidesHidden);
    if (sel.faces.length === 0 && sel.edges.length === 0 && sel.stroke === undefined) { closePick(); return; }
    pick = { cursor: c, at: toPx(d.view.view(), c), reachMm, sel, armed: null };
    present();
  };

  // Paint: a press fills (the class, or with Shift the one piece); a drag that crosses into another
  // piece turns that fill into just the pressed piece and paints each piece it passes, one by one,
  // so a wobbly click stays a fill. One gesture, one undo step.
  let stroke: { arr: Arrangement; at: Vec2; before: Recipe; slot: string; one: boolean; done: Set<number> } | null = null;
  const slotForPaint = (): string | null => {
    const r = d.recipe();
    const cur = d.activeSlot();
    if (cur && r.paint?.slots.some(s => s.id === cur)) return cur;
    const first = r.paint?.slots[0]?.id;
    if (first) { d.setActiveSlot(first); return first; }
    const next = addSlot(r);
    const id = next.paint?.slots[0]?.id ?? null;
    if (id) { d.commit(next); d.setActiveSlot(id); }
    return id;
  };
  const paintDown = (c: Vec2, shift: boolean, alt: boolean): boolean => {
    const b = d.built();
    if (!b) return false;
    const arr = b.arrangement;
    if (alt) { // eyedropper
      const id = slotAt(arr, slotsOfBuild(d.recipe().paint, b), c);
      if (id) d.setActiveSlot(id);
      return false;
    }
    const face = locateFace(arr, c);
    if (face < 0) return false;
    d.begin();
    const slot = slotForPaint();
    if (!slot) { d.end(); return false; }
    const r = d.recipe();
    commitIf(paintAt(r, arr, slotsOfBuild(r.paint, b), c, slot, shift));
    stroke = { arr, at: c, before: r, slot, one: shift, done: new Set([pieceOfFace(arr)[face]]) };
    return true;
  };
  const paintDrag = (c: Vec2): void => {
    if (!stroke) return;
    const face = locateFace(stroke.arr, c);
    if (face < 0) return;
    const piece = pieceOfFace(stroke.arr)[face];
    if (piece < 0 || stroke.done.has(piece)) return;
    stroke.done.add(piece);
    const b = d.built();
    if (!b) return;
    const slot = stroke.slot;
    if (!stroke.one) { // the press's class fill becomes the pressed piece alone
      stroke.one = true;
      const r0 = stroke.before;
      d.commit(paintAt(r0, stroke.arr, slotsOfBuild(r0.paint, b), stroke.at, slot, true));
    }
    const r = d.recipe();
    // The build may lag the marks this drag made, so a piece already painted here is skipped above, not by paintAt.
    commitIf(paintAt(r, stroke.arr, slotsOfBuild(r.paint, b), c, slot, true));
  };

  /** With a symmetry mode on: the copies the click at `hover` would commit too (hairline, like the rubber band). */
  const copiesAt = (hover: Snap | null): Curve[] => {
    const b = d.built();
    if (state.sym === 'none' || !hover || !b || state.pending.length === 0) return [];
    const r = d.recipe();
    const out = drawClick(state, hover, r);
    return out.stroke ? previewCopies(r, b, out.stroke, state.sym, state.pending[0].p) : [];
  };
  const refresh = (hover: Parameters<typeof preview>[2] = null): void => {
    if (!cursor || !isDrawingTool(state.tool)) { d.view.setPreview([]); return; }
    const band = preview(state, cursor, hover);
    d.view.setPreview(state.sym === 'none' ? band : [...band, ...copiesAt(hover)]);
  };

  const source: SnapSource = {
    near(c, radiusMm) {
      const b = d.built();
      if (!b || !isDrawingTool(state.tool)) return []; // erase and select show no markers
      const r: Recipe = { ...d.recipe(), geometry: b.geometry };
      const all = snapsNear(r, b, c, radiusMm, { minSpacingMm: GRID_MIN_PX / d.view.view().pxPerMm });
      // A line's second click: only the snaps it can repeat through.
      const first = state.tool === 'line' ? state.pending[0] : undefined;
      return first ? all.filter(s => lineThrough(r, first, s) !== null) : all;
    },
    tolMm: () => d.built()?.arrangement.domain.tolMm ?? FALLBACK_TOL_MM,
  };
  d.view.setSnapSource(source);
  d.view.setHandlers({
    hover(c, nearest) {
      cursor = c;
      hoverSnap = nearest;
      if (!c) state = dropCursor(state);
      if (c && isDrawingTool(state.tool)) state = drawMove(state, c);
      refresh(nearest);
      showHover();
    },
    down(c, shift, alt) {
      if (state.tool === 'select') { selectDown(c, shift); return false; }
      if (state.tool === 'paint') return paintDown(c, shift, alt);
      if (state.tool !== 'erase') return false;
      const t = target();
      if (!t) return false;
      d.begin();
      scrub = { t, whole: shift };
      d.view.setEdgeHover(null);
      const hit = tracker.take(t, c, reachMm(), shift);
      if (hit) apply(hit, t.arr, shift);
      return true;
    },
    drag(c) {
      if (stroke) { paintDrag(c); return; }
      if (!scrub || scrub.whole) return;
      // Hits stay on the arrangement the drag began with; each torus edge goes once.
      const hit = tracker.take(scrub.t, c, reachMm(), false);
      if (hit?.kind === 'edge') apply(hit, scrub.t.arr, false);
    },
    up() {
      if (stroke) { stroke = null; d.end(); return; }
      if (scrub) { scrub = null; d.end(); showHover(); }
    },
    click(at) {
      if (!isDrawingTool(state.tool) || isViewOnly()) return;
      const r = d.recipe();
      const out = drawClick(state, at, r);
      state = out.state;
      if (out.stroke) {
        // The original and its copies: one commit, one undo step.
        const b = d.built();
        const made = state.sym !== 'none' && b ? replicate(r, b, out.stroke, state.sym) : { strokes: [out.stroke], skipped: 0 };
        d.commit({ ...r, geometry: { ...r.geometry, strokes: [...r.geometry.strokes, ...made.strokes] } });
        d.onSymNote(made.skipped > 0 ? `${state.sym}: ${made.skipped} skipped` : null);
      }
      refresh();
    },
    cancel() { state = cancel(state); refresh(); },
  });
  const announce = (): void => { d.onTool(state.tool, state.guide); d.onSym(state.sym); };
  const hideGuides = (on: boolean): void => {
    guidesHidden = on;
    d.view.setShowGuides(!on);
    d.view.setEdgeHover(null);
    d.onGuidesHidden?.(on);
  };
  const pickTool = (t: Tool): void => {
    state = setTool(state, t);
    closePick();
    d.view.setSnapSource(source); // clears the old tool's markers
    refresh();
    showHover();
    announce();
  };
  announce();
  // Undo and redo, from the keys or the bar's buttons.
  const step = (kind: 'undo' | 'redo'): void => {
    state = cancel(state); // a pending point may not survive the step
    tracker.reset(); // the recipe changes under what was erased
    refresh();
    if (kind === 'undo') d.undo(); else d.redo();
  };
  const nextSym = (): void => { state = cycleSym(state); d.onSym(state.sym); refresh(hoverSnap); };

  const canvas = d.view.canvas;
  const onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const focused = document.activeElement === canvas;
    if (e.code === 'Space' || e.key === ' ') {
      // Space is the pan modifier: it never reaches the tools, and only the focused canvas swallows it.
      if (!focused || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      d.view.setSpace(true);
      return;
    }
    // While painting, the number keys pick the slot (else they pick the map channel).
    if (state.tool === 'paint' && focused && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.isComposing && !isViewOnly()) {
      const n = digitOf(e);
      const id = n > 0 ? d.recipe().paint?.slots[n - 1]?.id : undefined;
      if (n > 0) { e.preventDefault(); if (id) d.setActiveSlot(id); return; }
    }
    const cmd = commandOf(e, isMac);
    const in3d = d.view3d.contains(document.activeElement);
    if (!cmd || (needsFocus(cmd) && !focused && !((cmd.kind === 'channel' || cmd.kind === 'fit') && in3d))) return;
    if (d.view.spaceHeld() && blockedBySpace(cmd)) { if (cmd.kind === 'erase') e.preventDefault(); return; }
    if (cmd.kind === 'fit') { e.preventDefault(); if (in3d) d.onFit3d(); else d.view.fit(); return; } // also view-only
    if (cmd.kind === 'channel') { e.preventDefault(); d.onChannel(cmd.ch); return; } // also view-only
    if (isViewOnly()) return;
    switch (cmd.kind) {
      case 'undo': case 'redo':
        e.preventDefault();
        step(cmd.kind);
        return;
      case 'erase': {
        e.preventDefault();
        if (scrub || e.repeat || !cursor) return;
        const t = target();
        const hit = t && tracker.take(t, cursor, reachMm(), cmd.whole);
        if (t && hit) apply(hit, t.arr, cmd.whole);
        return;
      }
      case 'cancel': state = cancel(state); closePick(); refresh(); return;
      case 'guide': state = toggleGuide(state); announce(); return;
      case 'hideGuides': hideGuides(!guidesHidden); return;
      case 'symmetry': nextSym(); return;
      case 'tool': pickTool(cmd.tool); return;
    }
  };
  const onKeyUp = (e: KeyboardEvent): void => { if (e.code === 'Space' || e.key === ' ') d.view.setSpace(false); };
  const onBlur = (): void => d.view.setSpace(false);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('blur', onBlur);
  window.addEventListener('keydown', onKey);

  return {
    tool: () => state.tool,
    clearPick: closePick,
    cancelGesture() {
      if (scrub) { scrub = null; d.end(); }
      if (stroke) { stroke = null; d.end(); }
      state = cancel(state);
      tracker.reset();
      closePick();
      refresh();
    },
    rebuilt() { if (pick) reselect(pick.sel.single); },
    setTool(t) { if (!isViewOnly()) pickTool(t); },
    toggleGuide() { if (isViewOnly()) return; state = toggleGuide(state); announce(); },
    toggleHideGuides() { hideGuides(!guidesHidden); },
    tidyGuides() {
      if (isViewOnly()) return;
      const r = d.recipe(), next = tidyGuides(r);
      if (next !== r) d.commit(next);
    },
    cycleSym() { if (!isViewOnly()) nextSym(); },
    undo() { if (!isViewOnly()) step('undo'); },
    redo() { if (!isViewOnly()) step('redo'); },
    dispose() { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur); canvas.removeEventListener('blur', onBlur); popover.dispose(); d.view.setHandlers({}); d.view.setSnapSource(null); d.view.setPreview([]); },
  };
}
