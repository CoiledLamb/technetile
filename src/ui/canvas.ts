// The 2D canvas: turns a Scene into cached Path2Ds (once per arrangement) and draws them per
// period copy. Line widths and dashes are constant in CSS px at every zoom: paths are in mm, the
// transform scales them, so widths are divided by the scale. The canvas draws no text.

import { curveOverflow, periodCopies } from '../editor/copies';
import { sceneOf, type Scene } from '../editor/scene';
import { nearestSnap, type Snap } from '../editor/snaps';
import { fit, minScale, toMm, toPx, zoomAt, type View } from '../editor/view';
import { type Arrangement, type Curve, type Vec2 } from '../kernel/index';
import { isViewOnly } from './layout';

/** Snap markers: points in mm; `nearest` indexes the one to fill (-1: none). */
export interface SnapMarkers { pts: Vec2[]; nearest: number }
/** The hovered edge to highlight: its curves and the point (mm, base copy) where the × goes. */
export interface EdgeHover { curves: Curve[]; mid: Vec2; mark?: boolean /* the ×; default on */ }
/** What a select click picked: torus face and edge ids, outlined in every period copy. */
export interface Picked { faces: number[]; edges: number[] }
export interface DrawState { selection?: Picked | null; selectedClass?: number; hoverFace?: number; snaps?: SnapMarkers; edgeHover?: EdgeHover | null }
export interface SnapSource { near(cursor: Vec2, radiusMm: number): Snap[]; tolMm(): number }
/** Pointer events for the tools. `hover` fires once per frame with the cursor and the nearest snap (null: none in reach; cursor null: pointer gone). */
export interface CanvasHandlers {
  hover?(cursor: Vec2 | null, nearest: Snap | null): void;
  click?(at: Snap): void;  // primary click on a snap within reach; clicks on no snap are dropped
  cancel?(): void;         // right-click without drag
  down?(cursor: Vec2, shift: boolean, alt: boolean): boolean; // primary press: true starts a scrub (drag, up) and no click follows
  drag?(cursor: Vec2): void;                    // scrub: each pointer position, and points between them
  up?(): void;                                  // scrub ended (release or cancel)
}

const SNAP_RADIUS_PX = 40;
const SNAP_NEAREST_PX = 16;
const SNAP_MARKER_PX = 6;
const CLICK_SLOP_PX = 4;
const SCRUB_STEP_PX = 3;
const X_HALF_PX = 4;

export interface CanvasHandle {
  setArrangement(a: Arrangement): void;   // draws at once; fits on the first one only
  setDrawState(s: DrawState): void;       // selection / hover; repaints on the next frame
  setFaceFill(fill: (string | null)[] | null): void; // per torus face, a CSS colour (painted slot) or null (the plain fill)
  invalidate(): void;                     // repaint on the next frame
  setSnapSource(f: SnapSource | null): void; // null: no markers (also clears them); pointermove asks it, once per frame
  setHandlers(h: CanvasHandlers): void;
  setPreview(curves: Curve[]): void;         // rubber band in mm, hairline accent; repaints on the next frame
  setEdgeHover(h: EdgeHover | null): void;  // highlighted edge with an × at its midpoint, in every copy; repaints on the next frame
  fit(): void;
  centreOn(p: Vec2): void;                  // pan so the mm point is at the centre; scale unchanged
  spaceHeld(): boolean;
  setSpace(held: boolean): void;
  setShowGuides(on: boolean): void;         // guides drawn or not (view only); repaints            // Space held: primary drag pans; cursor grab
  readonly canvas: HTMLCanvasElement;
  view(): View;
  redrawMs(): number;                     // one full redraw now, its performance.now() delta
  dispose(): void;
}

interface Colors { accent: string; bg: string; fg: string; fill: string; tint: string; guide: string }
interface Paths {
  arr: Arrangement; // the cache key: arrangement.hash is a shape hash (scale- and position-blind), so it can't key geometry
  period: Arrangement['period'];
  faces: { id: number; cls: number; path: Path2D }[];
  guideOverflow: number; // mm the guides reach beyond F's box: their copies are drawn from further out
  hasGroove: boolean;
  edgeCurves: Curve[][]; // by torus edge id
  joint: Path2D; inlay: Path2D; groove: Path2D; guides: Path2D; sliver: Path2D | null; outline: Path2D;
}

