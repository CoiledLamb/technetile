// Undo/redo over whole recipes (immutable values). A gesture (begin … end) collapses into one step.

import { sameRecipe, type Recipe } from './recipe';

export interface History {
  present(): Recipe; canUndo(): boolean; canRedo(): boolean;
  commit(next: Recipe): boolean; // false (and nothing changes) when sameRecipe(next, present)
  begin(): void; end(): void;
  gesturing(): boolean; // true between begin() and end()
  undo(): Recipe | null; redo(): Recipe | null;
}

export const HISTORY_LIMIT = 200;

export function createHistory(initial: Recipe, limit = HISTORY_LIMIT): History {
  let cur = initial;
  const undos: Recipe[] = [];
  let redos: Recipe[] = [];
  let gestureStart: Recipe | null = null;

  const push = (r: Recipe): void => { undos.push(r); if (undos.length > limit) undos.shift(); };
  const close = (): void => {
    if (!gestureStart) return;
    const start = gestureStart;
    gestureStart = null;
    if (!sameRecipe(start, cur)) push(start);
  };

  return {
    present: () => cur,
    canUndo: () => undos.length > 0 || (gestureStart !== null && !sameRecipe(gestureStart, cur)),
    canRedo: () => redos.length > 0,
    commit(next) {
      if (sameRecipe(next, cur)) return false;
      if (!gestureStart) push(cur);
      redos = [];
      cur = next;
      return true;
    },
    begin() { close(); gestureStart = cur; },
    end: close,
    gesturing: () => gestureStart !== null,
    undo() {
      close();
      const prev = undos.pop();
      if (!prev) return null;
      redos.push(cur);
      cur = prev;
      return cur;
    },
    redo() {
      close();
      const next = redos.pop();
      if (!next) return null;
      push(cur);
      cur = next;
      return cur;
    },
  };
}
