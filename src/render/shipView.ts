import type * as THREE from 'three';
import { lerp, lerpAngle, clamp } from '../core/math';
import { BALANCE } from '../config/balancing';
import { deckHeight } from '../core/hull';
import type { Ship } from '../sim/entities';
import type { Effects } from './effects';
import { ShipModel } from './shipModel';

export interface Pose { x: number; y: number; z: number; h: number; roll: number; pitch: number }
const grab = (s: Ship): Pose => ({ x: s.x, y: s.y, z: s.z, h: s.heading, roll: s.roll, pitch: s.pitch });

/** Bindet ein Simulationsschiff an sein Modell: Interpolation, Rückstoß, Brände, Schornsteinrauch. */
export class ShipView {
  readonly model: ShipModel;
  readonly life: number;
  private prev: Pose; readonly pose: Pose;
  private recoil: number[]; private prevOff: number[];
  private emit = 0; private smoke = 0; private spray = 0;
  private hidden = 0; private wisps: number[]; private wispT = 0; private lastPitch = 0; private falling = false; private slamAt = 0;
  shown = true;

  constructor(readonly ship: Ship, parent: THREE.Object3D, shadows: boolean) {
    this.model = new ShipModel(ship.spec, ship.cosmetics.paint, ship.cosmetics.flag, shadows);
    this.life = ship.life; this.prev = grab(ship); this.pose = grab(ship);
    this.wisps = ship.turrets.map(() => 0); this.recoil = ship.turrets.map(() => 0); this.prevOff = ship.turrets.map((t) => t.offset);
    parent.add(this.model.root);
  }
  capture() { Object.assign(this.prev, grab(this.ship)); this.ship.turrets.forEach((t, i) => { this.prevOff[i] = t.offset; }); }
  kick(i: number) { this.recoil[i] = 1; this.wisps[i] = 2.4; }

  interpolate(a: number) {
    const p = this.prev, s = this.ship, o = this.pose;
    o.x = lerp(p.x, s.x, a); o.y = lerp(p.y, s.y, a); o.z = lerp(p.z, s.z, a); o.h = lerpAngle(p.h, s.heading, a); o.roll = lerp(p.roll, s.roll, a); o.pitch = lerp(p.pitch, s.pitch, a);
  }

  update(dt: number, a: number, cam: THREE.PerspectiveCamera, visible: boolean, fx: Effects, lodBias: number, sea = 0) {
    const s = this.ship, o = this.pose, r = this.model.root, L2 = s.radius;
    this.hidden = visible ? 0 : this.hidden + dt;
    this.shown = r.visible = this.hidden < 0.8;
    r.position.set(o.x, o.y, o.z); r.rotation.set(o.pitch, -o.h, -o.roll, 'YXZ');
    if (!this.shown) return;
    const d = Math.hypot(cam.position.x - o.x, cam.position.y, cam.position.z - o.z), ld = d / cam.zoom / lodBias;
    this.model.setLod(ld < 650 ? 0 : ld < 2600 ? 1 : 2);
    s.turrets.forEach((t, i) => {
      this.recoil[i] = Math.max(0, this.recoil[i] - dt * 1.1);
      const k = this.recoil[i], c = s.spec.main!.caliber * 0.0042;
      this.model.setTurret(i, lerp(this.prevOff[i], t.offset, a), t.destroyed ? -0.05 : t.elevation, c * (k > 0.85 ? (1 - k) / 0.15 : k / 0.85));
    });
    const H = BALANCE.zones.hpShare, z = s.zoneHp, m = s.maxHp, b = this.model.uniforms.uBurn.value, g = clamp(1 - s.hp / m, 0, 1) * 0.45;
    b.set(Math.max(1 - z.bow / (H.bow * m), g), Math.max(1 - z.mid / (H.mid * m), g), Math.max(1 - z.stern / (H.stern * m), g), Math.max(1 - z.super / (H.super * m), g)).clampScalar(0, 1);

    const sh = Math.sin(o.h), ch = Math.cos(o.h), at = (al: number, si: number) => [o.x + sh * al + ch * si, o.z - ch * al + sh * si] as const;
    const near = d < 5000;
    this.emit += dt * (near ? 15 : 4) * s.fires.length;
    while (this.emit > 1) {
      this.emit--; const f = s.fires[Math.floor(Math.random() * s.fires.length)]; if (!f) break;
      const [x, zz] = at(clamp(f.along, -L2 * 0.8, L2 * 0.75), (Math.random() - 0.5) * s.spec.hull.beam * 0.4); fx.fire(x, o.y + deckHeight(s.spec.hull, f.along / L2) + 3, zz, clamp(L2 / 95, 0.6, 1.3));
    }
    // Rauchfäden aus den Rohren nach der Salve
    this.wispT += dt * 9; const puff = this.wispT > 1; if (puff) this.wispT = 0;
    if (d < 1100) s.turrets.forEach((t, i) => {
      if (this.wisps[i] <= 0) return; this.wisps[i] -= dt; if (!puff || t.destroyed) return;
      const c = s.spec.main!.turrets[i], an = (c.facing * Math.PI) / 180 + t.offset, len = s.spec.main!.caliber * 0.043, [x, zz] = at(c.at[0] + Math.cos(an) * len, c.at[2] + Math.sin(an) * len); fx.wisp(x, o.y + deckHeight(s.spec.hull, c.at[0] / L2) + c.at[1] + 2.2 + t.elevation * len, zz, clamp(s.spec.main!.caliber / 300, 0.4, 1.4));
    });
    // Schwere See: am tiefsten Punkt des Stampfens schlägt der Bug ein
    const dp = o.pitch - this.lastPitch; this.lastPitch = o.pitch; this.slamAt -= dt;
    if (dp < 0) this.falling = true;
    else if (this.falling && dp > 0) { this.falling = false; if (sea > 0.7 && o.pitch < -0.012 && d < 2600 && this.slamAt <= 0 && s.speed > 3) { this.slamAt = 2.5; const [x, zz] = at(L2 * 0.9, 0); fx.slam(x, o.y + 3, zz, ch, sh, sh * s.speed * 0.8, -ch * s.speed * 0.8, clamp((L2 / 100) * (0.6 + sea * 0.45), 0.6, 1.7)); } }
    if (d < 7000) {
      this.smoke += dt * (d < 1500 ? 5 : 2);
      while (this.smoke > 1) {
        this.smoke--; const fs = s.spec.structures.filter((q) => q.t === 'funnel'), f = fs[Math.floor(Math.random() * fs.length)]; if (!f) break;
        const [x, zz] = at(f.at[0] - f.size[1] * 0.1, f.at[2]); fx.funnel(x, o.y + s.spec.hull.freeboard + f.at[1] + f.size[1] * 1.04, zz, clamp(L2 / 100, 0.6, 1.2), clamp(s.speed / s.maxSpeed, 0, 1));
      }
    }
    if (d < 1600 && s.speed > s.maxSpeed * 0.45) {
      this.spray += dt * 13 * (s.speed / s.maxSpeed);
      while (this.spray > 1) { this.spray--; const q = Math.random() > 0.5 ? 1 : -1, [x, zz] = at(L2 * 0.9 - s.spec.hull.rake * 0.6, q * 2.5), v = 7 + Math.random() * 7; fx.bowSpray(x, zz, sh * s.speed * 0.7 + ch * q * v, -ch * s.speed * 0.7 + sh * q * v, clamp(L2 / 100, 0.55, 1.15)); }
    }
  }
  dispose() { this.model.dispose(); }
}
