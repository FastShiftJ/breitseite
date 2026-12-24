import * as THREE from 'three';
import { fbm } from '../core/rng';
import { SKY_GLSL, SKY_UNIFORMS, WAVE_GLSL, WAVE_UNIFORMS, pick } from './shared';

export const TEX = { smoke: 0, fire: 1, plume: 2, foam: 3 } as const;
/** Billboard, aufrechte Wassersäule, flach auf dem Wasser, entlang der Bewegung gestreckter Funke. */
export const SHAPE = { sprite: 0, plume: 1, flat: 2, spark: 3 } as const;

export interface Particle {
  x: number; y: number; z: number; vx?: number; vy?: number; vz?: number;
  life: number; delay?: number; s0: number; s1: number; gravity?: number; drag?: number;
  r: number; g: number; b: number; a: number;
  /** 0 = deckend beleuchtet (Rauch), 1 = selbstleuchtend additiv (Feuer). */
  glow?: number; tex?: number; shape?: number; wind?: number;
}

function atlas(): THREE.Texture {
  const n = 256, c = document.createElement('canvas'); c.width = c.height = n * 2;
  const x = c.getContext('2d')!, img = x.createImageData(n * 2, n * 2), d = img.data;
  const put = (tx: number, ty: number, f: (u: number, v: number) => [number, number]) => {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const [a, l] = f(i / n, j / n), k = ((ty * n + j) * n * 2 + tx * n + i) * 4;
      d[k] = d[k + 1] = d[k + 2] = 255 * Math.min(1, Math.max(0, l)); d[k + 3] = 255 * Math.min(1, Math.max(0, a));
    }
  };
  const sm = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  put(0, 0, (u, v) => { const r = Math.hypot(u - 0.5, v - 0.5) * 2, q = fbm(u * 5, v * 5, 3, 5), q2 = fbm(u * 11, v * 11, 8, 4); return [sm(1, 0.25, r + (q - 0.5) * 1.1) * (0.72 + q2 * 0.4), 0.45 + q * 0.5 + (0.5 - v) * 0.5]; });
  put(1, 0, (u, v) => { const r = Math.hypot(u - 0.5, v - 0.5) * 2, q = fbm(u * 7, v * 7, 21, 5); return [sm(1, 0.0, r + (q - 0.5) * 1.3), 0.4 + sm(0.9, 0.1, r) * 0.8]; });
  put(0, 1, (u, v) => {
    const y = 1 - v, w = 0.13 + 0.26 * Math.pow(y, 0.7) + 0.05 * Math.sin(y * 9), q = fbm(u * 9, v * 3.2, 33, 5), dx = Math.abs(u - 0.5 + (fbm(v * 3, 1, 5) - 0.5) * 0.08);
    return [sm(w, w * 0.25, dx + (q - 0.5) * 0.24) * sm(1.0, 0.72, y + (q - 0.5) * 0.35) * sm(0, 0.03, y), 0.62 + q * 0.45];
  });
  put(1, 1, (u, v) => { const r = Math.hypot(u - 0.5, v - 0.5) * 2, q = fbm(u * 8, v * 8, 55, 5); return [sm(0.98, 0.5, r) * sm(0.36, 0.62, q + 0.15 * (1 - r)), 1]; });
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; t.flipY = false; return t;
}
let atlasTex: THREE.Texture | null = null;

/**
 * GPU-Partikel: die CPU schreibt nur beim Entstehen, Bewegung und Verblassen rechnet der Vertex-Shader.
 * Rauch und Feuer teilen sich dank vormultipliziertem Alpha einen einzigen instanzierten Draw Call.
 */
export class Particles {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private attrs: THREE.InstancedBufferAttribute[];
  private cur = 0; private from = 0; private wrote = 0;
  now = 0;

