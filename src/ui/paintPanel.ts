// The sidebar's paint section (roadmap 4b): the recipe's paint slots, one row each: its number (the
// key that picks it; click to pick it and take the paint tool), its colour, plain or stone, and a
// remove button; drag a row onto another to swap their contents. Colour previews while it moves and
// commits on release.

import { lookOf, type Look } from '../editor/look';
import { addSlot, MAX_SLOTS, removeSlot, setSlot, swapSlots, type SlotMaterial } from '../editor/paint';
import { MARBLE_DEFAULT } from '../editor/material';
import type { Recipe } from '../editor/recipe';

export interface PaintPanelDeps {
  recipe(): Recipe;
  commit(r: Recipe): void;
  preview(l: Look): void;
  focusCanvas(): void;
  activeSlot(): string | null;
  /** A slot was picked here: it becomes the paint tool's, and the paint tool is taken. */
  pickSlot(id: string): void;
}
export interface PaintPanel { sync(r: Recipe): void }

export function createPaintPanel(host: HTMLElement, d: PaintPanelDeps): PaintPanel {
  const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    if (tag === 'button') (e as HTMLButtonElement).type = 'button';
    return e;
  };
  const list = mk('div', 'paint-slots');
  const add = mk('button', 'paint-add', '+ slot');
  add.addEventListener('click', () => {
    const r = d.recipe(), next = addSlot(r);
    if (next === r) return;
    d.commit(next);
    const id = next.paint!.slots[next.paint!.slots.length - 1].id;
    d.pickSlot(id);
  });
  const hint = mk('p', 'paint-hint', 'P paints · click fills every piece like it · shift-click one piece · drag paints each piece · alt-click picks a slot up · drag a number onto another to swap');
  host.replaceChildren(list, add, hint);

  let dragFrom: string | null = null;
  function rowOf(id: string, n: number, colour: string, material: SlotMaterial, active: boolean): HTMLElement {
    const row = mk('div', 'paint-slot');
    const num = mk('button', 'paint-num', String(n));
    num.setAttribute('aria-pressed', String(active));
    num.setAttribute('aria-label', `slot ${n}`);
    num.title = `slot ${n} (key ${n} while painting)`;
    num.draggable = true;
    num.addEventListener('click', () => { d.pickSlot(id); d.focusCanvas(); });
    num.addEventListener('dragstart', e => { dragFrom = id; e.dataTransfer?.setData('text/plain', id); });
    num.addEventListener('dragend', () => { dragFrom = null; });
    row.addEventListener('dragover', e => { if (dragFrom && dragFrom !== id) e.preventDefault(); });
    row.addEventListener('drop', e => {
      e.preventDefault();
      if (dragFrom && dragFrom !== id) d.commit(swapSlots(d.recipe(), dragFrom, id));
      dragFrom = null;
    });
    const sw = mk('input', '');
    sw.type = 'color';
    sw.value = colour;
    sw.setAttribute('aria-label', `slot ${n} colour`);
    sw.addEventListener('input', () => d.preview(lookOf(setSlot(d.recipe(), id, { colour: sw.value }))));
    sw.addEventListener('change', () => d.commit(setSlot(d.recipe(), id, { colour: sw.value })));
    const seg = mk('div', 'seg');
    for (const m of ['plain', 'stone'] as SlotMaterial[]) {
      const b = mk('button', '', m);
      b.setAttribute('aria-pressed', String(m === material));
      b.title = m === 'plain' ? 'a flat colour' : 'the stone (the material section’s, or white marble), tinted by this colour';
      b.addEventListener('click', () => {
        const r = d.recipe();
        if (m === material) { d.focusCanvas(); return; }
        // Turning stone starts at the stone's own base colour (no tint); the swatch tints it from there.
        d.commit(setSlot(r, id, m === 'stone' ? { material: m, colour: r.material?.type === 'terrazzo' ? r.material.binder.colour : (r.material ?? MARBLE_DEFAULT).colours.base } : { material: m }));
        d.focusCanvas();
      });
      seg.append(b);
    }
    const del = mk('button', 'paint-del', '×');
    del.setAttribute('aria-label', `remove slot ${n}`);
    del.title = 'remove (its pieces go back to unpainted)';
    del.addEventListener('click', () => { d.commit(removeSlot(d.recipe(), id)); d.focusCanvas(); });
    row.append(num, sw, seg, del);
    return row;
  }

  function sync(r: Recipe): void {
    const slots = r.paint?.slots ?? [];
    const active = d.activeSlot();
    list.replaceChildren(...slots.map((s, i) => rowOf(s.id, i + 1, s.colour, s.material, s.id === active)));
    add.disabled = slots.length >= MAX_SLOTS;
  }

  return { sync };
}
