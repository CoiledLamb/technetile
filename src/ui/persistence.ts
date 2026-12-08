// Startup (which slot opens) and saving. The open slot's recipe is autosaved 400 ms after a change
// (a commit, undo or redo in it) and the URL hash follows the open slot. Nothing is written for a slot
// the user has not changed: opening one, even a broken one, never writes it.

import type { BuiltinSlot } from '../editor/slots';
import { autoName, resolveStartup, slotName, type SlotId } from '../editor/slots';
import type { Recipe } from '../editor/recipe';
import { decodeRecipe, encodeRecipe } from './hashCodec';
import type { Session } from './session';
import type { SlotStore } from './slotStore';

export const SAVE_DEBOUNCE_MS = 400;

/** Picks the slot to open: a shared link's slot (a new "Shared k" when none matches), else the last open one. */
export async function loadInitial(store: SlotStore, session: Session, builtins: BuiltinSlot[]): Promise<{ notices: string[] }> {
  const notices: string[] = [];
  let link: Recipe | null = null;
  if (location.hash.length > 1) {
    const r = await decodeRecipe(location.hash);
    if ('recipe' in r) link = r.recipe; else notices.push(`#r: ${r.error}`);
  }
  const at = resolveStartup(store.index(), link, store.recipe, builtins);
  if ('open' in at) {
    session.open(at.open);
  } else {
    const idx = store.index();
    const auto = autoName('Shared', [...builtins.map(slotName), ...idx.own.map(slotName)], 'link');
    session.open(store.createOwn(at.create.recipe, at.create.recipe.geometry.skeleton.lattice, auto));
  }
  return { notices };
}

export interface Persistence {
  /** The open slot's present recipe changed by an edit, undo or redo. */
  changed(): void;
  /** A different slot is open now: the hash follows at once. */
  opened(): void;
  /** Write any pending autosave now (page going away, or a slot about to change). */
  flush(): void;
}

export function createPersistence(store: SlotStore, session: Session, _onNotice: (line: string) => void): Persistence {
  let pending: { id: SlotId; recipe: Recipe } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let urlSeq = 0;

  function showInUrl(r: Recipe): void {
    const seq = ++urlSeq;
    void encodeRecipe(r).then(h => { if (seq === urlSeq) window.history.replaceState(null, '', '#' + h); });
  }

  function save(): void {
    timer = undefined;
    const p = pending;
    pending = null;
    if (!p) return;
    store.write(p.id, p.recipe); // the store reports a full storage once
    if (p.id === session.openId()) showInUrl(p.recipe);
  }

  return {
    changed() {
      pending = { id: session.openId(), recipe: session.history().present() };
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(save, SAVE_DEBOUNCE_MS);
    },
    opened() { showInUrl(session.history().present()); },
    flush() {
      if (timer === undefined) return;
      clearTimeout(timer);
      save();
    },
  };
}
