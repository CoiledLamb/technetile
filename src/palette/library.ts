// SPIKE (palette UX, 2026-12-10): a throwaway starter library to click through the flow. Hand-authored
// by eye, ground first; not the curated set. Grouping follows the warm/cool/neutral/contrast/vivid board.

export type PaletteGroup = 'neutral' | 'warm' | 'cool' | 'contrast' | 'vivid';
export interface StarterPalette { id: string; name: string; group: PaletteGroup; swatches: string[] }

export const GROUPS: readonly PaletteGroup[] = ['neutral', 'warm', 'cool', 'contrast', 'vivid'];

export const STARTERS: readonly StarterPalette[] = [
  { id: 'chalk-graphite', name: 'Chalk & Graphite', group: 'neutral', swatches: ['#e6e4de', '#8f8f8a', '#3e3f42'] },
  { id: 'bone-greige', name: 'Bone & Greige', group: 'neutral', swatches: ['#e9e1d3', '#bdb2a0', '#8a7f70', '#4d463e'] },
  { id: 'fog-soot', name: 'Fog & Soot', group: 'neutral', swatches: ['#d5d9db', '#a3a9ad', '#2f3236'] },
  { id: 'kiln-sand', name: 'Kiln & Sand', group: 'warm', swatches: ['#e7d6bb', '#c98a5a', '#9c4f33', '#5b3222'] },
  { id: 'ochre-umber', name: 'Ochre & Umber', group: 'warm', swatches: ['#ead9b4', '#c89a45', '#6d4a2c'] },
  { id: 'terracotta-rose', name: 'Terracotta & Rose', group: 'warm', swatches: ['#ecdcd0', '#d49b8b', '#b2573e', '#8a7e74'] },
  { id: 'celadon-pine', name: 'Celadon & Pine', group: 'cool', swatches: ['#e4e8de', '#a9c2ad', '#5f8a73', '#2f4a3e'] },
  { id: 'mist-petrol', name: 'Mist & Petrol', group: 'cool', swatches: ['#dde4e6', '#8fb0b6', '#2e5e66'] },
  { id: 'milk-cobalt', name: 'Milk & Cobalt', group: 'cool', swatches: ['#eceae3', '#9db4cf', '#284f8f'] },
  { id: 'ivory-ink', name: 'Ivory & Ink', group: 'contrast', swatches: ['#ede8dc', '#2b2f3a'] },
  { id: 'bone-cinnabar', name: 'Bone & Cinnabar', group: 'contrast', swatches: ['#ebe3d4', '#b8432f', '#33302d'] },
  { id: 'chalk-forest', name: 'Chalk & Forest', group: 'contrast', swatches: ['#e8e6de', '#2f5a45', '#c9b98e'] },
  { id: 'saffron-verdigris', name: 'Saffron & Verdigris', group: 'vivid', swatches: ['#efe3c6', '#e0a530', '#3f9c8c', '#1f4a5a'] },
  { id: 'coral-spruce', name: 'Coral & Spruce', group: 'vivid', swatches: ['#f1e6da', '#e27a5f', '#1f4d4a', '#e8c46a'] },
  { id: 'lagoon-saffron', name: 'Lagoon & Saffron', group: 'vivid', swatches: ['#e6eee9', '#2f8e9e', '#e3a93a', '#5a7a3a'] },
  { id: 'emerald-crimson', name: 'Ivory, Emerald & Crimson', group: 'vivid', swatches: ['#eee8da', '#1f7a5a', '#b12f3a', '#2b4a7a'] },
];
