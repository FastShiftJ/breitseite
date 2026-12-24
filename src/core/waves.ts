import { DEG } from './math';

/**
 * Gemeinsames Wellenmodell. Dieselben Parameter gehen als Uniform an den Wasser-Shader,
 * deshalb schwimmen Schiffe exakt auf der sichtbaren Oberfläche.
 */
export interface Wave { dx: number; dz: number; k: number; amp: number; omega: number; phase: number }

const SPEC = [
  { l: 210, a: 1.25, off: 0 }, { l: 128, a: 0.8, off: 24 }, { l: 81, a: 0.5, off: -31 },
  { l: 47, a: 0.3, off: 48 }, { l: 29, a: 0.17, off: -62 }, { l: 17, a: 0.095, off: 12 },
];

export function createWaves(swellDirDeg: number): Wave[] {
  return SPEC.map((s, i) => {
    const d = (swellDirDeg + s.off) * DEG, k = (2 * Math.PI) / s.l;
    return { dx: Math.sin(d), dz: -Math.cos(d), k, amp: s.a, omega: Math.sqrt(9.81 * k), phase: i * 1.7 };
  });
}
/** Amplitudenfaktor aus dem Seegang (0..1). */
export const seaScale = (sea: number) => 0.18 + Math.pow(sea, 1.3) * 2.2;

export function waveHeight(waves: Wave[], x: number, z: number, t: number, scale: number): number {
  let y = 0;
  for (const w of waves) y += w.amp * Math.sin(w.k * (w.dx * x + w.dz * z) - w.omega * t + w.phase);
  return y * scale;
}
