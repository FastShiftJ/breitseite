import { BALANCE } from '../config/balancing';
import type { SquadronType } from '../config/types';
import { DEG, bearing, clamp, damp, dirX, dirZ, dist2, wrap } from '../core/math';
import type { Ship, Squadron } from './entities';
import type { World } from './world';

const S = BALANCE.squadron, A = BALANCE.antiAir;

export function launchSquadron(w: World, s: Ship, type: SquadronType, controlled: boolean): Squadron | null {
  const cfg = s.spec.squadrons.find((q) => q.type === type), h = s.hangar[type];
  if (!cfg || !h?.ready) return null;
  if (w.squadrons.filter((q) => q.owner === s && q.cfg.type !== 'fighter').length >= S.maxActive) return null;
  h.ready = false; h.prep = cfg.prep + 6;
  const q = spawn(w, s, cfg, 'cruise');
  q.controlled = controlled;
  return q;
}

function spawn(w: World, s: Ship, cfg: Squadron['cfg'], state: Squadron['state']): Squadron {
  const q: Squadron = {
    id: w.newId(), owner: s, cfg, x: s.x + dirX(s.heading) * s.radius, z: s.z + dirZ(s.heading) * s.radius, y: s.spec.hull.freeboard + 12,
    heading: s.heading, pitch: 0, bank: 0, speed: cfg.speed * 0.6, planes: Array(cfg.planes).fill(cfg.planeHp), state, fuel: cfg.fuel,
    runTime: 0, dropped: false, controlled: false, target: null, think: 0, dead: false, steer: 0,
  };
  w.squadrons.push(q);
  w.emit({ type: 'squadron', ship: s, squad: q, what: 'launch', kind: cfg.type });
  return q;
}

/** Entfernung vom Staffelführer zum Abwurfpunkt, passend zur Restlaufzeit des Angriffs. */
export function dropAhead(q: Squadron): number {
  const total = q.cfg.type === 'dive' ? S.diveTime : S.torpedoRunTime;
  const left = q.state === 'attack' ? total - q.runTime : total;
  return q.speed * left + (q.cfg.type === 'dive' ? S.bombThrow : 0);
}

export function updateSquadrons(w: World, dt: number) {
  for (const s of w.ships) {
    if (!s.alive) continue;
    if (s.cmd.launch) { launchSquadron(w, s, s.cmd.launch, !s.isBot); s.cmd.launch = null; }
    if (s.spec.ability.type === 'fighters' && s.abilityActive > 0) {
      const own = w.squadrons.find((q) => q.owner === s && q.cfg.type === 'fighter');
      if (!own && s.abilityActive > s.spec.ability.duration - 0.5)
        spawn(w, s, { type: 'fighter', planes: 4, planeHp: 1300, speed: 165, fuel: s.spec.ability.duration, prep: 0, damage: 0, penetration: 0, ordnance: 0 }, 'patrol');
    }
  }
  for (const q of w.squadrons) if (!q.dead) fly(w, q, dt);
  antiAir(w, dt);
  w.squadrons = w.squadrons.filter((q) => !q.dead);
}

