// The editing session: one undo history per slot, and the slot actions (open, save as new, rename,
// reset, remove with undo). Writing recipes to storage is the autosave's job, never this module's.

import { createHistory, type History } from '../editor/history';
import { autoName, plainRecipe, slotName, type BuiltinSlot, type SlotId, type Tab } from '../editor/slots';
import type { Recipe } from '../editor/recipe';
import type { SavedSlot, SlotStore } from './slotStore';

export interface Session {
  openId(): SlotId;
  /** The open slot's history, created on first open. */
  history(): History;
  /** False (and nothing happens) if `id` is already open. */
  open(id: SlotId): boolean;
  /** An own slot from the open recipe, opened. */
  saveAsNew(): SlotId;
  /** The open slot; own slots only. */
  rename(name: string | null): void;
  /** Built-in or plain: commits its default into its history. False for an own slot. */
  reset(): boolean;
  /** Own: deletes it and opens the plain of its tab. Returns the open id. */
  remove(): SlotId;
  /** True if the last action was a remove and nothing was committed since. */
  undoRemove(): boolean;
  /** True while an undo of the last remove is available. */
  canUndoRemove(): boolean;
  /** Any commit clears the undo-remove token. */
  noteCommit(): void;
}

export function createSession(store: SlotStore, builtins: BuiltinSlot[]): Session {
  const builtin = (id: SlotId): BuiltinSlot | undefined => builtins.find(b => b.id === id);
  const histories = new Map<SlotId, History>();
  let current: SlotId = store.index().open;
  let removed: { saved: SavedSlot; history: History | undefined } | null = null;

  const tabOf = (id: SlotId): Tab => builtin(id)?.tab ?? store.index().own.find(o => o.id === id)?.tab ?? 'square';
  /** Stored or default; a slot with neither (broken, or own without a stored key) starts from its default or its tab's plain. */
  const startRecipe = (id: SlotId): Recipe => store.recipe(id) ?? builtin(id)?.recipe ?? plainRecipe(tabOf(id));
  const historyOf = (id: SlotId): History => {
    let h = histories.get(id);
    if (!h) { h = createHistory(startRecipe(id)); histories.set(id, h); }
    return h;
  };
  const isOwn = (id: SlotId): boolean => store.index().own.some(o => o.id === id);

  function switchTo(id: SlotId): void {
    current = id;
    store.setOpen(id);
  }

  return {
    openId: () => current,
    history: () => historyOf(current),
    open(id) {
      if (id === current) return false;
      removed = null;
      switchTo(id);
      return true;
    },
    saveAsNew() {
      removed = null;
      const source = builtin(current) ?? store.index().own.find(o => o.id === current);
      const recipe = historyOf(current).present();
      const taken = [...builtins.map(slotName), ...store.index().own.map(slotName)];
      const base = source ? slotName(source) : 'Mine';
      const id = store.createOwn(recipe, recipe.geometry.skeleton.lattice, autoName(base, taken, 'source'));
      histories.set(id, createHistory(recipe));
      switchTo(id);
      return id;
    },
    rename(name) {
      if (!isOwn(current)) return;
      removed = null;
      store.rename(current, name);
    },
    reset() {
      const b = builtin(current);
      if (!b) return false;
      removed = null;
      historyOf(current).commit(b.recipe);
      return true;
    },
    remove() {
      if (!isOwn(current)) return current;
      const id = current;
      const tab = tabOf(id);
      const history = histories.get(id) ?? historyOf(id);
      histories.delete(id);
      removed = { saved: store.remove(id), history };
      switchTo(`plain-${tab}`);
      return current;
    },
    undoRemove() {
      if (!removed) return false;
      const { saved, history } = removed;
      removed = null;
      store.restore(saved);
      if (history) histories.set(saved.slot.id, history);
      switchTo(saved.slot.id);
      return true;
    },
    canUndoRemove: () => removed !== null,
    noteCommit() { removed = null; },
  };
}
