// Pure key matching: a plain key-event shape in, a command out. No DOM types; platform is passed in.

import type { Tool } from './tools/draw';
import { CHANNELS, type Channel } from './channels';

export interface KeyLike { key: string; code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; repeat: boolean; isComposing: boolean }
export type Command =
  | { kind: 'tool'; tool: Tool } | { kind: 'guide' } | { kind: 'fit' } | { kind: 'cancel' }
  | { kind: 'erase'; whole: boolean } | { kind: 'undo' } | { kind: 'redo' } | { kind: 'symmetry' }
  | { kind: 'channel'; ch: Channel } | { kind: 'hideGuides' };

const TOOLS: Record<string, Tool> = { s: 'segment', l: 'line', c: 'circle', a: 'arc', e: 'erase', v: 'select', p: 'paint' };

/** The printed letter (lower case), or from `code` when the layout's key is not a Latin letter. */
function letterOf(e: KeyLike): string {
  if (/^[a-zA-Z]$/.test(e.key)) return e.key.toLowerCase();
  if (!/^\p{L}$/u.test(e.key)) return ''; // symbols never borrow `code`
  const m = /^Key([A-Z])$/.exec(e.code);
  return m ? m[1].toLowerCase() : '';
}

/** The printed digit 1 to 9, or from `code` on layouts whose digit row prints something else; 0 for none. */
export function digitOf(e: KeyLike): number {
  const d = /^[1-9]$/.test(e.key) ? e.key : (/^Digit([1-9])$/.exec(e.code)?.[1] ?? '');
  return d ? Number(d) : 0;
}

/** The channel on digit 1 to 6: the printed digit, or from `code` on layouts whose digit row prints something else. */
function channelOf(e: KeyLike): Channel | null {
  const d = /^[1-6]$/.test(e.key) ? e.key : (/^Digit([1-6])$/.exec(e.code)?.[1] ?? '');
  return CHANNELS.find(c => c.key === d)?.ch ?? null;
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
  const ch = channelOf(e);
  if (ch) return { kind: 'channel', ch };
  if (l === 'g') return { kind: 'guide' };
  if (l === 'h') return { kind: 'hideGuides' };
  if (l === 'f') return { kind: 'fit' };
  if (l === 'm') return { kind: 'symmetry' };
  const tool = TOOLS[l];
  return tool ? { kind: 'tool', tool } : null;
}
