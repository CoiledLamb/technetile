// The map baker: height, albedo and surface (G roughness, B metal) at every mip level, each level
// rendered at its own size straight from the vectors, never by the GPU's own mip generation; normal
// and AO at every level from that level's height. Runs in the preview's WebGL2 context; the textures
// it returns are the ones the floor samples.

import {
  DataTexture,
  DoubleSide,
  FloatType,
  HalfFloatType,
  IntType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  NearestMipmapNearestFilter,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  RedFormat,
  RedIntegerFormat,
  RepeatWrapping,
  UnsignedByteType,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type IUniform,
  type PixelFormat,
  type TextureDataType,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { packEdges, packFor, type PackedEdges } from '../editor/bakePack';
import type { Built } from '../editor/kernelClient';
import { sceneOf } from '../editor/scene';
import { srgbToLinear } from '../editor/srgb';
import { extentOf, PLACEHOLDER, previewSize, reachMm, type Surface } from '../editor/surface';
import { linearColour, MARBLE_PRESETS, veinParams, type Marble, type Material, type PresetName } from '../editor/material';
import { chipFieldKey, type Terrazzo } from '../editor/terrazzo';
import { CHIP_FIELD_FRAG, FIELD_MAX, SWATCH_MIN_MM, SWATCH_PX, TERRAZZO_FRAG, tzRough, tzSlab } from './terrazzo';
import { packPieces, tieMm, type PackedPieces } from './pieces';
import { MARBLE_DEFAULT } from '../editor/material';
import { ALBEDO_FRAG, AO_FRAG, BASE_FRAG, HEIGHT_FRAG, FIELD_FRAG, MARBLE_DOWN_FRAG, MARBLE_FRAG, NORMAL_FRAG, PROFILE, QUAD_VERT, READ_FRAG, SURFACE_FRAG, VEIN_FAST_MM, VEIN_FOOT_CAP_MM } from './shaders';
import { packVeins, type PackedVeins } from './veinPack';
import { growVeins, hash32, slabSize } from './veins';
import { bedDirFor, BED_DIRS, createSwirlTextures, gradeStops, stopsOf, SWIRL_FRAG, SWIRL_LOCKED, swirlAspect, swirlEnergy, swirlSeed, type SwirlTextures } from './swirl';

export type MapName = 'height' | 'albedo' | 'surface' | 'normal' | 'ao'; // surface: G roughness, B metal (three.js's own channels)
/**
 * sizePx defaults to previewSize. material: absent or null bakes the grey placeholder, bit-identical to
 * the bake before materials existed. debugInstances (tests only): albedo R holds, at each level-0
 * texel centre, the index of the piece instance there (−1 in a joint's grout).
 * paint: per physical piece (classified.physicalPieces index), its slot's look, or null where nothing
 * is painted (the material, else the grey placeholder). A plain slot is a flat colour; a stone slot
 * is the material (MARBLE_DEFAULT when the recipe has none), tinted by its colour (stoneTint).
 */
export type PiecePaint = { colour: string; material: 'plain' | 'stone' } | null;
export interface BakeRequest { built: Built; surface: Surface; sizePx?: [number, number]; material?: Material | null; paint?: PiecePaint[]; debugInstances?: true }
export interface BakedMaps {
  size: [number, number]; levels: number; extentMm: [number, number];
  textures: Record<MapName, Texture>;           // RepeatWrapping, LinearMipmapLinearFilter and max anisotropy (height: nearest), our own levels
  read(map: MapName, level: number): { w: number; h: number; data: Float32Array }; // RGBA floats, row 0 = mm y 0
  dispose(): void;
}
export interface Baker {
  bake(req: BakeRequest): BakedMaps | null; // null: no rectangular period
  /** Compiles the marble programs in the background (where the driver can), so the first marble bake doesn't stall. */
  warm(): Promise<void>;
  dispose(): void;
}

/**
 * Sub-samples per texel side: S, or more on coarse levels so that a sub-sample spans no more than
 * one edge reach (overlapping edges combine by min/max, which undercounts when one footprint holds
 * several), never over S_MAX. Coarse levels have few texels, so this costs little.
 */
const S = 4;
const S_MAX = 64;
const TEX_W = 4096; // data textures are laid out this wide at most

// Albedo, surface, normal and AO are half-float: always filterable in WebGL2, where filtering float32
// needs OES_texture_float_linear (missing on iOS Safari). Half keeps colour well under a tenth of an
// 8-bit step, and a decoded normal's components within 1e-3.
// Height stays float32 but nearest: it is read with texelFetch, and a linear float32 texture without
// that extension is incomplete, which zeroes texelFetch too.
const MAPS: { name: MapName; format: PixelFormat; type: TextureDataType; nearest?: true }[] = [
  { name: 'height', format: RedFormat, type: FloatType, nearest: true },
  { name: 'albedo', format: RGBAFormat, type: HalfFloatType },
  { name: 'surface', format: RGBAFormat, type: HalfFloatType },
  { name: 'normal', format: RGBAFormat, type: HalfFloatType },
  { name: 'ao', format: RedFormat, type: HalfFloatType },
];

/** Polished and honed ground roughness; veins add VEIN_ROUGH (plan 4a, Global Constraints). */
/**
 * A stone slot's tint: its colour over the stone's base colour, per linear channel, so the slot at
 * the base colour is the stone as it is and any other colour shifts the whole stone toward it
 * (veins and ground alike). Clamped so a near-black base can't blow a channel up.
 */
export function stoneTint(slot: string, base: string): [number, number, number] {
  const s = linearColour(slot), b = linearColour(base);
  return [0, 1, 2].map(k => Math.min(4, s[k] / Math.max(b[k], 1e-3))) as [number, number, number];
}

const FINISH_ROUGH = { polished: 0.08, honed: 0.4 } as const;

/** How far a vein of width w reaches (the shader's veinNear): its halo to 1.85 × (w + 0.8), the edge noise, half a capped footprint. */
const veinNear = (w: number): number => 1.85 * (w + 0.8) + 0.75 * (0.6 * w + 0.3) + VEIN_FOOT_CAP_MM / 2;
/** A vein's bin reach: as far as it reaches from any point within VEIN_FAST_MM of a bin, where the shader gathers. */
/** A main vein also reaches out with its soft wash (the shader's segReach). */
const veinReach = (w: number, tier: number): number => Math.max(veinNear(w), tier === 0 ? 1.85 * (2 * w + 3) : 0) + VEIN_FAST_MM;
/** Vein bins this size (mm): small, since each vein is listed only as far as its own width reaches. */
const VEIN_BIN_MM = 12;

const levelSize = (size: [number, number], k: number): [number, number] => [Math.max(1, size[0] >> k), Math.max(1, size[1] >> k)];

/** The run from the grout edge over which the bevel profile lies below the grout floor (−depth). */
function profileCut(s: Surface): { profile: number; tc: number } {
  const r = s.bevelMm, D = s.groutDepthMm;
  if (!(r > 0)) return { profile: PROFILE.square, tc: 0 };
  switch (s.bevel) {
    case 'square': return { profile: PROFILE.square, tc: 0 };
    case 'chamfer': return { profile: PROFILE.chamfer, tc: Math.max(0, r - D) };
    case 'round': return { profile: PROFILE.round, tc: D >= r ? 0 : r - Math.sqrt(r * r - (r - D) * (r - D)) };
    case 'pillow': return { profile: PROFILE.pillow, tc: 2 * D >= r ? 0 : Math.min(r, (2 * r / Math.PI) * Math.asin(1 - 2 * D / r)) };
    case 'cove': return { profile: PROFILE.cove, tc: D >= r ? 0 : Math.sqrt(r * r - D * D) };
    case 'ogee': return { profile: PROFILE.ogee, tc: D >= r ? 0 : Math.min(r, (r / Math.PI) * Math.acos(2 * D / r - 1)) }; // min: acos(-1)·r/π can round past r
    case 'step': return { profile: PROFILE.step, tc: 2 * D >= r ? 0 : r }; // a rebate below the floor is all floor
  }
}

function dataTexture(data: Float32Array | Int32Array, texels: number, channels: 1 | 4): { tex: DataTexture; w: number } {
  const w = Math.max(1, Math.min(TEX_W, texels));
  const h = Math.max(1, Math.ceil(texels / w));
  if (h > TEX_W) throw new Error(`bake data too large: ${texels} texels`);
  const buf = data instanceof Float32Array ? new Float32Array(w * h * channels) : new Int32Array(w * h * channels);
  buf.set(data);
  const tex = data instanceof Float32Array
    ? new DataTexture(buf, w, h, RGBAFormat, FloatType)
    : new DataTexture(buf, w, h, RedIntegerFormat, IntType);
  tex.minFilter = NearestFilter;
  tex.magFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { tex, w };
}

function material(frag: string, uniforms: Record<string, IUniform>): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: QUAD_VERT, fragmentShader: frag, uniforms,
    side: DoubleSide, depthTest: false, depthWrite: false, blending: NoBlending,
  });
}

