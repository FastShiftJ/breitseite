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
  update(dt: number): void;
  onSunk(s: Ship, by: Ship | null): void;
  respawns(s: Ship): boolean;
}

const M = BALANCE.match;

abstract class BaseMode implements Mode {
  score: [number, number] = [0, 0]; target = 0; points: CapturePoint[] = []; convoy: Ship[] = []; arrived = 0;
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

export function createMode(w: World): Mode {
  switch (w.config.mode) {
    case 'duel': return new Duel(w);
    case 'tdm': return new TeamDeathmatch(w);
    case 'conquest': return new Conquest(w);
    case 'convoy': return new Convoy(w);
  }
}
