// Export presets as data: which files, which planes pack into which channels, at what bit depth, what
// the files are called, and any extra text file (a Godot material). Each preset has a fixture test
// (tests/export/presets.test.ts). Engine facts are cited where they are pinned.

import type { PlaneName } from './planes';

export interface FileSpec {
  /** The map's part of the file name: `{name}_{map}_{res}.png` unless the preset names files itself. */
  map: string;
  channels: PlaneName[]; // 1, 3 or 4
  bits: 8 | 16;
  /** Read in the README's map list. */
  note: string;
}

export interface NameCtx { base: string; res: number }

export interface Preset {
  id: string;
  label: string;
  files: FileSpec[];
  /** The PNG's file name; default `{base}_{map}_{res}.png`. */
  fileName?(f: FileSpec, c: NameCtx): string;
  /** Extra text files, given the PNGs' names by map. */
  extras?(c: NameCtx & { files: Record<string, string>; folder: string; extentMm: [number, number] }): { name: string; text: string }[];
  /** README lines on how to bring the maps into the engine. */
  howTo: string[];
  /** Takes a res:// folder (Godot). */
  folder?: true;
}

const ALBEDO: FileSpec = { map: 'albedo', channels: ['albedo.r', 'albedo.g', 'albedo.b'], bits: 8, note: 'base colour, sRGB' };
const NORMAL_GL: FileSpec = { map: 'normal-gl', channels: ['normal.x', 'normal.y.gl', 'normal.z'], bits: 8, note: 'tangent-space normal, OpenGL (Y+, green up), linear' };
const HEIGHT: FileSpec = { map: 'height', channels: ['height'], bits: 16, note: '16-bit height, linear: 0 = lowest point, 65535 = piece top (see HEIGHT)' };
const AO: FileSpec = { map: 'ao', channels: ['ao'], bits: 8, note: 'ambient occlusion, linear' };

export const GENERIC: Preset = {
  id: 'generic',
  label: 'generic',
  files: [
    ALBEDO, NORMAL_GL, HEIGHT,
    { map: 'roughness', channels: ['roughness'], bits: 8, note: 'roughness, linear' },
    { map: 'metalness', channels: ['metalness'], bits: 8, note: 'metalness, linear' },
    AO,
  ],
  howTo: [
    'Mark albedo as sRGB (colour) and every other map as linear (non-colour / raw).',
    'The normal map is OpenGL (Y+). For DirectX engines (Unreal), invert its green channel.',
    'Height: displacement strength = the height range in mm (see HEIGHT), at the real size (see SIZE).',
  ],
};

/** Godot 4: ORMMaterial3D reads AO from R, roughness from G, metallic from B (scene/resources/material.cpp,
 *  `AO = orm_tex.r`, `ROUGHNESS = orm_tex.g`, `METALLIC = orm_tex.b`). StandardMaterial3D has no ORM slot.
 *  Its heightmap is white-high unless heightmap_flip_texture is set; normals are OpenGL. */
export const GODOT: Preset = {
  id: 'godot',
  label: 'Godot 4',
  folder: true,
  files: [
    ALBEDO, NORMAL_GL,
    { map: 'orm', channels: ['ao', 'roughness', 'metalness'], bits: 8, note: 'packed: R ambient occlusion, G roughness, B metallic, linear' },
    HEIGHT,
  ],
  extras({ base, files, folder }) {
    const dir = folder.endsWith('/') ? folder : folder + '/';
    const ext = [['albedo', 'Texture2D'], ['normal-gl', 'Texture2D'], ['orm', 'Texture2D'], ['height', 'Texture2D']] as const;
    const lines = [
      `[gd_resource type="ORMMaterial3D" load_steps=${ext.length + 1} format=3]`,
      '',
      ...ext.map(([m, t], i) => `[ext_resource type="${t}" path="${dir}${files[m]}" id="${i + 1}_${m.replace(/[^a-z]/g, '')}"]`),
      '',
      '[resource]',
      `resource_name = "${base}"`,
      'albedo_texture = ExtResource("1_albedo")',
      'orm_texture = ExtResource("3_orm")',
      'normal_enabled = true',
      'normal_texture = ExtResource("2_normalgl")',
      'ao_enabled = true',
      'heightmap_texture = ExtResource("4_height")',
      '',
    ];
    return [{ name: `${base}.tres`, text: lines.join('\n') }];
  },
  howTo: [
    'Copy the PNGs and the .tres into the res:// folder named in the .tres (change the paths in it if you put them elsewhere).',
    'Assign the .tres as the floor mesh\'s material. It is an ORMMaterial3D: AO, roughness and metallic come from the one ORM map.',
    'Set uv1_scale so one texture spans the real size (see SIZE) on your mesh.',
    'Height is wired but off: turn on heightmap_enabled for parallax if you want it.',
  ],
};

