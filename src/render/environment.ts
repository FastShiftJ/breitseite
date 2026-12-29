import * as THREE from 'three';
import { DEG, clamp, lerp, smooth } from '../core/math';
import { G, NOISE_GLSL, SKY_GLSL, SKY_UNIFORMS, pick } from './shared';

export interface Atmosphere { hour: number; cloud: number; fog: number; rain: number; night: number; visibility: number; sea: number; windX: number; windZ: number; /** Aufhellung durch einen Blitz, 0..1. */ flash?: number }

interface Pal { el: number; zenith: string; horizon: string; glow: string; sun: string; sunI: number; hemi: number; ground: string }
/** Farbstimmung nach Sonnenhöhe in Grad. */
const PALETTE: Pal[] = [
  { el: -12, zenith: '#0a1430', horizon: '#22344f', glow: '#2e3c5a', sun: '#93aedd', sunI: 1.25, hemi: 1.15, ground: '#122033' },
  { el: -4, zenith: '#122043', horizon: '#4c4a63', glow: '#b5603f', sun: '#93a3cf', sunI: 1.05, hemi: 1.0, ground: '#101a28' },
  { el: 2, zenith: '#2a4470', horizon: '#c08a72', glow: '#ff8a3c', sun: '#ff8d45', sunI: 2.6, hemi: 1.0, ground: '#1c2834' },
  { el: 9, zenith: '#3d6596', horizon: '#dcb794', glow: '#ffb566', sun: '#ffbe7d', sunI: 3.6, hemi: 1.25, ground: '#24343f' },
  { el: 22, zenith: '#336aa8', horizon: '#b9cbd6', glow: '#ffe0b0', sun: '#ffe3bd', sunI: 4.0, hemi: 1.45, ground: '#2a4350' },
  { el: 60, zenith: '#2563ab', horizon: '#b3cfe2', glow: '#fff3da', sun: '#fff4e2', sunI: 4.3, hemi: 1.6, ground: '#2e4d5c' },
];

