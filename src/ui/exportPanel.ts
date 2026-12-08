// The export button in the 3D stage's head and its panel: preset, resolution, the size it gives, and
// a download. It decides nothing about maps: `run` bakes and zips (main.ts), this only asks and says
// what happened. The exporter's code (and fflate) loads on the first download.

import type { Preset } from '../export/presets';
import { aspectError, DEFAULT_RESOLUTION, exportSize, pxPerMetre, RESOLUTIONS, type Resolution } from '../export/size';

export interface ExportInfo {
  extentMm: [number, number]; name: string;
  /** A whole-repeat square within 1%, or null (already square, or none). */
  square: { extentMm: [number, number]; stretch: number } | null;
}
export interface ExportOptions { square: boolean; folder: string }

export interface ExportPanelDeps {
  head: HTMLElement;  // the 3D stage's head: the button goes at its end
  pane: HTMLElement;  // the 3D pane: the panel opens over its top right
  presets: Preset[];
  /** The floor that would be exported, or null when there is none (no rectangular period, no 3D). */
  info(): ExportInfo | null;
  /** Bakes at `res` and returns the zip. Rejects with a short reason. */
  run(preset: Preset, res: Resolution, o: ExportOptions): Promise<{ fileName: string; zip: Uint8Array }>;
  focusBack(): void;
}

export interface ExportPanel { refresh(): void; close(): void }

function mk<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** The file-name slug the exporter will use (export/bundle's `slug`, kept here so the panel loads no exporter code). */
function slugLike(name: string): string {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '') || 'technetile';
}

export function createExportPanel(d: ExportPanelDeps): ExportPanel {
  const open = mk('button', 'export-open', 'export');
  open.type = 'button';
  open.title = 'export maps as a zip';
  open.setAttribute('aria-expanded', 'false');
  d.head.append(open);

  const panel = mk('div', 'export-panel');
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'export');
  d.pane.append(panel);

  let preset = d.presets[0];
  let res: Resolution = DEFAULT_RESOLUTION;
  let busy = false;
  let square = false;

  const presetRow = mk('div', 'ex-row');
  const presetBtns = d.presets.map(p => {
    const b = mk('button', '', p.label);
    b.type = 'button';
    b.addEventListener('click', () => { preset = p; render(); });
    presetRow.append(b);
    return { p, b };
  });
  const resRow = mk('div', 'ex-row');
  const resBtns = RESOLUTIONS.map(r => {
    const b = mk('button', '', String(r));
    b.type = 'button';
    if (r === 4096) b.title = 'may be slow, or too big for a small GPU';
    b.addEventListener('click', () => { res = r; render(); });
    resRow.append(b);
    return { r, b };
  });
  const folderRow = mk('label', 'ex-folder');
  const folder = mk('input', '');
  folder.type = 'text';
  folder.spellcheck = false;
  folder.placeholder = 'res://textures/…/';
  folder.setAttribute('aria-label', 'Godot folder for the .tres paths');
  folder.title = 'the res:// folder the .tres points at';
  folderRow.append(mk('span', '', 'res folder'), folder);
  const squareBtn = mk('button', 'ex-square');
  squareBtn.type = 'button';
  squareBtn.addEventListener('click', () => { square = !square; render(); });
  const sizeLine = mk('div', 'ex-size');
  const go = mk('button', 'ex-go', 'download zip');
  go.type = 'button';
  const status = mk('div', 'ex-status');
  status.setAttribute('role', 'status');
  const cc0 = mk('div', 'ex-note', 'textures are CC0: free for any use, no credit needed');
  panel.append(mk('div', 'ex-head', 'EXPORT'), presetRow, folderRow, resRow, squareBtn, sizeLine, go, status, cc0);

  function render(): void {
    for (const { p, b } of presetBtns) b.setAttribute('aria-pressed', String(p === preset));
    for (const { r, b } of resBtns) b.setAttribute('aria-pressed', String(r === res));
    folderRow.hidden = !preset.folder;
    const info = d.info();
    if (!info) {
      sizeLine.textContent = 'nothing to export: the pattern has no rectangular repeat';
      squareBtn.hidden = true;
      go.disabled = true;
      return;
    }
    if (!folder.value) folder.placeholder = `res://textures/${slugLike(info.name)}/`;
    squareBtn.hidden = info.square === null;
    if (!info.square) square = false;
    squareBtn.setAttribute('aria-pressed', String(square));
    if (info.square) squareBtn.textContent = `fit to square · stretch ${(info.square.stretch * 100).toFixed(2)}%`;
    const ext = square && info.square ? info.square.extentMm : info.extentMm;
    const size = square ? [res, res] as [number, number] : exportSize(ext, res);
    const err = aspectError(ext, size);
    sizeLine.textContent = `${size[0]} × ${size[1]} px · ${pxPerMetre(ext, size)} px/m`
      + (err >= 0.0005 ? ` · aspect off ${(err * 100).toFixed(2)}%` : '');
    go.disabled = busy;
  }

  function close(): void {
    panel.hidden = true;
    open.setAttribute('aria-expanded', 'false');
  }

  open.addEventListener('click', () => {
    const show = panel.hidden;
    panel.hidden = !show;
    open.setAttribute('aria-expanded', String(show));
    if (show) { status.textContent = ''; render(); } else d.focusBack();
  });

  go.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    status.textContent = 'exporting…';
    render();
    // Let the status paint before the bake holds the main thread.
    requestAnimationFrame(() => setTimeout(() => {
      const t0 = performance.now();
      d.run(preset, res, { square, folder: folder.value.trim() }).then(({ fileName, zip }) => {
        const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
        const a = mk('a', '');
        a.href = url;
        a.download = fileName;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        status.textContent = `${fileName} · ${zip.length < 1e6 ? `${Math.max(1, Math.round(zip.length / 1e3))} KB` : `${(zip.length / 1e6).toFixed(1)} MB`} · ${((performance.now() - t0) / 1000).toFixed(1)} s`;
      }, (e: unknown) => {
        status.textContent = e instanceof Error ? e.message : String(e);
      }).finally(() => { busy = false; render(); });
    }, 0));
  });

  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { close(); d.focusBack(); } });

  return { refresh() { if (!panel.hidden) render(); }, close };
}
