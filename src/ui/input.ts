// Pointer and keyboard input for the tools. The state machine itself is pure (editor/tools/draw.ts);
// this wires it to the canvas and owns the one keydown listener.

import { cancel, dropCursor, drawClick, drawMove, initDraw, isDrawingTool, preview, setTool, toggleGuide, type DrawState, type Tool } from '../editor/tools/draw';
import type { Built } from '../editor/kernelClient';
import { hitEdge, type EdgeHit, type GuideHit } from '../editor/hit';
import { sameRecipe, type Recipe } from '../editor/recipe';
import { eraseEdge, eraseWhole } from '../editor/tools/erase';
import type { Arrangement } from '../kernel/index';
import { snapsNear } from '../editor/snaps';
import type { Vec2 } from '../kernel/index';
import type { CanvasHandle, SnapSource } from './canvas';
import { isViewOnly } from './layout';

export interface InputDeps {
  view: CanvasHandle;
  recipe(): Recipe;       // the present recipe
  built(): Built | null;  // the latest build: its snaps and tolerance
  commit(r: Recipe): void; // one finished stroke = one commit
  begin(): void;          // a gesture (erase scrub): its commits make one undo step until end()
  end(): void;
  undo(): void;
  redo(): void;
  onTool(label: string): void; // the tool indicator, e.g. `A G`
}
export interface Input { tool(): Tool; dispose(): void }

const KEYS: Record<string, Tool> = { s: 'segment', l: 'line', c: 'circle', a: 'arc', e: 'erase', v: 'select' };
const LETTER: Record<Tool, string> = { segment: 'S', line: 'L', circle: 'C', arc: 'A', erase: 'E', select: 'V' };
const FALLBACK_TOL_MM = 1e-3;
const REACH_PX = 8; // erase hit reach

