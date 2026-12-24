import * as THREE from 'three';
import type { SquadronType } from '../config/types';
import type { Bomb, Squadron } from '../sim/entities';
import { lerpAngle } from '../core/math';
import { Builder } from './builder';
import { patchFog } from './shared';

function planeGeometry(type: SquadronType): THREE.BufferGeometry {
  const b = new Builder(), K = { recon: [11.5, 13.6, 0x6d8291], dive: [11, 13.8, 0x5c6a58], torpedo: [12.5, 16, 0x4d5a66], fighter: [9.6, 11, 0x8a9198] }[type], [l, w, col] = K;
  const c = { color: col }, d = { color: 0x1d2022 }, belly = { color: 0xaab4ba };
  b.rod([l * 0.42, 0, 0], [l * 0.05, 0, 0], l * 0.072, c, 9); b.rod([l * 0.06, 0, 0], [-l * 0.3, 0.12, 0], l * 0.06, c, 9); b.rod([-l * 0.28, 0.1, 0], [-l * 0.56, 0.3, 0], l * 0.036, c, 7);
  b.rod([l * 0.47, 0, 0], [l * 0.41, 0, 0], l * 0.045, d, 8);
  for (const s of [-1, 1]) {
    const sh = new THREE.Shape(); sh.moveTo(0, l * 0.2); sh.lineTo((s * w) / 2, l * 0.11); sh.lineTo((s * w) / 2, l * 0.0); sh.lineTo(0, -l * 0.06);
    const gull = type === 'dive' ? 0.1 : 0.07; const g = new THREE.ExtrudeGeometry(sh, { depth: 0.24, bevelEnabled: false });
    b.add(g, new THREE.Matrix4().makeRotationZ(s * gull).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(0, -0.45, 0), c);
    b.add(new THREE.CylinderGeometry(w * 0.045, w * 0.045, 0.06, 10), new THREE.Matrix4().makeTranslation(s * w * 0.37, -0.45 + w * 0.37 * gull + 0.27, -l * 0.06), { color: 0xf0ede4 });
    b.block([-l * 0.5, 0.35, s * w * 0.1], [l * 0.11, 0.14, w * 0.2], 0.1, c);
  }
  b.block([-l * 0.49, 0.35, 0], [l * 0.13, l * 0.15, 0.16], 0.45, c);
  b.block([l * 0.02, l * 0.055, 0], [l * 0.25, l * 0.075, l * 0.075], 0.4, { color: 0x26343c });
  if (type === 'torpedo') b.rod([l * 0.24, -1.05, 0], [-l * 0.22, -1.05, 0], 0.3, d, 7);
  if (type === 'dive') b.rod([l * 0.2, -1.0, 0], [0, -1.0, 0], 0.36, belly, 7);
  return b.build();
}
const FORM: [number, number][] = [[0, 0], [-20, -17], [20, -17], [-40, -34], [40, -34], [0, -36], [-22, -53], [22, -53]];

/** Staffeln in Keilformation und fallende Bomben, instanziert je Flugzeugtyp. */
export class Planes {
  private meshes = {} as Record<SquadronType, THREE.InstancedMesh>;
  private props: THREE.InstancedMesh; private bombs: THREE.InstancedMesh;
  private M = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private S = new THREE.Vector3(1, 1, 1); private p = new THREE.Vector3();
  private mats: THREE.Material[] = [];
  constructor(private scene: THREE.Scene) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide }); m.onBeforeCompile = patchFog; m.customProgramCacheKey = () => 'plane'; this.mats.push(m);
    const mk = (g: THREE.BufferGeometry, mat: THREE.Material, n: number) => { const i = new THREE.InstancedMesh(g, mat, n); i.frustumCulled = false; i.instanceMatrix.setUsage(THREE.DynamicDrawUsage); i.count = 0; scene.add(i); return i; };
    for (const t of ['recon', 'dive', 'torpedo', 'fighter'] as SquadronType[]) this.meshes[t] = mk(planeGeometry(t), m, 48);
    const pm = new THREE.MeshBasicMaterial({ color: 0x9aa2a6, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }); this.mats.push(pm);
    this.props = mk(new THREE.CircleGeometry(1.9, 16), pm, 160);
    const b = new Builder(); b.rod([1.3, 0, 0], [-1.1, 0, 0], 0.42, { color: 0x24282a }, 7); this.bombs = mk(b.build(), m, 48);
  }
  update(sq: Squadron[], prev: Map<number, { x: number; y: number; z: number; h: number }>, a: number, time: number, shown: (q: Squadron) => boolean, bombs: Bomb[]) {
    const n: Record<string, number> = { recon: 0, dive: 0, torpedo: 0, fighter: 0 }; let k = 0;
    for (const s of sq) {
      if (!shown(s)) continue;
      const o = prev.get(s.id) ?? { x: s.x, y: s.y, z: s.z, h: s.heading }, X = o.x + (s.x - o.x) * a, Y = o.y + (s.y - o.y) * a, Z = o.z + (s.z - o.z) * a, h = lerpAngle(o.h, s.heading, a), sh = Math.sin(h), ch = Math.cos(h), mesh = this.meshes[s.cfg.type];
      for (let i = 0; i < s.planes.length && n[s.cfg.type] < 48; i++) {
        const [f0, f1] = FORM[i % FORM.length], wob = Math.sin(time * 1.3 + i * 2.1 + s.id) * 1.3, run = s.state === 'attack' && s.cfg.type === 'torpedo' ? 1.9 : 1;
        this.p.set(X + ch * f0 * run + sh * f1, Y + wob + i * 0.8 - f0 * Math.sin(s.bank) * 0.5, Z + sh * f0 * run - ch * f1);
        this.q.setFromEuler(this.e.set(s.pitch, -h, -s.bank + wob * 0.02, 'YXZ')); mesh.setMatrixAt(n[s.cfg.type]++, this.M.compose(this.p, this.q, this.S));
        if (k < 160) { const l = 5.2; this.p.x += sh * l * Math.cos(s.pitch); this.p.z -= ch * l * Math.cos(s.pitch); this.p.y += l * Math.sin(s.pitch); this.props.setMatrixAt(k++, this.M.compose(this.p, this.q, this.S)); }
      }
    }
    for (const t in this.meshes) { const m = this.meshes[t as SquadronType]; m.count = n[t]; m.instanceMatrix.needsUpdate = true; }
    this.props.count = k; this.props.instanceMatrix.needsUpdate = true;
    k = 0;
    for (const b of bombs) { if (k >= 48) break; const t = Math.min(1, Math.max(0, 1 - b.t / 1.2)); this.p.set(b.sx + (b.x - b.sx) * t, b.y0 * (1 - t * t), b.sz + (b.z - b.sz) * t); this.q.setFromEuler(this.e.set(-0.5 - t * 0.7, -Math.atan2(b.x - b.sx, -(b.z - b.sz)), 0, 'YXZ')); this.bombs.setMatrixAt(k++, this.M.compose(this.p, this.q, this.S)); }
    this.bombs.count = k; this.bombs.instanceMatrix.needsUpdate = true;
  }
  dispose() { for (const m of [...Object.values(this.meshes), this.props, this.bombs]) { this.scene.remove(m); m.geometry.dispose(); m.dispose(); } this.mats.forEach((m) => m.dispose()); }
}
