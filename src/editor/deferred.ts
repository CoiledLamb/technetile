// UI intents that wait on a later event: a repeat change waiting for a build, fitting the view to a
// starter's build, the `mirror: N skipped` note. Each carries the recipe it was made for (`base`,
// the very history entry), and a change of the present cancels it. Pure ES2022, no DOM.

import type { Built } from './kernelClient';
import { sameRecipe, type Recipe } from './recipe';
import { markRefs } from './paint';
import { DEFAULT_SURFACE } from './surface';
import type { Geometry } from '../kernel/index';

export interface Tied { base: Recipe }

const sameGeometry = (a: Geometry, b: Geometry): boolean => {
  const wrap = (geometry: Geometry): Recipe => ({ version: 1, geometry, snapDensity: 2, surface: DEFAULT_SURFACE });
  return sameRecipe(wrap(a), wrap(b));
};

/** The present is now r (an edit, undo or redo): an intent survives only on its own base. */
export function onPresent<T extends Tied>(t: T | null, r: Recipe): T | null {
  return t && t.base === r ? t : null;
}

/**
 * A build of `g` landed (ok) or failed; r is the present. 'fire': the build of the base landed
 * while the base is still the present. 'wait': a build of some other recipe (one already in flight).
 * 'drop': the base's build failed, the present is not the base, or there is no intent.
 */
export function onBuild(t: Tied | null, r: Recipe, g: Geometry, ok: boolean): 'fire' | 'wait' | 'drop' {
  if (!t || t.base !== r) return 'drop';
  if (!sameGeometry(g, r.geometry)) return 'wait';
  return ok ? 'fire' : 'drop';
}

/** The latest build is the present recipe's: no build of it is coming, and any failure notice is stale. */
export function builtIsPresent(latest: Built | null, r: Recipe): boolean {
  return latest !== null && sameGeometry(latest.geometry, r.geometry) && JSON.stringify(latest.marks ?? []) === JSON.stringify(markRefs(r));
}

/** A starter s was loaded: fit the view 'now' when s is already built (no build will come), else at its build. */
export function fitAfterStarter(s: Recipe, latest: Built | null): 'now' | Tied {
  return builtIsPresent(latest, s) ? 'now' : { base: s };
}
