// Export presets as data: which files, which planes pack into which channels, at what bit depth.
// Engine presets join `generic` here; each one has a fixture test (tests/export/presets.test.ts).

import type { PlaneName } from './planes';

export interface FileSpec {
  /** The map's part of the file name: `{name}_{map}_{res}.png`. */
  map: string;
  channels: PlaneName[]; // 1, 3 or 4
  bits: 8 | 16;
  /** Read in the README's map list. */
  note: string;
}

export interface Preset {
  id: string;
  label: string;
  files: FileSpec[];
  /** README lines on how to bring the maps into the engine. */
  howTo: string[];
}

export const GENERIC: Preset = {
  id: 'generic',
  label: 'generic maps',
  files: [
    { map: 'albedo', channels: ['albedo.r', 'albedo.g', 'albedo.b'], bits: 8, note: 'base colour, sRGB' },
    { map: 'normal-gl', channels: ['normal.x', 'normal.y.gl', 'normal.z'], bits: 8, note: 'tangent-space normal, OpenGL (Y+, green up), linear' },
    { map: 'height', channels: ['height'], bits: 16, note: '16-bit height, linear: 0 = lowest point, 65535 = piece top (see HEIGHT)' },
    { map: 'roughness', channels: ['roughness'], bits: 8, note: 'roughness, linear' },
    { map: 'metalness', channels: ['metalness'], bits: 8, note: 'metalness, linear' },
    { map: 'ao', channels: ['ao'], bits: 8, note: 'ambient occlusion, linear' },
  ],
  howTo: [
    'Mark albedo as sRGB (colour) and every other map as linear (non-colour / raw).',
    'The normal map is OpenGL (Y+). For DirectX engines (Unreal), invert its green channel.',
    'Height: displacement strength = the height range in mm (see HEIGHT), at the real size (see SIZE).',
  ],
};

export const PRESETS: Preset[] = [GENERIC];
