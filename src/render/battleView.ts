import { BALANCE } from '../config/balancing';
import type { Ship, SimEvent } from '../sim/entities';
import type { World } from '../sim/world';
import { Effects } from './effects';
import { Islands } from './islands';
import { Lightning } from './lightning';
import { Mines } from './mines';
import { Planes } from './planes';
import type { GameRenderer } from './renderer';
import { ShipView, type Pose } from './shipView';
import { setWaves } from './shared';
import { ShipModel } from './shipModel';
import { Wakes } from './wakes';

interface Wreck { model: ShipModel; pose: Pose; t: number; side: number; beam: number; L2: number; seed: number }

/** Übersetzt den Zustand der Simulation in Bilder. Liest nur, verändert nie. */
export class BattleView {
  readonly fx: Effects;
  readonly views = new Map<Ship, ShipView>();
  private islands: Islands; private wakes: Wakes; private planes: Planes;
  private wrecks: Wreck[] = [];
  private prevSquads = new Map<number, { x: number; y: number; z: number; h: number }>();
  private smokes = new Set<number>(); private mines: Mines; readonly lightning: Lightning;
  /** Zeitversetzte Effekte: Einschlagserien, Folgeexplosionen. */
  private later: { t: number; f: () => void }[] = [];
  /** Kameraerschütterung: Ort und Stärke. */
  onShake: (x: number, z: number, power: number) => void = () => {};

  constructor(private r: GameRenderer, readonly world: World) {
    const q = r.q;
    setWaves(world.waves); r.setTerrain(world.terrain);
    this.islands = new Islands(r.scene, world.terrain, r.quality);
    this.fx = new Effects(r.scene, q.particles, q.density);
    this.wakes = new Wakes(r.scene, world.ships.length); this.planes = new Planes(r.scene);
    this.mines = new Mines(r.scene); this.lightning = new Lightning(r.scene);
    const known = new Set<string>();
    for (const s of world.ships) {
      if (s.alive) { this.viewOf(s); known.add(s.spec.id); }
      // Modelle späterer Wellen jetzt schon bauen, damit ihr Eintreffen nicht ruckelt
      else if (!known.has(s.spec.id)) { known.add(s.spec.id); new ShipModel(s.spec, s.cosmetics.paint, s.cosmetics.flag, false).dispose(); }
    }
  }
  viewOf(s: Ship): ShipView {
    let v = this.views.get(s);
    if (!v || v.life !== s.life) { v?.dispose(); v = new ShipView(s, this.r.scene, this.r.q.shadow > 0); this.views.set(s, v); }
    return v;
  }
  private wait(t: number, f: () => void) { this.later.push({ t, f }); }
  /** Vor jedem Simulationsschritt: letzte Lage merken. */
  capture() {
    for (const v of this.views.values()) v.capture();
    this.prevSquads.clear(); for (const q of this.world.squadrons) this.prevSquads.set(q.id, { x: q.x, y: q.y, z: q.z, h: q.heading });
  }
  seen(s: Ship) { return s.alive && (this.world.player === null || s.visible[this.world.player.team]); }

