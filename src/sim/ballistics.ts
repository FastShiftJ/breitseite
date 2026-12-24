import { BALANCE } from '../config/balancing';
import type { Vec3 } from '../core/math';

/**
 * Geschossflug mit Schwerkraft, linearem Luftwiderstand und Wind.
 * Bewegungsgleichung: v' = -c (v - w) + g. Sie hat eine geschlossene Lösung, daher ist
 * die Bahn exakt, unabhängig vom Zeitschritt und auf Client und Server identisch.
 */
const B = BALANCE.ballistics;
const C = B.drag, G = B.gravity;

export function shellPosition(o: Vec3, v: Vec3, wx: number, wz: number, t: number, out: Vec3): Vec3 {
  const e = (1 - Math.exp(-C * t)) / C, ty = -G / C;
  out.x = o.x + wx * t + (v.x - wx) * e;
  out.y = o.y + ty * t + (v.y - ty) * e;
  out.z = o.z + wz * t + (v.z - wz) * e;
  return out;
}
export function shellVelocity(v: Vec3, wx: number, wz: number, t: number, out: Vec3): Vec3 {
  const e = Math.exp(-C * t), ty = -G / C;
  out.x = wx + (v.x - wx) * e; out.y = ty + (v.y - ty) * e; out.z = wz + (v.z - wz) * e;
  return out;
}

export interface Solution { elevation: number; time: number }

/** Höhe und Zeit beim Erreichen der Horizontaldistanz d (ohne Wind). */
function heightAt(theta: number, d: number, v0: number): { y: number; t: number } {
  const q = (C * d) / (v0 * Math.cos(theta));
  if (q >= 1) return { y: -Infinity, t: Infinity };
  const t = -Math.log(1 - q) / C;
  return { y: (-G / C) * t + (v0 * Math.sin(theta) + G / C) * (q / C), t };
}

/** Rohrerhöhung für die flache Flugbahn auf Distanz d mit Höhendifferenz dy. */
export function solveElevation(d: number, dy: number, v0: number): Solution {
  let lo = -0.35, hi = 0.72;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (heightAt(m, d, v0).y < dy) lo = m; else hi = m;
  }
  const elevation = (lo + hi) / 2;
  return { elevation, time: heightAt(elevation, d, v0).t };
}

export const muzzleSpeed = (real: number) => real * B.velocityScale;

/** Seitliche/längsseitige Windabdrift nach der Flugzeit t. */
export function windDrift(wx: number, wz: number, t: number): [number, number] {
  const k = t - (1 - Math.exp(-C * t)) / C;
  return [wx * B.windInfluence * k, wz * B.windInfluence * k];
}

/**
 * Vorhaltepunkt für ein bewegtes Ziel. Mit `wind` wird die Abdrift ausgeglichen
 * (Feuerleitrechner und Bots), sonst muss der Spieler sie selbst korrigieren.
 */
export function leadPoint(
  sx: number, sz: number, tx: number, tz: number, tvx: number, tvz: number, v0: number, wind?: { x: number; z: number },
): { x: number; z: number; time: number } {
  let px = tx, pz = tz, time = 0;
  for (let i = 0; i < 5; i++) {
    time = solveElevation(Math.hypot(px - sx, pz - sz), -4, v0).time;
    if (!isFinite(time)) { time = 30; break; }
    px = tx + tvx * time; pz = tz + tvz * time;
    if (wind) { const [dx, dz] = windDrift(wind.x, wind.z, time); px -= dx; pz -= dz; }
  }
  return { x: px, z: pz, time };
}

/** Abfangpunkt für Torpedos (konstante Geschwindigkeit). Null, wenn nicht erreichbar. */
export function intercept(sx: number, sz: number, tx: number, tz: number, vx: number, vz: number, speed: number) {
  const dx = tx - sx, dz = tz - sz;
  const a = vx * vx + vz * vz - speed * speed, b = 2 * (dx * vx + dz * vz), c = dx * dx + dz * dz;
  const D = b * b - 4 * a * c;
  if (D < 0) return null;
  const s = Math.sqrt(D), t1 = (-b - s) / (2 * a), t2 = (-b + s) / (2 * a);
  const t = Math.min(t1 > 0 ? t1 : Infinity, t2 > 0 ? t2 : Infinity);
  return isFinite(t) ? { x: tx + vx * t, z: tz + vz * t, time: t } : null;
}
