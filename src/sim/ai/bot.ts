import { BALANCE } from '../../config/balancing';
import type { ShipClass } from '../../config/types';
import { DEG, bearing, clamp, dirX, dirZ, dist2, wrap } from '../../core/math';
import { intercept, leadPoint, muzzleSpeed } from '../ballistics';
import { armorAt } from '../damage';
import type { Ship, Torpedo } from '../entities';
import type { World } from '../world';

/** Gefechtsentfernung als Anteil der Geschützreichweite. */
const RANGE: Record<ShipClass, number> = { battleship: 0.68, cruiser: 0.76, destroyer: 0.7, carrier: 1.4, freighter: 1 };

/**
 * Taktik eines Bots. Er nutzt nur Informationen, die sein Team aufgeklärt hat, und steuert
 * ausschließlich über ShipCommand, genau wie ein Mensch.
 */
export class BotBrain {
  target: Ship | null = null;
  state: 'advance' | 'engage' | 'evade' | 'retreat' | 'unstick' = 'advance';
  private think = 0;
  private aimErr = { x: 0, z: 0 };
  private salvos = 0;
  private fireAt = 0;
  private stateUntil = 0;
  private zig = 1;
  private zigAt = 0;
  private goal = { x: 0, z: 0 };
  private goalAt = -99;
  private stuck = 0;
  private heading = 0;
  private torpAt = 0;
  private readonly skill;

  constructor(private w: World, private s: Ship) {
    this.skill = BALANCE.ai[w.config.difficulty];
    this.think = w.rng.next() * 0.4;
    this.zig = w.rng.chance(0.5) ? 1 : -1;
  }

  update(dt: number) {
    const { s, w } = this;
    if ((this.think -= dt) <= 0) { this.think = 0.3; this.decide(); }
    s.cmd.rudder = w.helmFor(s, this.heading);
    // Im Tick eines Torpedoschusses gehört der Zielpunkt dem Werfer.
    if (this.target && !s.cmd.torpedo) this.aim(this.target);
  }

  private get now() { return this.w.time; }

  // ------------------------------------------------ Lagebeurteilung

  private decide() {
    const { s, w } = this, c = s.cmd;
    this.pickTarget();
    c.throttle = 1;
    if (s.isBot && s.grounded > 0 && Math.abs(s.speed) < 6) this.stuck += 0.3; else this.stuck = Math.max(0, this.stuck - 0.15);
    if (this.stuck > 3) { this.state = 'unstick'; this.stateUntil = this.now + 9; this.stuck = 0; }
    if (this.state === 'unstick' && this.now < this.stateUntil) { c.throttle = -1; this.heading = s.heading + 0.6 * this.zig; return; }

    const burning = s.fires.length + s.floods.length * 2;
    if (burning >= 2 || (burning && s.hp < s.maxHp * 0.4) || s.rudderJam > 4) c.damageControl = true;

    const torp = w.rng.chance(this.skill.evade) || this.state === 'evade' ? this.incoming() : null;
    if (torp) {
      // Parallel zur Laufbahn drehen: kleinste Trefferfläche.
      const a = torp.heading, b = torp.heading + Math.PI;
      this.heading = w.safeHeading(s, Math.abs(wrap(a - s.heading)) < Math.abs(wrap(b - s.heading)) ? a : b);
      this.state = 'evade'; this.useAbility(true);
      return;
    }

    const hp = s.hp / s.maxHp;
    if (!s.wave && this.state !== 'retreat' && hp < BALANCE.ai.retreatHp && this.target && dist2(s.x, s.z, this.target.x, this.target.z) < 9500) {
      this.state = 'retreat'; this.stateUntil = this.now + 35;
    }
    if (this.state === 'retreat' && this.now < this.stateUntil && hp < 0.6) { this.retreat(); return; }

    if (this.target) this.engage(this.target); else this.advance();
    this.useAbility(false);
    if (s.spec.mines) this.layMines();
    if (s.spec.squadrons.length) this.carrier();
  }

  private pickTarget() {
    const { s, w } = this, range = s.spec.main?.range ?? s.spec.secondary?.range ?? 0;
    let best: Ship | null = null, bs = -Infinity;
    for (const e of w.ships) {
      if (!e.alive || e.team === s.team || !e.visible[s.team]) continue;
      const d = dist2(s.x, s.z, e.x, e.z);
      let v = -d / 1000 + (1 - e.hp / e.maxHp) * 4 + (d < range ? 6 : 0) + (e === this.target ? 2 : 0);
      if (e.spec.class === 'freighter') v += s.wave ? 3 : 0.5;
      if (e.spec.boss) v += 1.5;
      if (s.spec.class === 'battleship' && e.spec.class === 'destroyer') v -= 2;
      if (e === s.lastAttacker) v += 1;
      // Mehrere Bots sollen nicht alle denselben Spieler jagen.
      if (!e.isBot) v -= 0.8 * w.ships.filter((q) => q !== s && w.brainOf(q)?.target === e).length;
      if (v > bs) { bs = v; best = e; }
    }
    if (best !== this.target) { this.target = best; this.salvos = 0; this.rollError(); this.fireAt = this.now + this.skill.reaction + w.rng.next(); }
  }