  constructor(scene: THREE.Scene, readonly max: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n: string, size: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * size), size).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
    this.attrs = [mk('aP', 4), mk('aV', 4), mk('aS', 4), mk('aC', 4), mk('aM', 4)];
    (this.attrs[0].array as Float32Array).fill(-1e6);
    g.instanceCount = max;
    atlasTex ??= atlas();
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      uniforms: { ...WAVE_UNIFORMS(), ...SKY_UNIFORMS(), ...pick('uWind'), uAtlas: { value: atlasTex } },
      vertexShader: /* glsl */ `
        attribute vec4 aP, aV, aS, aC, aM; // Ort+Geburt | Geschw.+Dauer | Größe0/1, Schwerkraft, Widerstand | Farbe | Textur, Form, Glühen, Wind
        uniform vec2 uWind; varying vec2 vUv; varying vec4 vC; varying float vGlow; varying vec3 vW; varying vec2 vQ; varying float vT;
        ${WAVE_GLSL}
        void main(){
          float age = uTime - aP.w, t = age / aV.w;
          if (t < 0.0 || t > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float dr = max(aS.w, 0.001), e = (1.0 - exp(-dr * age)) / dr;
          vec3 p = aP.xyz + aV.xyz * e; p.y -= 0.5 * aS.z * age * age; p.xz += uWind * aM.w * age;
          float shape = floor(aM.y + 0.5), size = mix(aS.x, aS.y, shape < 0.5 ? 1.0 - (1.0 - t) * (1.0 - t) : t), seed = fract(aP.w * 7.31 + aP.x * 0.13);
          vec2 q = position.xy; vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float fade = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.45, 1.0, t));
          if (shape < 0.5) {
            float a = seed * 6.283 + age * (seed - 0.5) * 0.5; q = mat2(cos(a), -sin(a), sin(a), cos(a)) * q;
            p += (right * q.x + up * q.y) * size;
          } else if (shape < 1.5) {
            // Wassersäule: schnell hoch, langsam in sich zusammenfallend
            float h = aS.y * (1.0 - pow(1.0 - min(t * 2.6, 1.0), 3.0)) * (1.0 - 0.5 * smoothstep(0.35, 1.0, t)), w = aS.x * (0.55 + t * 0.95);
            vec3 side = normalize(vec3(right.x, 0.0, right.z)) * (seed > 0.5 ? 1.0 : -1.0);
            p += side * q.x * w; p.y += (q.y + 0.5) * h - 1.0; fade = 1.0 - smoothstep(0.42, 1.0, t);
          } else if (shape < 2.5) {
            float a = seed * 6.283; q = mat2(cos(a), -sin(a), sin(a), cos(a)) * q; p.xz += q * size;
            float d = distance(p, uCam); p.y = waveY(p.xz, d) + 0.35 + d * 0.0009;
          } else {
            vec3 v = aV.xyz * exp(-dr * age); v.y -= aS.z * age; vec3 dir = normalize(v), s = normalize(cross(dir, normalize(uCam - p)));
            p += s * q.x * size + dir * q.y * size * 9.0;
          }
          vW = p; vT = t; vQ = position.xy * 2.0;
          vec2 cell = vec2(mod(aM.x, 2.0), floor(aM.x * 0.5)); vUv = (cell + vec2(position.x + 0.5, 0.5 - position.y) * 0.98 + 0.01) * 0.5;
          vC = vec4(aC.rgb, aC.a * fade); vGlow = aM.z;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas; uniform vec3 uCam; varying vec2 vUv; varying vec4 vC; varying float vGlow; varying vec3 vW; varying vec2 vQ; varying float vT;
        ${SKY_GLSL}
        void main(){
          vec4 t = texture2D(uAtlas, vUv); float a = t.a * vC.a; if (a < 0.004) discard;
          vec3 d = vW - uCam; float dist = length(d); d /= dist;
          float side = dot(normalize(vec3(vQ, 0.6)), (viewMatrix * vec4(uSunDir, 0.0)).xyz) * 0.5 + 0.5, back = pow(max(dot(d, uSunDir), 0.0), 6.0);
          vec3 lit = vC.rgb * t.r * (uHorizon * 0.62 + uZenith * 0.25 + uSunColor * (0.18 + side * 0.62 + back * 0.6));
          vec3 em = vC.rgb * (0.35 + t.r) * mix(1.0, 0.25, vT);
          vec3 c = mix(lit, em, vGlow); c = mix(c, hazeColor(d), fogAmount(dist) * (1.0 - vGlow * 0.6));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - vGlow * 0.92));
        }`,
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    scene.add(this.mesh);
  }
  spawn(p: Particle) {
    const i = this.cur, [P, V, S, C, M] = this.attrs;
    P.setXYZW(i, p.x, p.y, p.z, this.now + (p.delay ?? 0)); V.setXYZW(i, p.vx ?? 0, p.vy ?? 0, p.vz ?? 0, p.life);
    S.setXYZW(i, p.s0, p.s1, p.gravity ?? 0, p.drag ?? 0.6); C.setXYZW(i, p.r, p.g, p.b, p.a);
    M.setXYZW(i, p.tex ?? 0, p.shape ?? 0, p.glow ?? 0, p.wind ?? 0);
    this.cur = (i + 1) % this.max; this.wrote++;
  }
  flush() {
    if (!this.wrote) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      if (this.wrote < this.max) {
        const end = this.from + this.wrote;
        a.addUpdateRange(this.from * 4, (Math.min(end, this.max) - this.from) * 4);
        if (end > this.max) a.addUpdateRange(0, (end - this.max) * 4);
      }
      a.needsUpdate = true;
    }
    this.from = this.cur; this.wrote = 0;
  }
  clear() { (this.attrs[0].array as Float32Array).fill(-1e6); this.attrs[0].clearUpdateRanges(); this.attrs[0].needsUpdate = true; }
}
