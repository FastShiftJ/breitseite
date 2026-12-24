import * as THREE from 'three';
import type { TerrainFeature } from '../config/types';
import { DEG, clamp } from '../core/math';
import { Rng, fbm } from '../core/rng';
import type { Terrain } from '../sim/terrain';
import { Builder, KIND } from './builder';
import { NOISE_GLSL, patchFog } from './shared';
import { createShipMaterial } from './shipModel';

const TILE = 32;

/** Gelände, Bewuchs und Hafenanlagen. */
export class Islands {
  readonly root = new THREE.Group();
  private disposables: { dispose(): void }[] = [];

  constructor(scene: THREE.Scene, private t: Terrain, quality: number) {
    scene.add(this.root);
    if (t.empty) return;
    this.land(quality >= 2 ? 15 : quality === 1 ? 20 : 28);
    if (t.map.props !== 'none') this.trees([700, 1800, 3800, 6000][quality]);
    this.structures();
  }

  private man: Extract<TerrainFeature, { type: 'mole' | 'quay' }>[] = [];
  private artificial(x: number, z: number) {
    for (const f of this.man) {
      if (f.type === 'quay') { const c = Math.cos(f.rot * DEG), s = Math.sin(f.rot * DEG), dx = x - f.x, dz = z - f.z; if (Math.abs(dx * c + dz * s) < f.w / 2 + 45 && Math.abs(-dx * s + dz * c) < f.d / 2 + 45) return true; }
      else { const vx = f.x2 - f.x1, vz = f.z2 - f.z1, k = clamp(((x - f.x1) * vx + (z - f.z1) * vz) / (vx * vx + vz * vz), 0, 1); if (Math.hypot(x - f.x1 - vx * k, z - f.z1 - vz * k) < f.width / 2 + 45) return true; }
    }
    return false;
  }

