import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { Terrain } from '../sim/terrain';
import { Environment, type Atmosphere } from './environment';
import { Ocean } from './ocean';
import { G } from './shared';

export type Quality = 0 | 1 | 2 | 3;
export const QUALITY_NAMES = ['Niedrig', 'Mittel', 'Hoch', 'Ultra'];
export const QUALITY = [
  { ratio: 0.8, grid: 16, particles: 2600, density: 0.45, shadow: 0, bloom: false, highWater: false, lod: 0.55, blur: false },
  { ratio: 1.1, grid: 20, particles: 5200, density: 0.75, shadow: 1024, bloom: false, highWater: true, lod: 0.8, blur: true },
  { ratio: 1.5, grid: 28, particles: 9000, density: 1, shadow: 2048, bloom: true, highWater: true, lod: 1, blur: true },
  { ratio: 2, grid: 40, particles: 14000, density: 1.35, shadow: 4096, bloom: true, highWater: true, lod: 1.6, blur: true },
] as const;

/** Besitzt WebGL-Kontext, Szene, Himmel, Wasser und Nachbearbeitung. Kennt keine Spielregeln. */
export class GameRenderer {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(52, 1, 2, 60000);
  readonly env: Environment;
  ocean!: Ocean;
  quality: Quality = 2;
  private auto = true;
  get adaptive() { return this.auto; }
  set adaptive(v: boolean) { this.auto = v; if (!v && this.scale < 1) { this.scale = 1; this.resize(); } }
  /** Dynamischer Auflösungsfaktor. */
  private scale = 1; private slow = 0; private fast = 0;
  private composer: EffectComposer | null = null; private bloom: UnrealBloomPass | null = null;
  private terrain: Terrain | null = null;
  private focus = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.toneMapping = THREE.ACESFilmicToneMapping; this.gl.toneMappingExposure = 0.92;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.info.autoReset = false;
    this.env = new Environment(this.scene);
    addEventListener('resize', () => this.resize());
  }
  get q() { return QUALITY[this.quality]; }

  setQuality(q: Quality) {
    this.quality = q; this.scale = 1;
    this.ocean?.dispose();
    this.ocean = new Ocean(this.scene, this.q.grid, this.q.highWater); this.ocean.setTerrain(this.terrain);
    this.gl.shadowMap.enabled = this.q.shadow > 0; this.env.sun.castShadow = this.q.shadow > 0;
    if (this.q.shadow) { this.env.sun.shadow.mapSize.set(this.q.shadow, this.q.shadow); this.env.sun.shadow.map?.dispose(); this.env.sun.shadow.map = null; }
    this.composer?.dispose(); this.composer = null; this.bloom = null;
    if (this.q.bloom) {
      const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.gl, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.32, 0.55, 1.05); this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
  }
  setTerrain(t: Terrain | null) { this.terrain = t; this.ocean.setTerrain(t); }

  resize() {
    const w = innerWidth, h = innerHeight, r = Math.max(0.5, Math.min(devicePixelRatio, this.q.ratio) * this.scale);
    this.gl.setPixelRatio(r); this.gl.setSize(w, h, false);
    this.composer?.setPixelRatio(r); this.composer?.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  /** Hält die Bildrate, indem bei Bedarf die interne Auflösung sinkt. */
  private adapt(dt: number) {
    if (!this.adaptive || document.hidden) return;
    if (dt > 1 / 50) { this.slow += dt; this.fast = 0; } else { this.fast += dt; this.slow = Math.max(0, this.slow - dt * 2); }
    if (this.slow > 1.2 && this.scale > 0.55) { this.scale = Math.max(0.55, this.scale - 0.12); this.slow = -1; this.resize(); }
    if (this.fast > 12 && dt < 1 / 57 && this.scale < 1) { this.scale = Math.min(1, this.scale + 0.08); this.fast = 0; this.resize(); }
  }

  render(dt: number, time: number, a: Atmosphere, sea: number, focus: { x: number; y: number; z: number }) {
    this.adapt(dt);
    this.camera.updateMatrixWorld();
    G.uTime.value = time; G.uSea.value = sea; G.uCam.value.copy(this.camera.position);
    this.focus.set(focus.x, focus.y, focus.z);
    this.env.update(a, this.focus);
    this.ocean.update(this.camera, a.sea, a.rain);
    this.gl.info.reset();
    if (this.composer) this.composer.render(dt); else this.gl.render(this.scene, this.camera);
  }
}
