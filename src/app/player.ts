import { BALANCE } from '../config/balancing';
import type { SquadronType } from '../config/types';
import { bearing, clamp, damp, dirX, dirZ, dist2, wrap } from '../core/math';
import type { Action, Controls, Weapon } from '../input/controls';
import type { AimState, CameraRig } from '../render/cameraRig';
import type { Settings } from '../progression/profile';
import { intercept, leadPoint, muzzleSpeed, windDrift } from '../sim/ballistics';
import type { Ship, Squadron } from '../sim/entities';
import type { World } from '../sim/world';

export const TELEGRAPH = [{ v: -1, n: 'Zurück' }, { v: 0, n: 'Stopp' }, { v: 0.25, n: 'Viertel' }, { v: 0.5, n: 'Halbe' }, { v: 0.75, n: 'Dreiviertel' }, { v: 1, n: 'Volle' }];

/** Macht aus Eingaben Schiffsbefehle: Zielen, Zielverfolgung, Telegraf, Waffenwahl, Staffelführung. */
export class PlayerController {
  readonly aim: AimState = { yaw: 0, range: 5000, lift: 0 };
  step = 3; weapon: Weapon = 'ap';
  target: Ship | null = null; manual = false;
  /** Vorhaltepunkt des Ziels, wie ihn die Feuerleitung sieht. */
  lead: { x: number; z: number; time: number; dist: number } | null = null;
  /** Vorhaltepunkt für Torpedos oder Minen. */
  torpLead: { x: number; z: number } | null = null;
  drift = { side: 0, along: 0 };
  squad: Squadron | null = null; private squadExit = 0; private wantSquad: SquadronType | null = null;
  private lastBearing = 0; private lastDist = 0; private quiet = 9; private firePrev = false; private lost = 0;

  constructor(private w: World, readonly ship: Ship, private rig: CameraRig, private set: Settings) {
    this.aim.yaw = ship.heading; if (!ship.spec.main) this.step = 3;
  }
  get maxRange() { return this.ship.spec.main?.range ?? 9000; }

  action(a: Action): boolean {
    const s = this.ship, cv = s.spec.squadrons.length > 0;
    const pickWeapon = (i: number) => { if (cv) this.launch(s.spec.squadrons[i]?.type); else if (i === 2) { if (s.spec.torpedoes || s.spec.mines) this.weapon = 'torpedo'; } else this.weapon = i ? 'he' : 'ap'; };
    switch (a) {
      case 'throttleUp': if (!this.squad) this.step = Math.min(5, this.step + 1); return true;
      case 'throttleDown': if (!this.squad) this.step = Math.max(0, this.step - 1); return true;
      case 'ability': s.cmd.ability = true; return true;
      case 'damageControl': s.cmd.damageControl = true; return true;
      case 'weapon1': pickWeapon(0); return true;
      case 'weapon2': pickWeapon(1); return true;
      case 'weapon3': pickWeapon(2); return true;
      case 'nextWeapon': if (cv) { const q = s.spec.squadrons.find((k) => s.hangar[k.type].ready); if (q) this.launch(q.type); } else this.weapon = this.weapon === 'ap' ? 'he' : this.weapon === 'he' && (s.spec.torpedoes || s.spec.mines) ? 'torpedo' : 'ap'; return true;
      case 'recall': if (this.squad && s.cmd.squad) { s.cmd.squad.recall = true; this.squadExit = 0.3; } return true;
      case 'camera': if (!this.squad) this.rig.setMode(this.rig.mode === 'chase' ? 'bridge' : this.rig.mode === 'bridge' ? 'gun' : 'chase'); return true;
      case 'gunView': if (!this.squad) this.rig.setMode(this.rig.mode === 'gun' ? 'chase' : 'gun'); return true;
      case 'lock': if (this.target && this.manual) { this.target = null; this.manual = false; } else { this.target = this.nearest(0.6); this.manual = !!this.target; } return true;
      default: return false;
    }
  }
  launch(t?: SquadronType) { if (!t || this.squad || !this.ship.hangar[t]?.ready) return; this.wantSquad = t; this.ship.cmd.launch = t; }

  private nearest(maxAngle: number): Ship | null {
    const s = this.ship; let best: Ship | null = null, b = maxAngle;
    for (const e of this.w.ships) {
      if (!e.alive || e.team === s.team || !e.visible[s.team]) continue;
      const a = Math.abs(wrap(bearing(s.x, s.z, e.x, e.z) - this.aim.yaw)) + dist2(s.x, s.z, e.x, e.z) * 1e-6;
      if (a < b) { b = a; best = e; }
    }
    return best;
  }

