import { intersect, tangentAt, type Curve } from '../../src/kernel/curves';
import { instantiate, resolveStrokes, type Domain } from '../../src/kernel/instantiate';
import { buildPlanar, type Planar } from '../../src/kernel/planar';
import { classify, type Classified } from '../../src/kernel/classes';
import { varietyHash } from '../../src/kernel/hash';
import { glue, type Torus } from '../../src/kernel/torus';
import type { Geometry, Rat, Skeleton, SnapRef, Stroke, Vec2 } from '../../src/kernel/types';

export const sq = (w: number, h: number): Skeleton => ({ lattice: 'square', cellMm: [w, h], rotationDeg: 0, drop: [0, 1] });
export const tri = (s: number): Skeleton => ({ lattice: 'triangle', cellMm: [s, s], rotationDeg: 0, drop: [0, 1] });
export const hex = (s: number): Skeleton => ({ lattice: 'hexagon', cellMm: [s, s], rotationDeg: 0, drop: [0, 1] });
export const g = (i: number, j: number, u: Rat, v: Rat): SnapRef => ({ k: 'g', i, j, u, v });

/** Every number in x is finite (no NaN, no Infinity): JSON keeps it. */
export const finiteDeep = (x: unknown): boolean => typeof x === 'number' ? Number.isFinite(x) : Array.isArray(x) ? x.every(finiteDeep) : x !== null && typeof x === 'object' ? Object.values(x).every(finiteDeep) : true;
/** finiteDeep, and no −0 either (toEqual tells −0 from 0, JSON does not). */
export const cleanDeep = (x: unknown): boolean => typeof x === 'number' ? Number.isFinite(x) && !Object.is(x, -0) : Array.isArray(x) ? x.every(cleanDeep) : x !== null && typeof x === 'object' ? Object.values(x).every(cleanDeep) : true;

type ArcStroke = Extract<Stroke, { kind: 'arc' }>;

/** Spec §5.7 default geometry: square 300×300, 1×1 repeat, no strokes. */
export const greyCube = (): Geometry => ({ skeleton: sq(300, 300), repeat: [1, 1], strokes: [], erasures: [], roles: [] });
export const withStrokes = (geom: Geometry, strokes: Stroke[]): Geometry => ({ ...geom, strokes: [...geom.strokes, ...strokes] });
export const seg = (id: string, p: SnapRef, q: SnapRef): Stroke => ({ id, kind: 'seg', p, q });
export const line = (id: string, p: SnapRef, q: SnapRef): Stroke => ({ id, kind: 'line', p, q });
export const arc = (id: string, c: SnapRef, r: SnapRef): ArcStroke => ({ id, kind: 'arc', c, r });
export const xs = (a: string, b: string, near: Vec2): SnapRef => ({ k: 'x', a, b, near });
/** Full circle centred at the cell centre (150,150) with radius snap (650,150): r = 500 mm. */
export const bigArc500 = (): ArcStroke => arc('big', g(0, 0, [1, 2], [1, 2]), g(2, 0, [1, 6], [1, 2]));

// ---------------------------------------------------------------------------------------------
// Task 5: planar arrangement helpers

const halvesAt = (P: Planar, v: number) => P.half.filter(h => h.origin === v && !P.edges[h.edge].virtual);

/** Largest number of real (non-virtual) half-edges leaving one vertex. */
export const maxDegree = (P: Planar): number => P.vertices.reduce((m, _, v) => Math.max(m, halvesAt(P, v).length), 0);

/** Carrier key: a line (unit direction up to sign + offset) or a circle (centre + radius), rounded. */
function carrierKey(c: Curve): string {
  const k = (x: number) => Math.round(x * 1e4) / 1e4 + 0;
  if (c.kind === 'arc') return `c ${k(c.c[0])} ${k(c.c[1])} ${k(c.r)}`;
  let dx = c.b[0] - c.a[0], dy = c.b[1] - c.a[1];
  const L = Math.hypot(dx, dy);
  dx /= L; dy /= L;
  if (dx < -1e-9 || (Math.abs(dx) <= 1e-9 && dy < 0)) { dx = -dx; dy = -dy; }
  return `l ${k(dx)} ${k(dy)} ${k(dx * c.a[1] - dy * c.a[0])}`;
}

