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
export const RELOAD_KEY = 'technetile.reload';

/** Which slot this tab had open under which URL hash (sessionStorage: per tab, survives a reload). The hash is
 *  set asynchronously, so a quick reload can find an old one; the pair says which slot that old hash meant. */
function remember(reload: Storage | null, hash: string, id: SlotId): void {
  try { reload?.setItem(RELOAD_KEY, JSON.stringify({ hash, id })); } catch { /* the hash alone still works */ }
}
function recall(reload: Storage | null): { hash: string; id: SlotId } | null {
  try {
    const j: unknown = JSON.parse(reload?.getItem(RELOAD_KEY) ?? 'null');
    const o = j as { hash?: unknown; id?: unknown } | null;
    return o && typeof o.hash === 'string' && typeof o.id === 'string' ? { hash: o.hash, id: o.id } : null;
  } catch { return null; }
}

/** Picks the slot to open: a shared link's slot (a new "Shared k" when none matches), else the last open one. */
export async function loadInitial(store: SlotStore, session: Session, builtins: BuiltinSlot[], reload: Storage | null = null): Promise<{ notices: string[]; linkFailed: boolean }> {
  const notices: string[] = [];
  // A reload of this tab under the hash it last remembered reopens that slot, whatever the hash says now.
  const last = recall(reload);
  if (last && last.hash === location.hash && (store.index().own.some(o => o.id === last.id) || builtins.some(b => b.id === last.id))) {
    session.open(last.id);
    return { notices, linkFailed: false };
  }
  let link: Recipe | null = null;
  let linkFailed = false;
  if (location.hash.length > 1) {
    const r = await decodeRecipe(location.hash);
    if ('recipe' in r) link = r.recipe; else { notices.push(`#r: ${r.error}`); linkFailed = true; }
  }
  const at = resolveStartup(store.index(), link, store.recipe, builtins);
  if ('open' in at) {
    session.open(at.open);
  } else {
    const idx = store.index();
    const auto = autoName('Shared', [...builtins.map(slotName), ...idx.own.map(slotName)], 'link');
    session.open(store.createOwn(at.create.recipe, at.create.recipe.geometry.skeleton.lattice, auto));
  }
  return { notices, linkFailed };
}

export interface Persistence {
  /** The open slot's present recipe changed by an edit, undo or redo. */
  changed(): void;
  /** A different slot is open now: the hash follows at once. */
  opened(): void;
  /** Write any pending autosave now (page going away, or a slot about to change). */
  flush(): void;
}

export function createPersistence(store: SlotStore, session: Session, reload: Storage | null = null): Persistence {
  let pending: { id: SlotId; recipe: Recipe } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let urlSeq = 0;
  /** The hash this tab itself put in the URL (or found at startup). Pasting a link into the address bar changes
   *  location.hash without a reload, so a reload must not take that hash for the one the open slot wrote. */
  let shownHash = location.hash;

  function showInUrl(r: Recipe): void {
    const seq = ++urlSeq;
    const id = session.openId();
    remember(reload, shownHash, id); // until the new hash lands, the old one means this slot
    void encodeRecipe(r).then(h => {
      if (seq !== urlSeq) return;
      window.history.replaceState(null, '', '#' + h);
      shownHash = '#' + h;
      remember(reload, shownHash, id);
    });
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
      remember(reload, shownHash, session.openId());
      if (timer === undefined) return;
      clearTimeout(timer);
      save();
    },
  };
}

/** The page is going away: write what is pending; an unchanged edit copy cleans itself up only when the page
 *  is really unloading (a page kept for Back/Forward, `persisted`, keeps its open slot). */
export function onPageHide(e: { persisted: boolean }, persistence: Persistence, session: Session): void {
  persistence.flush();
  if (!e.persisted) session.discardIfUnchanged();
}
