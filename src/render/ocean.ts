import * as THREE from 'three';
import { Rng } from '../core/rng';
import type { Terrain } from '../sim/terrain';
import { G, NOISE_GLSL, SKY_GLSL, SKY_UNIFORMS, WAVE_GLSL, WAVE_UNIFORMS, pick } from './shared';

const S0 = 64, LEVELS = 11, MAX = 700, RANGE = 3;

/** Kachelbare Detailnormalen (RG = Neigung, B = Höhe) aus periodischen Sinuswellen. */
function detailTexture(): THREE.DataTexture {
  const n = 256, r = new Rng(5), h = new Float32Array(n * n);
  const w = Array.from({ length: 46 }, () => {
    const f = 2 + Math.floor(Math.pow(r.next(), 1.6) * 22), a = r.range(-1.35, 1.35);
    return { x: Math.round(f * Math.cos(a)), y: Math.round(f * Math.sin(a)), p: r.next() * 6.28, a: 1 / Math.pow(f, 1.05) };
  });
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let v = 0;
    for (const q of w) { const s = Math.sin(((q.x * x + q.y * y) / n) * Math.PI * 2 + q.p); v += q.a * (1 - Math.abs(s)) * 1.6 + q.a * s * 0.5; }
    h[y * n + x] = v;
  }
  const d = new Uint8Array(n * n * 4), at = (x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)];
  let lo = Infinity, hi = -Infinity; for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    d[i] = Math.max(0, Math.min(255, 128 + (at(x + 1, y) - at(x - 1, y)) * 210));
    d[i + 1] = Math.max(0, Math.min(255, 128 + (at(x, y + 1) - at(x, y - 1)) * 210));
    d[i + 2] = ((at(x, y) - lo) / (hi - lo)) * 255; d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
let detail: THREE.DataTexture | null = null;

/** Wasseroberfläche als instanzierter Quadtree (CDLOD): fein am Bug, grob am Horizont, ohne Risse. */
export class Ocean {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private inst = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private frustum = new THREE.Frustum(); private pm = new THREE.Matrix4(); private box = new THREE.Box3();
  /** Höchste mögliche Welle, für das Aussortieren unsichtbarer Kacheln. */
  private amp = 9;
  private count = 0; private lod = 1;
  private shore: THREE.DataTexture | null = null;