  /** Nächster gefährlicher Torpedo. */
  private incoming(): Torpedo | null {
    const { s, w } = this;
    let best: Torpedo | null = null, bt = 22;
    for (const t of w.torpedoes) {
      if (t.owner.team === s.team || !t.spotted) continue;
      const rx = s.x - t.x, rz = s.z - t.z;
      if (Math.abs(rx) > 2600 || Math.abs(rz) > 2600) continue;
      const vx = dirX(t.heading) * t.speed - s.vx, vz = dirZ(t.heading) * t.speed - s.vz;
      const time = (rx * vx + rz * vz) / (vx * vx + vz * vz);
      if (time < 0 || time > bt) continue;
      if (Math.hypot(rx - vx * time, rz - vz * time) < s.radius + 60) { bt = time; best = t; }
    }
    return best;
  }

  // ------------------------------------------------ Bewegung

  private steerTo(x: number, z: number) {
    const h = this.w.routeHeading(this.s, x, z, 180);
    this.heading = this.w.safeHeading(this.s, h ?? this.s.heading);
    return h !== null;
  }

  private advance() {
    const { s, w } = this, m = w.mode;
    this.state = 'advance';
    if (this.now - this.goalAt > 14 || dist2(s.x, s.z, this.goal.x, this.goal.z) < 400) { this.goalAt = this.now; this.goal = this.objective(); }
    if (m.points.some((p) => p.owner !== s.team && dist2(s.x, s.z, p.x, p.z) < p.radius * 0.6)) { s.cmd.throttle = 0.35; }
    this.steerTo(this.goal.x, this.goal.z);
  }

  private objective(): { x: number; z: number } {
    const { s, w } = this, m = w.mode, R = w.rng, foe = w.map.spawns[1 - s.team], home = w.map.spawns[s.team];
    if (s.spec.class === 'carrier') {
      return { x: home.x + R.range(-0.35, 0.35) * w.map.size, z: home.z * R.range(0.72, 0.95) };
    }
    if (m.points.length) {
      let best = m.points[0], bs = -Infinity;
      for (const p of m.points) {
        const mates = w.ships.filter((q) => q !== s && q.team === s.team && q.alive && dist2(q.x, q.z, p.x, p.z) < 1800).length;
        const v = (p.owner === s.team ? -4 : 2) - dist2(s.x, s.z, p.x, p.z) / 1500 - mates * 1.4 + R.next();
        if (v > bs) { bs = v; best = p; }
      }
      const a = R.next() * 6.28, r = best.radius * 0.45;
      return { x: best.x + Math.cos(a) * r, z: best.z + Math.sin(a) * r };
    }
    if (m.guard.length) {
      const g = m.guard.filter((q) => q.alive), t = g.length ? R.pick(g) : null;
      if (t && s.team === 1) return { x: t.x + R.range(-900, 900), z: t.z + (foe.z - home.z > 0 ? 1 : -1) * R.range(1200, 2600) };
      // Verteidiger halten eine Linie vor den Versorgern und rücken dem Gegner nur ein Stück entgegen
      const h = bearing(home.x, home.z, foe.x, foe.z), out = R.range(0.22, 0.42) * dist2(home.x, home.z, foe.x, foe.z), side = R.range(-0.32, 0.32) * w.map.size;
      return { x: home.x + dirX(h) * out + Math.cos(h) * side, z: home.z + dirZ(h) * out + Math.sin(h) * side };
    }
    if (m.convoy.length) {
      const c = m.convoy.filter((q) => q.alive), lead = c[0];
      if (lead) {
        if (s.team === 1) { const i = Math.floor(R.next() * c.length); return { x: c[i].x + c[i].vx * 60, z: c[i].z + c[i].vz * 60 }; }
        // Geleit: Position zwischen Konvoi und gegnerischer Seite halten.
        const h = bearing(lead.x, lead.z, foe.x, foe.z) + R.range(-0.8, 0.8), d = s.spec.class === 'destroyer' ? 1800 : 1100;
        return { x: lead.x + dirX(h) * d + lead.vx * 20, z: lead.z + dirZ(h) * d + lead.vz * 20 };
      }
    }
    const seen = w.ships.filter((e) => e.team !== s.team && e.alive && e.lastSeen[s.team] && this.now - e.lastSeen[s.team]!.t < 60);
    if (seen.length) { const l = R.pick(seen).lastSeen[s.team]!; return { x: l.x + R.range(-900, 900), z: l.z + R.range(-900, 900) }; }
    return { x: R.range(-0.55, 0.55) * w.map.size, z: foe.z * R.range(0, 0.5) };
  }

