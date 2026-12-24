import * as THREE from 'three';
import { SHIPS, getShip } from '../config/registry';
import { createWaves, seaScale, waveHeight } from '../core/waves';
import { damp } from '../core/math';
import type { GameRenderer } from './renderer';
import { G, setWaves } from './shared';
import { ShipModel } from './shipModel';

/** Ankerplatz im Abendlicht: zeigt das gewählte Schiff hinter dem Menü. */
export class MenuScene {
  private model: ShipModel | null = null; private id = ''; private waves = createWaves(300); private t = 40; private yaw = Math.PI + 0.85; private spin = 0; private dist = 1; private L = 240; active = false;
  /** Bildausschnitt: Verschiebung des Schiffs aus der Mitte (Anteil der Breite/Höhe). */
  shift = { x: 0, y: 0 };
  constructor(private r: GameRenderer) {}
  show(id: string, paint: string, flag: string) { const key = `${id}/${paint}/${flag}`; if (key === this.id) return; this.id = key; this.model?.dispose(); this.model = new ShipModel(getShip(id), paint, flag, this.r.q.shadow > 0); this.L = getShip(id).hull.length; if (this.active) this.r.scene.add(this.model.root); }
  enter() { this.active = true; setWaves(this.waves); this.r.setTerrain(null); if (this.model) this.r.scene.add(this.model.root); }
  leave() { this.active = false; this.model?.root.removeFromParent(); this.r.camera.clearViewOffset(); }
  drag(dx: number) { this.spin = dx * 0.006; this.yaw += dx * 0.006; }
  update(dt: number) {
    if (!this.model) return; this.t += dt; const sea = 0.22, sc = seaScale(sea), t = this.t, L = this.L, y = (z: number) => waveHeight(this.waves, 0, z, t, sc);
    this.spin = damp(this.spin, 0, 3, dt); this.yaw += this.spin * dt * 20;
    const m = this.model.root; m.position.y = (y(L * 0.35) + y(-L * 0.35)) / 2; m.rotation.set((y(-L * 0.35) - y(L * 0.35)) / L * 0.8, 0, Math.sin(t * 0.55) * 0.014, 'YXZ');
    this.model.setLod(0); this.model.turrets.forEach((_, i) => this.model!.setTurret(i, Math.sin(t * 0.09 + i) * 0.16, 0.07, 0));
    this.dist = damp(this.dist, L, 4, dt); const c = this.r.camera, narrow = innerWidth < 900, d = this.dist * (narrow ? 1.25 : 1.02) * Math.max(1, 1.25 / c.aspect), a = this.yaw + Math.sin(this.t * 0.07) * 0.3;
    c.zoom = 1; c.near = 2; c.position.set(Math.sin(a) * d, this.dist * 0.1 + 9, Math.cos(a) * d); c.up.set(0, 1, 0); c.lookAt(0, this.dist * 0.055 + 3, 0);
    const W = innerWidth, H = innerHeight; c.setViewOffset(W, H, W * this.shift.x, H * this.shift.y, W, H);
    this.r.render(dt, t, { hour: 18.15, cloud: 0.42, fog: 0.1, rain: 0, night: 0, visibility: 13000, sea, windX: 4, windZ: 3 }, sc, { x: 0, y: 0, z: 0 });
  }
  /** Seitenansichten aller Schiffe für die Auswahlkarten, aus denselben 3D-Modellen. */
  thumbnails(): Record<string, string> {
    const W = 520, H = 170, out: Record<string, string> = {}, gl = this.r.gl, rt = new THREE.WebGLRenderTarget(W, H, { samples: 4, type: THREE.HalfFloatType }), px = new Uint16Array(W * H * 4), scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000);
    const sun = new THREE.DirectionalLight(0xfff0dd, 3.4), hemi = new THREE.HemisphereLight(0xcfe2f2, 0x30424e, 2.1); sun.position.set(300, 260, -120); scene.add(sun, hemi);
    const fog = G.uFogDensity.value, n = G.uNight.value; G.uFogDensity.value = 0; G.uNight.value = 0; const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d')!, f = THREE.DataUtils.fromHalfFloat;
    const prevColor = new THREE.Color(), prevA = gl.getClearAlpha(); gl.getClearColor(prevColor);
    for (const s of SHIPS.filter((q) => q.playable)) {
      const m = new ShipModel(s, 'werft', 'signal', false); scene.add(m.root); const half = 32 + s.hull.length * 0.42, h = (half * H) / W; cam.left = -half; cam.right = half; cam.bottom = -h * 0.34; cam.top = h * 1.66; cam.position.set(700, 6, 0); cam.lookAt(0, 6, 0); cam.updateProjectionMatrix();
      gl.setRenderTarget(rt); gl.setClearColor(0, 0); gl.clear(); gl.render(scene, cam); gl.readRenderTargetPixels(rt, 0, 0, W, H, px);
      const img = x.createImageData(W, H), d = img.data; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const a = ((H - 1 - j) * W + i) * 4, b = (j * W + i) * 4; for (let k = 0; k < 3; k++) { const v = Math.min(1, Math.max(0, f(px[a + k]))); d[b + k] = 255 * (v < 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); } d[b + 3] = 255 * Math.min(1, f(px[a + 3])) * Math.min(1, Math.max(0, (H * 0.835 - j) / 3)); }
      x.putImageData(img, 0, 0); out[s.id] = cv.toDataURL('image/png'); m.dispose();
    }
    gl.setRenderTarget(null); gl.setClearColor(prevColor, prevA); rt.dispose(); G.uFogDensity.value = fog; G.uNight.value = n; return out;
  }
}
