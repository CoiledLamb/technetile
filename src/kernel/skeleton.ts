import { rat, ratMul, ratSub } from './rational';
import type { Rat, Skeleton, SnapRef, Stroke } from './types';

type Fam = { id: string; p: [Rat, Rat]; q: [Rat, Rat] };

function families(s: Skeleton): Fam[] {
  const R = (n: number, d = 1): Rat => rat(n, d);
  const z = R(0), o = R(1);
  if (s.lattice === 'square') {
    const d = rat(s.drop[0], s.drop[1]);
    const nd = ratSub(z, d);
    const out: Fam[] = [
      { id: 'h', p: [z, z], q: [o, z] },
      { id: 'v', p: [z, z], q: [nd, o] },
    ];
    const fx = s.intervals?.x && rat(s.intervals.x[0], s.intervals.x[1]);
    const fy = s.intervals?.y && rat(s.intervals.y[0], s.intervals.y[1]);
    if (fx) out.push({ id: 'vi', p: [fx, z], q: [ratSub(fx, d), o] });
    if (fy) {
      const x0 = ratSub(z, ratMul(d, fy));
      out.push({ id: 'hi', p: [x0, fy], q: [ratSub(o, ratMul(d, fy)), fy] });
    }
    return out;
  }
  if (s.lattice === 'triangle') {
    return [
      { id: 'a', p: [z, z], q: [o, z] },
      { id: 'b', p: [z, z], q: [z, o] },
      { id: 'c', p: [o, z], q: [z, o] },
    ];
  }
  const t = R(1, 3), t2 = R(2, 3), nt = R(-1, 3), nt2 = R(-2, 3);
  return [
    { id: 'e0', p: [t, t], q: [t2, nt] },
    { id: 'e1', p: [t2, nt], q: [t, nt2] },
    { id: 'e2', p: [t, nt2], q: [nt, nt] },
  ];
}

export function skeletonStrokes(s: Skeleton, repeat: [number, number]): Stroke[] {
  const fams = families(s);
  const out: Stroke[] = [];
  for (let i = 0; i < repeat[0]; i++) {
    for (let j = 0; j < repeat[1]; j++) {
      for (const f of fams) {
        const snap = ([u, v]: [Rat, Rat]): SnapRef => ({ k: 'g', i, j, u, v });
        out.push({ id: `sk.${f.id}.${i}.${j}`, kind: 'seg', p: snap(f.p), q: snap(f.q) });
      }
    }
  }
  return out;
}
