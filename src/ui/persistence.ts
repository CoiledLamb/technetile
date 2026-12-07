// Startup source order (URL hash → localStorage autosave → grey cube) and saving (autosave and URL
// hash, both debounced 400 ms, both only after the first change of the session). A source that
// fails at startup is reported as a terse line and never overwritten until the user edits.

import { GREY_CUBE, parseRecipe, type Recipe } from '../editor/recipe';
import { decodeRecipe, encodeRecipe } from './hashCodec';

export const STORAGE_KEY = 'technetile.recipe';
export const SAVE_DEBOUNCE_MS = 400;

export interface Loaded { recipe: Recipe; source: 'url' | 'autosave' | 'default'; notices: string[] }

function readAutosave(): { recipe: Recipe } | { error: string } | null {
  let raw: string | null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch { return null; }
  if (raw === null) return null;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { error: 'bad payload' }; }
  return parseRecipe(json);
}

export async function loadInitial(): Promise<Loaded> {
  const notices: string[] = [];
  if (location.hash.length > 1) {
    const r = await decodeRecipe(location.hash);
    if ('recipe' in r) return { recipe: r.recipe, source: 'url', notices };
    notices.push(`#r: ${r.error}`);
  }
  const a = readAutosave();
  if (a) {
    if ('recipe' in a) return { recipe: a.recipe, source: 'autosave', notices };
    notices.push(`autosave: ${a.error}`);
  }
  return { recipe: GREY_CUBE, source: 'default', notices };
}

export interface Persistence {
  /** The present recipe changed by the user's edit, undo or redo. */
  changed(r: Recipe): void;
  /** Write any pending autosave now (page is going away). */
  flush(): void;
}

export function createPersistence(onNotice: (line: string) => void): Persistence {
  let pending: Recipe | null = null;
  let timer: number | undefined;
  let urlSeq = 0;

  function save(): void {
    timer = undefined;
    const r = pending;
    pending = null;
    if (!r) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(r)); } catch { onNotice('autosave: full'); }
    const seq = ++urlSeq;
    void encodeRecipe(r).then(h => { if (seq === urlSeq) window.history.replaceState(null, '', '#' + h); });
  }

  return {
    changed(r) {
      pending = r;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(save, SAVE_DEBOUNCE_MS);
    },
    flush() {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      save();
    },
  };
}