const WIDTH = { ink: 1, grooveOuter: 4, grooveInner: 2, inlay: 3, hair: 1, hover: 2, edge: 3, cross: 1.5 };
const DASH_GUIDE = [4, 4];
const TILE_MIN_COPIES = 256;      // this many period copies on screen: repeat one tile instead
const TILE_MAX_PX = 4096 * 4096; // a bigger tile than this (or a side over TILE_MAX_SIDE): draw copy by copy
const TILE_MAX_SIDE = 8192;
const HATCH_PX = 6;      // slivers: accent diagonals this far apart, in CSS px

function addCurve(p: Path2D, c: Curve): void {
  if (c.kind === 'seg') { p.moveTo(c.a[0], c.a[1]); p.lineTo(c.b[0], c.b[1]); return; }
  p.moveTo(c.c[0] + c.r * Math.cos(c.t0), c.c[1] + c.r * Math.sin(c.t0));
  p.arc(c.c[0], c.c[1], c.r, c.t0, c.t1, false);
}

function buildPaths(arr: Arrangement, scene: Scene): Paths {
  const ringsPath = (rings: Scene['faces'][number]['rings']): Path2D => {
    const p = new Path2D();
    for (const r of rings) { p.moveTo(r[0][0], r[0][1]); for (let k = 1; k < r.length; k++) p.lineTo(r[k][0], r[k][1]); p.closePath(); }
    return p;
  };
  const joint = new Path2D(), inlay = new Path2D(), groove = new Path2D(), guides = new Path2D(), sliver = new Path2D(), outline = new Path2D();
  for (const e of scene.edges) { const t = e.role === 'inlay' ? inlay : e.role === 'groove' ? groove : joint; for (const c of e.curves) addCurve(t, c); }
  for (const c of scene.guides) addCurve(guides, c);
  const faces = scene.faces.map(f => {
    const path = ringsPath(f.rings);
    if (f.sliver) sliver.addPath(path);
    return { id: f.id, cls: f.cls, path };
  });
  const o = scene.outline;
  outline.moveTo(o[0][0], o[0][1]);
  for (let k = 1; k < o.length; k++) outline.lineTo(o[k][0], o[k][1]);
  outline.closePath();
  return { arr, period: arr.period, guideOverflow: curveOverflow(scene.guides, arr.period), hasGroove: scene.edges.some(e => e.role === 'groove'), edgeCurves: scene.edges.reduce<Curve[][]>((m, e) => { m[e.torusEdge] = e.curves; return m; }, []), faces, joint, inlay, groove, guides, sliver: scene.faces.some(f => f.sliver) ? sliver : null, outline };
}

function readColors(): Colors {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string): string => cs.getPropertyValue(name).trim();
  return { accent: v('--accent'), bg: v('--bg'), fg: v('--fg'), fill: v('--fill'), tint: v('--tint'), guide: v('--guide') };
}

