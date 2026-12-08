import { afterEach, describe, expect, test } from 'vitest';
import { Color, NeutralToneMapping } from 'three';
import { createBaker, type BakedMaps } from '../../src/bake/baker';
import { DEFAULT_SURFACE, type Surface } from '../../src/editor/surface';
import type { Channel } from '../../src/editor/channels';
import type { Vec2 } from '../../src/kernel';
import { createFloor, type Floor } from '../../src/ui/floor3d';
import { at, builtOf, GREY_CUBE, MAP_NAMES, meanAbsDiff, withMaps } from './fixtures';

const T = 60_000;
const surf = (patch: Partial<Surface> = {}): Surface => ({ ...DEFAULT_SURFACE, extent: [1, 1], ...patch });

const open: { floor: Floor; host: HTMLElement }[] = [];
afterEach(() => {
  for (const { floor, host } of open.splice(0)) { floor.dispose(); host.remove(); }
});

function make(): Floor {
  const host = document.createElement('div');
  host.style.cssText = 'width: 320px; height: 240px';
  document.body.append(host);
  const floor = createFloor(host);
  if ('error' in floor) throw new Error(floor.error);
  open.push({ floor, host });
  return floor;
}

function bake(floor: Floor, patch: Partial<Surface> = {}, sizePx: [number, number] = [1024, 1024]): BakedMaps {
  const baker = createBaker(floor.renderer);
  try {
    const maps = baker.bake({ built: builtOf(GREY_CUBE), surface: surf(patch), sizePx });
    if (maps === null) throw new Error('bake returned null');
    return maps;
  } finally { baker.dispose(); }
}

interface Frame { w: number; h: number; px: Uint8Array }
const frame = (floor: Floor): Frame => ({ w: floor.canvas.width, h: floor.canvas.height, px: floor.debug.read() });

/** R, G and B, each the mean over the 3 × 3 pixels around the point (x, y) mm of a top-down view. */
function rgbAt(f: Frame, centre: Vec2, widthMm: number, x: number, y: number): [number, number, number] {
  const mmPx = widthMm / f.w;
  const i = Math.floor((x - centre[0]) / mmPx + f.w / 2), j = Math.floor((y - centre[1]) / mmPx + f.h / 2); // row 0 at the bottom
  const s: [number, number, number] = [0, 0, 0];
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
    const q = ((j + b) * f.w + i + a) * 4;
    for (let c = 0; c < 3; c++) s[c] += f.px[q + c] / 9;
  }
  return s;
}

/** Mean of R, G and B around the point (x, y) mm of a top-down view. */
function lum(f: Frame, centre: Vec2, widthMm: number, x: number, y: number): number {
  const [r, g, b] = rgbAt(f, centre, widthMm, x, y);
  return (r + g + b) / 3;
}

/** The largest channel difference from `rgb` over the frame's left half. */
function leftHalfOff(f: Frame, rgb: [number, number, number]): number {
  let worst = 0;
  for (let j = 0; j < f.h; j++) for (let i = 0; i < f.w / 2; i++) {
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(f.px[(j * f.w + i) * 4 + c] - rgb[c]));
  }
  return worst;
}

/** Over the left half of the rows around `rowFrac` of the height (0 bottom): the mean, over pixels and R, G, B, of the distance from `rgb`. */
function bandOff(f: Frame, rowFrac: number, rgb: [number, number, number]): number {
  const j0 = Math.round(rowFrac * f.h) - 2;
  let s = 0, n = 0;
  for (let j = j0; j < j0 + 5; j++) for (let i = 0; i < f.w / 2; i++) {
    for (let c = 0; c < 3; c++) s += Math.abs(f.px[(j * f.w + i) * 4 + c] - rgb[c]);
    n += 3;
  }
  return s / n;
}

/** Over the left half of row j (0 bottom): the mean, over pixels and R, G, B, of the distance from `rgb`. */
function rowOff(f: Frame, j: number, rgb: [number, number, number]): number {
  let s = 0;
  for (let i = 0; i < f.w / 2; i++) for (let c = 0; c < 3; c++) s += Math.abs(f.px[(j * f.w + i) * 4 + c] - rgb[c]);
  return s / (1.5 * f.w);
}

