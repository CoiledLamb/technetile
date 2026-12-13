// The tool bar's, lattice buttons', preset actions', bevel picker's and reroll button's icons: one 16 × 16 family (stroke 1.35, round caps and joins, currentColor), so a
// pressed button's colour reaches its icon. Constant markup only; nothing from a recipe goes in here.

export type IconName = 'segment' | 'line' | 'circle' | 'arc' | 'erase' | 'select' | 'paint' | 'guide' | 'guides-hide' | 'guides-tidy' | 'undo' | 'redo' | 'fit'
  | 'sym-none' | 'sym-mirror' | 'sym-rotate' | 'sym-full' | 'lat-square' | 'lat-triangle' | 'lat-hexagon'
  | 'save-new' | 'rename' | 'delete' | 'yours' | 'backup' | 'load' | 'all' | 'search'
  | 'bev-square' | 'bev-chamfer' | 'bev-round' | 'bev-pillow' | 'bev-cove' | 'bev-ogee' | 'bev-step' | 'dice';

/** A bevel's cross-section (user-drawn, stroke 1.4): the piece shaded, its outline, the joint floor dim. */
const bevel = (outline: string): string => `<path d="${outline} H2 Z" fill="currentColor" fill-opacity="0.18" stroke="none"/>`
  + '<line x1="2" y1="13" x2="13" y2="13" stroke-width="1" opacity="0.45"/>'
  + `<path d="${outline}" stroke-width="1.4"/>`;

