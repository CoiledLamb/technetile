// The select popover: a few buttons beside the click. DOM only; it decides nothing, it reports the
// button pressed. Labels are exactly ×N, 1, merge, joint, inlay, groove, guide.

import type { EdgeRole } from '../kernel/index';

export type PopoverModel =
  | { kind: 'face'; count: number; single: boolean; merging: boolean }
  | { kind: 'edge'; role: EdgeRole | null /* the selection's role when they all share one */; roles: boolean; guide: boolean | null /* null: not a user stroke, no toggle */ };

export interface PopoverActions {
  single(): void;
  merge(): void;
  role(r: EdgeRole): void;
  guide(): void;
}

export interface Popover {
  /** Show the model at (x, y) CSS px in the host. Reusing the same kind keeps focus where it is. */
  show(at: [number, number], m: PopoverModel): void;
  hide(): void;
  isOpen(): boolean;
  dispose(): void;
}

const ROLES: EdgeRole[] = ['joint', 'inlay', 'groove'];

/** `host` is the positioned stage; `canvas` gets focus back after every button, so its keys keep working. */
export function createPopover(host: HTMLElement, canvas: HTMLElement, a: PopoverActions): Popover {
  const root = document.createElement('div');
  root.className = 'popover';
  root.hidden = true;
  host.append(root);

  const button = (label: string, on: boolean, act: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', () => { act(); canvas.focus({ preventScroll: true }); });
    return b;
  };

  return {
    show(at, m) {
      const items: HTMLElement[] = [];
      if (m.kind === 'face') {
        const n = document.createElement('span');
        n.textContent = `×${m.count}`;
        items.push(n, button('1', m.single, a.single), button('merge', m.merging, a.merge));
      } else {
        if (m.roles) for (const r of ROLES) items.push(button(r, m.role === r, () => a.role(r)));
        if (m.guide !== null) items.push(button('guide', m.guide, a.guide));
      }
      root.replaceChildren(...items);
      root.hidden = items.length === 0;
      // Anchored at the click, kept inside the host.
      root.style.left = '0px';
      root.style.top = '0px';
      const w = root.offsetWidth, h = root.offsetHeight;
      root.style.left = `${Math.max(0, Math.min(at[0] + 8, host.clientWidth - w))}px`;
      root.style.top = `${Math.max(0, Math.min(at[1] + 8, host.clientHeight - h))}px`;
    },
    hide() { root.hidden = true; root.replaceChildren(); },
    isOpen: () => !root.hidden,
    dispose() { root.remove(); },
  };
}