  handle(e: SimEvent) {
    const fx = this.fx, c = this.r.camera.position, D = (x: number, z: number) => Math.hypot(c.x - x, c.y, c.z - z);
    switch (e.type) {
      case 'muzzle': {
        this.views.get(e.ship)?.kick(e.turret);
        const d = D(e.pos[0].x, e.pos[0].z); fx.muzzle(e.pos, e.dirX, e.dirY, e.dirZ, e.caliber, d < 3500);
        if (d < 1200) this.onShake(e.pos[0].x, e.pos[0].z, Math.pow(e.caliber / 381, 1.2) * 0.55);
        break;
      }
      case 'secondary': if (D(e.x, e.z) < 4500) { const s = e.ship; fx.muzzle([e], Math.cos(s.heading) * 0.2, 0.3, Math.sin(s.heading) * 0.2, e.caliber * 0.7, false); } break;
      case 'splash': fx.splash(e.x, e.z, e.caliber, D(e.x, e.z)); if (D(e.x, e.z) < 700) this.onShake(e.x, e.z, (e.caliber / 381) * 0.35); break;
      case 'ground': fx.ground(e.x, e.y, e.z, e.caliber); break;
      case 'hit': {
        const k = Math.pow(e.caliber / 381, 0.7);
        if (e.result === 'ricochet') fx.sparks(e.x, e.y, e.z, 16, k * 1.2, 0, 30, 0);
        else if (e.result === 'shatter' && e.ammo === 'ap') fx.sparks(e.x, e.y, e.z, 9, k);
        else fx.explosion(e.x, e.y, e.z, k * (e.result === 'citadel' ? 2.3 : e.result === 'penetration' ? 1.25 : 0.7));
        if (e.result === 'citadel') { fx.debris(e.x, e.y, e.z, 16, k); fx.ring(e.x, e.z, k * 0.8); this.wait(0.35 + Math.random() * 0.4, () => fx.explosion(e.x, e.y + 5, e.z, k * 1.2)); } else if (e.result === 'penetration') fx.debris(e.x, e.y, e.z, 5, k * 0.7);
        this.onShake(e.x, e.z, k * (e.result === 'citadel' ? 1.5 : 0.7)); break;
      }
      case 'torpedoHit': fx.torpedoBlast(e.x, e.z); this.onShake(e.x, e.z, 1.9); break;
      case 'mineLaunch': if (this.seen(e.ship) && D(e.x, e.z) < 5000) fx.muzzle([e], e.dirX * 0.55, 0.8, e.dirZ * 0.55, 105, false); break;
      case 'mineDrop': if (D(e.x, e.z) < 3000) fx.splash(e.x, e.z, 95, D(e.x, e.z)); break;
      case 'mineHit': fx.torpedoBlast(e.x, e.z, 0.95); fx.debris(e.x, 5, e.z, 12, 1); this.onShake(e.x, e.z, 1.7); break;
      case 'strikeWarn': {
        const q = e.strike, o = q.owner; const p = this.views.get(o)?.pose ?? { x: o.x, y: 0, z: o.z, h: o.heading }, dx = q.x - p.x, dz = q.z - p.z, l = Math.hypot(dx, dz) || 1;
        if (this.seen(o)) for (let i = 0; i < 9; i++) this.wait(i * 0.14, () => { const a = (i % 2 ? 1 : -1) * 55 + Math.random() * 20, s = (i % 3) - 1; fx.rocket(p.x + Math.sin(p.h) * a + Math.cos(p.h) * s * 9, p.y + 24, p.z - Math.cos(p.h) * a + Math.sin(p.h) * s * 9, (dx / l) * 90, 190 + Math.random() * 40, (dz / l) * 90); });
        for (let i = 0; i < 9; i++) this.wait(q.warn - 1.1 + i * 0.1, () => { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * q.r * 0.85; fx.rocket(q.x + Math.cos(a) * r - (dx / l) * 70, 330, q.z + Math.sin(a) * r - (dz / l) * 70, (dx / l) * 55, -270, (dz / l) * 55); });
        break;
      }
      case 'strike': {
        const q = e.strike; this.onShake(q.x, q.z, 1.5); fx.ring(q.x, q.z, 1.7);
        for (let i = 0; i < 13; i++) this.wait(i * 0.055, () => { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * q.r * 0.9, x = q.x + Math.cos(a) * r, z = q.z + Math.sin(a) * r; fx.splash(x, z, 330, D(x, z)); if (i % 3 === 0) fx.explosion(x, 5, z, 1.5, 0.6); });
        for (const h of e.hits) fx.explosion(h.ship.x, 14, h.ship.z, 1.8);
        break;
      }
      case 'boss': this.chain(e.ship, 8, 1.6, 2.2); break;
      case 'lightning': this.lightning.strike(e.x, e.z); break;
      case 'torpedoGround': fx.torpedoBlast(e.x, e.z, 0.6); break;
      case 'bombHit': fx.explosion(e.x, e.y, e.z, 1.9); this.onShake(e.x, e.z, 1.2); break;
      case 'flak': if (D(e.x, e.z) < 6000) fx.flak(e.x, e.y, e.z); break;
      case 'planeDown': fx.explosion(e.x, e.y, e.z, 0.7); fx.sparks(e.x, e.y, e.z, 10, 0.8, Math.sin(e.heading) * e.speed * 0.6, 0, -Math.cos(e.heading) * e.speed * 0.6); break;
      case 'collision': this.onShake(e.ship.x, e.ship.z, e.hard ? 1.3 : 0.6); break;
      case 'respawn': this.viewOf(e.ship); break;
      case 'sunk': {
        const v = this.views.get(e.ship); if (!v) break;
        const s = e.ship, p = { ...v.pose };
        for (let i = 0; i < 6; i++) { const a = (Math.random() - 0.5) * 1.5 * s.radius; fx.explosion(p.x + Math.sin(p.h) * a, p.y + 6 + Math.random() * 10, p.z - Math.cos(p.h) * a, 1.6 + Math.random() * 1.7 * (s.radius / 110)); }
        fx.debris(p.x, p.y + 12, p.z, 34, 1.3 * Math.max(1, s.radius / 110)); fx.ring(p.x, p.z, 1.6 * (s.radius / 110)); this.chain(s, s.spec.boss ? 26 : 5, s.spec.boss ? 6.5 : 2.4, s.spec.boss ? 3.2 : 1.7);
        this.onShake(p.x, p.z, 2.4);
        if (v.shown) this.wrecks.push({ model: v.model, pose: p, t: 0, side: Math.random() > 0.5 ? 1 : -1, beam: s.spec.hull.beam, L2: s.radius, seed: Math.random() }); else v.dispose();
        this.views.delete(s); break;
      }
    }
  }