export function createInput(d: InputDeps): Input {
  let state: DrawState = initDraw('segment'); // default tool on load
  let cursor: Vec2 | null = null;

  let scrub: { arr: Arrangement; r: Recipe; erased: Set<number>; whole: boolean } | null = null;

  /** The latest build and a recipe for it, once it is the present's build: edits aimed at older geometry could miss. */
  const synced = (): { arr: Arrangement; r: Recipe } | null => {
    const b = d.built();
    if (!b) return null;
    const r: Recipe = { ...d.recipe(), geometry: b.geometry };
    return sameRecipe(r, d.recipe()) ? { arr: b.arrangement, r } : null;
  };
  const reachMm = (): number => REACH_PX / d.view.view().pxPerMm;
  const hitAt = (c: Vec2): { hit: EdgeHit | GuideHit; arr: Arrangement } | null => {
    const s = synced();
    const hit = s && hitEdge(s.arr, s.r, c, reachMm());
    return s && hit ? { hit, arr: s.arr } : null;
  };
  /** Erase what a hit names: the edge, or with `whole` its line; a guide goes whole. */
  const apply = (hit: EdgeHit | GuideHit, arr: Arrangement, whole: boolean): void => {
    const r = d.recipe();
    const next = hit.kind === 'edge' && !whole ? eraseEdge(r, hit) : eraseWhole(r, arr, hit);
    if (!sameRecipe(next, r)) d.commit(next);
    d.view.setEdgeHover(null);
  };
  /** The highlight and × on the hovered edge: only in erase and select. */
  const showHover = (): void => {
    const h = cursor && (state.tool === 'erase' || state.tool === 'select') && !scrub ? hitAt(cursor) : null;
    if (h?.hit.kind === 'edge') d.view.setEdgeHover({ curves: [h.arr.planar.edges[h.hit.planarEdge].curve], mid: h.hit.mid });
    else d.view.setEdgeHover(null);
  };

  const label = (): string => LETTER[state.tool] + (state.guide ? ' G' : '');
  const refresh = (hover: Parameters<typeof preview>[2] = null): void => {
    d.view.setPreview(cursor && isDrawingTool(state.tool) ? preview(state, cursor, hover) : []);
  };

  const source: SnapSource = {
    near(c, radiusMm) {
      const b = d.built();
      if (!b || !isDrawingTool(state.tool)) return []; // erase and select show no markers
      const r: Recipe = { version: 1, geometry: b.geometry, snapDensity: d.recipe().snapDensity };
      return snapsNear(r, b, c, radiusMm, { gridOnly: state.tool === 'line' }); // a line needs grid refs
    },
    tolMm: () => d.built()?.arrangement.domain.tolMm ?? FALLBACK_TOL_MM,
  };
  d.view.setSnapSource(source);
  d.view.setHandlers({
    hover(c, nearest) {
      cursor = c;
      if (!c) state = dropCursor(state);
      if (c && isDrawingTool(state.tool)) state = drawMove(state, c);
      refresh(nearest);
      showHover();
    },
    down(c, shift) {
      if (state.tool !== 'erase') return false;
      const s = synced();
      if (!s) return false;
      d.begin();
      scrub = { arr: s.arr, r: s.r, erased: new Set(), whole: shift };
      d.view.setEdgeHover(null);
      const hit = hitEdge(s.arr, s.r, c, reachMm());
      if (hit) {
        if (hit.kind === 'edge') scrub.erased.add(hit.torusEdge);
        apply(hit, s.arr, shift);
      }
      return true;
    },
    drag(c) {
      if (!scrub || scrub.whole) return;
      // Hits stay on the arrangement the drag began with; each torus edge goes once.
      const hit = hitEdge(scrub.arr, scrub.r, c, reachMm());
      if (hit?.kind !== 'edge' || scrub.erased.has(hit.torusEdge)) return;
      scrub.erased.add(hit.torusEdge);
      apply(hit, scrub.arr, false);
    },
    up() { if (scrub) { scrub = null; d.end(); showHover(); } },
    click(at) {
      if (!isDrawingTool(state.tool) || isViewOnly()) return;
      const r = d.recipe();
      const out = drawClick(state, at, r);
      state = out.state;
      if (out.stroke) d.commit({ ...r, geometry: { ...r.geometry, strokes: [...r.geometry.strokes, out.stroke] } });
      refresh();
    },
    cancel() { state = cancel(state); refresh(); },
  });
  d.onTool(label());

  const onKey = (e: KeyboardEvent): void => {
    if (e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (k === 'f' && !mod && !e.shiftKey) { e.preventDefault(); d.view.fit(); return; } // also view-only
    if (isViewOnly()) return;
    if (mod) {
      let undo: boolean;
      if (k === 'z' && !e.shiftKey) undo = true;
      else if ((k === 'z' && e.shiftKey) || k === 'y') undo = false;
      else return;
      e.preventDefault();
      state = cancel(state); // a pending point may not survive the step
      refresh();
      if (undo) d.undo(); else d.redo();
      return;
    }
    if ((k === 'x' || k === 'delete' || k === 'backspace') && !scrub) {
      e.preventDefault();
      if (e.repeat || !cursor) return;
      const h = hitAt(cursor);
      if (h) apply(h.hit, h.arr, e.shiftKey);
      return;
    }
    if (e.shiftKey) return;
    if (e.key === 'Escape') { state = cancel(state); refresh(); return; }
    if (k === 'g') {
      if (e.repeat) return;
      state = toggleGuide(state);
      d.onTool(label());
      return;
    }
    const tool = KEYS[k];
    if (!tool) return;
    state = setTool(state, tool);
    d.view.setSnapSource(source); // clears the old tool's markers
    refresh();
    showHover();
    d.onTool(label());
  };
  window.addEventListener('keydown', onKey);

  return {
    tool: () => state.tool,
    dispose() { window.removeEventListener('keydown', onKey); d.view.setHandlers({}); d.view.setSnapSource(null); d.view.setPreview([]); },
  };
}
