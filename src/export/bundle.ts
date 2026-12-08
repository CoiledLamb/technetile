// One floor → one zip: the preset's maps, the recipe as a technetile presets file (loadable with
// "load presets"), a height sidecar and a README declaring CC0. Pure apart from reading the maps.

import { zipSync, strToU8, type Zippable } from 'fflate';
import type { Recipe } from '../editor/recipe';
import { encodePng } from './png';
import { interleave, planesOf, type HeightRange, type MapReader } from './planes';
import { pngName, type Preset } from './presets';

export interface ExportInput {
  maps: MapReader & { extentMm: [number, number] };
  recipe: Recipe;
  /** The slot's name, as shown; slugified for file names. */
  name: string;
  preset: Preset;
  /** A link that opens this recipe, or null. */
  shareUrl: string | null;
  toolVersion: string;
  /** Godot's res:// folder for the .tres paths; default `res://textures/{name}/`. */
  folder?: string;
  /** Set when the export was fitted to a square: how far the pixels stretch the real aspect (0.004 = 0.4%). */
  stretch?: number;
}

export interface ExportResult { fileName: string; zip: Uint8Array; files: string[]; height: HeightRange }

export const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';

/** Lower case a–z, 0–9 and single hyphens; 'technetile' when nothing is left. */
export function slug(name: string): string {
  const s = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
  return s || 'technetile';
}

const fmt = (mm: number): string => (Math.round(mm * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '') || '0';

export function exportZip(input: ExportInput): ExportResult {
  const { maps, recipe, preset } = input;
  const [w, h] = maps.size;
  const res = Math.max(w, h);
  const base = slug(input.name);
  const planes = planesOf(maps);
  const files: Zippable = {};
  const pngs: string[] = [];

  const byMap: Record<string, string> = {};
  for (const f of preset.files) {
    const data = interleave(planes, f.channels);
    const file = pngName(preset, f, { base, res });
    byMap[f.map] = file;
    // PNG is already deflated, so the zip stores it.
    files[file] = [encodePng({ w, h, channels: f.channels.length as 1 | 3 | 4, bits: f.bits, data }), { level: 0 }];
    pngs.push(file);
  }

  const height = planes.heightRange();
  const heightFile = `${base}_height_${res}.json`;
  files[heightFile] = strToU8(JSON.stringify({
    minMm: height.minMm, maxMm: height.maxMm, rangeMm: height.maxMm - height.minMm,
    note: '0 in the height PNG is minMm, 65535 is maxMm; the piece top is 0 mm',
  }, null, 1) + '\n');

  const recipeFile = `${base}.technetile.json`;
  files[recipeFile] = strToU8(JSON.stringify({ technetile: 'presets', version: 1, presets: [{ name: input.name, recipe }] }, null, 1) + '\n');

  const extras = preset.extras?.({ base, res, files: byMap, folder: input.folder ?? `res://textures/${base}/`, extentMm: maps.extentMm }) ?? [];
  for (const x of extras) files[x.name] = strToU8(x.text);

  const [ex, ey] = maps.extentMm;
  const readme = [
    `${input.name}: a floor texture made with technetile ${input.toolVersion} (${preset.label} export)`,
    '',
    'LICENCE',
    'These images are dedicated to the public domain under CC0 1.0 Universal:',
    CC0_URL,
    'Use them for anything, commercial or not, with no credit needed.',
    '(technetile itself is MIT-licensed code; this licence covers only the exported textures.)',
    '',
    'SIZE',
    `${w} × ${h} px covering ${fmt(ex)} × ${fmt(ey)} mm (${Math.round(res / (Math.max(ex, ey) / 1000))} px/m).`,
    'The texture tiles seamlessly on both axes. Scale it so one texture spans that many millimetres.',
    ...(input.stretch !== undefined ? [`Fitted to a square: the pixels stretch the real aspect by ${(input.stretch * 100).toFixed(2)}%.`] : []),
    '',
    'HEIGHT',
    `Lowest point ${fmt(height.minMm)} mm, highest ${fmt(height.maxMm)} mm (range ${fmt(height.maxMm - height.minMm)} mm).`,
    `Also in ${heightFile}.`,
    '',
    'FILES',
    ...preset.files.map((f, i) => `${pngs[i]}  ${f.note}`),
    ...extras.map(x => `${x.name}  ${x.name.endsWith('.tres') ? 'Godot ORMMaterial3D using the maps above' : ''}`),
    `${recipeFile}  the recipe; open technetile and use "load presets" to edit it`,
    '',
    'USING THEM',
    ...preset.howTo,
    ...(input.shareUrl ? ['', 'OPEN IN TECHNETILE', input.shareUrl] : []),
    '',
  ].join('\n');
  files['README.txt'] = strToU8(readme);

  return {
    fileName: preset.id === 'generic' ? `${base}_${res}.zip` : `${base}_${preset.id}_${res}.zip`, // two engines' zips never collide
    zip: zipSync(files, { level: 6, mtime: new Date('2026-01-01T00:00:00Z') }),
    files: Object.keys(files),
    height,
  };
}