  update(dt: number, i: ReturnType<Controls['poll']>) {
    const s = this.ship, c = s.cmd, A = this.aim, zoom = this.rig.zoom, sens = this.set.sensitivity, dy = this.set.invertY ? -i.dy : i.dy;
    if (!s.alive) { this.squad = null; if (this.rig.mode !== 'chase') this.rig.setMode('chase'); A.yaw = wrap(A.yaw + i.dx * 0.002); c.squad = null; c.fire = false; return; }

    // --- Zielen
    A.yaw = wrap(A.yaw + (i.dx * 0.00215 * sens) / Math.pow(zoom, 0.92));
    if (dy) {
      const k = (dy * 0.0036 * sens) / Math.pow(zoom, 0.55);
      if (A.lift > 0 || (dy < 0 && A.range >= this.maxRange * 0.999) || this.squad) A.lift = clamp(A.lift - (dy * 0.0019 * sens) / zoom, this.squad ? -0.25 : 0, 0.85);
      else A.range = clamp(A.range * Math.exp(-k), 350, this.maxRange);
      if (Math.abs(dy) > 1.5) this.quiet = 0;
    }
    this.quiet += dt;
    if (i.wheel) {
      if (this.rig.mode === 'gun') { this.rig.zoom = clamp(this.rig.zoom * Math.exp(-i.wheel * 0.28), 1.5, 14); if (this.rig.zoom <= 1.5 && i.wheel > 0) this.rig.setMode('chase'); }
      else if (this.rig.mode === 'bridge') this.rig.zoom = clamp(this.rig.zoom * Math.exp(-i.wheel * 0.25), 1, 8);
      else if (this.rig.mode === 'chase') { if (i.wheel < 0 && this.rig.distance <= 0.62) this.rig.setMode('gun'); else this.rig.distance = clamp(this.rig.distance + i.wheel * 0.12, 0.6, 2); }
    }
    this.track(dt);

    // --- Fahrt
    if (this.squad) A.yaw = wrap(A.yaw + i.rudder * 1.1 * dt);
    c.throttle = TELEGRAPH[this.step].v;
    c.rudder = this.squad ? 0 : i.rudder;
    if (i.rudder && !this.squad) c.waypoint = null;

    // --- Waffen
    c.aimX = s.x + dirX(A.yaw) * A.range; c.aimZ = s.z + dirZ(A.yaw) * A.range;
    const edge = i.fire && !this.firePrev; this.firePrev = i.fire;
    c.fire = false;
    if (!this.squad) {
      if (this.weapon === 'torpedo') { if (edge) c.torpedo = true; }
      else if (s.spec.main) { c.ammo = this.weapon; c.fire = i.fire; }
    }
    this.fly(dt, edge, i.boost);
  }

  /** Wo der Gegner ist, wenn die Sperre liegt und scharf ist. */
  private mineLead(t: Ship) { const k = this.w.mineTarget(this.ship, t.x, t.z).time + BALANCE.mine.arming + 3; return { x: t.x + t.vx * k, z: t.z + t.vz * k }; }

  private fly(dt: number, attack: boolean, boost: boolean) {
    const c = this.ship.cmd;
    if (this.wantSquad && !this.squad) {
      const q = this.w.squadrons.filter((k) => k.owner === this.ship && k.controlled && k.cfg.type === this.wantSquad && k.state === 'cruise').pop();
      if (q) { this.squad = q; this.squadExit = 0; this.wantSquad = null; this.aim.yaw = q.heading; this.aim.lift = 0; this.rig.setMode('squad'); } else if (!c.launch) this.wantSquad = null;
    }
    const q = this.squad; if (!q) { c.squad = null; return; }
    c.squad = { id: q.id, steer: clamp(wrap(this.aim.yaw - q.heading) * 2.4, -1, 1), boost, attack, recall: c.squad?.recall ?? false };
    if (q.dead || q.state === 'return') { this.squadExit += dt; if (this.squadExit > (q.dropped ? 2.6 : 0.8) || q.dead) this.leaveSquad(); }
  }
  leaveSquad() { this.squad = null; this.ship.cmd.squad = null; this.aim.lift = 0; this.aim.yaw = this.target ? bearing(this.ship.x, this.ship.z, this.target.x, this.target.z) : this.ship.heading; this.rig.setMode('chase'); }

  /** Weiche Zielerfassung: das Fadenkreuz läuft mit dem Ziel mit, Vorhalt bleibt Handarbeit. */
  private track(dt: number) {
    const s = this.ship, A = this.aim, g = s.spec.main;
    if (this.squad) { this.lead = this.torpLead = null; return; }
    const off = this.target ? Math.abs(wrap(bearing(s.x, s.z, this.target.x, this.target.z) - A.yaw)) : 9;
    if (this.target) {
      this.lost = this.target.visible[s.team] ? 0 : this.lost + dt;
      if (!this.target.alive || this.lost > 4 || (!this.manual && off > 0.3) || (this.manual && off > 0.9)) { this.target = null; this.manual = false; }
    }
    if (!this.manual) { const n = this.nearest(0.075); if (n && n !== this.target && (!this.target || off > 0.09)) this.target = n; }
    const t = this.target; if (!t) { this.lead = this.torpLead = null; this.lastDist = 0; return; }
    const b = bearing(s.x, s.z, t.x, t.z), d = dist2(s.x, s.z, t.x, t.z);
    if (this.lastDist) { const db = wrap(b - this.lastBearing); if (Math.abs(db) < 0.05) { A.yaw = wrap(A.yaw + db); if (!A.lift) A.range = clamp(A.range + d - this.lastDist, 350, this.maxRange); } }
    this.lastBearing = b; this.lastDist = d;
    if (g) {
      const W = this.w.weather, v0 = muzzleSpeed(g.muzzleVelocity), l = leadPoint(s.x, s.z, t.x, t.z, t.vx, t.vz, v0, s.spec.windComputer ? { x: W.windX, z: W.windZ } : undefined);
      this.lead = { ...l, dist: dist2(s.x, s.z, l.x, l.z) };
      const [wx, wz] = windDrift(W.windX, W.windZ, l.time); this.drift = { side: wx * Math.cos(b) + wz * Math.sin(b), along: wx * dirX(b) + wz * dirZ(b) };
      if (this.set.rangeAssist && this.quiet > 0.9 && !A.lift && Math.abs(wrap(bearing(s.x, s.z, l.x, l.z) - A.yaw)) < 0.12) A.range = damp(A.range, clamp(this.lead.dist, 350, this.maxRange), 4, dt);
    } else this.lead = null;
    const T = s.spec.torpedoes; this.torpLead = T ? intercept(s.x, s.z, t.x, t.z, t.vx, t.vz, T.speedKn * BALANCE.movement.knotsToMs) : s.spec.mines ? this.mineLead(t) : null;
  }
}
