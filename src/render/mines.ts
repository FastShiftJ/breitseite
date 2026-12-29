import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { waveHeight } from '../core/waves';
import type { World } from '../sim/world';
import { patchFog } from './shared';

const MAX = 160;

/** Treibminen als ein einziger instanzierter Draw Call. Fremde Minen erscheinen erst, wenn sie entdeckt sind. */
export class Mines {
  private mesh: THREE.InstancedMesh; private m = new THREE.Matrix4();
  constructor(private scene: THREE.Scene) {
    const parts: THREE.BufferGeometry[] = [new THREE.SphereGeometry(1.7, 14, 10)], up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), d = new THREE.Vector3();
    for (let i = 0; i < 9; i++) {
      const a = (i % 4) * 1.571 + (i < 4 ? 0.4 : 1.1), e = i === 8 ? 1.571 : i < 4 ? 0.95 : 0.25; d.set(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e));
      parts.push(new THREE.CylinderGeometry(0.13, 0.2, 0.75, 6).applyMatrix4(new THREE.Matrix4().compose(d.clone().multiplyScalar(1.95), q.setFromUnitVectors(up, d).clone(), new THREE.Vector3(1, 1, 1))));
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0x23272a, roughness: 0.55, metalness: 0.35 }); mat.onBeforeCompile = patchFog; mat.customProgramCacheKey = () => 'mine';
    this.mesh = new THREE.InstancedMesh(mergeGeometries(parts), mat, MAX); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.visible = false; parts.forEach((p) => p.dispose()); scene.add(this.mesh);
  }
  update(w: World, time: number, team: number) {
    let n = 0;
    for (const k of w.mines) {
      if (n >= MAX || (k.owner.team !== team && !k.spotted && !(k.age < 0 && k.owner.visible[team]))) continue;
      if (k.age < 0) { const u = 1 + k.age / k.fly, s = 1.5; this.m.makeRotationX(time * 5 + k.id).scale(new THREE.Vector3(s, s, s)).setPosition(k.fx + (k.x - k.fx) * u, 8 * (1 - u) + 4 * u * (1 - u) * Math.min(420, 60 + k.fly * 38), k.fz + (k.z - k.fz) * u); this.mesh.setMatrixAt(n++, this.m); continue; }
      const y = waveHeight(w.waves, k.x, k.z, time, w.seaScale) + 0.35 - Math.max(0, 1 - k.age) * 1.5, t = time * 0.7 + k.id;
      this.m.makeRotationY(k.id * 1.7).multiply(new THREE.Matrix4().makeRotationX(Math.sin(t) * 0.18)).setPosition(k.x, y, k.z); this.mesh.setMatrixAt(n++, this.m);
    }
    this.mesh.count = n; this.mesh.visible = n > 0; if (n) this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); }
}