export function createCanvas(canvas: HTMLCanvasElement): CanvasHandle {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  const colors = readColors();
  let paths: Paths | null = null;
  let state: DrawState = {};
  let view: View = { cx: 0, cy: 0, pxPerMm: 1, w: 1, h: 1 };
  let fitted = false;
  let sized = false; // the first real size has arrived: fitting before it would fit a 1 px view
  let raf = 0;
  let snapSource: SnapSource | null = null;
  let handlers: CanvasHandlers = {};
  let preview: Curve[] = [];
  let hover: { x: number; y: number } | null = null; // latest pointer, CSS px in the canvas
  let hoverRaf = 0;
  let dpr = 1;
  let layer: HTMLCanvasElement | null = null;
  let base: HTMLCanvasElement | null = null; // the still picture, see draw()
  let baseKey: unknown[] | null = null;
  let tile: HTMLCanvasElement | null = null; // one rectangular texture period, see draw()
  let tileKey: unknown[] | null = null;
  let faceFill: (string | null)[] | null = null;
  function layerCtx(w: number, h: number): CanvasRenderingContext2D {
    layer ??= document.createElement('canvas');
    if (layer.width !== w || layer.height !== h) { layer.width = w; layer.height = h; }
    return layer.getContext('2d')!;
  }

  canvas.style.touchAction = 'none';

  function resize(w: number, h: number): void {
    dpr = window.devicePixelRatio || 1;
    if (w > 0 && h > 0) sized = true;
    view = { ...view, w: Math.max(1, w), h: Math.max(1, h) };
    canvas.width = Math.max(1, Math.round(view.w * dpr));
    canvas.height = Math.max(1, Math.round(view.h * dpr));
    if (paths && !fitted) doFit();
    draw();
  }

  function doFit(): void {
    if (!paths || !sized) return;
    view = fit(view, paths.period);
    fitted = true;
  }

  function draw(): void {
    const c = ctx!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (!paths) { c.fillStyle = colors.bg; c.fillRect(0, 0, canvas.width, canvas.height); return; }
    const p = paths;
    const s = view.pxPerMm;
    const k = s * dpr; // device px per mm
    const lo = toMm(view, 0, view.h), hi = toMm(view, view.w, 0);
    const copies = periodCopies(p.period, lo, hi);
    const gp = p.guideOverflow;
    const guideCopies = gp > 0 ? periodCopies(p.period, [lo[0] - gp, lo[1] - gp], [hi[0] + gp, hi[1] + gp]) : copies;
    const { A, B } = p.period;
    // Device y of mm y is dpr·h/2 + (cy - y)·k, so the path's y enters as -k·y.
    const place = (t: CanvasRenderingContext2D, i: number, j: number): void => {
      const dx = i * A[0] + j * B[0], dy = i * A[1] + j * B[1];
      t.setTransform(k, 0, 0, -k, dpr * view.w / 2 + (dx - view.cx) * k, dpr * view.h / 2 + (view.cy - dy) * k);
    };
    const px = (n: number): number => n / s; // CSS px → mm under the transform (dpr is in the transform)

    // The still picture (everything a hover does not change) is cached: zoomed far out it is tens of
    // thousands of period copies, too slow to redraw on every pointer move.
    const same = (a: unknown[] | null, b: unknown[]): boolean => a !== null && a.length === b.length && a.every((x, n) => x === b[n]);
    const key = [p, view.cx, view.cy, view.pxPerMm, view.w, view.h, dpr, canvas.width, canvas.height, state.selection, state.selectedClass, isViewOnly(), faceFill];
    base ??= document.createElement('canvas');
    if (!same(baseKey, key)) {
      baseKey = key;
      if (base.width !== canvas.width || base.height !== canvas.height) { base.width = canvas.width; base.height = canvas.height; }
      const bc = base.getContext('2d')!;
      // Many copies on screen: draw one rectangular texture period and repeat it as an image, so a pan or
      // zoom costs the same at any distance (and no copy past COPY_CAP goes missing).
      const rect = p.arr.rect;
      const tw = rect ? Math.round(rect.wMm * k) : 0, th = rect ? Math.round(rect.hMm * k) : 0;
      if (rect && copies.length >= TILE_MIN_COPIES && tw >= 1 && th >= 1 && tw <= TILE_MAX_SIDE && th <= TILE_MAX_SIDE && tw * th <= TILE_MAX_PX) {
        const tkey = [p, k, dpr, state.selection, state.selectedClass, isViewOnly(), faceFill];
        tile ??= document.createElement('canvas');
        if (!same(tileKey, tkey)) {
          tileKey = tkey;
          tile.width = tw; tile.height = th;
          // Tile px (0, 0) is mm (0, hMm); the y axis flips as on screen.
          const placeTile = (t: CanvasRenderingContext2D, i: number, j: number): void => {
            const dx = i * A[0] + j * B[0], dy = i * A[1] + j * B[1];
            t.setTransform(k, 0, 0, -k, dx * k, (rect.hMm - dy) * k);
          };
          // Copies a stroke's width reaches over the tile's edge count too: a joint on the edge is drawn whole.
          const m = px(WIDTH.grooveOuter / 2 + 2);
          const tileCopies = periodCopies(p.period, [-m, -m], [rect.wMm + m, rect.hMm + m]);
          const tileGuides = periodCopies(p.period, [-gp - m, -gp - m], [rect.wMm + gp + m, rect.hMm + gp + m]);
          drawStill(tile.getContext('2d')!, tw, th, placeTile, tileCopies, tileGuides);
        }
        const pat = bc.createPattern(tile, 'repeat')!;
        // Scaled by the rounding of the tile's size, so copies land exactly where the mm say.
        pat.setTransform(new DOMMatrix([rect.wMm * k / tw, 0, 0, rect.hMm * k / th, dpr * view.w / 2 - view.cx * k, dpr * view.h / 2 + (view.cy - rect.hMm) * k]));
        bc.setTransform(1, 0, 0, 1, 0, 0);
        bc.fillStyle = pat;
        bc.fillRect(0, 0, canvas.width, canvas.height);
      } else {
        drawStill(bc, canvas.width, canvas.height, place, copies, guideCopies);
      }
      bc.strokeStyle = colors.accent;
      bc.lineWidth = px(WIDTH.hair);
      bc.lineJoin = 'round';
      bc.lineCap = 'butt';
      bc.setLineDash([]);
      place(bc, 0, 0);
      bc.stroke(p.outline); // the base repeat unit only, once
      bc.setTransform(1, 0, 0, 1, 0, 0);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(base, 0, 0);
    c.lineJoin = 'round';
    c.lineCap = 'butt';
    c.setLineDash([]);
    drawHover();
    c.setTransform(1, 0, 0, 1, 0, 0);

    type Place = (t: CanvasRenderingContext2D, i: number, j: number) => void;
    /** Everything a hover does not change but the outline, into `c` (w × h device px) at the given copies. */
    function drawStill(c: CanvasRenderingContext2D, w: number, h: number, place: Place, copies: [number, number][], guideCopies: [number, number][]): void {
      const each = (fn: () => void): void => { for (const [i, j] of copies) { place(c, i, j); fn(); } };
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.fillStyle = colors.bg;
      c.fillRect(0, 0, w, h);
      c.lineJoin = 'round';
      c.lineCap = 'butt';
      c.setLineDash([]);

      const pickedFaces = new Set(state.selection?.faces ?? []);
      each(() => {
        c.fillStyle = colors.fill;
        const picked = (f: Paths['faces'][number]): boolean => f.cls === state.selectedClass || pickedFaces.has(f.id);
        for (const f of p.faces) {
          if (picked(f)) continue;
          c.fillStyle = faceFill?.[f.id] ?? colors.fill;
          c.fill(f.path, 'evenodd');
        }
        if (state.selectedClass !== undefined || pickedFaces.size > 0) {
          c.fillStyle = colors.tint;
          for (const f of p.faces) if (picked(f)) c.fill(f.path, 'evenodd');
        }
      });
      c.strokeStyle = colors.fg;
      c.lineWidth = px(WIDTH.ink);
      each(() => c.stroke(p.joint));
      c.lineWidth = px(WIDTH.inlay);
      each(() => c.stroke(p.inlay));
      if (p.hasGroove) {
        // Double line: a wide ink stroke with its core cut out of a transparent layer, so whatever fill
        // lies under the groove shows through.
        const l = layerCtx(w, h);
        l.setTransform(1, 0, 0, 1, 0, 0);
        l.clearRect(0, 0, layer!.width, layer!.height);
        l.lineJoin = 'round';
        l.lineCap = 'butt';
        l.globalCompositeOperation = 'source-over';
        l.strokeStyle = colors.fg;
        l.lineWidth = px(WIDTH.grooveOuter);
        for (const [i, j] of copies) { place(l, i, j); l.stroke(p.groove); }
        l.globalCompositeOperation = 'destination-out';
        l.lineWidth = px(WIDTH.grooveInner);
        for (const [i, j] of copies) { place(l, i, j); l.stroke(p.groove); }
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.drawImage(layer!, 0, 0);
      }

      c.strokeStyle = colors.guide;
      c.lineWidth = px(WIDTH.ink);
      c.setLineDash(DASH_GUIDE.map(px));
      if (showGuides) for (const [i, j] of guideCopies) { place(c, i, j); c.stroke(p.guides); }
      c.setLineDash([]);
      // A sliver is hatched whole in the accent (a solid tint would read as selected). Hatch lines
      // are in device px, under a clip in mm.
      const hatch = (x0: number, y0: number, x1: number, y1: number): void => {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.strokeStyle = colors.accent;
        c.lineWidth = dpr;
        c.beginPath();
        const step = HATCH_PX * dpr, h = y1 - y0, start = x0 - h - ((x0 - h) % step);
        for (let x = start; x < x1; x += step) { c.moveTo(x, y1); c.lineTo(x + h, y0); }
        c.stroke();
      };
      if (p.sliver) for (const [i, j] of copies) {
        place(c, i, j);
        c.save();
        c.clip(p.sliver, 'evenodd');
        hatch(0, 0, w, h);
        c.restore();
      }
      if (state.selection && state.selection.edges.length > 0 && !isViewOnly()) {
        const sp = new Path2D();
        for (const id of state.selection.edges) for (const cv of p.edgeCurves[id] ?? []) addCurve(sp, cv);
        c.strokeStyle = colors.accent;
        c.lineWidth = px(WIDTH.edge);
        each(() => c.stroke(sp));
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }

    function drawHover(): void {
      /** One path holding `src` in every visible period copy, for one stroke call. */
      const tiled = (src: Path2D): Path2D => {
        const t = new Path2D();
        for (const [i, j] of copies) t.addPath(src, new DOMMatrix([1, 0, 0, 1, i * A[0] + j * B[0], i * A[1] + j * B[1]]));
        return t;
      };
      if (state.hoverFace !== undefined) {
        const f = p.faces.find(q => q.id === state.hoverFace);
        if (f) { c.strokeStyle = colors.accent; c.lineWidth = px(WIDTH.hover); place(c, 0, 0); c.stroke(tiled(f.path)); }
      }
      if (state.edgeHover && !isViewOnly()) {
        const eh = state.edgeHover;
        const hp = new Path2D();
        for (const cv of eh.curves) addCurve(hp, cv);
        c.strokeStyle = colors.accent;
        c.lineWidth = px(WIDTH.edge);
        place(c, 0, 0);
        c.stroke(tiled(hp));
        if (eh.mark !== false) {
          // The ×: two short lines in CSS px, constant size at every zoom.
          c.setTransform(dpr, 0, 0, dpr, 0, 0);
          c.lineWidth = WIDTH.cross;
          c.beginPath();
          for (const [i, j] of copies) {
            const [x, y] = toPx(view, [eh.mid[0] + i * A[0] + j * B[0], eh.mid[1] + i * A[1] + j * B[1]]);
            c.moveTo(x - X_HALF_PX, y - X_HALF_PX); c.lineTo(x + X_HALF_PX, y + X_HALF_PX);
            c.moveTo(x - X_HALF_PX, y + X_HALF_PX); c.lineTo(x + X_HALF_PX, y - X_HALF_PX);
          }
          c.stroke();
        }
      }
      if (preview.length && !isViewOnly()) {
        const pp = new Path2D();
        for (const cv of preview) addCurve(pp, cv);
        place(c, 0, 0);
        c.strokeStyle = colors.accent;
        c.lineWidth = px(WIDTH.hair);
        c.stroke(pp);
      }
      if (state.snaps && snapSource && !isViewOnly()) {
        // Markers in CSS px, constant size at every zoom: hairline ink squares, the nearest filled with the accent.
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        c.lineWidth = 1;
        c.strokeStyle = colors.fg;
        c.fillStyle = colors.accent;
        const h = SNAP_MARKER_PX / 2;
        c.beginPath(); // one stroke for every marker: zoomed out there are thousands
        state.snaps.pts.forEach((q, n) => {
          const [x, y] = toPx(view, q);
          if (n === state.snaps!.nearest) c.fillRect(x - h, y - h, 2 * h, 2 * h);
          c.rect(Math.round(x - h) + 0.5, Math.round(y - h) + 0.5, 2 * h, 2 * h);
        });
        c.stroke();
      }
    }
  }

  function schedule(): void {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; draw(); });
  }

  function clearSnaps(): void {
    hover = null;
    handlers.hover?.(null, null);
    if (hoverRaf) { cancelAnimationFrame(hoverRaf); hoverRaf = 0; }
    if (state.snaps) { state = { ...state, snaps: undefined }; schedule(); }
  }
  /** The snaps around a pointer position and the nearest one, if within reach. */
  function snapsAt(x: number, y: number): { cursor: Vec2; snaps: Snap[]; nearest: Snap | null } | null {
    if (!snapSource || isViewOnly()) return null;
    const cursor = toMm(view, x, y);
    const snaps = snapSource.near(cursor, SNAP_RADIUS_PX / view.pxPerMm);
    const n = nearestSnap(snaps, cursor, snapSource.tolMm());
    const ok = n !== null && Math.hypot(n.p[0] - cursor[0], n.p[1] - cursor[1]) * view.pxPerMm <= SNAP_NEAREST_PX;
    return { cursor, snaps, nearest: ok ? n : null };
  }
  function updateSnaps(): void {
    hoverRaf = 0;
    if (!hover) return;
    const at = snapsAt(hover.x, hover.y);
    if (!at) return;
    state = { ...state, snaps: { pts: at.snaps.map(q => q.p), nearest: at.nearest ? at.snaps.indexOf(at.nearest) : -1 } };
    handlers.hover?.(at.cursor, at.nearest);
    draw();
  }

  // Pan: middle or right drag; a primary or touch drag too while view-only.
  let pan: { id: number; x: number; y: number; x0: number; y0: number; button: number } | null = null;
  let press: { id: number; x: number; y: number } | null = null; // primary press that may become a click
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  let scrub: { id: number; x: number; y: number } | null = null; // primary drag a handler took (erase scrub)
  let space = false;
  let showGuides = true;
  const setCursor = (): void => { canvas.style.cursor = pan ? 'grabbing' : space ? 'grab' : ''; };
  canvas.addEventListener('pointerdown', e => {
    canvas.focus({ preventScroll: true });
    if (e.button === 0 && space && !pan && !scrub) { // Space-drag pan beats every primary-button tool
      e.preventDefault();
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, button: 0 };
      clearSnaps();
      canvas.setPointerCapture(e.pointerId);
      setCursor();
      return;
    }
    if (e.button === 0 && !isViewOnly() && handlers.down) {
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (handlers.down(toMm(view, x, y), e.shiftKey, e.altKey)) {
        e.preventDefault();
        scrub = { id: e.pointerId, x, y };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
    if (e.button === 0 && !isViewOnly()) { press = { id: e.pointerId, x: e.clientX, y: e.clientY }; return; }
    if (!(e.button === 1 || e.button === 2 || (e.button === 0 && isViewOnly()))) return;
    e.preventDefault();
    pan = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, button: e.button };
    clearSnaps();
    canvas.setPointerCapture(e.pointerId);
    setCursor();
  });
  canvas.addEventListener('pointermove', e => {
    if (scrub) {
      if (space) return;
      if (scrub.id !== e.pointerId) return;
      const r = canvas.getBoundingClientRect();
      for (const ev of e.getCoalescedEvents?.() ?? [e]) {
        // Every point along the way, so a fast drag still crosses each thin edge.
        const x = ev.clientX - r.left, y = ev.clientY - r.top;
        const n = Math.max(1, Math.ceil(Math.hypot(x - scrub.x, y - scrub.y) / SCRUB_STEP_PX));
        const x0 = scrub.x, y0 = scrub.y;
        for (let k = 1; k <= n; k++) handlers.drag?.(toMm(view, x0 + (x - x0) * k / n, y0 + (y - y0) * k / n));
        scrub.x = x; scrub.y = y;
      }
      return;
    }
    if (!pan) {
      if (snapSource && !isViewOnly()) {
        const r = canvas.getBoundingClientRect();
        hover = { x: e.clientX - r.left, y: e.clientY - r.top };
        if (!hoverRaf) hoverRaf = requestAnimationFrame(updateSnaps);
      }
      return;
    }
    if (pan.id !== e.pointerId) return;
    view = { ...view, cx: view.cx - (e.clientX - pan.x) / view.pxPerMm, cy: view.cy + (e.clientY - pan.y) / view.pxPerMm };
    pan.x = e.clientX; pan.y = e.clientY;
    schedule();
  });
  const endPan = (e: PointerEvent): void => {
    if (scrub && scrub.id === e.pointerId) { scrub = null; handlers.up?.(); return; }
    if (press && press.id === e.pointerId) {
      const p = press;
      press = null;
      if (e.type === 'pointerup' && e.button === 0 && !space && Math.hypot(e.clientX - p.x, e.clientY - p.y) < CLICK_SLOP_PX) {
        const r = canvas.getBoundingClientRect();
        const at = snapsAt(e.clientX - r.left, e.clientY - r.top);
        if (at?.nearest) handlers.click?.(at.nearest);
      }
    }
    if (pan && pan.id === e.pointerId) {
      const p = pan;
      pan = null;
      setCursor();
      if (e.type === 'pointerup' && p.button === 2 && !isViewOnly() && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < CLICK_SLOP_PX) handlers.cancel?.();
    }
  };
  canvas.addEventListener('pointerup', endPan);
  canvas.addEventListener('pointercancel', endPan);
  canvas.addEventListener('pointerleave', clearSnaps);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    clearSnaps();
    view = zoomAt(view, e.clientX - r.left, e.clientY - r.top, Math.exp(-dy * 0.0015), paths ? minScale(paths.period) : undefined);
    schedule();
  }, { passive: false });

  const ro = new ResizeObserver(entries => {
    const r = entries[0].contentRect;
    resize(r.width, r.height); // keeps centre and scale
  });
  ro.observe(canvas);
  const r0 = canvas.getBoundingClientRect();
  if (r0.width > 0 && r0.height > 0) resize(r0.width, r0.height);

  return {
    setArrangement(a) {
      if (!paths || paths.arr !== a) { paths = buildPaths(a, sceneOf(a)); state = { ...state, edgeHover: null, selection: null }; } // it pointed into the old one
      if (!fitted) doFit();
      // A bigger repeat than the view was zoomed out for: zoom in about the centre until it reads again.
      const min = minScale(paths.period);
      if (fitted && view.pxPerMm < min) view = zoomAt(view, view.w / 2, view.h / 2, min / view.pxPerMm, min);
      draw();
      if (hover && !hoverRaf) hoverRaf = requestAnimationFrame(updateSnaps); // what is under the pointer changed
    },
    setDrawState(s) { state = { ...s, snaps: s.snaps ?? state.snaps, edgeHover: s.edgeHover ?? state.edgeHover }; schedule(); },
    setFaceFill(fill) { faceFill = fill; schedule(); },
    setSnapSource(f) { snapSource = f; clearSnaps(); },
    setHandlers(h) { handlers = h; },
    setPreview(curves) { preview = curves; schedule(); },
    setEdgeHover(h) {
      if (!h && !state.edgeHover) return;
      state = { ...state, edgeHover: h };
      schedule();
    },
    invalidate() { baseKey = null; tileKey = null; schedule(); },
    setShowGuides(on) { if (showGuides === on) return; showGuides = on; baseKey = null; tileKey = null; schedule(); },
    fit() { doFit(); schedule(); },
    centreOn(p) { view = { ...view, cx: p[0], cy: p[1] }; schedule(); },
    setSpace(held) {
      if (space === held) return;
      space = held;
      if (held) { // a gesture already under way must not commit or erase
        press = null;
        if (scrub) { canvas.releasePointerCapture(scrub.id); scrub = null; handlers.up?.(); }
      }
      if (!held && pan && pan.button === 0 && !isViewOnly()) pan = null; // releasing Space ends the pan
      setCursor();
    },
    canvas,
    spaceHeld: () => space,
    view: () => view,
    redrawMs() { baseKey = null; tileKey = null; const t = performance.now(); draw(); return performance.now() - t; },
    dispose() { ro.disconnect(); if (raf) cancelAnimationFrame(raf); if (hoverRaf) cancelAnimationFrame(hoverRaf); },
  };
}
