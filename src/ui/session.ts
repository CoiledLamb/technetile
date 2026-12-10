// The editing session: one undo history per slot, and the slot actions (open, save as new, rename,
// remove with undo, copy on edit). Writing recipes to storage is the autosave's job, never this module's.

import { createHistory, type History } from '../editor/history';
import { autoName, plainRecipe, slotName, type BuiltinSlot, type SlotId, type Tab } from '../editor/slots';
import { sameRecipe, type Recipe } from '../editor/recipe';
import { sameMaterial, type Material } from '../editor/material';
import type { SavedSlot, SlotStore } from './slotStore';

export interface Session {
  openId(): SlotId;
  /** The open slot's history, created on first open. */
  history(): History;
  /** False (and nothing happens) if `id` is already open. `carry`: the material the user was on; a built-in
   *  pattern not yet touched this session takes it (no history entry, no copy), so picking a pattern keeps
   *  the look. An own slot keeps the material it was saved with. */
  open(id: SlotId, carry?: Material | null): boolean;
  /** An own slot from the open recipe, opened. */
  saveAsNew(): SlotId;
  /** The open slot; own slots only. */
  rename(name: string | null): void;
  /** Built-in or plain open: makes an own copy of its present recipe, opens it, carries a running gesture over.
   *  False (nothing happens) for an own slot. */
  forkForEdit(): boolean;
  /** An unchanged copy made by forkForEdit this session is deleted silently (no undo-remove). The open id stays. */
  discardIfUnchanged(): boolean;
  /** True for a copy forkForEdit made this session: discardIfUnchanged may still delete it. */
  mayDiscard(id: SlotId): boolean;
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
  /** Copies made by forkForEdit this session, with the recipe they started from. */
  const copies = new Map<SlotId, Recipe>();

  const tabOf = (id: SlotId): Tab => builtin(id)?.tab ?? store.index().own.find(o => o.id === id)?.tab ?? 'square';
  /** Stored or default; a slot with neither (broken, or own without a stored key) starts from its default or its tab's plain. */
  const startRecipe = (id: SlotId): Recipe => store.recipe(id) ?? builtin(id)?.recipe ?? plainRecipe(tabOf(id));
  const historyOf = (id: SlotId): History => {
    let h = histories.get(id);
    if (!h) { h = createHistory(startRecipe(id)); histories.set(id, h); }
    return h;
  };
  const isOwn = (id: SlotId): boolean => store.index().own.some(o => o.id === id);

  /** Silent cleanup of the open slot if it is an unchanged edit copy. */
  function discard(): boolean {
    const source = copies.get(current);
    if (!source || !isOwn(current) || !sameRecipe(historyOf(current).present(), source)) return false;
    // Another tab may have edited this copy since: only a stored recipe that is still the source's goes.
    // A stored entry this tab cannot read (a newer version) or a name given in any tab also keeps it.
    if (store.broken(current) !== null) return false;
    if (store.index().own.find(o => o.id === current)?.name !== null) return false;
    const stored = store.recipe(current);
    if (stored !== null && !sameRecipe(stored, source)) return false;
    const id = current;
    copies.delete(id);
    histories.delete(id);
    store.remove(id);
    return true;
  }

  function switchTo(id: SlotId): void {
    current = id;
    store.setOpen(id);
  }

  return {
    openId: () => current,
    history: () => historyOf(current),
    open(id, carry) {
      if (id === current) return false;
      removed = null;
      discard();
      if (carry !== undefined && builtin(id)) {
        const h = historyOf(id), r = h.present();
        if (!h.canUndo() && !h.canRedo() && !sameMaterial(r.material ?? null, carry)) {
          const { material: _m, ...rest } = r;
          histories.set(id, createHistory(carry ? { ...rest, material: carry } : rest));
        }
      }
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
      discard();
      switchTo(id);
      return id;
    },
    rename(name) {
      if (!isOwn(current)) return;
      removed = null;
      copies.delete(current); // a named copy is kept, like a save-as-new
      store.rename(current, name);
    },
    forkForEdit() {
      const source = builtin(current);
      if (!source) return false;
      removed = null;
      const old = historyOf(current);
      const recipe = old.present();
      const taken = [...builtins.map(slotName), ...store.index().own.map(slotName)];
      const id = store.createOwn(recipe, source.tab, autoName(slotName(source), taken, 'source'));
      const h = createHistory(recipe);
      if (old.gesturing()) { old.end(); h.begin(); }
      histories.set(id, h);
      copies.set(id, recipe);
      switchTo(id);
      return true;
    },
    mayDiscard: id => copies.has(id),
    discardIfUnchanged() { return discard(); },
    remove() {
      if (!isOwn(current)) return current;
      const id = current;
      copies.delete(id); // an explicit delete keeps the usual undo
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
      discard();
      store.restore(saved);
      if (history) histories.set(saved.slot.id, history);
      switchTo(saved.slot.id);
      return true;
    },
    canUndoRemove: () => removed !== null,
    noteCommit() { removed = null; },
  };
}
