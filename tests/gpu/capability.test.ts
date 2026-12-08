import { describe, expect, test } from 'vitest';
import {
  DoubleSide,
  FloatType,
  Mesh,
  NearestFilter,
  NearestMipmapNearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';

const VERT = `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** A full-screen quad drawing `material`; dispose() frees its geometry and material. */
function quad(material: ShaderMaterial): { scene: Scene; dispose(): void } {
  const scene = new Scene();
  const mesh = new Mesh(new PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return { scene, dispose() { mesh.geometry.dispose(); material.dispose(); } };
}

function constant(rgba: string): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: VERT,
    side: DoubleSide,
    fragmentShader: `void main() { pc_fragColor = vec4(${rgba}); }`,
  });
}

/** Frees the renderer and loses its context. */
function close(renderer: WebGLRenderer): void {
  renderer.dispose();
  renderer.forceContextLoss();
}

describe('gpu capability', () => {
  test('webgl2 with float render targets', () => {
    const gl = document.createElement('canvas').getContext('webgl2');
    expect(gl).not.toBeNull();
    try {
      console.log('RENDERER', gl!.getParameter(gl!.RENDERER));
      expect(gl!.getExtension('EXT_color_buffer_float')).not.toBeNull();
    } finally { gl!.getExtension('WEBGL_lose_context')?.loseContext(); }
  });

  test('three renders a float target and reads it back exactly', () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    const rt = new WebGLRenderTarget(4, 4, { type: FloatType, format: RGBAFormat });
    const q = quad(constant('0.25, -2.5, 1000.5, 1.0'));
    try {
      renderer.setRenderTarget(rt);
      renderer.render(q.scene, cam);
      const out = new Float32Array(4 * 4 * 4);
      renderer.readRenderTargetPixels(rt, 0, 0, 4, 4, out);
      renderer.setRenderTarget(null);
      for (let i = 0; i < 16; i++) {
        expect(Array.from(out.subarray(i * 4, i * 4 + 4))).toEqual([0.25, -2.5, 1000.5, 1]);
      }
    } finally {
      q.dispose();
      rt.dispose();
      close(renderer);
    }
  });

  test('a chosen mip level is written without generated mips', () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    // Mechanism (a): mip storage on a render target, one level drawn at a time.
    const rt = new WebGLRenderTarget(8, 8, {
      type: FloatType,
      format: RGBAFormat,
      generateMipmaps: false,
      minFilter: NearestMipmapNearestFilter,
      magFilter: NearestFilter,
    });
    const probe = new WebGLRenderTarget(1, 1, { type: FloatType, format: RGBAFormat });
    try {
      // three sizes the texture storage from mipmaps.length (4 levels: 8, 4, 2, 1).
      rt.texture.mipmaps = [{}, {}, {}, {}] as never;
      for (let level = 0; level < 3; level++) {
        const q = quad(constant(`${level + 1}.0, 0.0, 0.0, 1.0`));
        renderer.setRenderTarget(rt, 0, level);
        renderer.render(q.scene, cam);
        q.dispose();
      }
      renderer.setRenderTarget(null);

      const out = new Float32Array(4);
      for (let level = 0; level < 3; level++) {
        const q = quad(new ShaderMaterial({
          vertexShader: VERT,
          side: DoubleSide,
          uniforms: { t: { value: rt.texture } },
          fragmentShader: `uniform highp sampler2D t;
            void main() { pc_fragColor = textureLod(t, vec2(0.5), ${level}.0); }`,
        }));
        renderer.setRenderTarget(probe);
        renderer.render(q.scene, cam);
        renderer.readRenderTargetPixels(probe, 0, 0, 1, 1, out);
        q.dispose();
        expect(out[0]).toBe(level + 1);
      }
      renderer.setRenderTarget(null);
    } finally {
      probe.dispose();
      rt.dispose();
      close(renderer);
    }
  });
});
