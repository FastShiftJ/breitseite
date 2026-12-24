import { BALANCE } from '../config/balancing';
import type { ShipSpec } from '../config/registry';
import { DEG, type Vec3 } from '../core/math';
import { deckHeight, halfBreadth } from '../core/hull';
import type { Rng } from '../core/rng';
import type { Ammo, HitResult, Ship, Zone } from './entities';

export interface Impact {
  zone: Zone; face: 'side' | 'deck'; /** Flächennormale im Schiffssystem (längs, hoch, quer). */ n: [number, number, number];
  along: number; up: number; side: number; turret: number; x: number; y: number; z: number;
}

/** Radius eines Hauptturms aus dem Kaliber, gemeinsam genutzt von Physik und Rendering. */
export const turretRadius = (caliber: number, barrels: number) => 5.4 * Math.pow(caliber / 381, 0.72) * (0.86 + barrels * 0.09);

export function zoneAt(u: number): 'bow' | 'mid' | 'stern' { return u > 0.52 ? 'bow' : u < -0.56 ? 'stern' : 'mid'; }

/** Prüft die Strecke a->b gegen Rumpf, Türme und Aufbauten. */
export function traceShip(ship: Ship, a: Vec3, b: Vec3): Impact | null {
  const s = Math.sin(ship.heading), c = Math.cos(ship.heading), hull = ship.spec.hull, L2 = hull.length / 2;
  const la = (p: Vec3) => { const dx = p.x - ship.x, dz = p.z - ship.z; return [dx * s - dz * c, p.y - ship.y, dx * c + dz * s] as const; };
  const p = la(a), q = la(b);
  const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  // Grober Vorabtest: Strecke in der Nähe des Schiffs?
  const box = ship.spec.superHitbox, top = Math.max(hull.freeboard + hull.sheer, hull.freeboard + box.height) + 4, wide = hull.beam;
  if (Math.min(p[1], q[1]) > top || Math.max(p[1], q[1]) < -2) return null;
  if (Math.min(p[0], q[0]) > L2 + 2 || Math.max(p[0], q[0]) < -L2 - 2) return null;
  if (Math.min(p[2], q[2]) > wide || Math.max(p[2], q[2]) < -wide) return null;

  const n = Math.max(1, Math.ceil(len / 1.6)), main = ship.spec.main;
  let prevUp = p[1];
  for (let i = 0; i <= n; i++) {
    const t = i / n, al = p[0] + (q[0] - p[0]) * t, up = p[1] + (q[1] - p[1]) * t, si = p[2] + (q[2] - p[2]) * t;
    if (ship.y + up < -0.5) return null;
    const u = al / L2;
    const mk = (zone: Zone, face: 'side' | 'deck', nn: [number, number, number], turret = -1): Impact =>
      ({ zone, face, n: nn, along: al, up, side: si, turret, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
    if (Math.abs(u) <= 1) {
      const deck = deckHeight(hull, u), hb = halfBreadth(hull, u);
      if (main) for (let k = 0; k < main.turrets.length; k++) {
        const tc = main.turrets[k], r = turretRadius(main.caliber, tc.barrels);
        const y0 = deck + tc.at[1] - 0.5;
        if (up > y0 && up < y0 + r * 0.75 && Math.hypot(al - tc.at[0], si - tc.at[2]) < r) {
          const l = Math.hypot(al - tc.at[0], si - tc.at[2]) || 1;
          return prevUp > y0 + r * 0.75 ? mk('turret', 'deck', [0, 1, 0], k) : mk('turret', 'side', [(al - tc.at[0]) / l, 0, (si - tc.at[2]) / l], k);
        }
      }
      if (up <= deck && Math.abs(si) <= hb) {
        if (prevUp > deck) return mk(zoneAt(u), 'deck', [0, 1, 0]);
        const e = 0.02, slope = (halfBreadth(hull, Math.min(1, u + e)) - halfBreadth(hull, Math.max(-1, u - e))) / (2 * e * L2);
        const l = Math.hypot(1, slope);
        return mk(zoneAt(u), 'side', [-slope / l, 0, Math.sign(si) / l]);
      }
      const off = box.side ?? 0;
      if (al >= box.from && al <= box.to && up > deck - 0.5 && up < deck + box.height && Math.abs(si - off) <= box.width / 2) {
        const carrier = !!hull.flightDeck, fromTop = prevUp >= deck + box.height;
        if (carrier && fromTop) return mk(zoneAt(u), 'deck', [0, 1, 0]);
        return mk('super', fromTop ? 'deck' : 'side', fromTop ? [0, 1, 0] : [0, 0, Math.sign(si - off) || 1]);
      }
    }
    prevUp = up;
  }
  return null;
}

/** Panzerdicke am Auftreffpunkt und ob dahinter die Zitadelle liegt. */
export function armorAt(spec: ShipSpec, hit: Impact): { mm: number; citadel: boolean } {
  const A = spec.durability.armor, fb = spec.hull.freeboard;
  switch (hit.zone) {
    case 'turret': return { mm: hit.face === 'deck' ? A.turret * 0.45 : A.turret, citadel: false };
    case 'super': return { mm: A.superstructure, citadel: false };
    case 'bow': return { mm: hit.face === 'deck' ? Math.min(A.bow, A.deck) : A.bow, citadel: false };
    case 'stern': return { mm: hit.face === 'deck' ? Math.min(A.stern, A.deck) : A.stern, citadel: false };
    case 'mid':
      if (hit.face === 'deck') return { mm: A.deck, citadel: true };
      return hit.up < fb * 0.55 ? { mm: A.belt, citadel: true } : { mm: Math.max(A.superstructure, A.belt * 0.3), citadel: false };
  }
}

export interface Verdict { result: HitResult; factor: number; angle: number; armor: number }

/** Abprallen, Durchschlag, Überdurchschlag oder Zitadelle. */
export function judgeShell(
  rng: Rng, spec: ShipSpec, hit: Impact, dir: [number, number, number], ammo: Ammo, caliber: number, pen: number,
): Verdict {
  const B = BALANCE.armor, F = BALANCE.damageFactor, { mm, citadel } = armorAt(spec, hit);
  const l = Math.hypot(...dir);
  const cos = Math.min(1, Math.abs(dir[0] * hit.n[0] + dir[1] * hit.n[1] + dir[2] * hit.n[2]) / l);
  const angle = Math.acos(cos) / DEG;
  if (ammo === 'he') {
    return pen >= mm ? { result: 'penetration', factor: F.penetration, angle, armor: mm } : { result: 'shatter', factor: F.shatter, angle, armor: mm };
  }
  if (caliber < mm * B.overmatch && angle > B.ricochetStart) {
    const p = (angle - B.ricochetStart) / (B.ricochetAlways - B.ricochetStart);
    if (p >= 1 || rng.chance(p)) return { result: 'ricochet', factor: F.ricochet, angle, armor: mm };
  }
  const effective = mm / Math.max(cos, 0.12);
  if (effective > pen) return { result: 'shatter', factor: 0, angle, armor: mm };
  if (citadel && spec.class !== 'destroyer' && spec.class !== 'freighter') {
    // Deckstreffer müssen zusätzlich das Splitterdeck durchschlagen.
    if (hit.face === 'side' || pen > effective * 1.35) return { result: 'citadel', factor: F.citadel, angle, armor: mm };
  }
  if (effective < caliber / B.overpenDivisor) return { result: 'overpenetration', factor: F.overpenetration, angle, armor: mm };
  return { result: 'penetration', factor: F.penetration, angle, armor: mm };
}