function fly(w: World, q: Squadron, dt: number) {
  const o = q.owner, c = o.cmd.squad?.id === q.id ? o.cmd.squad : null;
  let steer = 0, speed = q.cfg.speed, alt = S.altitude as number;
  q.fuel -= dt;
  if (q.state === 'patrol') {
    // Jagdschutz kreist um den Träger und fängt gegnerische Staffeln ab.
    const foe = nearestFoe(w, q, 5200);
    const h = foe ? bearing(q.x, q.z, foe.x, foe.z) : bearing(q.x, q.z, o.x, o.z) + (dist2(q.x, q.z, o.x, o.z) < 900 ? 100 * DEG : 0);
    steer = clamp(wrap(h - q.heading) * 2, -1, 1);
    if (foe) speed *= 1.15;
    if (q.fuel <= 0 || !o.alive) q.state = 'return';
  } else if (q.state === 'return') {
    if (!o.alive || dist2(q.x, q.z, o.x, o.z) < 420) {
      q.dead = true;
      if (o.alive) {
        // Verluste verlängern die Wiederbereitschaft.
        const h = o.hangar[q.cfg.type];
        if (h) h.prep += q.cfg.prep * 0.8 * (1 - q.planes.length / q.cfg.planes);
        w.emit({ type: 'squadron', ship: o, squad: q, what: 'landed', kind: q.cfg.type });
      }
      return;
    }
    steer = clamp(wrap(bearing(q.x, q.z, o.x, o.z) - q.heading) * 2, -1, 1); speed *= 1.2;
  } else {
    if (q.controlled) {
      steer = c ? clamp(c.steer, -1, 1) : 0;
      if (c?.boost) { speed *= S.boost; q.fuel -= dt * 0.6; }
      if (c?.attack && q.state === 'cruise' && q.cfg.ordnance > 0) { q.state = 'attack'; q.runTime = 0; }
      if (c?.recall) q.state = 'return';
    } else steer = autopilot(w, q, dt);
    if (q.state === 'attack') {
      q.runTime += dt; steer *= 0.45;
      const torp = q.cfg.type === 'torpedo', total = torp ? S.torpedoRunTime : S.diveTime, p = clamp(q.runTime / total, 0, 1);
      alt = torp ? 22 : S.altitude * (1 - 0.68 * p);
      if (q.runTime >= total) { drop(w, q); q.state = 'return'; }
    }
    if (q.fuel <= 0 && q.state !== 'attack') q.state = 'return';
  }
  q.steer = steer;
  q.speed = damp(q.speed, speed, 1.2, dt);
  q.heading = wrap(q.heading + steer * S.turnRate * dt);
  q.bank = damp(q.bank, steer * 0.95, 3, dt);
  q.x += dirX(q.heading) * q.speed * dt; q.z += dirZ(q.heading) * q.speed * dt;
  const ahead = Math.max(w.terrain.height(q.x, q.z), w.terrain.height(q.x + dirX(q.heading) * 350, q.z + dirZ(q.heading) * 350), 0);
  const y0 = q.y;
  q.y = damp(q.y, Math.max(alt, ahead + (q.state === 'attack' ? 20 : 70)), q.state === 'attack' ? 2.2 : 0.9, dt);
  q.pitch = Math.atan2(q.y - y0, q.speed * dt);
}

function drop(w: World, q: Squadron) {
  const n = q.planes.length, R = w.rng;
  q.dropped = true;
  q.owner.stats.shots += n;
  if (q.cfg.type === 'dive') {
    const cx = q.x + dirX(q.heading) * S.bombThrow, cz = q.z + dirZ(q.heading) * S.bombThrow;
    for (let i = 0; i < n * q.cfg.ordnance; i++) {
      // Bomben fallen als längliches Muster in Flugrichtung.
      const al = R.gauss() * S.bombSpread, si = R.gauss() * S.bombSpread * 0.55;
      w.bombs.push({
        id: w.newId(), owner: q.owner, sx: q.x + R.range(-25, 25), sz: q.z + R.range(-25, 25), y0: q.y, t: S.bombFall + i * 0.05, damage: q.cfg.damage, pen: q.cfg.penetration,
        x: cx + dirX(q.heading) * al + Math.cos(q.heading) * si, z: cz + dirZ(q.heading) * al + Math.sin(q.heading) * si,
      });
    }
  } else for (let i = 0; i < n; i++) {
    const si = (i - (n - 1) / 2) * 42;
    w.torpedoes.push({
      id: w.newId(), owner: q.owner, x: q.x + Math.cos(q.heading) * si, z: q.z + Math.sin(q.heading) * si, heading: q.heading,
      speed: 44 * BALANCE.movement.knotsToMs, dist: 0, range: 2600, damage: q.cfg.damage, arming: BALANCE.torpedo.armingAir, spotted: true, dead: false,
    });
  }
}