export function createBaker(renderer: WebGLRenderer): Baker {
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new Mesh(new PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);

  const lin = (m: { srgb: number }): Vector3 => { const c = srgbToLinear(m.srgb / 255); return new Vector3(c, c, c); };
  const rm = (m: { roughness: number; metal: number }): Vector2 => new Vector2(m.roughness, m.metal);
  const baseMat = material(BASE_FRAG, {
    uEdges: { value: null }, uStarts: { value: null }, uItems: { value: null },
    uEdgesW: { value: 1 }, uStartsW: { value: 1 }, uItemsW: { value: 1 },
    uGrid: { value: new Vector2(1, 1) }, uRect: { value: new Vector2() }, uTexel: { value: new Vector2() },
    uS: { value: S }, uFoot: { value: 1 },
    uGroutHalf: { value: 0 }, uDepth: { value: 0 }, uBevel: { value: 0 }, uProfile: { value: 0 }, uTc: { value: 0 },
  });
  const heightMat = material(HEIGHT_FRAG, { uBase: { value: null } });
  const albedoMat = material(ALBEDO_FRAG, { uBase: { value: null }, uPiece: { value: lin(PLACEHOLDER.piece) }, uGrout: { value: lin(PLACEHOLDER.grout) }, uInlay: { value: lin(PLACEHOLDER.inlay) } });
  const surfaceMat = material(SURFACE_FRAG, { uBase: { value: null }, uPiece: { value: rm(PLACEHOLDER.piece) }, uGrout: { value: rm(PLACEHOLDER.grout) }, uInlay: { value: rm(PLACEHOLDER.inlay) } });
  // With a material: the marble pass, and albedo and surface compiled with MARBLE (the same uniforms plus uMarble).
  const marbleMat = material(MARBLE_FRAG, {
    ...baseMat.uniforms,
    uExtentMm: { value: new Vector2() },
    uPEdges: { value: null }, uPSides: { value: null }, uPInst: { value: null }, uPIdx: { value: null },
    uPEdgesW: { value: 1 }, uPSidesW: { value: 1 }, uPInstW: { value: 1 }, uPIdxW: { value: 1 }, uPItemsOff: { value: 0 }, uPCount: { value: 0 },
    uPGrid: { value: new Vector2(1, 1) }, uFallback: { value: -1 }, uTie: { value: 1e-3 }, uHasInlay: { value: 0 },
    uSlab: { value: new Vector2() }, uSlab1: { value: new Vector2() }, uVGrid: { value: new Vector2(1, 1) }, uVGrid1: { value: new Vector2(1, 1) },
    uVSegs: { value: null }, uVIdx: { value: null }, uVSegsW: { value: 1 }, uVIdxW: { value: 1 }, uVSegOff1: { value: 0 }, uVOff: { value: new Vector3() },
    uBaseCol: { value: new Vector3() }, uVeinCol: { value: new Vector3() }, uFineCol: { value: new Vector3() },
    uCloud: { value: 0 }, uGrain: { value: 0 }, uContrast: { value: 0 }, uFracture: { value: 0 }, uOne: { value: 1 }, uRough: { value: 0 }, uVariation: { value: 0 }, uSeed: { value: 0 }, uDebug: { value: 0 },
    uFieldG: { value: null }, uFieldV: { value: null }, uFieldG1: { value: null }, uFieldV1: { value: null }, uFieldMm: { value: 1 },
    uStops: { value: Array.from({ length: 8 }, () => new Vector3()) }, uStopPos: { value: new Array<number>(8).fill(1) }, uStopCount: { value: 2 }, uSwirlOn: { value: 0 },
    uPPaintOff: { value: 0 }, uPlainRough: { value: PLACEHOLDER.piece.roughness },
  });
  // Every piece plain-painted and no stone anywhere: the same pass without its stone code (same uniforms).
  const flatMat = material(MARBLE_FRAG, marbleMat.uniforms);
  flatMat.defines = { FLAT: '' };
  const albedoMarbleMat = material(ALBEDO_FRAG, { ...albedoMat.uniforms, uMarble: { value: null }, uDebug: { value: 0 } });
  albedoMarbleMat.defines = { MARBLE: '' };
  const surfaceMarbleMat = material(SURFACE_FRAG, { ...surfaceMat.uniforms, uMarble: { value: null } });
  surfaceMarbleMat.defines = { MARBLE: '' };
  const levelUniforms = (): Record<string, IUniform> => ({
    uHeight: { value: null }, uLevel: { value: 0 }, uSize: { value: new Vector2() }, uTexel: { value: new Vector2() },
  });
  const normalMat = material(NORMAL_FRAG, levelUniforms());
  const aoMat = material(AO_FRAG, { ...levelUniforms(), uExtent: { value: new Vector2() } });
  const readMat = material(READ_FRAG, { uMap: { value: null }, uLevel: { value: 0 } });
  const fieldMat = material(FIELD_FRAG, {
    uSeed: { value: 0 }, uOne: { value: 1 }, uSlab: { value: new Vector2() }, uFieldN: { value: new Vector2() }, uWhich: { value: 0 },
    uFracture: { value: 0 }, uWash: { value: 0 }, uStreak: { value: 0 }, uWidthMm: { value: 0 }, uContrast: { value: 0 }, uFieldMm: { value: 1 },
  });
  // Swirl stone: the mineral map, drawn into a network's V field in place of the wash/seam/crack field.
  const swirlMat = material(SWIRL_FRAG, {
    uNoise: { value: null }, uCurl: { value: null }, uCurlFine: { value: null },
    uSeedOff: { value: new Vector2() }, uAspect: { value: new Vector2(1, 1) }, uFieldN: { value: new Vector2() }, uBedDir: { value: new Vector2(0, 1) },
    uSwirl: { value: 0 }, uBillow: { value: 0 }, uBlot: { value: 0 }, uSeed: { value: 1 }, uBalance: { value: 0 }, uZoneContrast: { value: 0 },
    uFray: { value: 0 }, uBoldness: { value: 1 }, uTear: { value: 1 }, uDepth: { value: 0 }, uOne: { value: 1 },
  });
  let swirlTex: SwirlTextures | null = null;
  const marbleDownMat = material(MARBLE_DOWN_FRAG, { uSrc: { value: null }, uSrcSize: { value: new Vector2() } });
  // Terrazzo: its own pass (sharing the base and piece uniforms with the marble pass), the same compiled with RELIEF
  // for the height offset, the height pass that adds it, and the chip field.
  const v3s = (): Vector3[] => Array.from({ length: 4 }, () => new Vector3());
  const tzMat = material(TERRAZZO_FRAG, {
    ...marbleMat.uniforms,
    uChipF: { value: null }, uChipF1: { value: null }, uChipN: { value: new Vector2(1, 1) }, uChipN1: { value: new Vector2(1, 1) },
    uPoured: { value: 0 }, uChipCount: { value: 2 }, uChipCum: { value: [1, 1, 1, 1] }, uChipCol: { value: v3s() }, uChipSw: { value: [0, 0, 0, 0] },
    uSw0: { value: null }, uSw1: { value: null }, uSw2: { value: null }, uSw3: { value: null },
    uSwMm: { value: Array.from({ length: 4 }, () => new Vector2(1, 1)) }, uSwLod: { value: [0, 0, 0, 0] },
    uScatter: { value: 1 }, uDust: { value: 0 }, uSize: { value: 10 }, uGap: { value: 0 }, uBinderCol: { value: new Vector3() },
    uBCloud: { value: 0 }, uBGrain: { value: 0 }, uHoles: { value: 0 }, uRoughChip: { value: 0.5 }, uRoughBinder: { value: 0.5 }, uRelief: { value: 0 },
  });
  const reliefMat = material(TERRAZZO_FRAG, tzMat.uniforms);
  reliefMat.defines = { RELIEF: '' };
  const heightReliefMat = material(HEIGHT_FRAG, { uBase: heightMat.uniforms.uBase, uRelief: { value: null } });
  heightReliefMat.defines = { RELIEF: '' };
  const chipFieldMat = material(CHIP_FIELD_FRAG, {
    uSeed: { value: 0 }, uOne: { value: 1 }, uSlab: { value: new Vector2() }, uFieldN: { value: new Vector2() },
    uSize: { value: 10 }, uSpread: { value: 0 }, uDensity: { value: 1 }, uShape: { value: 0 }, uGap: { value: 0 },
  });
  const mats = [baseMat, heightMat, albedoMat, surfaceMat, normalMat, aoMat, readMat, marbleMat, flatMat, marbleDownMat, albedoMarbleMat, surfaceMarbleMat, fieldMat, swirlMat, tzMat, reliefMat, heightReliefMat, chipFieldMat];

  // A network's fields depend on the seed, the field controls, the slab and the texel size: the last two
  // (slab and extent) are kept across bakes, so a drag of a vein or colour control redraws none.
  interface Field { key: string; g: WebGLRenderTarget; v: WebGLRenderTarget }
  let fieldCache: Field[] = [];
  /** bed: the swirl layers' lattice normal ([0, 1] along +x, for windows that turn with the flow). */
  function fieldFor(m: Marble, slab: [number, number], texelMm: number, bed: [number, number] = BED_DIRS[0]): Field {
    const n: [number, number] = [Math.max(1, Math.ceil(slab[0] / texelMm)), Math.max(1, Math.ceil(slab[1] / texelMm))];
    const swirl = m.swirl > 0;
    // A swirl stone's V is the mineral map, which reads none of the wash and crack controls (and G only seed and streak),
    // so a drag of contrast or cloud regrades without redrawing it.
    const key = JSON.stringify(swirl
      ? [m.seed, m.streak, slab, n, 'swirl', m.swirl, m.balance, m.busy, bed]
      : [m.seed, m.fracture, m.wash, m.streak, m.widthMm, m.contrast, slab, n]);
    const hit = fieldCache.find(c => c.key === key);
    if (hit) { fieldCache = [hit, ...fieldCache.filter(c => c !== hit)]; return hit; }
    const rt = (): WebGLRenderTarget => {
      const t = new WebGLRenderTarget(n[0], n[1], { type: UnsignedByteType, format: RGBAFormat, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
      t.texture.wrapS = t.texture.wrapT = RepeatWrapping;
      return t;
    };
    const f: Field = { key, g: rt(), v: rt() };
    const u = fieldMat.uniforms;
    u.uSeed.value = m.seed >>> 0;
    (u.uSlab.value as Vector2).set(slab[0], slab[1]);
    (u.uFieldN.value as Vector2).set(n[0], n[1]);
    u.uFracture.value = m.fracture; u.uWash.value = m.wash; u.uStreak.value = m.streak; u.uWidthMm.value = m.widthMm; u.uContrast.value = m.contrast;
    u.uFieldMm.value = Math.max(slab[0] / n[0], slab[1] / n[1]);
    u.uWhich.value = 0; draw(fieldMat, f.g, 0);
    if (swirl) {
      swirlTex ??= createSwirlTextures();
      const w = swirlMat.uniforms, sd = swirlSeed(m.seed), asp = swirlAspect(slab);
      w.uNoise.value = swirlTex.noise; w.uCurl.value = swirlTex.curl; w.uCurlFine.value = swirlTex.curlFine;
      (w.uSeedOff.value as Vector2).set(...sd.off); w.uSeed.value = sd.s;
      (w.uAspect.value as Vector2).set(...asp);
      (w.uFieldN.value as Vector2).set(n[0], n[1]);
      (w.uBedDir.value as Vector2).set(...bed);
      w.uSwirl.value = swirlEnergy(m.swirl); w.uBalance.value = m.balance - 0.5; w.uZoneContrast.value = m.busy;
      w.uBillow.value = SWIRL_LOCKED.billow; w.uBlot.value = SWIRL_LOCKED.blot; w.uFray.value = SWIRL_LOCKED.fray;
      w.uBoldness.value = SWIRL_LOCKED.boldness; w.uTear.value = SWIRL_LOCKED.tear; w.uDepth.value = SWIRL_LOCKED.depth;
      draw(swirlMat, f.v, 0);
    } else {
      u.uWhich.value = 1; draw(fieldMat, f.v, 0);
    }
    for (const old of fieldCache.slice(1)) { old.g.dispose(); old.v.dispose(); }
    fieldCache = [f, ...fieldCache.slice(0, 1)];
    return f;
  }

  // A vein network and its bins depend only on veinParams and the torus they grow on: the last two
  // (slab and extent) are kept across bakes.
  let veinCache: { key: string; pack: PackedVeins }[] = [];
  function veinsFor(m: Marble, slab: [number, number]): PackedVeins {
    const key = JSON.stringify([veinParams(m), slab]);
    let hit = veinCache.find(c => c.key === key);
    if (!hit) { hit = { key, pack: packVeins(growVeins(veinParams(m), slab), veinReach, VEIN_BIN_MM) }; veinCache = [hit, ...veinCache].slice(0, 2); }
    return hit.pack;
  }

  /**
   * Uploads the pieces for the marble pass, each instance's paint texel after the instances (paint
   * per instance: linear rgb and 1 plain, or 0 stone); returns the textures to dispose.
   */
  function uploadPieces(pk: PackedPieces, paint: Float32Array, debug: boolean): DataTexture[] {
    const u = marbleMat.uniforms;
    const pe = dataTexture(pk.edges, Math.max(2, 2 * pk.count), 4);
    const ps = dataTexture(pk.sides, Math.max(2, 2 * pk.count), 4);
    const inst = new Float32Array(pk.instances.length + paint.length);
    inst.set(pk.instances); inst.set(paint, pk.instances.length);
    const pi = dataTexture(inst, Math.max(2, 3 * pk.instanceCount), 4);
    u.uPPaintOff.value = 2 * pk.instanceCount;
    const pIdx = new Int32Array(pk.grid.starts.length + pk.grid.items.length);
    pIdx.set(pk.grid.starts); pIdx.set(pk.grid.items, pk.grid.starts.length);
    const pid = dataTexture(pIdx, Math.max(1, pIdx.length), 1);
    u.uPEdges.value = pe.tex; u.uPEdgesW.value = pe.w;
    u.uPSides.value = ps.tex; u.uPSidesW.value = ps.w;
    u.uPInst.value = pi.tex; u.uPInstW.value = pi.w;
    u.uPIdx.value = pid.tex; u.uPIdxW.value = pid.w; u.uPItemsOff.value = pk.grid.starts.length;
    u.uPCount.value = pk.count;
    (u.uPGrid.value as Vector2).set(pk.grid.nx, pk.grid.ny);
    u.uFallback.value = pk.fallback;
    u.uTie.value = tieMm(pk.extentMm);
    let inlay = 0;
    for (let e = 0; e < pk.count && !inlay; e++) if (pk.edges[8 * e + 1] === 1) inlay = 1;
    u.uHasInlay.value = inlay;
    (u.uExtentMm.value as Vector2).set(pk.extentMm[0], pk.extentMm[1]);
    u.uDebug.value = debug ? 1 : 0;
    albedoMarbleMat.uniforms.uDebug.value = debug ? 1 : 0;
    return [pe.tex, ps.tex, pi.tex, pid.tex];
  }

  /** Uploads the veins and stone controls for the marble pass; returns the textures to dispose. */
  function uploadMarble(m: Marble, vk: PackedVeins, vk1: PackedVeins): DataTexture[] {
    const u = marbleMat.uniforms;
    // Network 1 is network 0 when no piece wraps: its offsets then point at network 0's data.
    const same = vk1 === vk;
    const segs = new Float32Array(vk.segs.length + (same ? 0 : vk1.segs.length));
    segs.set(vk.segs); if (!same) segs.set(vk1.segs, vk.segs.length);
    const n0 = vk.grid.starts.length + vk.grid.items.length;
    const vIdx = new Int32Array(n0 + (same ? 0 : vk1.grid.starts.length + vk1.grid.items.length));
    vIdx.set(vk.grid.starts); vIdx.set(vk.grid.items, vk.grid.starts.length);
    if (!same) { vIdx.set(vk1.grid.starts, n0); vIdx.set(vk1.grid.items, n0 + vk1.grid.starts.length); }
    const vs = dataTexture(segs, Math.max(2, segs.length / 4), 4);
    const vid = dataTexture(vIdx, Math.max(1, vIdx.length), 1);
    u.uVSegs.value = vs.tex; u.uVSegsW.value = vs.w;
    u.uVIdx.value = vid.tex; u.uVIdxW.value = vid.w;
    u.uVSegOff1.value = same ? 0 : vk.segs.length / 4;
    (u.uVOff.value as Vector3).set(vk.grid.starts.length, same ? 0 : n0, same ? vk.grid.starts.length : n0 + vk1.grid.starts.length);
    (u.uVGrid1.value as Vector2).set(vk1.grid.nx, vk1.grid.ny);
    (u.uSlab1.value as Vector2).set(vk1.slabMm[0], vk1.slabMm[1]);
    (u.uVGrid.value as Vector2).set(vk.grid.nx, vk.grid.ny);
    (u.uSlab.value as Vector2).set(vk.slabMm[0], vk.slabMm[1]);
    (u.uBaseCol.value as Vector3).set(...linearColour(m.colours.base));
    (u.uVeinCol.value as Vector3).set(...linearColour(m.colours.vein));
    (u.uFineCol.value as Vector3).set(...linearColour(m.colours.fine));
    u.uCloud.value = m.cloud;
    u.uGrain.value = m.grain;
    u.uContrast.value = m.contrast;
    u.uFracture.value = m.fracture;
    u.uRough.value = FINISH_ROUGH[m.finish];
    u.uVariation.value = m.variation;
    u.uSeed.value = m.seed >>> 0;
    u.uSwirlOn.value = m.swirl > 0 ? 1 : 0;
    const gs = gradeStops(stopsOf(m), linearColour);
    (u.uStops.value as Vector3[]).forEach((v, i) => v.set(gs.cols[3 * i], gs.cols[3 * i + 1], gs.cols[3 * i + 2]));
    u.uStopPos.value = gs.pos; u.uStopCount.value = gs.n;
    return [vs.tex, vid.tex];
  }

  // A chip field depends on the chip geometry dials, the slab and its texel count: colour, binder, finish and scatter
  // edits reuse it.
  interface ChipField { key: string; rt: WebGLRenderTarget; n: [number, number] }
  let chipCache: ChipField[] = [];
  function chipFieldFor(t: Terrazzo, slab: [number, number], texelMm: number): ChipField {
    const n: [number, number] = [Math.min(FIELD_MAX, Math.max(1, Math.ceil(slab[0] / texelMm))), Math.min(FIELD_MAX, Math.max(1, Math.ceil(slab[1] / texelMm)))];
    const key = JSON.stringify([chipFieldKey(t), slab, n]);
    const hit = chipCache.find(c => c.key === key);
    if (hit) { chipCache = [hit, ...chipCache.filter(c => c !== hit)]; return hit; }
    const rt = new WebGLRenderTarget(n[0], n[1], { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: false, minFilter: NearestFilter, magFilter: NearestFilter });
    const u = chipFieldMat.uniforms;
    u.uSeed.value = hash32(t.seed, 0x7e44a) >>> 0;
    (u.uSlab.value as Vector2).set(slab[0], slab[1]);
    (u.uFieldN.value as Vector2).set(n[0], n[1]);
    u.uSize.value = t.sizeMm; u.uSpread.value = t.spread; u.uDensity.value = t.density; u.uShape.value = t.shape; u.uGap.value = t.gapMm;
    draw(chipFieldMat, rt, 0);
    const f: ChipField = { key, rt, n };
    for (const old of chipCache.slice(2)) old.rt.dispose();
    chipCache = [f, ...chipCache.slice(0, 2)];
    return f;
  }

  // A chip slot's swatch: a marble preset over a periodic square of stone, or the recipe's own tile baked plain.
  // Kept while its key holds, so only an edit of what it shows bakes it again.
  interface Swatch { key: string; tex: Texture; mm: [number, number]; texelMm: number; dispose(): void }
  let swatchCache: Swatch[] = [];
  const builtIds = new WeakMap<Built, number>();
  let nextBuiltId = 1;
  // A marble swatch's period is the bake's chip domain (the chip slab, or the extent when poured), so at scatter 0 a
  // chip's crop is the stone at its own place and the slab's wrap is the swatch's: no seam.
  function marbleSwatch(name: PresetName, slab: [number, number]): Swatch {
    const key = `marble:${name}:${slab.join('x')}`;
    const hit = swatchCache.find(c => c.key === key);
    if (hit) return hit;
    const m: Marble = { ...structuredClone(MARBLE_PRESETS[name]), type: 'marble', seed: 1, flowDeg: 0, variation: 0 };
    const px = slab.map(v => Math.min(SWATCH_PX, Math.max(1, Math.ceil(v / SWATCH_MIN_MM)))) as [number, number];
    const texel = Math.max(slab[0] / px[0], slab[1] / px[1]);
    // One piece everywhere (no edges, the fallback instance at window 0), one sub-sample per texel.
    const pk: PackedPieces = {
      extentMm: slab, edges: new Float32Array(0), sides: new Float32Array(0), count: 0,
      instances: new Float32Array(8), instanceCount: 1, pieceOfInstance: [0], fallback: 0,
      grid: { nx: 1, ny: 1, starts: new Int32Array([0, 0]), items: new Int32Array(0) },
    };
    const tex = uploadPieces(pk, new Float32Array([1, 1, 1, 0]), false);
    const bu = baseMat.uniforms;
    const rt = new WebGLRenderTarget(px[0], px[1], { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
    rt.texture.wrapS = rt.texture.wrapT = RepeatWrapping;
    try {
      const vk = veinsFor(m, slab);
      tex.push(...uploadMarble(m, vk, vk));
      const fd = fieldFor(m, slab, texel);
      const mu = marbleMat.uniforms;
      mu.uFieldG.value = mu.uFieldG1.value = fd.g.texture; mu.uFieldV.value = mu.uFieldV1.value = fd.v.texture;
      mu.uFieldMm.value = texel;
      (bu.uTexel.value as Vector2).set(slab[0] / px[0], slab[1] / px[1]);
      bu.uS.value = 1; bu.uFoot.value = texel; bu.uGroutHalf.value = 0;
      // The edge bins go unread (no piece edge anywhere), but an integer sampler left without an integer texture
      // fails the whole draw: bind the pieces' own.
      bu.uEdges.value = tex[0]; bu.uStarts.value = bu.uItems.value = tex[3];
      draw(marbleMat, rt, 0);
    } finally {
      bu.uEdges.value = bu.uStarts.value = bu.uItems.value = null;
      for (const t of tex) t.dispose();
      for (const k of ['uPEdges', 'uPSides', 'uPInst', 'uPIdx', 'uVSegs', 'uVIdx', 'uFieldG', 'uFieldV', 'uFieldG1', 'uFieldV1']) marbleMat.uniforms[k].value = null;
    }
    const sw: Swatch = { key, tex: rt.texture, mm: slab, texelMm: texel, dispose: () => rt.dispose() };
    swatchCache.push(sw);
    return sw;
  }
  function tileSwatch(req: BakeRequest): Swatch | null {
    let bid = builtIds.get(req.built);
    if (bid === undefined) { bid = nextBuiltId++; builtIds.set(req.built, bid); }
    // One tile, jointless and flat: the floor draws its own grout between the shards, so a joint in the swatch
    // showed as a second one. A stone slot has no stone to show here: it shows as its colour.
    const surface: Surface = { ...req.surface, extent: [1, 1], groutMm: 0, groutDepthMm: 0, bevelMm: 0 };
    const paint = req.paint?.map(p => (p !== null && p.material === 'stone' ? { ...p, material: 'plain' as const } : p));
    const key = `tile:${JSON.stringify([bid, surface, paint ?? null])}`;
    const hit = swatchCache.find(c => c.key === key);
    if (hit) return hit;
    for (const old of swatchCache.filter(c => c.key.startsWith('tile:'))) old.dispose();
    swatchCache = swatchCache.filter(c => !c.key.startsWith('tile:'));
    const maps = bake({ built: req.built, surface, material: null, paint });
    if (!maps) return null;
    const sw: Swatch = { key, tex: maps.textures.albedo, mm: maps.extentMm, texelMm: Math.max(maps.extentMm[0] / maps.size[0], maps.extentMm[1] / maps.size[1]), dispose: () => maps.dispose() };
    swatchCache.push(sw);
    return sw;
  }
  /** Each chip slot's swatch (null for a flat colour), drawn before the bake's own passes set their uniforms. */
  // Swatches this bake doesn't use are let go (a 2048² mipmapped swatch is about 44 MB).
  function swatchesFor(t: Terrazzo, req: BakeRequest, domain: [number, number]): (Swatch | null)[] {
    // An unpainted tile is the grey placeholder: a tile chip then shows its own colour instead.
    const unpaintedTile = !(req.paint ?? []).some(p => p !== null);
    const out = t.chips.map(c => (c.source === 'marble' && c.marble ? marbleSwatch(c.marble, domain) : c.source === 'tile' && !unpaintedTile ? tileSwatch(req) : null));
    for (const old of swatchCache.filter(c => !out.includes(c))) old.dispose();
    swatchCache = swatchCache.filter(c => out.includes(c));
    return out;
  }

  /** Sets the terrazzo pass's own uniforms. */
  function uploadTerrazzo(t: Terrazzo, cf: ChipField, cf1: ChipField, slab: [number, number], slab1: [number, number], sw: (Swatch | null)[], texelMm: number): void {
    const u = tzMat.uniforms;
    u.uChipF.value = cf.rt.texture; u.uChipF1.value = cf1.rt.texture;
    (u.uChipN.value as Vector2).set(...cf.n); (u.uChipN1.value as Vector2).set(...cf1.n);
    (u.uSlab.value as Vector2).set(...slab); (u.uSlab1.value as Vector2).set(...slab1);
    u.uPoured.value = t.poured ? 1 : 0;
    u.uChipCount.value = t.chips.length;
    const total = t.chips.reduce((a, c) => a + c.share, 0);
    let acc = 0;
    const cum = [1, 1, 1, 1], swOn = [0, 0, 0, 0], lod = [0, 0, 0, 0];
    t.chips.forEach((c, k) => {
      acc += c.share / total;
      cum[k] = k === t.chips.length - 1 ? 1 : acc;
      const s = sw[k];
      const col = u.uChipCol.value as Vector3[];
      if (s) {
        swOn[k] = 1;
        col[k].set(...stoneTint(c.colour, c.source === 'marble' && c.marble ? MARBLE_PRESETS[c.marble].colours.base : '#ffffff'));
        (u.uSwMm.value as Vector2[])[k].set(...s.mm);
        lod[k] = Math.max(0, Math.log2(texelMm / s.texelMm));
        u[`uSw${k}`].value = s.tex;
      } else {
        col[k].set(...linearColour(c.colour));
        u[`uSw${k}`].value = null;
      }
    });
    u.uChipCum.value = cum; u.uChipSw.value = swOn; u.uSwLod.value = lod;
    u.uScatter.value = t.scatter; u.uDust.value = t.dust; u.uSize.value = t.sizeMm; u.uGap.value = t.gapMm;
    (u.uBinderCol.value as Vector3).set(...linearColour(t.binder.colour));
    u.uBCloud.value = t.binder.cloud; u.uBGrain.value = t.binder.grain; u.uHoles.value = t.binder.holes;
    const [rc, rb] = tzRough(t.polish);
    u.uRoughChip.value = rc; u.uRoughBinder.value = rb;
    u.uRelief.value = t.relief; u.uVariation.value = t.variation;
    u.uSeed.value = hash32(t.seed, 0x7e44a) >>> 0;
  }

  /** Draws `mat` into mip `level` of `rt`, restoring the renderer's own target. */
  function draw(mat: ShaderMaterial, rt: WebGLRenderTarget, level: number): void {
    const prev = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    quad.material = mat;
    renderer.setRenderTarget(rt, 0, level);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev, face, mip);
  }

  function upload(pk: PackedEdges): { textures: DataTexture[] } {
    const edges = dataTexture(pk.edges, Math.max(2, 2 * pk.count), 4);
    const starts = dataTexture(pk.grid.starts, pk.grid.starts.length, 1);
    const items = dataTexture(pk.grid.items, Math.max(1, pk.grid.items.length), 1);
    const u = baseMat.uniforms;
    u.uEdges.value = edges.tex; u.uEdgesW.value = edges.w;
    u.uStarts.value = starts.tex; u.uStartsW.value = starts.w;
    u.uItems.value = items.tex; u.uItemsW.value = items.w;
    (u.uGrid.value as Vector2).set(pk.grid.nx, pk.grid.ny);
    (u.uRect.value as Vector2).set(pk.rect.wMm, pk.rect.hMm);
    return { textures: [edges.tex, starts.tex, items.tex] };
  }

  function bake(req: BakeRequest): BakedMaps | null {
    const { built, surface } = req;
    const arr = built.arrangement;
    if (arr.rect === null) return null;
    const rect = { wMm: arr.rect.wMm, hMm: arr.rect.hMm };
    const extent = extentOf(surface, rect);
    const size = req.sizePx ?? previewSize(rect, extent);
    const extentMm: [number, number] = [rect.wMm * extent[0], rect.hMm * extent[1]];
    const levels = Math.floor(Math.log2(Math.max(size[0], size[1]))) + 1;
    const texelMm = (k: number): number => { const [w, h] = levelSize(size, k); return Math.max(extentMm[0] / w, extentMm[1] / h); };
    const subs = (k: number): number => Math.min(S_MAX, Math.max(S, Math.ceil(texelMm(k) / reachMm(surface))));
    const footprint = (k: number): number => texelMm(k) / subs(k);
    const reach = (k: number): number => reachMm(surface) + footprint(k) / 2;

    const first = packFor(built, reach(0));
    if (first === null) return null;
    // Terrazzo's swatches first: the tile swatch is a bake of its own, through the same passes.
    const tz = req.material?.type === 'terrazzo' ? req.material : null;
    const swatches = tz ? swatchesFor(tz, req, tz.poured ? extentMm : tzSlab(extentMm)) : [];
    const sc = sceneOf(arr);

    const targets = {} as Record<MapName, WebGLRenderTarget>;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    for (const { name, format, type, nearest } of MAPS) {
      const rt = new WebGLRenderTarget(size[0], size[1], {
        type, format, depthBuffer: false, generateMipmaps: false,
        minFilter: nearest ? NearestMipmapNearestFilter : LinearMipmapLinearFilter, magFilter: nearest ? NearestFilter : LinearFilter,
        wrapS: RepeatWrapping, wrapT: RepeatWrapping,
        anisotropy: nearest ? 1 : maxAniso, // the most the GPU has; three sets it when the target is set up
      });
      rt.texture.mipmaps = new Array(levels).fill({}) as never; // three sizes the storage from this
      targets[name] = rt;
    }
    const base = new WebGLRenderTarget(size[0], size[1], { type: FloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: false, minFilter: NearestFilter, magFilter: NearestFilter });

    // The marble: pieces once per bake, veins cached; the pass draws level 0, coarser levels are box means of it.
    // Paint: a piece with a plain slot is flat; one with a stone slot, or unpainted under a material, is stone.
    // A tile-source chip carries the floor's paint inside its swatch; on the floor that paint would hide the terrazzo.
    const paint = tz?.chips.some(c => c.source === 'tile') ? [] : req.paint ?? [];
    const painted = paint.some(p => p !== null);
    const stoneAt = (pp: number): boolean => { const p = paint[pp] ?? null; return p === null ? req.material != null : p.material === 'stone'; };
    // Under terrazzo, a stone slot is the terrazzo tinted by its colour (over the binder's).
    const marbleReq = req.material?.type === 'marble' ? req.material : null;
    const mt = tz ? null : marbleReq ?? (painted && arr.classified.physicalPieces.some((_, i) => stoneAt(i)) ? MARBLE_DEFAULT : null);
    const pass = tz ? tzMat : mt ? marbleMat : painted ? flatMat : null;
    let marble: WebGLRenderTarget | null = null, marble2: WebGLRenderTarget | null = null;
    // Terrazzo's height offset (chip relief, air holes), ping-ponged down the levels like the marble.
    let relief: WebGLRenderTarget | null = null, relief2: WebGLRenderTarget | null = null;
    let marbleTex: DataTexture[] = [];
    const albedoPass = pass ? albedoMarbleMat : albedoMat, surfacePass = pass ? surfaceMarbleMat : surfaceMat;
    if (pass) {
      try {
        const slab = tz ? tzSlab(extentMm) : slabSize(extentMm);
        // Terrazzo windows turn freely: chips have no flow.
        const pk = packPieces(arr, extentMm, tz ? { seed: tz.seed, flowDeg: 0, alignment: 1 } : mt ?? MARBLE_DEFAULT, slab);
        const grey = srgbToLinear(PLACEHOLDER.piece.srgb / 255);
        const pt = new Float32Array(4 * pk.instanceCount);
        for (let i = 0; i < pk.instanceCount; i++) {
          const pp = pk.pieceOfInstance[i], p = paint[pp] ?? null;
          if (p !== null && p.material === 'plain') pt.set([...linearColour(p.colour), 1], 4 * i);
          else if (!stoneAt(pp)) pt.set([grey, grey, grey, 1], 4 * i); // unpainted without a material: the placeholder
          else pt.set([...(p === null ? [1, 1, 1] : stoneTint(p.colour, tz ? tz.binder.colour : (mt ?? MARBLE_DEFAULT).colours.base)), 0], 4 * i);
        }
        marbleTex = uploadPieces(pk, pt, req.debugInstances === true);
        if (tz) {
          let wraps = tz.poured;
          for (let i = 0; i < pk.instanceCount; i++) wraps ||= pk.instances[8 * i + 4] > 0.5;
          // The field's texels: about ¾ of the finest texel, not under 0.3 mm (the smallest chips are mm wide).
          const fieldMm = Math.max(0.75 * texelMm(0), 0.3);
          // Poured, every piece reads the extent's field: the slab's would go unread.
          const cf1 = wraps ? chipFieldFor(tz, extentMm, fieldMm) : null;
          const cf = tz.poured && cf1 ? cf1 : chipFieldFor(tz, slab, fieldMm);
          uploadTerrazzo(tz, cf, cf1 ?? cf, slab, wraps ? extentMm : slab, swatches, texelMm(0));
        }
        if (mt) {
          let wraps = false;
          for (let i = 0; i < pk.instanceCount; i++) wraps ||= pk.instances[8 * i + 4] > 0.5;
          // Pieces that wrap the texture read a network periodic on the extent; grown only when there are some.
          const vk = veinsFor(mt, slab);
          const vk1 = wraps ? veinsFor(mt, extentMm) : vk;
          marbleTex.push(...uploadMarble(mt, vk, vk1));
          // Fields at about ¾ of the finest texel, at most 4096 a side.
          const fieldMm = Math.max(0.75 * texelMm(0), slab[0] / 4096, slab[1] / 4096);
          const fd = fieldFor(mt, slab, fieldMm);
          const fd1 = wraps ? fieldFor(mt, extentMm, fieldMm, bedDirFor(mt.flowDeg)) : fd;
          const mu = marbleMat.uniforms;
          mu.uFieldG.value = fd.g.texture; mu.uFieldV.value = fd.v.texture;
          mu.uFieldG1.value = fd1.g.texture; mu.uFieldV1.value = fd1.v.texture;
          mu.uFieldMm.value = fieldMm;
        }
        const marbleTarget = (): WebGLRenderTarget => new WebGLRenderTarget(size[0], size[1], { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: false, minFilter: NearestFilter, magFilter: NearestFilter });
        marble = marbleTarget();
        if (levels > 1) marble2 = marbleTarget();
        if (tz && (tz.relief !== 0 || tz.binder.holes > 0)) { relief = marbleTarget(); if (levels > 1) relief2 = marbleTarget(); }
      } catch (e) {
        for (const t of marbleTex) t.dispose();
        for (const { name } of MAPS) targets[name].dispose();
        base.dispose();
        marble?.dispose(); marble2?.dispose(); relief?.dispose(); relief2?.dispose();
        throw e;
      }
    }

    const cut = profileCut(surface);
    const u = baseMat.uniforms;
    u.uGroutHalf.value = surface.groutMm / 2; u.uDepth.value = surface.groutDepthMm; u.uBevel.value = surface.bevelMm;
    u.uProfile.value = cut.profile; u.uTc.value = cut.tc;
    heightMat.uniforms.uBase.value = albedoMat.uniforms.uBase.value = surfaceMat.uniforms.uBase.value = base.texture;
    normalMat.uniforms.uHeight.value = aoMat.uniforms.uHeight.value = targets.height.texture;
    (aoMat.uniforms.uExtent.value as Vector2).set(extentMm[0], extentMm[1]);

    try {
      for (let k = 0; k < levels; k++) {
        const [w, h] = levelSize(size, k);
        const data = upload(k === 0 ? first : packEdges(sc, arr.period, rect, reach(k)));
        (u.uTexel.value as Vector2).set(extentMm[0] / w, extentMm[1] / h);
        u.uFoot.value = footprint(k);
        u.uS.value = subs(k);
        base.viewport.set(0, 0, w, h);
        try {
          draw(baseMat, base, 0);
          if (marble) {
            // The marble pass at level 0 only; each coarser level is the 2×2 mean of the one above, ping-ponged
            // between two targets. At coarse levels every sub-sample walks a whole vein bin, and a slider drag
            // queued seconds of GPU work.
            const dst = k % 2 === 1 ? marble2! : marble;
            if (k === 0) { marble.viewport.set(0, 0, w, h); draw(pass!, marble, 0); }
            else {
              const [pw, ph] = levelSize(size, k - 1);
              marbleDownMat.uniforms.uSrc.value = (k % 2 === 1 ? marble : marble2!).texture;
              (marbleDownMat.uniforms.uSrcSize.value as Vector2).set(pw, ph);
              dst.viewport.set(0, 0, w, h);
              draw(marbleDownMat, dst, 0);
            }
            albedoMarbleMat.uniforms.uMarble.value = surfaceMarbleMat.uniforms.uMarble.value = dst.texture;
          }
          if (relief) {
            const dst = k % 2 === 1 ? relief2! : relief;
            if (k === 0) { relief.viewport.set(0, 0, w, h); draw(reliefMat, relief, 0); }
            else {
              const [pw, ph] = levelSize(size, k - 1);
              marbleDownMat.uniforms.uSrc.value = (k % 2 === 1 ? relief : relief2!).texture;
              (marbleDownMat.uniforms.uSrcSize.value as Vector2).set(pw, ph);
              dst.viewport.set(0, 0, w, h);
              draw(marbleDownMat, dst, 0);
            }
            heightReliefMat.uniforms.uRelief.value = dst.texture;
          }
        } finally { for (const t of data.textures) t.dispose(); }
        for (const { name } of MAPS) targets[name].viewport.set(0, 0, w, h);
        draw(relief ? heightReliefMat : heightMat, targets.height, k);
        draw(albedoPass, targets.albedo, k);
        draw(surfacePass, targets.surface, k);
        for (const m of [normalMat, aoMat]) {
          m.uniforms.uLevel.value = k;
          (m.uniforms.uSize.value as Vector2).set(w, h);
          (m.uniforms.uTexel.value as Vector2).set(extentMm[0] / w, extentMm[1] / h);
        }
        draw(normalMat, targets.normal, k); // from height level k, drawn above
        draw(aoMat, targets.ao, k);
      }
    } catch (e) {
      for (const { name } of MAPS) targets[name].dispose();
      throw e;
    } finally {
      for (const { name } of MAPS) targets[name].viewport.set(0, 0, size[0], size[1]);
      u.uEdges.value = u.uStarts.value = u.uItems.value = null;
      heightMat.uniforms.uBase.value = albedoMat.uniforms.uBase.value = surfaceMat.uniforms.uBase.value = null;
      normalMat.uniforms.uHeight.value = aoMat.uniforms.uHeight.value = null;
      base.dispose();
      for (const t of marbleTex) t.dispose();
      for (const k of ['uPEdges', 'uPSides', 'uPInst', 'uPIdx', 'uVSegs', 'uVIdx', 'uFieldG', 'uFieldV', 'uFieldG1', 'uFieldV1']) marbleMat.uniforms[k].value = null;
      albedoMarbleMat.uniforms.uMarble.value = surfaceMarbleMat.uniforms.uMarble.value = null;
      marbleDownMat.uniforms.uSrc.value = null;
      marble?.dispose(); marble2?.dispose(); relief?.dispose(); relief2?.dispose();
      for (const k of ['uChipF', 'uChipF1', 'uSw0', 'uSw1', 'uSw2', 'uSw3']) tzMat.uniforms[k].value = null;
      heightReliefMat.uniforms.uRelief.value = null;
    }

    const textures = {} as Record<MapName, Texture>;
    for (const { name } of MAPS) textures[name] = targets[name].texture;

    return {
      size: [size[0], size[1]], levels, extentMm, textures,
      read(map, level) {
        if (!(level >= 0 && level < levels)) throw new RangeError(`level ${level} of ${levels}`);
        const [w, h] = levelSize(size, level);
        const out = new WebGLRenderTarget(w, h, { type: FloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: false, minFilter: NearestFilter, magFilter: NearestFilter });
        try {
          readMat.uniforms.uMap.value = targets[map].texture;
          readMat.uniforms.uLevel.value = level;
          draw(readMat, out, 0);
          const data = new Float32Array(w * h * 4);
          renderer.readRenderTargetPixels(out, 0, 0, w, h, data);
          return { w, h, data };
        } finally {
          readMat.uniforms.uMap.value = null;
          out.dispose();
        }
      },
      dispose() { for (const { name } of MAPS) targets[name].dispose(); },
    };
  }

  return {
    bake,
    async warm() {
      const s = new Scene();
      for (const m of [fieldMat, swirlMat, marbleMat, flatMat, marbleDownMat, albedoMarbleMat, surfaceMarbleMat, tzMat, reliefMat, heightReliefMat, chipFieldMat]) {
        const me = new Mesh(quad.geometry, m);
        me.frustumCulled = false;
        s.add(me);
      }
      // Under a render target, as the bakes draw: on the canvas three would build other programs (with the
      // output colour space and tone mapping), and the bake's own would still link on first use.
      const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false });
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(rt);
      try { await renderer.compileAsync(s, cam); } finally { renderer.setRenderTarget(prev); rt.dispose(); }
    },
    dispose() {
      for (const m of mats) m.dispose();
      for (const f of fieldCache) { f.g.dispose(); f.v.dispose(); }
      fieldCache = [];
      swirlTex?.dispose(); swirlTex = null;
      for (const c of chipCache) c.rt.dispose();
      chipCache = [];
      for (const w of swatchCache) w.dispose();
      swatchCache = [];
      quad.geometry.dispose();
    },
  };
}