/** Unity URP Lit: smoothness from the metallic map's alpha by default ("Metallic Alpha"); metallic in R. */
export const UNITY_URP: Preset = {
  id: 'urp',
  label: 'Unity URP',
  files: [
    ALBEDO, NORMAL_GL,
    { map: 'metallic-smoothness', channels: ['metalness', 'metalness', 'metalness', 'smoothness'], bits: 8, note: 'RGB metallic, A smoothness (1 − roughness), linear' },
    { map: 'occlusion', channels: ['ao'], bits: 8, note: 'ambient occlusion, linear' },
    HEIGHT,
  ],
  howTo: [
    'Albedo: sRGB on. Normal: Texture Type "Normal map" (Unity is OpenGL, Y+, so no flip).',
    'Metallic-smoothness and occlusion: sRGB (Color Texture) off.',
    'Lit material: Workflow Mode Metallic, Metallic Map = metallic-smoothness, Smoothness Source = Metallic Alpha (the default).',
    'Set Tiling so one texture spans the real size (see SIZE) on your mesh.',
  ],
};

/** Unity HDRP Lit mask map: R metallic, G ambient occlusion, B detail mask, A smoothness (HDRP manual,
 *  "Mask Map and Detail Map"). */
export const UNITY_HDRP: Preset = {
  id: 'hdrp',
  label: 'Unity HDRP',
  files: [
    ALBEDO, NORMAL_GL,
    { map: 'maskmap', channels: ['metalness', 'ao', 'one', 'smoothness'], bits: 8, note: 'HDRP mask map: R metallic, G AO, B detail mask (1), A smoothness, linear' },
    HEIGHT,
  ],
  howTo: [
    'Albedo: sRGB on. Normal: Texture Type "Normal map" (OpenGL, Y+, no flip). Mask map: sRGB (Color Texture) off.',
    'Lit material: Base Map = albedo, Mask Map = maskmap, Normal Map = normal-gl.',
    'Height (optional): Height Map with Parametrization "Min/Max", set from the range in HEIGHT (converted to the units HDRP shows).',
    'Set Tiling so one texture spans the real size (see SIZE) on your mesh.',
  ],
};

/** Unreal: DirectX normals (green down), the usual ORM packing, T_ prefixed names. */
export const UNREAL: Preset = {
  id: 'unreal',
  label: 'Unreal',
  files: [
    { ...ALBEDO, map: 'BC' },
    { map: 'N', channels: ['normal.x', 'normal.y.dx', 'normal.z'], bits: 8, note: 'tangent-space normal, DirectX (Y−, green down), linear' },
    { map: 'ORM', channels: ['ao', 'roughness', 'metalness'], bits: 8, note: 'packed: R ambient occlusion, G roughness, B metallic, linear' },
    { ...HEIGHT, map: 'H' },
  ],
  fileName: (f, c) => `T_${pascal(c.base)}_${f.map}.png`,
  howTo: [
    'T_*_BC: sRGB on (the default). T_*_N: imports as a normal map (DirectX, which Unreal expects).',
    'T_*_ORM: sRGB off, Compression Settings "Masks". T_*_H: sRGB off, Compression "Grayscale" or "Alpha".',
    'In the material: ORM R → Ambient Occlusion, G → Roughness, B → Metallic.',
    'Unreal only makes mips for power-of-two textures: pick a square fit when the export offers one.',
  ],
};

export const PRESETS: Preset[] = [GENERIC, GODOT, UNITY_URP, UNITY_HDRP, UNREAL];

/** 'herringbone-45' → 'Herringbone45'. */
export function pascal(slug: string): string {
  return slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('') || 'Technetile';
}

export function pngName(p: Preset, f: FileSpec, c: NameCtx): string {
  return p.fileName ? p.fileName(f, c) : `${c.base}_${f.map}_${c.res}.png`;
}
