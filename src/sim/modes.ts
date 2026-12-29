import { BALANCE } from '../config/balancing';
import { bearing, dirX, dirZ, dist2, wrap } from '../core/math';
import type { Ship, Team } from './entities';
import type { World } from './world';

export interface CapturePoint { id: string; x: number; z: number; radius: number; owner: Team | -1; /** -1 (Team 1) .. +1 (Team 0) */ progress: number; contested: boolean }

export interface Mode {
  name: string; goal: string;
  score: [number, number]; target: number;
  points: CapturePoint[];
  convoy: Ship[]; arrived: number;
  /** Ankernde Schiffe, die verteidigt werden, und der Endgegner. */
  guard: Ship[]; boss: Ship | null;
  /** Erreichte Angriffswelle und Zahl aller Wellen (0 = Modus ohne Wellen). */
  wave: number; waves: number;
  /** Sekunden bis zur nächsten Welle, 0 solange noch Angreifer da sind. */
  waveIn: number;
  /** Vollständig abgewehrte Wellen. */
  readonly repelled: number;
  update(dt: number): void;
  onSunk(s: Ship, by: Ship | null): void;
  respawns(s: Ship): boolean;
}

const M = BALANCE.match;

abstract class BaseMode implements Mode {
  score: [number, number] = [0, 0]; target = 0; points: CapturePoint[] = []; convoy: Ship[] = []; arrived = 0;
  guard: Ship[] = []; boss: Ship | null = null; wave = 0; waves = 0; waveIn = 0; get repelled() { return 0; }
  abstract name: string; abstract goal: string;
  constructor(protected w: World) {}
  update(_dt: number) {
    if (this.target && (this.score[0] >= this.target || this.score[1] >= this.target)) this.byScore('Punktziel erreicht');
    else if (this.w.time >= this.w.duration) this.byScore('Zeit abgelaufen');
  }
  protected byScore(reason: string) {
    const [a, b] = this.score;
    this.w.finish(Math.abs(a - b) < 1 ? -1 : a > b ? 0 : 1, reason);
  }
  onSunk(s: Ship, _by: Ship | null) { this.score[1 - s.team] += M.sinkScore[s.spec.class]; }
  respawns(_s: Ship) { return true; }
}

class Duel extends BaseMode {
  name = 'Duell'; goal = `Versenke deinen Gegner ${M.duelSinks}-mal`; target = M.duelSinks;
  onSunk(s: Ship) { this.score[1 - s.team]++; }
}

class TeamDeathmatch extends BaseMode {
  name = 'Teamgefecht'; goal = 'Versenke gegnerische Schiffe';
  constructor(w: World) { super(w); this.target = w.config.teamSize * M.tdmTargetPerShip; }
}

class Conquest extends BaseMode {
  name = 'Eroberung'; goal = 'Halte die Kontrollpunkte'; target = M.conquestTarget;
  constructor(w: World) {
    super(w);
    this.points = w.map.capturePoints.map((p) => ({ ...p, owner: -1 as const, progress: 0, contested: false }));
  }
  update(dt: number) {
    for (const p of this.points) {
      const inside = this.w.ships.filter((s) => s.alive && dist2(s.x, s.z, p.x, p.z) < p.radius);
      const a = inside.filter((s) => s.team === 0).length, b = inside.length - a;
      p.contested = a > 0 && b > 0;
      if (!p.contested && inside.length) {
        const team = a ? 0 : 1, sign = a ? 1 : -1, rate = (1 + 0.35 * (Math.min(3, inside.length) - 1)) / M.captureTime;
        const was = p.owner;
        p.progress = Math.max(-1, Math.min(1, p.progress + sign * rate * 2 * dt));
        if (p.owner !== -1 && p.owner !== team && p.progress * sign > 0) p.owner = -1;
        if (Math.abs(p.progress) >= 1 && p.owner !== team) { p.owner = team as Team; for (const s of inside) s.stats.captures++; }
        if (was !== p.owner) this.w.emit({ type: 'capture', point: p.id, team: p.owner });
      }
      if (p.owner !== -1) this.score[p.owner] += M.conquestRate * dt;
    }
    super.update(dt);
  }
  onSunk(s: Ship) { this.score[1 - s.team] += M.sinkScore[s.spec.class] * M.conquestSinkFactor; }
}

class Convoy extends BaseMode {
  name = 'Geleitschutz'; goal = `Bringe ${M.convoyNeeded} von ${M.convoyShips} Frachtern ans Ziel`;
  private leg = new Map<Ship, number>();
  constructor(w: World) {
    super(w);
    this.convoy = w.ships.filter((s) => s.spec.class === 'freighter');
    const r = w.map.convoyRoute, h = bearing(...r[0], ...r[1]);
    this.convoy.forEach((s, i) => {
      s.reset(r[0][0] - dirX(h) * i * 330, r[0][1] - dirZ(h) * i * 330, h);
      s.speed = s.maxSpeed; this.leg.set(s, 1);
    });
    this.target = 0;
  }
  get end() { const r = this.w.map.convoyRoute; return r[r.length - 1]; }
  update(_dt: number) {
    const r = this.w.map.convoyRoute;
    for (const s of this.convoy) {
      if (!s.alive) continue;
      let i = this.leg.get(s)!;
      if (dist2(s.x, s.z, ...r[i]) < 260) {
        if (i === r.length - 1) { s.alive = false; s.hp = 0; s.visible = [true, false]; this.arrived++; continue; }
        this.leg.set(s, ++i);
      }
      s.cmd.throttle = 1;
      const h = this.w.safeHeading(s, bearing(s.x, s.z, ...r[i]));
      s.cmd.rudder = this.w.helmFor(s, h);
      if (Math.abs(wrap(h - s.heading)) > 1) s.cmd.throttle = 0.6;
      if (s.fires.length + s.floods.length > 1) s.cmd.damageControl = true;
      if (s.hp < s.maxHp * 0.7) s.cmd.ability = true;
    }
    const lost = this.convoy.filter((s) => !s.alive).length - this.arrived;
    this.score = [this.arrived, lost];
    if (this.arrived >= M.convoyNeeded) this.w.finish(0, 'Geleitzug am Ziel');
    else if (lost > M.convoyShips - M.convoyNeeded) this.w.finish(1, 'Geleitzug zerschlagen');
    else if (this.w.time >= this.w.duration) this.w.finish(1, 'Geleitzug zu spät');
  }
  onSunk() {}
  respawns(s: Ship) { return s.spec.class !== 'freighter'; }
}

