// The 3D floor: the baked maps on a 200 m plane under a soft room environment and one key light, with
// a 1 m block for scale that casts a soft shadow. Neutral tone mapping and a horizon fog in the lit
// view; the map channels show raw data, neither tone mapped nor fogged. mm x runs along world +X and
// mm y along world −Z; world (0, 0, 0) is mm (0, 0). Renders on demand, never in a loop.

import {
  BoxGeometry,
  Color,
  DirectionalLight,
  FogExp2,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { BakedMaps, MapName } from '../bake/baker';
import type { Channel } from '../editor/channels';
import { srgbToLinear } from '../editor/srgb';
import { PLACEHOLDER } from '../editor/surface';
import type { Vec2 } from '../kernel/index';

export interface Floor {
  renderer: WebGLRenderer; canvas: HTMLCanvasElement;
  setMaps(m: BakedMaps | null, heightRange: [number, number]): void; // null hides the floor; the old maps are disposed
  setChannel(c: Channel): void;
  onRestored(fn: () => void): void;   // the context came back: the caller re-bakes
  resetView(): void;                  // the camera back to where it starts
  resize(): void; dispose(): void;
  debug: { topDown(centreMm: Vec2, widthMm: number): void; light(azDeg: number, elDeg: number): void; envIntensity(v: number): void; read(): Uint8Array };
}

// Wide enough that its edges stay ≥ 55 m from any camera the bounds below allow (target within 15 m of
// the origin, the camera within 30 m of it), where the fog has hidden the floor completely.
const PLANE_M = 200;
const BACKGROUND = 0x393936; // mid grey: the clear colour, and the fog the floor fades into
const FOG_DENSITY = 0.063; // per m, exp2
const ENV_INTENSITY = 0.55;
const KEY = { intensity: 2.6, azDeg: 30, elDeg: 27, distM: 10 }; // the key light sits distM from its target
const SHADOW = { mapPx: 2048, halfM: 4, near: 0.1, far: 30, bias: -0.0004 }; // ortho frustum ±halfM around the block
const BLOCK_AT = [1.15, 0.5, -1.6] as const; // in frame from the start view
const FOV = 50, NEAR = 0.05, FAR = 200;
const DEG_PER_PX = 0.5; // shift-drag: light azimuth per px of dx, elevation per px of dy
const EL_MIN = 2, EL_MAX = 90;
// The start view, and how far orbiting may take the camera from it: never under the floor, never out
// of the far plane's reach, the target within 15 m of mm (0, 0).
const START_POS = [0, 1.7, 2.6] as const, START_TARGET = [0, 0, -1.2] as const;
const DIST_MIN = 0.3, DIST_MAX = 30, TARGET_MAX = 15;
const POLAR_MAX = Math.PI / 2 - 0.05;

/** What each unlit channel samples, and how its shader reads it. */
const UNLIT: Record<Exclude<Channel, 'lit'>, { map: MapName; mode: number }> = {
  albedo: { map: 'albedo', mode: 0 },
  normal: { map: 'normal', mode: 1 },
  height: { map: 'height', mode: 2 },
  roughness: { map: 'surface', mode: 3 },
  ao: { map: 'ao', mode: 4 },
};

const UNLIT_VERT = /* glsl */ `
uniform vec2 uRepeat, uOffset;
varying vec2 vUv;
void main() {
  vUv = uv * uRepeat + uOffset;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Modes: 0 albedo (stored linear, encoded for display), 1 normal as stored, 2 height from uRange to
// 0–1, 3 roughness (G), 4 AO (R).
const UNLIT_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uMap;
uniform int uMode;
uniform vec2 uRange;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(uMap, vUv);
  vec3 c = t.rgb;
  if (uMode == 2) { float s = uRange.y - uRange.x; c = vec3(s > 0.0 ? clamp((t.r - uRange.x) / s, 0.0, 1.0) : 1.0); }
  else if (uMode == 3) c = vec3(t.g);
  else if (uMode == 4) c = vec3(t.r);
  gl_FragColor = uMode == 0 ? linearToOutputTexel(vec4(c, 1.0)) : vec4(c, 1.0);
}`;

export function createFloor(host: HTMLElement): Floor | { error: 'no-float' } {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false });
  if (context === null) return { error: 'no-float' };
  const gl = context;
  if (gl.getExtension('EXT_color_buffer_float') === null) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { error: 'no-float' };
  }
  canvas.style.cssText = 'display: block; width: 100%; height: 100%';

  const renderer = new WebGLRenderer({ canvas, context: gl });
  renderer.setClearColor(BACKGROUND);
  renderer.toneMapping = NeutralToneMapping; // exposure stays 1
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap; // three r187's soft PCF (PCFSoftShadowMap is gone and falls back to it)

  const scene = new Scene();
  scene.environmentIntensity = ENV_INTENSITY;
  scene.fog = new FogExp2(BACKGROUND, FOG_DENSITY);
  const room = new RoomEnvironment();
  let env: WebGLRenderTarget | null = null;
  /** At start and on a restore, when there is no environment (a loss releases it). */
  function buildEnvironment(): void {
    const pmrem = new PMREMGenerator(renderer);
    env = pmrem.fromScene(room, 0.04);
    pmrem.dispose();
    scene.environment = env.texture;
  }
  buildEnvironment();

  const pieceGrey = srgbToLinear(PLACEHOLDER.piece.srgb / 255);
  const block = new Mesh(
    new BoxGeometry(1, 1, 1),
    new MeshStandardMaterial({ color: new Color(pieceGrey, pieceGrey, pieceGrey), roughness: PLACEHOLDER.piece.roughness, metalness: PLACEHOLDER.piece.metal }),
  );
  block.position.set(...BLOCK_AT);
  block.castShadow = true;
  scene.add(block);

  // The key light aims at the block's foot from any azimuth and elevation, so its shadow camera (which
  // sits at the light, looking at the target) keeps the block and its shadow framed.
  const sun = new DirectionalLight(0xffffff, KEY.intensity);
  sun.target.position.set(block.position.x, 0, block.position.z);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW.mapPx, SHADOW.mapPx);
  Object.assign(sun.shadow.camera, { left: -SHADOW.halfM, right: SHADOW.halfM, top: SHADOW.halfM, bottom: -SHADOW.halfM, near: SHADOW.near, far: SHADOW.far });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = SHADOW.bias;
  scene.add(sun, sun.target);
  let az = KEY.azDeg, el = KEY.elDeg;
  function placeLight(): void {
    const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
    const dir = [Math.cos(e) * Math.cos(a), Math.sin(e), -Math.cos(e) * Math.sin(a)]; // az 0 from +X, 90 from −Z
    sun.position.copy(sun.target.position);
    sun.position.x += dir[0] * KEY.distM; sun.position.y += dir[1] * KEY.distM; sun.position.z += dir[2] * KEY.distM;
  }
  placeLight();

  // Roughness and metal multiply their maps, so both are 1 to pass the maps through.
  const lit = new MeshStandardMaterial({ roughness: 1, metalness: 1 });
  const unlit = new ShaderMaterial({
    vertexShader: UNLIT_VERT, fragmentShader: UNLIT_FRAG,
    toneMapped: false, fog: false, // raw map data
    uniforms: {
      uMap: { value: null }, uMode: { value: 0 }, uRange: { value: new Vector2() },
      uRepeat: { value: new Vector2(1, 1) }, uOffset: { value: new Vector2() },
    },
  });
  const plane = new Mesh<PlaneGeometry, MeshStandardMaterial | ShaderMaterial>(new PlaneGeometry(PLANE_M, PLANE_M).rotateX(-Math.PI / 2), lit); // uv u → +X, v → −Z
  plane.visible = false;
  plane.receiveShadow = true;
  scene.add(plane);

  const camera = new PerspectiveCamera(FOV, 1, NEAR, FAR);
  camera.position.set(...START_POS);

  // Registered before OrbitControls' own pointerdown so a shift-drag turns orbiting off first.
  let drag: { id: number; x: number; y: number } | null = null;
  const onDown = (e: PointerEvent): void => {
    if (!e.shiftKey || e.button !== 0 || drag !== null) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    controls.enabled = false;
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent): void => {
    if (drag === null || e.pointerId !== drag.id) return;
    az += (e.clientX - drag.x) * DEG_PER_PX;
    el = Math.min(EL_MAX, Math.max(EL_MIN, el - (e.clientY - drag.y) * DEG_PER_PX));
    drag.x = e.clientX; drag.y = e.clientY;
    placeLight();
    request();
  };
  const onUp = (e: PointerEvent): void => {
    if (drag === null || e.pointerId !== drag.id) return;
    drag = null;
    controls.enabled = true;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  const controls = new OrbitControls(camera, canvas);
  controls.minDistance = DIST_MIN;
  controls.maxDistance = DIST_MAX;
  controls.maxPolarAngle = POLAR_MAX;
  controls.screenSpacePanning = false; // pans along the floor
  controls.maxTargetRadius = TARGET_MAX; // around controls.cursor, the origin
  controls.target.set(...START_TARGET);
  controls.update();
  controls.addEventListener('change', () => request());

  let maps: BakedMaps | null = null;
  let range: [number, number] = [0, 0];
  let channel: Channel = 'lit';
  let lost = false;
  let frame = 0;
  const restoredFns: (() => void)[] = [];

  function draw(): void {
    if (lost) return;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }
  function request(): void {
    if (frame === 0) frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }

  function bind(): void {
    const t = maps?.textures ?? null;
    if ((lit.map === null) !== (t === null)) lit.needsUpdate = true; // maps on or off: another program
    lit.map = t?.albedo ?? null;
    lit.normalMap = t?.normal ?? null;
    lit.roughnessMap = lit.metalnessMap = t?.surface ?? null;
    lit.aoMap = t?.ao ?? null;
    const u = unlit.uniforms;
    if (maps !== null) {
      // three's derived tangent frame scales mm x and mm y by the texture extent; the normal map is in
      // mm, so undo that when the extent isn't square.
      const [ex, ey] = maps.extentMm, e = Math.min(ex, ey);
      lit.normalScale.set(ex / e, ey / e);
      (u.uRepeat.value as Vector2).copy(maps.textures.albedo.repeat);
      (u.uOffset.value as Vector2).copy(maps.textures.albedo.offset);
    }
    (u.uRange.value as Vector2).set(range[0], range[1]);
    const src = channel === 'lit' ? null : UNLIT[channel];
    u.uMap.value = src !== null && t !== null ? t[src.map] : null;
    if (src !== null) u.uMode.value = src.mode;
    plane.material = channel === 'lit' ? lit : unlit;
    plane.visible = maps !== null;
  }

  function setMaps(m: BakedMaps | null, heightRange: [number, number]): void {
    if (maps !== null && maps !== m) maps.dispose();
    maps = m;
    range = [heightRange[0], heightRange[1]];
    if (m !== null) {
      const rx = (PLANE_M * 1000) / m.extentMm[0], ry = (PLANE_M * 1000) / m.extentMm[1];
      for (const t of Object.values(m.textures)) {
        t.repeat.set(rx, ry);
        t.offset.set(-rx / 2, -ry / 2); // the plane's centre at mm (0, 0)
      }
    }
    bind();
    request();
  }

  function resetView(): void {
    camera.near = NEAR;
    camera.updateProjectionMatrix();
    camera.position.set(...START_POS);
    controls.target.set(...START_TARGET);
    controls.update();
    request();
  }

  function resize(): void {
    const w = host.clientWidth, h = host.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    request();
  }
  resize();

  const onLost = (): void => {
    lost = true;
    // Their GL objects went with the context. Released now, while GL calls on them are silent no-ops;
    // released after the restore, the new context would refuse to delete the old context's objects.
    setMaps(null, range);
    env?.dispose();
    env = null;
    sun.shadow.map?.dispose(); // three makes a new one at the next shadowed draw
    sun.shadow.map = null;
    if (frame !== 0) { cancelAnimationFrame(frame); frame = 0; }
  };
  const onRestore = (): void => {
    lost = false;
    renderer.setClearColor(BACKGROUND); // three's restore resets it
    buildEnvironment();
    for (const fn of restoredFns) fn();
    request();
  };
  // After three's own listeners, which preventDefault the loss and rebuild its state on restore.
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestore);

  host.append(canvas); // last: a setup that throws leaves no dead canvas in the pane
  return {
    renderer, canvas, setMaps, resize, resetView,
    setChannel(c) { channel = c; bind(); request(); },
    onRestored(fn) { restoredFns.push(fn); },
    dispose() {
      if (frame !== 0) { cancelAnimationFrame(frame); frame = 0; }
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestore);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      controls.dispose();
      maps?.dispose();
      maps = null;
      for (const m of [lit, unlit, block.material]) m.dispose();
      plane.geometry.dispose();
      block.geometry.dispose();
      env?.dispose();
      sun.dispose(); // its shadow map
      room.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
    debug: {
      topDown(centreMm, widthMm) {
        const x = centreMm[0] / 1000, z = -centreMm[1] / 1000;
        const height = widthMm / 1000 / 2 / (Math.tan((FOV * Math.PI) / 360) * camera.aspect);
        camera.near = Math.min(NEAR, height / 2);
        camera.updateProjectionMatrix();
        camera.position.set(x, height, z);
        camera.up.set(0, 0, -1); // screen up = mm +y
        camera.lookAt(x, 0, z);
        camera.up.set(0, 1, 0);
        controls.target.set(x, 0, z);
        request();
      },
      light(azDeg, elDeg) { az = azDeg; el = elDeg; placeLight(); request(); },
      envIntensity(v) { scene.environmentIntensity = v; request(); },
      read() {
        draw();
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const out = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
        return out;
      },
    },
  };
}