  constructor(private scene: THREE.Scene, grid: number, high: boolean) {
    const g = new THREE.InstancedBufferGeometry(), pos: number[] = [], idx: number[] = [], n = grid;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(i / n, 0, j / n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.setAttribute('aTile', this.inst);
    detail ??= detailTexture();
    const m = new THREE.ShaderMaterial({
      defines: high ? { HIGH: 1 } : {},
      uniforms: { ...WAVE_UNIFORMS(), ...SKY_UNIFORMS(), ...pick('uWind'), uDetail: { value: detail }, uShore: { value: null }, uExtent: { value: 0 }, uGrid: { value: n }, uFoam: { value: 0.4 }, uRain: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec3 aTile; uniform float uGrid; varying vec3 vW; varying vec2 vP; varying float vD; varying float vH;
        ${WAVE_GLSL}
        void main(){
          vec2 g = position.xz, p = aTile.xy + g * aTile.z;
          float d = distance(vec3(p.x, 0.0, p.y), uCam) * uLod, r = aTile.z * ${RANGE.toFixed(1)};
          float k = clamp((d - r * 0.75) / (r * 0.23), 0.0, 1.0);
          p -= fract(g * uGrid * 0.5) * 2.0 / uGrid * aTile.z * k;
          float dist = distance(vec3(p.x, 0.0, p.y), uCam);
          vec3 o = waveOffset(p, dist);
          vP = p; vH = o.y; vW = vec3(p.x + o.x, o.y, p.y + o.z); vD = dist;
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vW; varying vec2 vP; varying float vD; varying float vH;
        uniform sampler2D uDetail, uShore; uniform float uExtent, uFoam, uRain; uniform vec2 uWind;
        ${WAVE_GLSL} ${SKY_GLSL} ${NOISE_GLSL}
        vec3 lay(vec2 p, float k, float c, float s){ mat2 m = mat2(c, s, -s, c); vec3 t = texture2D(uDetail, m * p * k).xyz; return vec3((t.xy - 0.502) * m, t.z); }
        void main(){
          vec3 V = normalize(uCam - vW);
          float dist = length(uCam - vW), ld = dist * uLod;
          vec2 sl = vec2(0.0); float crest = 0.0;
          for(int i=0;i<6;i++){ vec4 a=uWaveA[i]; float A=uWaveB[i].x*uSea*waveFade(a.z,dist,42.0); float ph=a.z*dot(a.xy,vP)-a.w*uTime+uWaveB[i].y;
            sl += a.xy*a.z*A*cos(ph); crest += a.z*A*sin(ph); }
          vec2 w = normalize(uWind + 0.001);
          // Jede Lage gedreht, damit sich die Kacheln nie zu einem Raster decken
          vec3 d1 = lay(vP + w*uTime*0.8, 0.0127, 0.82, 0.572), d2 = lay(vP + w*uTime*0.65, 0.0313, -0.36, 0.933);
          vec2 ds = d1.xy*1.1 + d2.xy;
          #ifdef HIGH
            vec3 d3 = lay(vP + w*uTime*0.48, 0.0931, 0.97, -0.243); ds += d3.xy*0.9*(1.0-smoothstep(60.0,420.0,ld));
            vec3 d0 = lay(vP + w*uTime*0.76, 0.00223, 0.54, 0.842); ds += d0.xy*0.55;
          #endif
          float rough = min(0.18 + uSea * 0.24, 0.78);
          sl += ds * rough * mix(1.0, 0.5, smoothstep(500.0, 7000.0, ld));
          if (uRain > 0.05) sl += (vec2(hash21(floor(vP*3.0)+floor(uTime*14.0)), hash21(floor(vP*3.0)+7.0+floor(uTime*14.0)))-0.5)*uRain*0.22*(1.0-smoothstep(20.0,160.0,ld));
          vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y));
          float nv = max(dot(N, V), 0.02);
          // Fresnel mit Rauigkeitskorrektur: ferne See wirkt nicht wie ein Spiegel
          float sg = rough * mix(0.25, 0.85, smoothstep(200.0, 6000.0, ld));
          float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0 * exp(-1.9 * sg)) / (1.0 + 13.0 * pow(sg, 1.5));
          vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.02 + sg * 0.12; R = normalize(R);
          vec3 sky = mix(skyBase(R), mix(uHorizon, uZenith, 0.55) * 0.75, uCloud * 0.55);
          float day = 1.0 - uNight * 0.75, sunUp = clamp(uSunDir.y * 3.0, 0.15, 1.0);
          vec3 lightC = (uHorizon * 0.55 + uZenith * 0.5) * day + uSunColor * 0.35 * sunUp;
          vec3 deep = vec3(0.008, 0.050, 0.075) * lightC * 1.5;
          // Durchleuchtete Wellenkämme gegen die Sonne
          float sss = pow(max(dot(V, -uSunDir) * 0.5 + 0.5, 0.0), 3.0) * clamp(vH * 0.28 + 0.35, 0.0, 1.0);
          vec3 body = deep + vec3(0.02, 0.17, 0.15) * (0.10 + sss * 0.55 + clamp(crest, 0.0, 1.0) * 0.25) * lightC;
          float foam = 0.0;
          if (uExtent > 0.0) {
            float h = texture2D(uShore, vP / (2.0 * uExtent) + 0.5).r;
            float shallow = smoothstep(-26.0, -1.0, h);
            vec3 sand = vec3(0.10, 0.36, 0.34) * lightC * 0.62;
            body = mix(body, sand, shallow * 0.75);
            float sh = smoothstep(-7.0, -0.5, h + sin(uTime * 0.7 + h * 0.9 + vnoise(vP * 0.02) * 6.0) * 1.3);
            foam += sh * smoothstep(0.32, 0.7, d1.z * 0.5 + d2.z * 0.6);
          }
          vec3 c = mix(body, sky, F);
          // Sonnenglitzern
          vec3 H = normalize(V + uSunDir); float m = 0.018 + sg * 0.16 + smoothstep(0.0, 9000.0, ld) * 0.02;
          float nh = max(dot(N, H), 0.0), m2 = m * m, q = nh * nh * (m2 - 1.0) + 1.0;
          float D = min(m2 / (3.14159 * q * q), 60.0);
          c += uSunColor * D * (0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0)) * (1.0 - uCloud * 0.72) * 1.15;
          // Schaumkronen
          float cap = smoothstep(0.30, 0.78, crest * (0.65 + uFoam) + (d1.z - 0.5) * 0.55) * min(uFoam, 1.0);
          // Im Sturm zieht der Wind Gischt in langen Streifen über die See
          float gale = smoothstep(1.0, 1.4, uFoam); if (gale > 0.0) { vec2 q = vec2(dot(vP, w), dot(vP, vec2(-w.y, w.x))); foam += gale * smoothstep(0.60, 0.80, vnoise(vec2(q.x * 0.012 - uTime * 0.25, q.y * 0.16)) * 0.65 + d2.z * 0.45) * 0.5 * (1.0 - smoothstep(900.0, 3800.0, ld)); }
          foam += cap * smoothstep(0.36, 0.72, d2.z * 0.75 + d1.z * 0.4) * (1.0 - smoothstep(1500.0, 5200.0, ld));
          vec3 fc = (uHorizon * 0.75 + uSunColor * 0.45 * sunUp) * mix(1.0, 0.55, uNight);
          c = mix(c, fc, clamp(foam, 0.0, 0.88));
          c = mix(c, hazeColor(-V), fogAmount(dist));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 0;
    scene.add(this.mesh);
  }

  /** Küstenlinie aus dem Gelände: flaches Wasser und Brandung. */
  setTerrain(t: Terrain | null) {
    this.shore?.dispose(); this.shore = null;
    const u = this.mesh.material.uniforms;
    if (!t || t.empty) { u.uExtent.value = 0; return; }
    const n = t.n, half = new Uint16Array(n * n);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(t.h[i]);
    this.shore = new THREE.DataTexture(half, n, n, THREE.RedFormat, THREE.HalfFloatType);
    this.shore.minFilter = this.shore.magFilter = THREE.LinearFilter; this.shore.needsUpdate = true;
    u.uShore.value = this.shore; u.uExtent.value = t.extent;
  }

  update(camera: THREE.PerspectiveCamera, sea: number, rain: number) {
    const u = this.mesh.material.uniforms;
    u.uFoam.value = Math.min(1.5, sea * 1.05); u.uRain.value = rain;
    this.lod = 1 / camera.zoom; G.uLod.value = this.lod;
    this.frustum.setFromProjectionMatrix(this.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.count = 0; this.amp = Math.max(4, G.uSea.value * 3.2);
    const root = S0 * 2 ** (LEVELS - 1);
    for (let i = -1; i < 1; i++) for (let j = -1; j < 1; j++) this.visit(i * root, j * root, root, LEVELS - 1, camera.position);
    this.mesh.geometry.instanceCount = this.count;
    this.inst.clearUpdateRanges(); this.inst.addUpdateRange(0, this.count * 3); this.inst.needsUpdate = true;
  }
  private visit(x: number, z: number, s: number, l: number, c: THREE.Vector3) {
    const a = this.amp, b = a * 0.75; this.box.min.set(x - b, -a, z - b); this.box.max.set(x + s + b, a, z + s + b);
    if (!this.frustum.intersectsBox(this.box)) return;
    if (l > 0) {
      const dx = Math.max(x - c.x, 0, c.x - x - s), dz = Math.max(z - c.z, 0, c.z - z - s);
      if (Math.hypot(dx, dz, c.y) * this.lod < (s / 2) * RANGE) {
        const h = s / 2;
        this.visit(x, z, h, l - 1, c); this.visit(x + h, z, h, l - 1, c); this.visit(x, z + h, h, l - 1, c); this.visit(x + h, z + h, h, l - 1, c);
        return;
      }
    }
    if (this.count < MAX) this.inst.setXYZ(this.count++, x, z, s);
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.shore?.dispose(); }
}
