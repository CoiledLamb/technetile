/// <reference types="vite/client" />
// Dev-only contact sheet of the preset thumbnails at 48 and 96 px. Not part of the build.

import '../src/ui/style.css';
import { thumbnailSvg } from '../src/editor/thumbnail';
import { GREY_CUBE, type Recipe } from '../src/editor/recipe';
import { buildArrangement } from '../src/kernel';
import { loadLibrary } from '../src/ui/library';

const plain = (lattice: 'triangle' | 'hexagon'): Recipe => ({
  ...GREY_CUBE,
  geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, lattice, cellMm: [300, 300] } },
});

const items: { name: string; recipe: Recipe }[] = [
  { name: 'square', recipe: GREY_CUBE },
  { name: 'triangle', recipe: plain('triangle') },
  { name: 'hexagon', recipe: plain('hexagon') },
  ...loadLibrary().slice(1), // "plain" is the square above
];

const sheet = document.getElementById('sheet')!;
sheet.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:16px;padding:16px;';
for (const { name, recipe } of items) {
  const cell = document.createElement('div');
  cell.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:6px;color:var(--text);';
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;gap:12px;';
  try {
    const arr = buildArrangement(recipe.geometry);
    for (const sizePx of [48, 96]) {
      const box = document.createElement('div');
      box.style.cssText = 'background:var(--ground);border:1px solid var(--rule);line-height:0;';
      box.innerHTML = thumbnailSvg(arr, recipe.geometry.skeleton, { sizePx });
      row.append(box);
    }
  } catch (e) {
    row.textContent = String(e);
    console.error(name, e);
  }
  const label = document.createElement('span');
  label.textContent = name;
  cell.append(row, label);
  sheet.append(cell);
}