  private engage(t: Ship) {
    const { s, w } = this, cls = s.spec.class;
    this.state = 'engage';
    if (cls === 'carrier') {
      const d = dist2(s.x, s.z, t.x, t.z);
      if (d < 7500) { const h = bearing(t.x, t.z, s.x, s.z); const m = w.map.size * 0.88; this.steerTo(clamp(s.x + dirX(h) * 2500, -m, m), clamp(s.z + dirZ(h) * 2500, -m, m)); } else this.advance();
      return;
    }
    const range = s.spec.main!.range, d = dist2(s.x, s.z, t.x, t.z), want = range * RANGE[cls], b = bearing(s.x, s.z, t.x, t.z);
    if (this.now > this.zigAt) { this.zigAt = this.now + w.rng.range(16, 32); if (w.rng.chance(0.55)) this.zig *= -1; }
    // Winkel zum Gegner: angewinkelt anlaufen (Panzerung!), sonst Türme klar halten.
    let off = cls === 'battleship' ? 38 : cls === 'cruiser' ? 46 : 52;
    if (d < want * 0.8) off = 105; else if (d < want) off = cls === 'battleship' ? 55 : 72;
    if (cls === 'destroyer' && this.torpReady() && d > (s.spec.torpedoes!.range * 0.75)) off = 28;
    // Kontrollpunkte ziehen das Schiff an, statt es am Gegner kleben zu lassen.
    const cap = w.mode.points.find((p) => p.owner !== s.team && dist2(s.x, s.z, p.x, p.z) < p.radius * 2.4);
    if (cap && cls !== 'battleship') {
      this.goal = { x: cap.x, z: cap.z }; this.goalAt = this.now;
      if (dist2(s.x, s.z, cap.x, cap.z) < cap.radius * 0.7) { s.cmd.throttle = 0.5; this.heading = w.safeHeading(s, b + off * DEG * this.zig); } else this.steerTo(cap.x, cap.z);
    } else {
      const h = w.safeHeading(s, b + off * DEG * this.zig);
      if (Math.abs(wrap(h - b)) > 2 && d > want) { this.steerTo(t.x, t.z); this.zig *= -1; } else this.heading = h;
    }
    const bound = w.map.size * 0.94;
    if (Math.abs(s.x) > bound || Math.abs(s.z) > bound) this.steerTo(s.x * 0.6, s.z * 0.6);
    this.torpedoAttack();
  }

  private retreat() {
    const { s, w } = this, home = w.map.spawns[s.team], t = this.target;
    let x = home.x, z = home.z;
    if (t) { const h = bearing(t.x, t.z, s.x, s.z); x = clamp(s.x + dirX(h) * 3500, -w.map.size * 0.85, w.map.size * 0.85); z = clamp(s.z + dirZ(h) * 3500, -w.map.size * 0.85, w.map.size * 0.85); }
    this.steerTo(x, z); this.useAbility(true); this.torpedoAttack(); if (s.spec.mines) this.layMines();
  }

  // ------------------------------------------------ Waffen

  private rollError() {
    const R = this.w.rng, e = this.skill.aimError * Math.pow(0.72, Math.min(4, this.salvos));
    this.aimErr = { x: R.gauss() * e * 0.75, z: R.gauss() * e * 0.75 };
  }

  private aim(t: Ship) {
    const { s, w } = this, c = s.cmd, g = s.spec.main;
    if (!g) { c.fire = false; return; }
    const p = leadPoint(s.x, s.z, t.x, t.z, t.vx, t.vz, muzzleSpeed(g.muzzleVelocity), { x: w.weather.windX, z: w.weather.windZ });
    const d = dist2(s.x, s.z, p.x, p.z), k = d / 10000;
    c.aimX = p.x + this.aimErr.x * k; c.aimZ = p.z + this.aimErr.z * k;
    const aspect = Math.abs(Math.sin(t.heading - bearing(s.x, s.z, t.x, t.z)));
    // Panzerbrechend nur, wenn der Gürtel auf diese Entfernung und in diesem Winkel durchschlagbar ist.
    const belt = armorAt(t.spec, { zone: 'mid', face: 'side', up: 1 } as never).mm;
    const pen = g.ap.penetration * (1 - 0.45 * (d / g.range));
    c.ammo = belt > g.caliber / 11 && aspect > 0.72 && pen > belt / aspect ? 'ap' : 'he';
    const inRange = d < g.range, clear = !w.terrain.blocked(s.x, 90, s.z, t.x, 25, t.z);
    // Zerstörer bleiben im Verborgenen, solange sie noch Torpedos anbringen können.
    const hold = s.spec.class === 'destroyer' && !s.visible[1 - s.team] && this.torpReady() && d > 4200;
    c.fire = false;
    if (!inRange || !clear || hold || this.now < this.fireAt) return;
    const ready = w.readyTurrets(s), total = s.turrets.filter((q) => !q.destroyed && q.disabled <= 0).length;
    // Im Sturm warten geübte Bots kurz, bis das Schiff waagerecht liegt
    if (ready && w.rollPenalty(s) > 0.45 && this.now < this.fireAt + this.skill.steady) return;
    if (ready && ready >= Math.ceil(total * 0.5)) {
      c.fire = true; this.salvos++; this.rollError(); this.fireAt = this.now + this.skill.fireDelay + 0.5;
    }
  }