/**
 * Vertices that are pure tangential contacts: real (has a real edge, not a `loop` vertex), at least
 * two distinct carriers meet, and every incident real half-edge tangent is parallel or
 * anti-parallel to one line.
 */
export function touchVertices(P: Planar): number {
  let n = 0;
  P.vertices.forEach((v, i) => {
    if (v.loop) return;
    const hs = halvesAt(P, i);
    if (hs.length === 0) return;
    const carriers = new Set(hs.map(h => carrierKey(P.edges[h.edge].curve)));
    if (carriers.size < 2) return;
    const tans = hs.map(h => { const c = P.edges[h.edge].curve; return tangentAt(c, h.reversed ? (c.kind === 'seg' ? 1 : c.t1) : (c.kind === 'seg' ? 0 : c.t0), h.reversed); });
    if (tans.every(t => Math.abs(t[0] * tans[0][1] - t[1] * tans[0][0]) < 1e-7)) n++;
  });
  return n;
}

/** Grey cube plus six segments through the cell centre (150,150), endpoints on the joints. */
export const sixLinesThroughCentre = (): Geometry => withStrokes(greyCube(), [
  seg('h', g(0, 0, [0, 1], [1, 2]), g(0, 0, [1, 1], [1, 2])),
  seg('v', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])),
  seg('d', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 1])),
  seg('ad', g(0, 0, [1, 1], [0, 1]), g(0, 0, [0, 1], [1, 1])),
  seg('s1', g(0, 0, [0, 1], [1, 4]), g(0, 0, [1, 1], [3, 4])),
  seg('s2', g(0, 0, [1, 4], [0, 1]), g(0, 0, [3, 4], [1, 1])),
]);

/**
 * Grey cube plus the periodic diagonal y = x and a circle centred (150,75) whose radius snap is the
 * foot of the perpendicular (112.5,112.5): r = 75/√2, tangent to y = x there and nowhere else on
 * the torus (the next diagonal translate is 150/√2 away, the joints are ≥ 22 mm away).
 */
export function circleTangentToDiagonal(): Geometry {
  const geom = withStrokes(greyCube(), [
    line('diag', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 1])),
    arc('c', g(0, 0, [1, 2], [1, 4]), g(0, 0, [3, 8], [3, 8])),
  ]);
  const { resolved } = resolveStrokes(geom);
  const diag = resolved.find(r => r.stroke === 'diag')!.curves[0];
  const circle = resolved.find(r => r.stroke === 'c')!.curves[0];
  const hits = intersect(diag, circle, 1e-6 * 300);
  if (hits.length !== 1 || Math.hypot(hits[0].pt[0] - 112.5, hits[0].pt[1] - 112.5) > 1e-9) throw new Error('circleTangentToDiagonal: expected one tangency at (112.5,112.5)');
  return geom;
}

// ---------------------------------------------------------------------------------------------
// Task 6: torus helpers

/** instantiate → buildPlanar → glue, keeping the intermediate domain and planar arrangement. */
export function full(geom: Geometry): { domain: Domain; P: Planar; t: Torus } {
  const r = instantiate(geom);
  const P = buildPlanar(r.domain, r.pieces);
  return { domain: r.domain, P, t: glue(r.domain, P) };
}
export const T = (geom: Geometry): Torus => full(geom).t;
/** Oblong 600×300 bricks with drop ½. */
export const runningBond = (): Geometry => ({ ...greyCube(), skeleton: { ...sq(600, 300), drop: [1, 2] } });
/** Grey cube plus a full circle of radius r (integer mm) centred in the cell, at (150,150). */
export const circleInTile = (r: number): Geometry => withStrokes(greyCube(), [arc('circle', g(0, 0, [1, 2], [1, 2]), g(0, 0, [150 + r, 300], [1, 2]))]);
/** Oblong 600×300 with segments from top-mid (½,1) to (0,0) and to (1,0). */
export const centreTriangle = (): Geometry => withStrokes({ ...greyCube(), skeleton: sq(600, 300) }, [
  seg('tl', g(0, 0, [1, 2], [1, 1]), g(0, 0, [0, 1], [0, 1])),
  seg('tr', g(0, 0, [1, 2], [1, 1]), g(0, 0, [1, 1], [0, 1])),
]);

// ---------------------------------------------------------------------------------------------
// Task 7: classification helpers