  private land(step: number) {
    const t = this.t, E = t.extent, size = TILE * step;
    this.man = t.map.features.filter((f): f is Extract<TerrainFeature, { type: 'mole' | 'quay' }> => f.type === 'mole' || f.type === 'quay');
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    mat.onBeforeCompile = (s) => {
      patchFog(s);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vNw;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvNw = normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vNw; ${NOISE_GLSL}`).replace('#include <color_fragment>', /* glsl */ `
        { float h = vWPos.y, up = normalize(vNw).y; float n = fbm(vWPos.xz * 0.018), m = fbm(vWPos.xz * 0.11 + vWPos.y * 0.05), f = fbm(vec2(vWPos.x + vWPos.z, h * 2.4) * 0.09);
          vec3 sand = vec3(0.50, 0.41, 0.28) * (0.8 + m * 0.4), grass = mix(vec3(0.10, 0.135, 0.045), vec3(0.23, 0.22, 0.095), n) * (0.6 + m * 0.8);
          vec3 wood = vec3(0.035, 0.066, 0.030) * (0.55 + m), rock = mix(vec3(0.23, 0.21, 0.19), vec3(0.40, 0.36, 0.31), f) * (0.55 + m * 0.75);
          vec3 c = mix(grass, wood, smoothstep(0.46, 0.60, n + m * 0.12));
          c = mix(c, rock, smoothstep(0.86, 0.68, up + (m - 0.5) * 0.18)); c = mix(sand, c, smoothstep(2.4, 7.0, h + m * 4.0));
          c = mix(c, rock * 0.6, smoothstep(0.9, 0.7, up) * smoothstep(9.0, 3.0, h)); c *= mix(0.42, 1.0, smoothstep(0.2, 2.2, h));
          diffuseColor.rgb = c; }`);
    };
    mat.customProgramCacheKey = () => 'land';
    this.disposables.push(mat);
    const hAt = (x: number, z: number) => { const h = t.height(x, z); return h > 1 ? h + (fbm(x * 0.03, z * 0.03, 91, 3) - 0.5) * Math.min(h * 0.4, 13) : h; };
    const nT = Math.ceil((2 * E) / size);
    for (let j = 0; j < nT; j++) for (let i = 0; i < nT; i++) {
      const x0 = -E + i * size, z0 = -E + j * size;
      let any = false;
      for (let b = 0; b <= 8 && !any; b++) for (let a = 0; a <= 8; a++) if (t.height(x0 + (a * size) / 8, z0 + (b * size) / 8) > -9) { any = true; break; }
      if (!any) continue;
      const N = TILE + 1, pos = new Float32Array(N * N * 3), nor = new Float32Array(N * N * 3), hs = new Float32Array((N + 2) * (N + 2));
      for (let b = -1; b <= N; b++) for (let a = -1; a <= N; a++) hs[(b + 1) * (N + 2) + a + 1] = hAt(x0 + a * step, z0 + b * step);
      const H = (a: number, b: number) => hs[(b + 1) * (N + 2) + a + 1];
      for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
        const k = (b * N + a) * 3; pos[k] = x0 + a * step; pos[k + 1] = Math.max(H(a, b), -14); pos[k + 2] = z0 + b * step;
        const nx = H(a - 1, b) - H(a + 1, b), nz = H(a, b - 1) - H(a, b + 1), l = Math.hypot(nx, 2 * step, nz); nor[k] = nx / l; nor[k + 1] = (2 * step) / l; nor[k + 2] = nz / l;
      }
      const idx: number[] = [];
      for (let b = 0; b < TILE; b++) for (let a = 0; a < TILE; a++) {
        const p = b * N + a, y = Math.max(H(a, b), H(a + 1, b), H(a, b + 1), H(a + 1, b + 1)); if (y < -10) continue;
        // Kaimauern und Molen bekommen eigene, scharfkantige Modelle
        if (this.man.length && y < 14 && this.artificial(x0 + (a + 0.5) * step, z0 + (b + 0.5) * step)) continue;
        idx.push(p, p + N, p + 1, p + 1, p + N, p + N + 1);
      }
      if (!idx.length) continue;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(idx); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat); m.matrixAutoUpdate = false; this.root.add(m); this.disposables.push(g);
    }
  }

  private trees(max: number) {
    const t = this.t, r = new Rng(77), spots: [number, number, number, number][] = [], isl = t.map.features.filter((f) => f.type === 'island') as Extract<TerrainFeature, { rx: number }>[];
    const area = isl.map((f) => Math.min(f.rx, 1600) * Math.min(f.rz, 6000)), sum = area.reduce((a, b) => a + b, 0);
    isl.forEach((f, i) => {
      const n = Math.round((max * 5 * area[i]) / sum);
      for (let k = 0; k < n && spots.length < max; k++) {
        const a = r.next() * 6.283, d = Math.sqrt(r.next()), lx = Math.cos(a) * d * f.rx, lz = Math.sin(a) * d * f.rz, c = Math.cos(f.rot * DEG), s = Math.sin(f.rot * DEG);
        const x = f.x + lx * c - lz * s, z = f.z + lx * s + lz * c, h = t.height(x, z);
        if (Math.abs(x) > t.map.size * 1.12 || h < 6 || h > 135 || fbm(x * 0.018, z * 0.018, 3) < 0.42 || this.artificial(x, z)) continue;
        if (Math.hypot(t.height(x + 9, z) - t.height(x - 9, z), t.height(x, z + 9) - t.height(x, z - 9)) > 15) continue;
        spots.push([x, h, z, r.range(0.7, 1.5)]);
      }
    });
    if (!spots.length) return;
    const b = new Builder();
    const cone = (y: number, rad: number, h: number, col: number) => b.add(new THREE.ConeGeometry(rad, h, 6), new THREE.Matrix4().makeTranslation(0, y + h / 2, 0), { color: col });
    cone(2, 5.2, 9, 0x24381c); cone(7, 3.8, 8, 0x2b4322); cone(12, 2.4, 6, 0x35502a);
    const g = b.build(), m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    m.onBeforeCompile = patchFog; m.customProgramCacheKey = () => 'tree';
    const im = new THREE.InstancedMesh(g, m, spots.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    spots.forEach(([x, y, z, s], i) => { im.setMatrixAt(i, M.compose(new THREE.Vector3(x, y - 1, z), q.setFromAxisAngle(Y, r.next() * 6), new THREE.Vector3(s, s * r.range(0.8, 1.25), s))); const v = r.range(0.7, 1.25); im.setColorAt(i, col.setRGB(v, v * r.range(0.92, 1.05), v * 0.9)); });
    im.computeBoundingSphere(); this.root.add(im); this.disposables.push(g, m);
  }

  private structures() {
    const b = new Builder(), r = new Rng(12), F = this.t.map.features, conc = { color: 0x8d8a82, paint: false }, dark = { color: 0x2c2f31, paint: false };
    // Builder rechnet in [längs, hoch, quer] = [-z, y, x]
    const at = (x: number, y: number, z: number) => [-z, y, x];
    const light = (x: number, y: number, z: number, h: number, col: number) => {
      b.cyl(at(x, y, z), 5.5, 5, 3, 12, conc);
      for (let k = 0; k < 4; k++) b.cyl(at(x, y + 3 + (k * h) / 4, z), 3.4 - k * 0.42, 3.0 - k * 0.42, h / 4, 12, { color: k % 2 ? 0xe9e6dd : col, paint: false });
      b.cyl(at(x, y + 3 + h, z), 2.6, 2.6, 0.5, 12, dark); b.cyl(at(x, y + 3.5 + h, z), 1.5, 1.5, 2.4, 8, { color: 0xffe2a0, paint: false }); b.cyl(at(x, y + 5.9 + h, z), 1.9, 0.2, 1.6, 10, dark);
    };
    for (const f of F) {
      if (f.type === 'mole') {
        const dx = f.x2 - f.x1, dz = f.z2 - f.z1, l = Math.hypot(dx, dz), g = new THREE.BoxGeometry(f.width, f.height + 14, l), p = g.getAttribute('position');
        for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setX(i, p.getX(i) * 0.62); g.computeVertexNormals();
        const m = new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz)).setPosition((f.x1 + f.x2) / 2, (f.height - 14) / 2, (f.z1 + f.z2) / 2); b.add(g, m, conc);
        b.add(new THREE.BoxGeometry(5, 2.6, l), new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz)).multiply(new THREE.Matrix4().makeTranslation(f.width * 0.24, 0, 0)).setPosition((f.x1 + f.x2) / 2 + (dz / l) * f.width * 0.24, f.height + 1.3, (f.z1 + f.z2) / 2 - (dx / l) * f.width * 0.24), conc);
        light(f.x2 - (dx / l) * 14, f.height, f.z2 - (dz / l) * 14, 20, f.x2 > 0 ? 0x2f7d4f : 0xb23a2c);
      } else if (f.type === 'quay') {
        const g = new THREE.BoxGeometry(f.w, f.height + 14, f.d); b.add(g, new THREE.Matrix4().makeRotationY(-f.rot * DEG).setPosition(f.x, (f.height - 14) / 2, f.z), conc);
        b.add(new THREE.BoxGeometry(f.w + 1.6, 1, f.d + 1.6), new THREE.Matrix4().makeRotationY(-f.rot * DEG).setPosition(f.x, f.height + 0.2, f.z), { color: 0x6d6b66, paint: false });
        const y = f.height + 0.7;
        if (f.w > 800) {
          // Speicherhäuser, Tanks und Schornsteine
          for (let k = -4; k <= 4; k++) for (let c = 0; c < 2; c++) {
            const w = r.range(60, 95), d = r.range(80, 140), h = r.range(13, 30), x = f.x + (c ? 1 : -1) * f.w * 0.22, z = f.z + (k * f.d) / 9.4;
            if (r.chance(0.2)) { for (const o of [-26, 26]) b.cyl(at(x + o, y, z), 22, 22, 17, 20, { color: 0xb9b8b0, paint: false }); continue; }
            b.block(at(x, y, z), [d, h, w], 0, { kind: KIND.house, color: r.pick([0x9b6a50, 0x8f8a7e, 0x7a6a5c, 0xa79a86]), paint: false });
            b.block(at(x, y + h, z), [d * 0.98, 5, w], 0.55, { color: 0x4a3a34, paint: false });
            if (r.chance(0.3)) b.cyl(at(x + w * 0.3, y, z + d * 0.3), 3.4, 2.4, h + 34, 10, { color: 0x7c4c3c, paint: false });
          }
        } else for (let k = -2; k <= 2; k++) {
          // Portalkräne
          const x = f.x + k * f.w * 0.19, z = f.z, h = 34, col = { color: k % 2 ? 0xc9672a : 0x59666e, paint: false };
          for (const sx of [-9, 9]) for (const sz of [-9, 9]) b.rod(at(x + sx, y, z + sz), at(x + sx * 0.55, y + h * 0.6, z + sz * 0.55), 0.8, col, 5);
          b.block(at(x, y + h * 0.6, z), [13, 6, 13], 0.1, col);
          const s = k % 2 ? 1 : -1; b.rod(at(x, y + h * 0.7, z), at(x + r.range(-14, 14), y + h * 1.45, z + s * 52), 0.9, col, 5); b.rod(at(x, y + h * 1.15, z), at(x, y + h * 1.45, z + s * 50), 0.3, dark, 4); b.rod(at(x, y + h * 0.7, z), at(x, y + h * 1.15, z), 0.8, col, 5);
          for (let q = 0; q < 5; q++) b.block(at(x + r.range(-40, 40), y, z + r.range(-55, 55)), [12, 2.6 * (1 + r.int(3)), 5], 0, { color: r.pick([0x8c3d2c, 0x33566b, 0x9a7a35, 0x5b6156]), paint: false });
        }
      } else if (f.type === 'island' && this.t.map.props === 'coast' && f.height < 140) {
        let bx = f.x, bz = f.z, bh = 0;
        for (let a = 0; a < 6.28; a += 0.2) { const x = f.x + Math.cos(a) * f.rx * 0.55, z = f.z + Math.sin(a) * f.rz * 0.55, h = this.t.height(x, z); if (h > bh) { bh = h; bx = x; bz = z; } }
        if (bh > 10) light(bx, bh - 1, bz, 24, 0xb23a2c);
      } else if (f.type === 'island' && this.t.map.props === 'harbor' && f.rz > 3000) {
        // Stadt am Hang
        const s = Math.sign(-f.x);
        for (let k = 0; k < 420; k++) {
          const x = f.x + s * r.range(150, f.rx * 0.93), z = r.range(-0.72, 0.72) * this.t.map.size, h = this.t.height(x, z);
          if (h < 4 || h > 100 || this.artificial(x, z)) continue;
          const w = r.range(11, 22), d = r.range(12, 26), H = r.range(8, 17); b.block(at(x, h - 4, z), [d, H + 4, w], 0, { kind: KIND.house, color: r.pick([0xcfc3ae, 0xb7a48c, 0xa88672, 0xd6d0c2, 0x9c8f80]), paint: false }); b.block(at(x, h + H, z), [d, 4.5, w], 0.5, { color: r.pick([0x7a4433, 0x5e3a30, 0x494643]), paint: false });
        }
      }
    }
    const g = b.build(); if (!g.getAttribute('position').count) { g.dispose(); return; }
    const { material } = createShipMaterial(null, 'werft'); this.root.add(new THREE.Mesh(g, material)); this.disposables.push(g, material);
  }
  dispose() { this.root.removeFromParent(); this.disposables.forEach((d) => d.dispose()); }
}
/** Weiche Kante, exportiert für die Kartenzeichnung. */