  /** Sperre dorthin werfen, wo der Gegner in einigen Sekunden durchfährt. */
  private layMines() {
    const { s, w } = this, q = s.mines, B = BALANCE.mine, M = s.spec.mines!;
    if (!q.charges || q.queue || this.now < this.torpAt) return;
    let best: { x: number; z: number } | null = null, score = 0;
    for (const e of w.ships) {
      if (!e.alive || e.team === s.team || !e.visible[s.team]) continue;
      const t = w.mineTarget(s, e.x, e.z).time + B.arming + 5, x = e.x + e.vx * t, z = e.z + e.vz * t, d = dist2(s.x, s.z, x, z); if (d > M.range || d < 500) continue;
      const v = e.radius + (e === this.target ? 60 : 0) + (e.spec.boss ? 80 : 0) - d * 0.01; if (v > score) { score = v; best = { x, z }; }
    }
    if (!best) return;
    const err = this.skill.aimError * 0.4; s.cmd.aimX = best.x + w.rng.gauss() * err; s.cmd.aimZ = best.z + w.rng.gauss() * err;
    s.cmd.torpedo = true; s.cmd.fire = false; this.torpAt = this.now + 7; this.fireAt = Math.max(this.fireAt, this.now + 0.4);
  }

  private torpReady() { return this.s.launchers.some((l) => l.reload <= 0); }

  private torpedoAttack() {
    const { s, w } = this, T = s.spec.torpedoes;
    if (!T || !this.torpReady() || this.now < this.torpAt) return;
    for (const e of w.ships) {
      if (!e.alive || e.team === s.team || !e.visible[s.team]) continue;
      const v = T.speedKn * BALANCE.movement.knotsToMs, p = intercept(s.x, s.z, e.x, e.z, e.vx, e.vz, v);
      if (!p || p.time * v > T.range * 0.92 || dist2(s.x, s.z, e.x, e.z) < 500) continue;
      const h = bearing(s.x, s.z, p.x, p.z);
      if (!s.launchers.some((l, i) => l.reload <= 0 && w.launcherBears(s, i, h))) continue;
      if (w.terrain.blocked(s.x, -2, s.z, p.x, -2, p.z)) continue;
      const err = this.skill.aimError * 0.35;
      s.cmd.aimX = p.x + w.rng.gauss() * err; s.cmd.aimZ = p.z + w.rng.gauss() * err;
      s.cmd.torpedo = true; s.cmd.fire = false; this.torpAt = this.now + 2.5; this.fireAt = Math.max(this.fireAt, this.now + 0.4);
      return;
    }
  }

  private useAbility(danger: boolean) {
    const { s, w } = this, seen = s.visible[1 - s.team], hp = s.hp / s.maxHp;
    if (s.abilityCooldown > 0) return;
    switch (s.spec.ability.type) {
      case 'repair': if (hp < 0.72 && s.healable > s.maxHp * 0.1) s.cmd.ability = true; break;
      case 'smoke': if (seen && s.hp < s.maxHp * 0.65 && (danger || hp < 0.5)) s.cmd.ability = true; break;
      case 'hydro': if (danger || (this.target && dist2(s.x, s.z, this.target.x, this.target.z) < 4200)) s.cmd.ability = true; break;
      case 'overdrive': if (danger || (this.target && dist2(s.x, s.z, this.target.x, this.target.z) < 3200)) s.cmd.ability = true; break;
      case 'fighters': if (w.squadrons.some((q) => q.owner.team !== s.team && dist2(q.x, q.z, s.x, s.z) < 4500)) s.cmd.ability = true; break;
    }
  }

  private carrier() {
    const { s, w } = this;
    if (w.squadrons.filter((q) => q.owner === s && q.cfg.type !== 'fighter').length >= BALANCE.squadron.maxActive) return;
    const seen = w.ships.some((e) => e.team !== s.team && e.alive && e.visible[s.team]);
    const order = seen ? (['dive', 'torpedo', 'recon'] as const) : (['recon'] as const);
    for (const t of order) if (s.hangar[t]?.ready) { s.cmd.launch = t; return; }
  }
}