export class Environment {
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x223344, 1);
  readonly dome: THREE.Mesh;
  private c1 = new THREE.Color(); private c2 = new THREE.Color(); private grey = new THREE.Color();

  constructor(private scene: THREE.Scene) {
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera; c.left = c.bottom = -190; c.right = c.top = 190; c.near = 10; c.far = 1400;
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun, this.sun.target, this.hemi);
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: true,
      uniforms: { ...SKY_UNIFORMS(), ...pick('uTime', 'uWind') },
      vertexShader: 'varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.0); gl_Position=p.xyww; }',
      fragmentShader: /* glsl */ `
        varying vec3 vDir; uniform float uTime; uniform vec2 uWind; ${SKY_GLSL} ${NOISE_GLSL}
        void main(){
          vec3 d = normalize(vDir), c = skyBase(d);
          float s = max(dot(d, uSunDir), 0.0);
          c += uSunColor * smoothstep(0.99955, 0.99985, s) * 14.0 * (1.0 - uNight) * (1.0 - uCloud * 0.6);
          if (d.y > 0.0) {
            c += vec3(step(0.9975, hash21(floor(d.xz / (d.y + 0.4) * 260.0)))) * uNight * smoothstep(0.05, 0.4, d.y) * (1.0 - uCloud) * 0.6;
            // Zwei Wolkenschichten auf gekrümmter Ebene
            vec2 p = d.xz / (d.y + 0.11);
            float cov = mix(0.62, 0.20, uCloud);
            vec2 w = uWind * uTime * 0.00022;
            float n = fbm(p * 1.15 + w), n2 = fbm(p * 3.1 + w * 1.7 + n);
            float dens = smoothstep(cov, cov + 0.34, n * 0.74 + n2 * 0.26);
            float lit = clamp((n - fbm(p * 1.15 + w + uSunDir.xz * 0.16)) * 2.6 + 0.55, 0.0, 1.0);
            vec3 dark = mix(uHorizon, uZenith, 0.45) * mix(0.82, 0.5, uCloud);
            vec3 bright = mix(uHorizon * 1.05, uSunColor * 0.32 + uGlow * 0.55, 0.62) * mix(1.0, 0.62, uCloud);
            vec3 cl = mix(dark, bright, lit) + uSunColor * pow(s, 24.0) * 0.3 * (1.0 - dens);
            float high = smoothstep(0.5, 0.85, fbm(vec2(p.x * 0.5, p.y * 2.2) + w)) * 0.28;
            c = mix(c, bright, high * smoothstep(0.03, 0.3, d.y));
            c = mix(c, cl, dens * smoothstep(0.0, 0.17, d.y) * 0.94);
          }
          c = mix(c, hazeColor(d), clamp(uFogDensity * 5200.0 - 0.3, 0.0, 1.0) * exp(-max(d.y, 0.0) * 3.5));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.dome.frustumCulled = false; this.dome.renderOrder = -10;
    scene.add(this.dome);
  }

  update(a: Atmosphere, focus: THREE.Vector3) {
    const el = Math.sin(((a.hour - 6.2) / 12.8) * Math.PI) * 52 - 1.5, az = (90 + ((a.hour - 6.2) / 12.8) * 180) * DEG;
    let i = 0; while (i < PALETTE.length - 2 && el > PALETTE[i + 1].el) i++;
    const p = PALETTE[i], q = PALETTE[i + 1], t = clamp((el - p.el) / (q.el - p.el), 0, 1);
    const mix = (o: THREE.Color, k: 'zenith' | 'horizon' | 'glow' | 'sun') => o.set(p[k]).lerp(this.c1.set(q[k]), t);
    mix(G.uZenith.value, 'zenith'); mix(G.uHorizon.value, 'horizon'); mix(G.uGlow.value, 'glow'); mix(this.c2, 'sun');
    const over = smooth(0.35, 1, a.cloud), I = lerp(p.sunI, q.sunI, t) * lerp(1, 0.32, over);
    // Bedeckter Himmel entsättigt Farben
    const g = G.uHorizon.value, lum = g.r * 0.3 + g.g * 0.55 + g.b * 0.15;
    this.grey.setRGB(lum * 0.86, lum * 0.93, lum * 1.0);
    G.uHorizon.value.lerp(this.grey, over * 0.72);
    G.uZenith.value.lerp(this.grey.clone().multiplyScalar(0.62), over * 0.7);
    // Nach Sonnenuntergang übernimmt schwaches Mondlicht von der Gegenseite
    const moon = el < -2.5, e = (moon ? 32 : Math.max(el, 1.6)) * DEG, z = moon ? az - Math.PI * 0.8 : az;
    G.uSunDir.value.set(Math.sin(z) * Math.cos(e), Math.sin(e), -Math.cos(z) * Math.cos(e));
    const fade = clamp(Math.abs(el + 2.5) / 2.5, 0.12, 1);
    G.uSunColor.value.copy(this.c2).multiplyScalar(I * 0.32 * fade);
    G.uCloud.value = a.cloud; G.uNight.value = clamp(-el / 9, 0, 1);
    G.uFogDensity.value = 1.75 / (a.visibility * 1.42);
    G.uWind.value.set(a.windX, a.windZ);
    this.sun.color.copy(this.c2); this.sun.intensity = I * fade;
    this.sun.target.position.copy(focus); this.sun.position.copy(focus).addScaledVector(G.uSunDir.value, 700);
    this.hemi.color.copy(G.uZenith.value).lerp(G.uHorizon.value, 0.55); this.hemi.groundColor.set(p.ground).lerp(this.c1.set(q.ground), t);
    this.hemi.intensity = lerp(p.hemi, q.hemi, t) * 1.7;
    const gloom = smooth(0.95, 1.5, a.sea);
    if (gloom) {
      const k = 1 - gloom * 0.5; this.c1.setRGB(0.80, 0.98, 1.06); G.uHorizon.value.multiplyScalar(k).multiply(this.c1); G.uZenith.value.multiplyScalar(k * 0.8).multiply(this.c1); G.uGlow.value.multiplyScalar(k); G.uSunColor.value.multiplyScalar(1 - gloom * 0.6);
      this.sun.intensity *= 1 - gloom * 0.55; this.hemi.intensity *= 1 - gloom * 0.12;
    }
    if (a.flash) { const f = a.flash; this.hemi.intensity += f * 5; this.c1.setRGB(0.62, 0.72, 0.95); G.uHorizon.value.lerp(this.c1, f * 0.55); G.uZenith.value.lerp(this.c1, f * 0.4); }
  }
  dispose() { this.scene.remove(this.sun, this.sun.target, this.hemi, this.dome); }
}
