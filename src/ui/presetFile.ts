// Your presets as one file and back: a backup that outlives the browser's storage, and a way to carry
// presets to another browser. Loading only ever adds own presets: nothing is replaced, a preset whose
// recipe you already have is skipped, and the open preset stays open. No DOM: main.ts does the file I/O.

import { parseRecipe, sameRecipe, type Recipe } from '../editor/recipe';
import { slotName, type BuiltinSlot } from '../editor/slots';
import type { SlotStore } from './slotStore';

export const PRESET_FILE_NAME = 'technetile-presets.json';

/** Every preset of yours that storage can read, in the panel's order, as file text. */
export function presetsFile(store: SlotStore, builtins: BuiltinSlot[]): string {
  const ix = store.index();
  const presets: { name: string; recipe: Recipe }[] = [];
  for (const id of store.yours()) {
    const slot = ix.own.find(o => o.id === id) ?? builtins.find(b => b.id === id);
    const recipe = store.recipe(id);
    if (slot && recipe) presets.push({ name: slotName(slot), recipe });
  }
  return JSON.stringify({ technetile: 'presets', version: 1, presets }, null, 1);
}

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Adds the file's presets as own slots. `skipped` counts presets that could not be read. */
export function loadPresetsFile(store: SlotStore, text: string): { added: number; skipped: number } | { error: string } {
  let j: unknown;
  try { j = JSON.parse(text); } catch { return { error: 'bad file' }; }
  if (!isObj(j) || j.technetile !== 'presets' || j.version !== 1 || !Array.isArray(j.presets)) return { error: 'bad file' };
  let added = 0, skipped = 0;
  for (const p of j.presets as unknown[]) {
    const parsed = isObj(p) ? parseRecipe(p.recipe) : null;
    if (!parsed || 'error' in parsed) { skipped++; continue; }
    const r = parsed.recipe;
    const have = [...store.yours()].some(id => { const s = store.recipe(id); return s !== null && sameRecipe(s, r); });
    if (have) continue;
    const autos = store.index().own.map(o => o.auto);
    let name = isObj(p) && typeof p.name === 'string' ? p.name.trim() : '';
    if (name === '') { let k = 1; while (autos.includes(`Loaded ${k}`)) k++; name = `Loaded ${k}`; }
    store.createOwn(r, r.geometry.skeleton.lattice, name);
    added++;
  }
  return { added, skipped };
}

interface StorageManagerLike { persisted?(): Promise<boolean>; persist?(): Promise<boolean> }

/** Asks the browser, once per page, to keep this site's storage instead of clearing it under pressure;
 *  only once there is work of the user's to keep. Firefox may show its own prompt; a refusal is fine. */
export function askToKeep(): (nav: { storage?: StorageManagerLike }, hasWork: boolean) => void {
  let asked = false;
  return (nav, hasWork) => {
    if (asked || !hasWork) return;
    const sm = nav.storage;
    if (!sm?.persisted || !sm.persist) return;
    asked = true;
    sm.persisted().then(kept => { if (!kept) return sm.persist?.(); }).catch(() => { /* not offered here */ });
  };
}
