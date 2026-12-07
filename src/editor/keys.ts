// Pure key matching: a plain key-event shape in, a command out. No DOM types; platform is passed in.

import type { Tool } from './tools/draw';

export interface KeyLike { key: string; code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; repeat: boolean; isComposing: boolean }
export type Command =
  | { kind: 'tool'; tool: Tool } | { kind: 'guide' } | { kind: 'fit' } | { kind: 'cancel' }
  | { kind: 'erase'; whole: boolean } | { kind: 'undo' } | { kind: 'redo' } | { kind: 'symmetry' };

const TOOLS: Record<string, Tool> = { s: 'segment', l: 'line', c: 'circle', a: 'arc', e: 'erase', v: 'select' };

/** The printed letter (lower case), or from `code` when the layout's key is not a Latin letter. */
function letterOf(e: KeyLike): string {
  if (/^[a-zA-Z]$/.test(e.key)) return e.key.toLowerCase();
  if (!/^\p{L}$/u.test(e.key)) return ''; // symbols never borrow `code`
  const m = /^Key([A-Z])$/.exec(e.code);
  return m ? m[1].toLowerCase() : '';
}

/** Whether a command is a single-character shortcut: those fire only while the canvas has focus. */
export const needsFocus = (c: Command): boolean => c.kind !== 'undo' && c.kind !== 'redo' && c.kind !== 'cancel';

/** While Space is held (pan), tools, the symmetry mode and erasing are off; undo, redo and cancel stay. */
export const blockedBySpace = (c: Command): boolean => c.kind === 'erase' || c.kind === 'tool' || c.kind === 'symmetry';

export function commandOf(e: KeyLike, isMac: boolean): Command | null {
  if (e.isComposing || e.altKey) return null;
  if (e.key === 'Escape') return { kind: 'cancel' };
  const l = letterOf(e);
  if (e.ctrlKey || (e.metaKey && isMac)) {
    if (l === 'z') return { kind: e.shiftKey ? 'redo' : 'undo' };
    if (l === 'y' && e.ctrlKey && !e.shiftKey) return { kind: 'redo' };
    return null;
  }
  if (e.metaKey) return null;
  if (l === 'x' || e.key === 'Delete' || e.key === 'Backspace') return { kind: 'erase', whole: e.shiftKey };
  if (e.repeat || e.shiftKey) return null;
  if (l === 'g') return { kind: 'guide' };
  if (l === 'f') return { kind: 'fit' };
  if (l === 'm') return { kind: 'symmetry' };
  const tool = TOOLS[l];
  return tool ? { kind: 'tool', tool } : null;
}
