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
import { ALBEDO_FRAG, AO_FRAG, BASE_FRAG, HEIGHT_FRAG, NORMAL_FRAG, PROFILE, QUAD_VERT, READ_FRAG, SURFACE_FRAG } from './shaders';

export type MapName = 'height' | 'albedo' | 'surface' | 'normal' | 'ao'; // surface: G roughness, B metal (three.js's own channels)
export interface BakeRequest { built: Built; surface: Surface; sizePx?: [number, number] } // default previewSize
export interface BakedMaps {
  size: [number, number]; levels: number; extentMm: [number, number];
  textures: Record<MapName, Texture>;           // RepeatWrapping, LinearMipmapLinearFilter and max anisotropy (height: nearest), our own levels
  read(map: MapName, level: number): { w: number; h: number; data: Float32Array }; // RGBA floats, row 0 = mm y 0
  dispose(): void;
}
export interface Baker { bake(req: BakeRequest): BakedMaps | null; dispose(): void } // null: no rectangular period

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
  const levelUniforms = (): Record<string, IUniform> => ({
    uHeight: { value: null }, uLevel: { value: 0 }, uSize: { value: new Vector2() }, uTexel: { value: new Vector2() },
  });
  const normalMat = material(NORMAL_FRAG, levelUniforms());
  const aoMat = material(AO_FRAG, { ...levelUniforms(), uExtent: { value: new Vector2() } });
  const readMat = material(READ_FRAG, { uMap: { value: null }, uLevel: { value: 0 } });
  const mats = [baseMat, heightMat, albedoMat, surfaceMat, normalMat, aoMat, readMat];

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
        try { draw(baseMat, base, 0); } finally { for (const t of data.textures) t.dispose(); }
        for (const { name } of MAPS) targets[name].viewport.set(0, 0, w, h);
        draw(heightMat, targets.height, k);
        draw(albedoMat, targets.albedo, k);
        draw(surfaceMat, targets.surface, k);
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
    dispose() {
      for (const m of mats) m.dispose();
      quad.geometry.dispose();
    },
  };
}