/** classify over the full pipeline. */
export function C(geom: Geometry): Classified {
  const { domain, P, t } = full(geom);
  return classify(geom, domain, P, t);
}
/** Variety hash over the full pipeline. */
export function H(geom: Geometry): string {
  const { domain, P, t } = full(geom);
  return varietyHash(t, classify(geom, domain, P, t));
}
export const square = (size: number): Geometry => ({ ...greyCube(), skeleton: sq(size, size) });
export const oblong = (w: number, h: number): Geometry => ({ ...greyCube(), skeleton: sq(w, h) });
export const hexagon = (s: number): Geometry => ({ ...greyCube(), skeleton: hex(s) });
export const triangleGeom = (s: number): Geometry => ({ ...greyCube(), skeleton: tri(s) });
/** Grey cube with the vertical joint erased: endless horizontal planks. */
export const planks = (): Geometry => ({ ...greyCube(), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] });
/** Grey cube with both joints erased: one face, the whole period. */
export const poured = (): Geometry => ({ ...greyCube(), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }, { stroke: 'sk.h.0.0', near: [0.5, 0] }] });
/** Poured plus one full circle of radius 75 centred in the cell. */
export const circleOnly = (): Geometry => ({ ...circleInTile(75), erasures: poured().erasures });
/** Square 300 with the diamond through the side midpoints and one horizontal midline. */
export const diamondPlusOneMidline = (): Geometry => withStrokes(greyCube(), [
  seg('d1', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 1], [1, 2])),
  seg('d2', g(0, 0, [1, 1], [1, 2]), g(0, 0, [1, 2], [1, 1])),
  seg('d3', g(0, 0, [1, 2], [1, 1]), g(0, 0, [0, 1], [1, 2])),
  seg('d4', g(0, 0, [0, 1], [1, 2]), g(0, 0, [1, 2], [0, 1])),
  seg('mid', g(0, 0, [0, 1], [1, 2]), g(0, 0, [1, 1], [1, 2])),
]);

/**
 * The same drawing in every cell of an n×m repeat: strokes copied per cell (ids suffixed), each
 * erasure applied to every cell's copy before the next erasure (erasures cut at the strokes
 * present, so the order must match the 1×1 recipe).
 */
export function tiled(geom: Geometry, repeat: [number, number]): Geometry {
  const strokes: Stroke[] = [];
  const sk = /^sk\.(\w+)\.(-?\d+)\.(-?\d+)$/;
  const idIn = (s: string, i: number, j: number) => {
    const m = sk.exec(s);
    if (m) return `sk.${m[1]}.${+m[2] + i}.${+m[3] + j}`;
    return geom.strokes.some(k => k.id === s) ? `${s}@${i},${j}` : s;
  };
  const erasures: Geometry['erasures'] = [];
  for (const e of geom.erasures) {
    for (let i = 0; i < repeat[0]; i++) for (let j = 0; j < repeat[1]; j++) erasures.push({ stroke: idIn(e.stroke, i, j), near: [e.near[0] + i, e.near[1] + j] });
  }
  for (let i = 0; i < repeat[0]; i++) {
    for (let j = 0; j < repeat[1]; j++) {
      const id = (s: string) => idIn(s, i, j);
      const sh = (r: SnapRef): SnapRef => (r.k === 'g' ? { ...r, i: r.i + i, j: r.j + j }
        : r.k === 'x' ? { k: 'x', a: id(r.a), b: id(r.b), near: [r.near[0] + i, r.near[1] + j] }
        : r.k === 'f' ? { k: 'f', near: [r.near[0] + i, r.near[1] + j] }
        : { k: 'p', s: id(r.s), f: r.f, near: [r.near[0] + i, r.near[1] + j] });
      for (const s of geom.strokes) {
        if (s.kind === 'arc') strokes.push({ ...s, id: id(s.id), c: sh(s.c), r: sh(s.r), ...(s.from && s.to ? { from: sh(s.from), to: sh(s.to) } : {}) });
        else if ('dir' in s) strokes.push({ ...s, id: id(s.id), p: sh(s.p) });
        else strokes.push({ ...s, id: id(s.id), p: sh(s.p), q: sh(s.q) });
      }
    }
  }
  return { ...geom, repeat, strokes, erasures };
}