const BODY: Record<IconName, string> = {
  segment: '<line x1="3.5" y1="12.5" x2="12.5" y2="3.5"/><circle cx="3.5" cy="12.5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12.5" cy="3.5" r="1.6" fill="currentColor" stroke="none"/>',
  line: '<line x1="1.8" y1="14.2" x2="14.2" y2="1.8"/><circle cx="5.5" cy="10.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="10.5" cy="5.5" r="1.5" fill="currentColor" stroke="none"/>',
  circle: '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.3" fill="currentColor" stroke="none"/>',
  arc: '<path d="M3 12.5 A9.5 9.5 0 0 1 12.5 3"/><circle cx="3" cy="12.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12.5" cy="3" r="1.5" fill="currentColor" stroke="none"/><circle cx="12.5" cy="12.5" r="1.1" fill="currentColor" stroke="none" opacity="0.45"/>',
  erase: '<path d="M6 13.5 L2.5 10 L8.5 4 L13 8.5 L8 13.5 Z"/><line x1="6.2" y1="6.3" x2="10.7" y2="10.8"/><line x1="8" y1="13.5" x2="13.5" y2="13.5"/>',
  // A paint bucket tipped right, a drop falling from its lip.
  paint: '<path d="M2.5 7.5 L7 3 L12 8 L7.5 12.5 Z"/><line x1="4.7" y1="5.3" x2="2.2" y2="2.8"/><path d="M13 10 C14.2 11.6 14.2 12.9 13 12.9 C11.8 12.9 11.8 11.6 13 10 Z" fill="currentColor" stroke="none"/>',
  select: '<path d="M3.5 2.5 L3.5 12.2 L6.4 9.5 L8.6 13.5 L10 12.8 L7.8 8.8 L11.8 8.8 Z"/>',
  'guides-hide': '<line x1="5.5" y1="2" x2="5.5" y2="14" stroke-dasharray="2 2" opacity="0.55"/><line x1="2" y1="10.5" x2="14" y2="10.5" stroke-dasharray="2 2" opacity="0.55"/><line x1="2.5" y1="2.5" x2="13.5" y2="13.5" stroke-width="1.3"/>',
  'guides-tidy': '<line x1="5.5" y1="2" x2="5.5" y2="14" stroke-dasharray="2 2"/><line x1="2" y1="10.5" x2="9" y2="10.5" stroke-dasharray="2 2"/><path d="M10.5 3.5 L14 7 M14 3.5 L10.5 7" stroke-width="1.3"/>',
  guide: '<line x1="5.5" y1="2" x2="5.5" y2="14" stroke-dasharray="2 2"/><line x1="2" y1="10.5" x2="14" y2="10.5" stroke-dasharray="2 2"/><circle cx="5.5" cy="10.5" r="1.6" fill="currentColor" stroke="none"/>',
  undo: '<path d="M5.5 3.5 L2.5 6.5 L5.5 9.5"/><path d="M3 6.5 H9.5 A3.25 3.25 0 0 1 9.5 13 H6"/>',
  redo: '<path d="M10.5 3.5 L13.5 6.5 L10.5 9.5"/><path d="M13 6.5 H6.5 A3.25 3.25 0 0 0 6.5 13 H10"/>',
  fit: '<path d="M2.5 5.5 V2.5 H5.5"/><path d="M10.5 2.5 H13.5 V5.5"/><path d="M13.5 10.5 V13.5 H10.5"/><path d="M5.5 13.5 H2.5 V10.5"/><rect x="6" y="6" width="4" height="4" opacity="0.55"/>',
  // Symmetry modes: the filled dot is the drawn point, hollow ones its copies, dashed lines the axes.
  'sym-none': '<line x1="8" y1="1.3" x2="8" y2="14.7" stroke-width="1.15" stroke-dasharray="1.4 1.6" stroke-linecap="butt" opacity="0.35"/><circle cx="4" cy="8" r="2" fill="currentColor" stroke="none" opacity="0.5"/><circle cx="12" cy="8" r="1.85" stroke-width="1.25" opacity="0.35"/>',
  'sym-mirror': '<line x1="8" y1="1.3" x2="8" y2="14.7" stroke-width="1.2" stroke-dasharray="1.4 1.6" stroke-linecap="butt"/><circle cx="4" cy="8" r="2.05" fill="currentColor" stroke="none"/><circle cx="12" cy="8" r="1.85" stroke-width="1.25"/>',
  'sym-rotate': '<path d="M8 3.2 A4.8 4.8 0 1 1 3.4 6.6" stroke-width="1.05" stroke-dasharray="1.4 1.6" stroke-linecap="butt" opacity="0.72"/><path d="M8 3.2 L6.4 1.9 M8 3.2 L6.4 4.6" stroke-width="1.05" opacity="0.72"/><circle cx="8" cy="3.2" r="1.65" fill="currentColor" stroke="none"/><circle cx="12.8" cy="8" r="1.35" stroke-width="1.15"/><circle cx="8" cy="12.8" r="1.35" stroke-width="1.15"/><circle cx="3.2" cy="8" r="1.35" stroke-width="1.15"/>',
  'sym-full': '<g stroke-width="1.05" stroke-dasharray="1.4 1.6" stroke-linecap="butt" opacity="0.72"><line x1="8" y1="1.3" x2="8" y2="14.7"/><line x1="2.2" y1="4.65" x2="13.8" y2="11.35"/><line x1="2.2" y1="11.35" x2="13.8" y2="4.65"/></g><circle cx="5.28" cy="3.28" r="1.65" fill="currentColor" stroke="none"/><circle cx="10.72" cy="3.28" r="1.35" stroke-width="1.15"/><circle cx="13.45" cy="8" r="1.35" stroke-width="1.15"/><circle cx="10.72" cy="12.72" r="1.35" stroke-width="1.15"/><circle cx="5.28" cy="12.72" r="1.35" stroke-width="1.15"/><circle cx="2.55" cy="8" r="1.35" stroke-width="1.15"/>',
  // Lattices, each its own cell shape; the hexagon is pointy-top, as the kernel lays it out.
  'lat-square': '<rect x="3" y="3" width="10" height="10"/>',
  'lat-triangle': '<path d="M8 2.8 L14 13.2 L2 13.2 Z"/>',
  'lat-hexagon': '<path d="M8 2 L13.2 5 L13.2 11 L8 14 L2.8 11 L2.8 5 Z"/>',
  all: '<rect x="2.5" y="2.5" width="3" height="3"/><rect x="6.5" y="2.5" width="3" height="3"/><rect x="10.5" y="2.5" width="3" height="3"/>'
    + '<rect x="2.5" y="6.5" width="3" height="3"/><rect x="6.5" y="6.5" width="3" height="3"/><rect x="10.5" y="6.5" width="3" height="3"/>'
    + '<rect x="2.5" y="10.5" width="3" height="3"/><rect x="6.5" y="10.5" width="3" height="3"/><rect x="10.5" y="10.5" width="3" height="3"/>',
  search: '<circle cx="7" cy="7" r="4.25"/><line x1="10.2" y1="10.2" x2="13.5" y2="13.5"/>',
  // Preset actions; the yours star fills while its filter is on (style.css).
  'save-new': '<path d="M7.5 13.5 H3 A0.5 0.5 0 0 1 2.5 13 V3 A0.5 0.5 0 0 1 3 2.5 H10 L13.5 6 V7.5"/><path d="M5.5 2.5 V5.5 H9.5 V2.5"/><line x1="11.5" y1="9" x2="11.5" y2="14"/><line x1="9" y1="11.5" x2="14" y2="11.5"/>',
  rename: '<path d="M11.3 2.7 L13.3 4.7 L6.8 11.2 L2.8 13.2 L4.8 9.2 Z"/><line x1="9.8" y1="4.2" x2="11.8" y2="6.2"/>',
  delete: '<line x1="2.5" y1="4.5" x2="13.5" y2="4.5"/><path d="M6 4.5 V3 A0.5 0.5 0 0 1 6.5 2.5 H9.5 A0.5 0.5 0 0 1 10 3 V4.5"/><path d="M4 4.5 L4.7 13 A0.6 0.6 0 0 0 5.3 13.5 H10.7 A0.6 0.6 0 0 0 11.3 13 L12 4.5"/><line x1="6.75" y1="7.2" x2="6.95" y2="11"/><line x1="9.25" y1="7.2" x2="9.05" y2="11"/>',
  backup: '<path d="M8 2.5 V9.5"/><path d="M5 6.5 L8 9.5 L11 6.5"/><path d="M2.5 10 V13 A0.5 0.5 0 0 0 3 13.5 H13 A0.5 0.5 0 0 0 13.5 13 V10"/>',
  load: '<path d="M8 9.5 V2.5"/><path d="M5 5.5 L8 2.5 L11 5.5"/><path d="M2.5 10 V13 A0.5 0.5 0 0 0 3 13.5 H13 A0.5 0.5 0 0 0 13.5 13 V10"/>',
  yours: '<path d="M8 2.6 L9.44 6.22 L13.33 6.47 L10.33 8.96 L11.29 12.73 L8 10.65 L4.71 12.73 L5.67 8.96 L2.67 6.47 L6.56 6.22 Z"/>',
  // Bevel profiles: the piece's top on the left, the drop into the joint on the right.
  'bev-square': bevel('M2 4 H13 V13'),
  'bev-chamfer': bevel('M2 4 H7.5 L13 9.5 V13'),
  'bev-round': bevel('M2 4 H8.2 A4.8 4.8 0 0 1 13 8.8 V13'),
  'bev-pillow': bevel('M2 3 C8 3 11.6 5.6 13 11 V13'),
  'bev-cove': bevel('M2 4 H7.5 A5.5 5.5 0 0 0 13 9.5 V13'),
  'bev-ogee': bevel('M2 4 H5.2 C8.4 4 8.8 5.6 9 7.1 C9.2 8.6 9.8 10.2 13 10.2 V13'),
  'bev-step': bevel('M2 4 H8.5 V8.5 H13 V13'),
  // Reroll: a die showing five.
  dice: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><circle cx="5.3" cy="5.3" r="0.95" fill="currentColor" stroke="none"/><circle cx="10.7" cy="5.3" r="0.95" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="0.95" fill="currentColor" stroke="none"/><circle cx="5.3" cy="10.7" r="0.95" fill="currentColor" stroke="none"/><circle cx="10.7" cy="10.7" r="0.95" fill="currentColor" stroke="none"/>',
};

/** The icon as an element to put in a button (hidden from screen readers: the button carries the name). */
export function icon(name: IconName): HTMLElement {
  const e = document.createElement('span');
  e.className = 'icon';
  e.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${BODY[name]}</svg>`;
  return e;
}