/** Bot-Staffeln: Ziel anfliegen, Vorhalt berechnen, Angriff auslösen. */
function autopilot(w: World, q: Squadron, dt: number): number {
  const foe = (1 - q.owner.team) as 0 | 1;
  q.think -= dt;
  if (q.think <= 0 || (q.target && !q.target.alive)) {
    q.think = 2.5;
    let best: Ship | null = null, bs = -Infinity;
    for (const e of w.ships) {
      if (e.team !== foe || !e.alive) continue;
      const seen = e.visible[q.owner.team], last = e.lastSeen[q.owner.team];
      if (!seen && !(last && w.time - last.t < 40)) continue;
      const big = e.spec.class === 'destroyer' ? -2600 : e.spec.class === 'carrier' ? 1500 : 600;
      const score = big - dist2(q.x, q.z, e.x, e.z) - e.spec.antiAir.dps * 14 + (e === q.target ? 700 : 0);
      if (score > bs) { bs = score; best = e; }
    }
    q.target = best;
  }
  const t = q.target;
  if (!t) {
    // Ohne Ziel: Aufklärungsflug über die gegnerische Hälfte.
    const sp = w.map.spawns[foe], sweep = Math.sin(w.time * 0.05 + q.id) * w.map.size * 0.6;
    return clamp(wrap(bearing(q.x, q.z, sp.x + sweep, sp.z * 0.45) - q.heading) * 2, -1, 1);
  }
  if (q.cfg.type === 'recon') {
    const h = bearing(q.x, q.z, t.x, t.z) + (dist2(q.x, q.z, t.x, t.z) < 2600 ? 95 * DEG : 0);
    return clamp(wrap(h - q.heading) * 2, -1, 1);
  }
  const d = dist2(q.x, q.z, t.x, t.z), ahead = dropAhead(q);
  const torp = q.cfg.type === 'torpedo';
  let time = Math.max(0, d - ahead) / q.speed + (torp ? S.torpedoRunTime + 6.5 : S.diveTime + S.bombFall);
  const px = t.x + t.vx * time, pz = t.z + t.vz * time;
  const h = bearing(q.x, q.z, px, pz), diff = wrap(h - q.heading), dp = dist2(q.x, q.z, px, pz);
  if (q.state === 'cruise') {
    const want = ahead + (torp ? 560 : 0);
    if (dp < want + 60 && dp > want - 190 && Math.abs(diff) < 0.09) { q.state = 'attack'; q.runTime = 0; }
    else if (dp < want - 190) return Math.abs(diff) > 1.6 ? clamp(diff, -1, 1) : 0; // zu nah: durchziehen und neu anfliegen
  }
  return clamp(diff * 3, -1, 1);
}

function nearestFoe(w: World, q: Squadron, r: number): Squadron | null {
  let best: Squadron | null = null, bd = r;
  for (const e of w.squadrons) {
    if (e.dead || e.owner.team === q.owner.team) continue;
    const d = dist2(e.x, e.z, q.x, q.z);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function hurt(w: World, q: Squadron, dmg: number, by: Ship) {
  while (dmg > 0 && q.planes.length) {
    const last = q.planes.length - 1, take = Math.min(dmg, q.planes[last]);
    q.planes[last] -= take; dmg -= take;
    if (q.planes[last] > 0) break;
    q.planes.pop(); by.stats.planes++;
    w.emit({ type: 'planeDown', x: q.x, y: q.y, z: q.z, by, owner: q.owner, heading: q.heading, speed: q.speed });
  }
  if (!q.planes.length) {
    q.dead = true;
    const h = q.owner.hangar[q.cfg.type];
    if (h) h.prep += q.cfg.prep * 0.8;
    w.emit({ type: 'squadron', ship: q.owner, squad: q, what: 'lost', kind: q.cfg.type });
  }
}

function antiAir(w: World, dt: number) {
  const k = (1 - w.weather.rain * (1 - A.rainFactor)) * (1 - w.weather.night * (1 - A.nightFactor));
  for (const q of w.squadrons) {
    if (q.dead) continue;
    for (const s of w.ships) {
      if (!s.alive || s.team === q.owner.team) continue;
      const r = s.spec.antiAir.range, d = dist2(s.x, s.z, q.x, q.z);
      if (d > r) continue;
      hurt(w, q, s.spec.antiAir.dps * k * (1.35 - (0.7 * d) / r) * dt, s);
      if (w.rng.chance(dt * 5)) w.emit({ type: 'flak', x: q.x + w.rng.range(-60, 60), y: q.y + w.rng.range(-35, 35), z: q.z + w.rng.range(-60, 60), ship: s });
      if (q.dead) break;
    }
    if (q.dead) continue;
    for (const f of w.squadrons) if (!f.dead && f.cfg.type === 'fighter' && f.owner.team !== q.owner.team && dist2(f.x, f.z, q.x, q.z) < A.fighterRange) {
      hurt(w, q, A.fighterDps * f.owner.spec.ability.power * dt, f.owner);
      if (q.dead) break;
    }
  }
}
