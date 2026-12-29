import * as THREE from 'three';
import { clamp, damp, dirX, dirZ, smooth, wrap } from '../core/math';
import { deckHeight } from '../core/hull';
import type { Ship, Squadron } from '../sim/entities';
import type { Terrain } from '../sim/terrain';
import type { Pose } from './shipView';

export type CameraMode = 'chase' | 'bridge' | 'gun' | 'squad';
export interface AimState { yaw: number; range: number; /** Blick über den Horizont (rad). */ lift: number }

/** Verfolger-, Brücken-, Geschütz- und Staffelkamera. Bildmitte = Zielpunkt auf dem Wasser. */
export class CameraRig {
  mode: CameraMode = 'chase';
  zoom = 1; distance = 1;
  private offset = new THREE.Vector3(); private last = new THREE.Vector3(); private has = false;
  private trauma = 0; private t = 0;
  private pos = new THREE.Vector3(); private look = new THREE.Vector3(); private gunH = 0; private front = true;
  shakeScale = 1;

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  setMode(m: CameraMode) { if (m === this.mode) return; this.mode = m; this.blend = true; this.zoom = m === 'gun' ? 4 : 1; }
  private blend = false;

  shakeAt(x: number, z: number, power: number) {
    const d = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
    this.trauma = Math.min(1.4, this.trauma + power * Math.exp(-d / 420) * this.shakeScale);
  }

  update(dt: number, ship: Ship, p: Pose, aim: AimState, squad: Squadron | null, squadPos: { x: number; y: number; z: number } | null, terrain: Terrain, water: (x: number, z: number) => number = () => 0) {
    const L = ship.spec.hull.length, dx = dirX(aim.yaw), dz = dirZ(aim.yaw), h = ship.spec.hull;
    const target = this.look.set(p.x + dx * aim.range, 0, p.z + dz * aim.range);
    this.t += dt;
    if (this.mode === 'squad' && squad && squadPos) {
      this.pos.set(squadPos.x - dx * 78, squadPos.y + 24, squadPos.z - dz * 78);
      target.set(squadPos.x + dx * 1000, squadPos.y - 105 + aim.lift * 1200, squadPos.z + dz * 1000);
    } else if (this.mode === 'bridge') {
      const b = bridgeOf(ship), c = Math.cos(p.h), s = Math.sin(p.h), al = b.along, si = b.side;
      // Die Brücke rollt und stampft mit dem Schiff
      const y = p.y + b.up + Math.sin(p.pitch) * al - Math.sin(p.roll) * si;
      this.pos.set(p.x + s * al + c * si + dx * b.r + c * Math.sin(p.roll) * b.up * 0.6, y, p.z - c * al + s * si + dz * b.r + s * Math.sin(p.roll) * b.up * 0.6);
    } else if (this.mode === 'gun') {
      const m = ship.spec.main, rel = Math.abs(wrap(aim.yaw - p.h));
      if (rel > 1.75) this.front = false; else if (rel < 1.4) this.front = true;
      let al = bridgeOf(ship).along, up = bridgeOf(ship).up;
      if (m) { const c = m.turrets.filter((t) => (t.facing === 0) === this.front), t = (c.length ? c : m.turrets).reduce((a, b) => (b.at[1] >= a.at[1] ? b : a)); al = t.at[0]; up = deckHeight(h, al / (L / 2)) + t.at[1] + 7; }
      // Mit der Vergrößerung steigt das Sehrohr, damit Entfernungen lesbar bleiben
      this.gunH = damp(this.gunH, aim.range * 0.03 * smooth(1.6, 5, this.zoom), 5, dt);
      this.pos.set(p.x + dirX(p.h) * al - dx * 13, p.y + up + this.gunH, p.z + dirZ(p.h) * al - dz * 13);
    } else {
      const d = (L * 1.12 + 45) * this.distance;
      this.pos.set(p.x - dx * d, p.y * 0.5 + (L * 0.27 + 15) * (0.45 + this.distance * 0.55), p.z - dz * d);
    }
    this.pos.y = Math.max(this.pos.y, terrain.height(this.pos.x, this.pos.z) + 9, water(this.pos.x, this.pos.z) + 5, 6);
    if (this.blend && this.has) { this.offset.copy(this.last).sub(this.pos); this.blend = false; if (this.offset.length() > 6000) this.offset.set(0, 0, 0); }
    this.offset.multiplyScalar(Math.exp(-7 * dt)); this.pos.add(this.offset);
    this.last.copy(this.pos); this.has = true;

    const cam = this.camera; cam.position.copy(this.pos); cam.up.set(0, 1, 0); cam.lookAt(target);
    if (this.mode !== 'squad' && aim.lift > 0) cam.rotateX(aim.lift);
    if (this.mode === 'bridge') cam.rotateZ(-p.roll * Math.cos(aim.yaw - p.h) * 0.7 + p.pitch * Math.sin(aim.yaw - p.h) * 0.7);
    if (this.mode === 'squad' && squad) cam.rotateZ(-squad.bank * 0.22);
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const k = this.trauma * this.trauma * 0.022 / Math.sqrt(cam.zoom), q = this.t * 31;
    if (k > 1e-5) { cam.rotateX(k * (Math.sin(q) + Math.sin(q * 2.3))); cam.rotateY(k * (Math.sin(q * 1.31 + 2) + Math.sin(q * 1.9))); cam.rotateZ(k * 0.6 * Math.sin(q * 1.1 + 4)); }
    const z = damp(cam.zoom, this.zoom, 9, dt); cam.zoom = Math.abs(z - this.zoom) < 0.002 ? this.zoom : z; cam.near = this.mode === 'gun' ? clamp(cam.zoom, 2, 12) : 2; cam.updateProjectionMatrix();
  }
  reset() { this.has = false; this.offset.set(0, 0, 0); this.trauma = 0; }
}

/** Standort der Brücke aus den Aufbauten ableiten. */
export function bridgeOf(s: Ship) {
  const parts = s.spec.structures.filter((q) => q.t === 'tower' || q.t === 'block'), t = parts.reduce((a, b) => (b.at[1] + (b.t === 'tower' ? 4 : 0) + b.at[0] * 0.02 > a.at[1] + (a.t === 'tower' ? 4 : 0) + a.at[0] * 0.02 ? b : a));
  const deck = deckHeight(s.spec.hull, t.at[0] / s.radius);
  return { along: t.at[0], up: deck + t.at[1] + (t.t === 'tower' ? t.size[1] * 0.62 : t.size[1] + 2.5), side: t.at[2], r: (t.t === 'tower' ? t.size[0] : Math.max(t.size[0], t.size[2]) / 2) + 2.4 };
}
