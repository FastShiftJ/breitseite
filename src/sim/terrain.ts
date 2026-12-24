import type { MapConfig, TerrainFeature } from '../config/types';
import { DEG, clamp, smooth } from '../core/math';
import { fbm } from '../core/rng';

const DEEP = -60;

function islandHeight(f: Extract<TerrainFeature, { rx: number }>, x: number, z: number): number {
  const c = Math.cos(f.rot * DEG), s = Math.sin(f.rot * DEG);
  const dx = x - f.x, dz = z - f.z;
  const lx = (dx * c + dz * s) / f.rx, lz = (-dx * s + dz * c) / f.rz;
  let r = Math.hypot(lx, lz);
  if (r > 2.2) return DEEP;
  const minR = Math.min(f.rx, f.rz), ns = 2.4 / minR;
  r += (fbm(x * ns, z * ns, f.seed) - 0.5) * f.rough * 1.6;
  if (f.type === 'reef') return r < 1 ? f.height * (0.3 + 0.7 * fbm(x * 0.02, z * 0.02, f.seed + 5)) - 3.2 * r : -3 - (r - 1) * minR * 0.12;
  if (r >= 1) return Math.max(DEEP, -(r - 1) * minR * 0.16);
  const d = 1 - r;
  const ridge = 1 - Math.abs(fbm(x * ns * 1.7, z * ns * 1.7, f.seed + 9) * 2 - 1);
  const cliff = smooth(0.02, 0.2, d) * 0.32 + smooth(0.05, 0.75, d) * 0.68;
  return 1.5 * smooth(0, 0.04, d) + f.height * cliff * (0.42 + 0.7 * ridge * ridge);
}

function featureHeight(f: TerrainFeature, x: number, z: number): number {
  if (f.type === 'mole') {
    const vx = f.x2 - f.x1, vz = f.z2 - f.z1, l2 = vx * vx + vz * vz;
    const t = clamp(((x - f.x1) * vx + (z - f.z1) * vz) / l2, 0, 1);
    const d = Math.hypot(x - f.x1 - vx * t, z - f.z1 - vz * t) - f.width / 2;
    return d <= 0 ? f.height : Math.max(DEEP, f.height - d * 1.1);
  }
  if (f.type === 'quay') {
    const c = Math.cos(f.rot * DEG), s = Math.sin(f.rot * DEG), dx = x - f.x, dz = z - f.z;
    const qx = Math.abs(dx * c + dz * s) - f.w / 2, qz = Math.abs(-dx * s + dz * c) - f.d / 2;
    const d = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
    return d <= 0 ? f.height : Math.max(DEEP, f.height - d * 1.6);
  }
  return islandHeight(f, x, z);
}

/** Höhenfeld aus den Kartenmerkmalen. Dient Kollision, Sichtlinie, Wegfindung und Rendering. */
export class Terrain {
  readonly n = 640;
  /** Halbe Ausdehnung des Rasters, etwas größer als das Gefechtsgebiet. */
  readonly extent: number;
  readonly cell: number;
  readonly h: Float32Array;
  readonly empty: boolean;

  constructor(readonly map: MapConfig) {
    this.extent = map.size * 1.32;
    this.cell = (2 * this.extent) / (this.n - 1);
    this.h = new Float32Array(this.n * this.n).fill(DEEP);
    this.empty = map.features.length === 0;
    for (const f of map.features) {
      const [cx, cz, r] = 'x1' in f
        ? [(f.x1 + f.x2) / 2, (f.z1 + f.z2) / 2, Math.hypot(f.x2 - f.x1, f.z2 - f.z1) / 2 + 120]
        : f.type === 'quay' ? [f.x, f.z, Math.hypot(f.w, f.d) / 2 + 80] : [f.x, f.z, Math.max(f.rx, f.rz) * 2.2];
      const i0 = this.idx(cx - r), i1 = this.idx(cx + r) + 1, j0 = this.idx(cz - r), j1 = this.idx(cz + r) + 1;
      for (let j = Math.max(0, j0); j <= Math.min(this.n - 1, j1); j++)
        for (let i = Math.max(0, i0); i <= Math.min(this.n - 1, i1); i++) {
          const k = j * this.n + i, v = featureHeight(f, i * this.cell - this.extent, j * this.cell - this.extent);
          if (v > this.h[k]) this.h[k] = v;
        }
    }
  }
  private idx(v: number) { return Math.floor((v + this.extent) / this.cell); }

  height(x: number, z: number): number {
    const fx = (x + this.extent) / this.cell, fz = (z + this.extent) / this.cell;
    const i = Math.floor(fx), j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= this.n - 1 || j >= this.n - 1) return DEEP;
    const u = fx - i, v = fz - j, k = j * this.n + i, h = this.h;
    return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + this.n] * (1 - u) + h[k + this.n + 1] * u) * v;
  }
  /** Richtung bergab (normiert), zum Freischieben aufgelaufener Schiffe. */
  downhill(x: number, z: number): [number, number] {
    const e = this.cell * 1.5;
    const gx = this.height(x - e, z) - this.height(x + e, z), gz = this.height(x, z - e) - this.height(x, z + e);
    const l = Math.hypot(gx, gz) || 1;
    return [gx / l, gz / l];
  }
  /** Verdeckt Gelände die Linie zwischen zwei Punkten? */
  blocked(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    if (this.empty) return false;
    const d = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.ceil(d / 55));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.height(ax + (bx - ax) * t, az + (bz - az) * t) > ay + (by - ay) * t) return true;
    }
    return false;
  }
}
