// What the status bar says, as pure data: the symmetry label, the sliver warnings, the notice lines.
// Pure ES2022; the DOM side is src/ui/statusbar.ts.

import { isSliver } from '../kernel/index';
import type { Arrangement, Classified } from '../kernel/index';
import type { Built } from './kernelClient';

export type SymMode = 'none' | 'mirror' | 'full'; // per-stroke symmetry draw mode (Task 12)
export interface Warning { face: number; cls: number; kind: 'sliver'; angleDeg: number; widthMm: number }

export const NOTICE_MAX = 60;

/** `D4` when a pure reflection exists, else `C4`; the number is the rotation order. */
export function symmetryLabel(c: Classified): string {
  return `${c.reflection === 'mirror' ? 'D' : 'C'}${c.rotationOrder}`;
}

/** One per sliver face class, ordered by class: the class's narrowest sliver face stands for it. */
export function warnings(arr: Arrangement): Warning[] {
  const worst = new Map<number, Warning>();
  for (const f of arr.torus.faces) {
    if (!isSliver(f)) continue;
    const cls = arr.classified.faceClass[f.id] ?? 0;
    const w: Warning = { face: f.id, cls, kind: 'sliver', angleDeg: f.minAngleDeg, widthMm: f.minWidthMm };
    const old = worst.get(cls);
    if (!old || w.widthMm < old.widthMm) worst.set(cls, w);
  }
  return [...worst.values()].sort((a, b) => a.cls - b.cls);
}

/** The warning after the one for `cls` (wrapping); the first when `cls` is none or not listed. */
export function nextWarning(ws: Warning[], cls: number | undefined): Warning | null {
  if (ws.length === 0) return null;
  const at = ws.findIndex(w => w.cls === cls);
  return ws[(at + 1) % ws.length];
}

const clip = (s: string): string => (s.length <= NOTICE_MAX ? s : `${s.slice(0, NOTICE_MAX - 1)}…`);

/** Failure first (`code: message`), then the build's own notices, then the editor's; each ≤ 60 characters. */
export function noticeList(built: Built | null, failure: { code: string; message: string } | null, editorNotes: string[]): string[] {
  const out: string[] = [];
  if (failure) out.push(failure.message ? `${failure.code}: ${failure.message}` : failure.code);
  if (built) out.push(...built.arrangement.notices);
  out.push(...editorNotes);
  return out.map(clip);
}