/** Angriffswellen auf vier ankernde Versorger, zum Schluss der Leviathan. */
class Defense extends BaseMode {
  name = 'Hafen verteidigen'; goal = 'Schütze die Versorger vor fünf Angriffswellen';
  waves = BALANCE.defense.waves.length;
  /** Zeit bis zur nächsten Welle; während einer Welle zählt sie bis zur spätesten Ankunft der folgenden. */
  private next = 14; private open = true; private strikeAt = 0; private losses = 0;
  constructor(w: World) { super(w); this.guard = w.ships.filter((s) => s.spec.class === 'freighter'); }
  get repelled() { let n = 0; for (let i = 1; i <= this.wave; i++) if (i === this.waves ? this.boss && !this.boss.alive : this.foes(i).every((s) => !s.alive)) n++; return n; }
  private foes(n: number) { return this.w.ships.filter((s) => s.wave === n); }
  update(dt: number) {
    const w = this.w, D = BALANCE.defense;
    for (const s of this.guard) if (s.alive) { s.cmd.throttle = 0; s.cmd.rudder = 0; if (s.fires.length + s.floods.length > 1) s.cmd.damageControl = true; if (s.hp < s.maxHp * 0.7) s.cmd.ability = true; }
    if (!this.open && !w.ships.some((s) => s.wave > 0 && s.wave <= this.wave && s.alive)) {
      // Welle abgewehrt: Verteidiger werden versorgt
      this.open = true; this.next = Math.min(this.next, D.pause); if (this.wave < this.waves) w.emit({ type: 'waveClear', n: this.wave });
      for (const s of w.ships) if (s.team === 0 && s.alive) {
        s.hp = Math.min(s.maxHp, s.hp + s.maxHp * D.resupply); for (const t of s.turrets) { t.destroyed = false; t.disabled = 0; }
        for (const z of Object.keys(s.zoneHp) as (keyof typeof s.zoneHp)[]) s.zoneHp[z] = Math.max(s.zoneHp[z], s.maxHp * BALANCE.zones.hpShare[z] * 0.5);
      }
    }
    if ((this.next -= dt) <= 0 && this.wave < this.waves) {
      this.wave++; this.open = false; this.next = D.maxWave; const list = this.foes(this.wave); list.forEach((s) => w.deploy(s)); this.boss = list.find((s) => s.spec.boss) ?? null; this.strikeAt = w.time + 26;
      w.emit({ type: 'wave', n: this.wave, total: this.waves, boss: !!this.boss, ships: list.length });
    }
    this.waveIn = this.open && this.wave < this.waves ? Math.max(0, this.next) : 0;
    if (this.boss) this.runBoss(this.boss);
    this.losses = this.guard.filter((s) => !s.alive).length;
    this.score = [this.wave, this.losses];
    if (this.losses >= this.guard.length) w.finish(1, 'Alle Versorger verloren');
    else if (this.boss && !this.boss.alive) w.finish(0, 'Leviathan versenkt');
    else if (w.time >= w.duration) w.finish(-1, 'Der Hafen steht noch, der Leviathan entkommt');
  }
  private runBoss(b: Ship) {
    const w = this.w, B = BALANCE.boss; if (!b.alive) return;
    const phase = B.phases.filter((p) => b.hp < b.maxHp * p).length;
    if (phase > b.phase) {
      b.spec.main!.reload *= B.reload[phase] / B.reload[b.phase]; b.phase = phase; this.strikeAt = Math.min(this.strikeAt, w.time + 3);
      for (const t of b.turrets) if (!t.destroyed) t.disabled = 0; b.fires = []; b.floods = [];
      w.emit({ type: 'boss', ship: b, phase });
    }
    if (w.time < this.strikeAt) return;
    const near = w.ships.filter((s) => s.team === 0 && s.alive && s.visible[1] && dist2(s.x, s.z, b.x, b.z) < B.strikeRange); if (!near.length) { this.strikeAt = w.time + 2; return; }
    this.strikeAt = w.time + B.strikeEvery[phase] * w.rng.range(0.9, 1.15);
    const me = w.player && near.includes(w.player) ? w.player : null, pool = near.filter((s) => s !== me);
    for (let i = 0; i < B.strikeCount[phase]; i++) {
      const t = i === 0 && me && w.rng.chance(0.6) ? me : pool.length ? pool.splice(w.rng.int(pool.length), 1)[0] : me; if (t) w.callStrike(b, t);
    }
  }
  onSunk() {}
  respawns(s: Ship) { return s.team === 0 && s.spec.class !== 'freighter'; }
}

export function createMode(w: World): Mode {
  switch (w.config.mode) {
    case 'duel': return new Duel(w);
    case 'tdm': return new TeamDeathmatch(w);
    case 'conquest': return new Conquest(w);
    case 'convoy': return new Convoy(w);
    case 'defense': return new Defense(w);
  }
}