  /** Folgeexplosionen entlang des Rumpfs. */
  private chain(s: Ship, n: number, span: number, size: number) {
    const p = { ...(this.views.get(s)?.pose ?? { x: s.x, y: s.y, z: s.z, h: s.heading }) };
    for (let i = 0; i < n; i++) this.wait(0.15 + (i / n) * span + Math.random() * 0.2, () => { const a = (Math.random() - 0.5) * 1.6 * s.radius, x = p.x + Math.sin(p.h) * a, z = p.z - Math.cos(p.h) * a; this.fx.explosion(x, p.y + 10 + Math.random() * 14, z, size * (0.6 + Math.random() * 0.6)); if (i % 3 === 0) this.fx.debris(x, p.y + 14, z, 10, size * 0.6); this.onShake(x, z, size * 0.4); });
  }

  update(dt: number, alpha: number) {
    if (this.later.length) { const due = this.later.filter((q) => (q.t -= dt) <= 0); if (due.length) { this.later = this.later.filter((q) => q.t > 0); due.forEach((q) => q.f()); } }
    this.lightning.update(dt);
    const w = this.world, cam = this.r.camera, team = w.player?.team ?? 0, time = w.time - (1 - alpha) * BALANCE.tick;
    for (const s of w.ships) if (s.alive) this.viewOf(s).update(dt, alpha, cam, this.seen(s), this.fx, this.r.q.lod, w.weather.sea);
    // Der angeschlagene Endgegner brennt sichtbar weiter
    for (const s of w.ships) if (s.alive && s.phase && Math.random() < dt * 14 * s.phase && this.seen(s)) { const p = this.views.get(s)!.pose, a = [-70, 95, -18, 40][Math.floor(Math.random() * 2 * s.phase)]; this.fx.fire(p.x + Math.sin(p.h) * a, p.y + 26, p.z - Math.cos(p.h) * a, 1.9); }
    this.mines.update(w, time, team);
    for (const [s, v] of this.views) if (!s.alive) { v.dispose(); this.views.delete(s); }
    for (const k of this.wrecks) this.sink(k, dt);
    this.wrecks = this.wrecks.filter((k) => { if (k.t < 52) return true; k.model.dispose(); return false; });
    for (const k of w.smokes) if (!this.smokes.has(k.id)) { this.smokes.add(k.id); this.fx.smokeScreen(k.x, k.z, k.r, BALANCE.smoke.life); }
    this.wakes.update(time, w.ships, (s) => { const v = this.views.get(s), p = v?.pose; return p ? { x: p.x, z: p.z, h: p.h, v: s.speed, shown: v!.shown && s.alive } : { x: s.x, z: s.z, h: s.heading, v: 0, shown: false }; });
    this.planes.update(w.squadrons, this.prevSquads, alpha, time, (q) => q.owner.team === team || w.ships.some((s) => s.team === team && s.alive && Math.hypot(s.x - q.x, s.z - q.z) < 7500) || w.squadrons.some((o) => o.owner.team === team && Math.hypot(o.x - q.x, o.z - q.z) < 4000), w.bombs);
    this.fx.update(dt, time, alpha, w.shells, w.torpedoes, team, w.weather.rain, BALANCE.tick);
  }
  /** Interpolierte Lage aller Schiffe vor der Kameraberechnung. */
  interpolate(alpha: number) { for (const v of this.views.values()) v.interpolate(alpha); }

  private sink(k: Wreck, dt: number) {
    k.t += dt; const t = k.t, p = k.pose, r = k.model.root;
    const roll = Math.min(1, t / 26) ** 1.4 * (0.5 + k.seed * 0.75) * k.side, pitch = Math.min(1, t / 34) ** 2 * (0.12 + k.seed * 0.28);
    r.position.set(p.x, p.y - Math.pow(t / 10, 2.25) * 1.9, p.z); r.rotation.set(p.pitch + pitch, -p.h, -(p.roll + roll), 'YXZ');
    k.model.uniforms.uBurn.value.setScalar(Math.min(1, 0.8 + t * 0.05)); k.model.setLod(Math.hypot(this.r.camera.position.x - p.x, this.r.camera.position.z - p.z) / this.r.camera.zoom < 900 ? 0 : 1);
    const at = () => { const a = (Math.random() - 0.5) * 1.5 * k.L2; return [p.x + Math.sin(p.h) * a, p.z - Math.cos(p.h) * a]; };
    if (t < 24 && Math.random() < dt * 22) { const [x, z] = at(); this.fx.fire(x, Math.max(2, r.position.y + 9), z, 1.4); }
    if (t < 15 && Math.random() < dt * 0.8) { const [x, z] = at(); this.fx.explosion(x, Math.max(4, r.position.y + 9), z, 1.4 + Math.random()); this.onShake(x, z, 0.8); }
    if (t > 5 && t < 48 && Math.random() < dt * 5) { const [x, z] = at(); this.fx.oil(x, z, k.beam * 0.6); }
  }
  dispose() {
    for (const v of this.views.values()) v.dispose(); for (const k of this.wrecks) k.model.dispose();
    this.later = []; this.mines.dispose(); this.lightning.dispose(); this.islands.dispose(); this.wakes.dispose(); this.planes.dispose(); this.fx.dispose(); this.r.setTerrain(null);
  }
}