/** How many bytes differ: a count, so a failing frame comparison doesn't diff a whole frame. */
function differing(a: Uint8Array, b: Uint8Array): number {
  let n = Math.abs(a.length - b.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++;
  return n;
}

/** The pixels on the canvas now, without drawing. */
function drawn(floor: Floor): Uint8Array {
  const gl = floor.renderer.getContext();
  const out = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
  gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return out;
}

function clearRgb(floor: Floor): [number, number, number] {
  const hex = floor.renderer.getClearColor(new Color()).getHex();
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

const event = (el: EventTarget, type: string): Promise<void> => new Promise(res => el.addEventListener(type, () => res(), { once: true }));

describe('3D floor', () => {
  test('a slope lit from +x is brighter on its +x face', () => {
    // A 3 mm grout 2 mm deep and a 4 mm chamfer: the slopes run 3.5–5.5 mm from each joint's centre
    // line, at mm x = 300 and mm y = 300.
    const floor = make();
    floor.setMaps(bake(floor, { bevelMm: 4 }), [-2, 0]);
    floor.debug.envIntensity(0);

    floor.debug.topDown([300, 150], 30);
    floor.debug.light(0, 30);
    let f = frame(floor);
    expect(lum(f, [300, 150], 30, 295.5, 150), 'faces +x').toBeGreaterThan(lum(f, [300, 150], 30, 304.5, 150) + 20);

    floor.debug.topDown([150, 300], 30);
    floor.debug.light(90, 30); // from world −Z, mm +y
    f = frame(floor);
    expect(lum(f, [150, 300], 30, 150, 295.5), 'faces +y').toBeGreaterThan(lum(f, [150, 300], 30, 150, 304.5) + 20);
  }, T);

  test('a slope leans as far along x as along y on a texture that is not square', () => {
    // Two periods along x and one along y: 600 × 300 mm at 1024 × 512 px. Lit the same way across
    // each, the +x and +y slopes match.
    const floor = make();
    floor.setMaps(bake(floor, { bevelMm: 4, extent: [2, 1] }, [1024, 512]), [-2, 0]);
    floor.debug.envIntensity(0);
    floor.debug.topDown([300, 150], 30);
    floor.debug.light(0, 30);
    const x = lum(frame(floor), [300, 150], 30, 295.5, 150);
    floor.debug.topDown([150, 300], 30);
    floor.debug.light(90, 30);
    const y = lum(frame(floor), [150, 300], 30, 150, 295.5);
    expect(Math.abs(x - y), `${x} vs ${y}`).toBeLessThanOrEqual(2);
  }, T);

  test('the maps sample with the most anisotropy the GPU has', () => {
    // Height is nearest-filtered, where anisotropy doesn't apply.
    const floor = make();
    const maps = bake(floor);
    floor.setMaps(maps, [-2, 0]);
    const gl = floor.renderer.getContext();
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    expect(ext).not.toBeNull();
    for (const name of ['albedo', 'surface', 'normal', 'ao'] as const) {
      const tex = (floor.renderer.properties.get(maps.textures[name]) as { __webglTexture: WebGLTexture }).__webglTexture;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      expect(gl.getTexParameter(gl.TEXTURE_2D, ext!.TEXTURE_MAX_ANISOTROPY_EXT), name).toBe(floor.renderer.capabilities.getMaxAnisotropy());
    }
  }, T);

  test('map channels show the map unlit', () => {
    const floor = make();
    floor.setMaps(bake(floor), [-2, 0]);
    floor.debug.topDown([300, 150], 30);
    const shot = (az: number, el: number, env: number): Frame => {
      floor.debug.light(az, el);
      floor.debug.envIntensity(env);
      return frame(floor);
    };

    const litA = shot(0, 30, 1), litB = shot(180, 60, 0);
    expect(litA.px, 'lit depends on the light').not.toEqual(litB.px);

    floor.setChannel('height');
    const a = shot(0, 30, 1), b = shot(180, 60, 0);
    expect(lum(a, [300, 150], 30, 300, 150), 'grout below top').toBeLessThan(lum(a, [300, 150], 30, 288, 150) - 100);
    expect(a.px).toEqual(b.px);
  }, T);

  test('the camera stays near the floor, and resetView brings back the start view', () => {
    // Pinch zoom is a ctrl-wheel at ten times the step: hundreds of them, out and then in.
    const floor = make();
    const clear = clearRgb(floor);
    floor.setMaps(bake(floor), [-2, 0]);
    const start = frame(floor);
    const wheel = (deltaY: number): void => {
      for (let i = 0; i < 200; i++) floor.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, cancelable: true }));
    };
    wheel(100);
    expect(leftHalfOff(frame(floor), clear), 'zoomed out').toBeGreaterThan(10);
    wheel(-100);
    expect(leftHalfOff(frame(floor), clear), 'zoomed in').toBeGreaterThan(10);
    floor.debug.topDown([300, 150], 30); // moves the near plane in too
    floor.resetView();
    expect(differing(frame(floor).px, start.px)).toBe(0);
  }, T);

  test('each map channel shows its own map', () => {
    // Top-down on the joint at x = 300: x = 288 is piece top, 12 mm out (past the AO reach), x = 300
    // the grout floor. On the top: albedo 128 sRGB, normal straight up as stored (0.5, 0.5, 1),
    // roughness 0.6 from G, AO 1 from R.
    const floor = make();
    floor.setMaps(bake(floor), [-2, 0]);
    const c: Vec2 = [300, 150], w = 30;
    floor.debug.topDown(c, w);
    const show = (ch: Channel, x: number): [number, number, number] => { floor.setChannel(ch); return rgbAt(frame(floor), c, w, x, 150); };
    const want: [Channel, [number, number, number]][] = [
      ['albedo', [128, 128, 128]], ['normal', [127.5, 127.5, 255]], ['roughness', [153, 153, 153]], ['ao', [255, 255, 255]],
    ];
    for (const [ch, rgb] of want) {
      const got = show(ch, 288);
      for (let k = 0; k < 3; k++) expect(Math.abs(got[k] - rgb[k]), `${ch} ${'rgb'[k]}: ${got.join(', ')}`).toBeLessThanOrEqual(2);
    }
    const groutAo = show('ao', 300);
    expect(groutAo[0], 'the grout is occluded').toBeLessThan(0.9 * 255);
    expect(groutAo[0], 'not black').toBeGreaterThan(0.2 * 255);
  }, T);

  test('the height view shows the raw map under tone mapping', () => {
    // A [-4, 0] range puts the 2 mm grout floor at mid grey, where tone mapping would move it most.
    const floor = make();
    expect(floor.renderer.toneMapping).toBe(NeutralToneMapping);
    const maps = bake(floor);
    const h = maps.read('height', 0);
    floor.setMaps(maps, [-4, 0]);
    floor.setChannel('height');
    const c: Vec2 = [300, 150], w = 30;
    floor.debug.topDown(c, w);
    const f = frame(floor);
    for (const x of [288, 300]) {
      const want = ((at(h, maps.extentMm, x, 150) + 4) / 4) * 255;
      expect(Math.abs(rgbAt(f, c, w, x, 150)[0] - want), `x = ${x} mm`).toBeLessThanOrEqual(2);
    }
  }, T);

  test("the block's shadow falls away from the key light, from any side", () => {
    // Top-down over the block's foot, mm (1150, 1600). At elevation 27° its shadow runs 1.96 m past
    // the block; 1.2 m from its centre away from the light is in it, 1.2 m towards the light is not.
    const floor = make();
    floor.setMaps(bake(floor), [-2, 0]);
    const c: Vec2 = [1150, 1600], w = 6000;
    floor.debug.topDown(c, w);
    for (const az of [30, 120, 210, 300]) {
      floor.debug.light(az, 27);
      const f = frame(floor);
      const a = (az * Math.PI) / 180, dx = 1200 * Math.cos(a), dy = 1200 * Math.sin(a); // towards the light, in mm
      const shade = lum(f, c, w, c[0] - dx, c[1] - dy), sunny = lum(f, c, w, c[0] + dx, c[1] + dy);
      expect(shade, `azimuth ${az}: ${shade} vs ${sunny}`).toBeLessThan(sunny - 20);
    }
  }, T);

  test('a shift-drag moves the light and draws the new frame', async () => {
    const floor = make();
    floor.setMaps(bake(floor), [-2, 0]);
    await new Promise(res => requestAnimationFrame(res)); // the frame setMaps asked for is done: only the drag can ask for the next
    const before = frame(floor).px;
    const pointer = (type: string, x: number): void => {
      floor.canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, buttons: 1, shiftKey: true, clientX: x, clientY: 100, bubbles: true }));
    };
    pointer('pointerdown', 100);
    pointer('pointermove', 260); // 80° of azimuth
    const next = await new Promise<Uint8Array>(res => requestAnimationFrame(() => res(drawn(floor)))); // after the floor's own frame
    pointer('pointerup', 260);
    expect(differing(next, before), 'the light moved').toBeGreaterThan(0);
    expect(differing(next, frame(floor).px), 'the requested frame was drawn').toBe(0);
  }, T);

  test('the lit floor fades into the background with distance; the map views do not', () => {
    // From the start view, the row at 5% of the height is floor about 2 m off, the one at 85% about 16 m.
    const floor = make();
    const bg = clearRgb(floor);
    floor.setMaps(bake(floor), [-2, 0]);
    const lit = frame(floor);
    const near = bandOff(lit, 0.05, bg), far = bandOff(lit, 0.85, bg);
    expect(far, `${far} vs ${near}`).toBeLessThan(near / 2);
    floor.setChannel('height');
    const top = 255 - bandOff(frame(floor), 0.85, [255, 255, 255]); // far floor mean in the height view: mostly piece top
    expect(top, 'unfogged').toBeGreaterThan(200);
  }, T);

  test('the fog hides the far edge of the floor', () => {
    // From the start view up to the horizon, row by row, the floor fades smoothly into the background
    // with no step where the plane ends, and the rows next to the horizon are the background.
    const floor = make();
    const bg = clearRgb(floor);
    floor.setMaps(bake(floor), [-2, 0]);
    const f = frame(floor);
    let step = 0, at = 0;
    for (let j = Math.round(0.75 * f.h); j < f.h - 1; j++) {
      const d = Math.abs(rowOff(f, j + 1, bg) - rowOff(f, j, bg));
      if (d > step) { step = d; at = j; }
    }
    // The fog gradient alone steps about 2.3 per row; a 40 m plane's edge stepped 9.2.
    expect(step, `largest row-to-row step, at row ${at} of ${f.h}`).toBeLessThanOrEqual(5);
    for (let j = Math.round(0.95 * f.h); j < f.h; j++) expect(rowOff(f, j, bg), `row ${j}`).toBeLessThanOrEqual(1);
  }, T);

  test('setMaps(null) hides the floor', () => {
    const floor = make();
    const clear = clearRgb(floor);
    floor.setMaps(bake(floor), [-2, 0]);
    expect(leftHalfOff(frame(floor), clear), 'floor shows').toBeGreaterThan(10);
    floor.setMaps(null, [-2, 0]);
    expect(leftHalfOff(frame(floor), clear)).toBeLessThanOrEqual(1);
  }, T);

  test('a lost context comes back through onRestored', async () => {
    const floor = make();
    const clear = clearRgb(floor);
    floor.setMaps(bake(floor), [-2, 0]);
    let restored = 0;
    floor.onRestored(() => restored++);

    const ext = floor.renderer.getContext().getExtension('WEBGL_lose_context');
    expect(ext).not.toBeNull();
    const lost = event(floor.canvas, 'webglcontextlost');
    ext!.loseContext();
    await lost;
    await new Promise(res => setTimeout(res, 0)); // restoring is refused until the loss event's dispatch has returned
    const back = event(floor.canvas, 'webglcontextrestored');
    ext!.restoreContext();
    await back;
    expect(restored).toBe(1);
    const gl = floor.renderer.getContext();
    expect(gl.getError(), 'no GL error from the restore').toBe(gl.NO_ERROR);

    expect(leftHalfOff(frame(floor), clear), 'hidden until re-baked').toBeLessThanOrEqual(1);
    floor.setMaps(bake(floor), [-2, 0]);
    expect(leftHalfOff(frame(floor), clear), 're-baked floor shows').toBeGreaterThan(10);
    expect(gl.getError(), 'no GL error drawing it').toBe(gl.NO_ERROR);
  }, T);

  test('a baker made before a lost context bakes the same maps after the restore', async () => {
    // three rebuilds all of its GL state on restore; the baker keeps only JS-side materials and geometry.
    const floor = make();
    const baker = createBaker(floor.renderer);
    try {
      const req = { built: builtOf(GREY_CUBE), surface: surf({ bevelMm: 4 }), sizePx: [64, 64] as [number, number] };
      const readAll = (): ReturnType<BakedMaps['read']>[] => withMaps(baker.bake(req), m => MAP_NAMES.map(n => m.read(n, 1)));
      const before = readAll();

      const ext = floor.renderer.getContext().getExtension('WEBGL_lose_context');
      const lost = event(floor.canvas, 'webglcontextlost');
      ext!.loseContext();
      await lost;
      await new Promise(res => setTimeout(res, 0));
      const back = event(floor.canvas, 'webglcontextrestored');
      ext!.restoreContext();
      await back;

      const after = readAll();
      MAP_NAMES.forEach((n, i) => {
        for (let c = 0; c < 4; c++) expect(meanAbsDiff(after[i], before[i], c), `${n} channel ${c}`).toBe(0);
      });
      expect(before[0].data.some(v => v !== 0), 'height is not flat').toBe(true);
    } finally { baker.dispose(); }
  }, T);
});
