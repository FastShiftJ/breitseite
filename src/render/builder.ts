import * as THREE from 'three';

/** Oberflächenart, vom Schiffs-Shader prozedural detailliert. */
export const KIND = { steel: 0, hull: 1, wood: 2, house: 3, flight: 4, glass: 5 } as const;
export interface PartStyle { color?: number; kind?: number; paint?: boolean }

const tmpC = new THREE.Color();

/** Sammelt Teilgeometrien in einem Puffer: ein Schiff = ein Draw Call. Achsen: x = Steuerbord, y = oben, -z = Bug. */
export class Builder {
  private pos: number[] = []; private nor: number[] = []; private col: number[] = []; private meta: number[] = [];
  add(g: THREE.BufferGeometry, m: THREE.Matrix4 | null, s: PartStyle = {}) {
    const q = g.index ? g.toNonIndexed() : g;
    if (!q.getAttribute('normal')) q.computeVertexNormals();
    if (m) q.applyMatrix4(m);
    const p = q.getAttribute('position'), n = q.getAttribute('normal');
    tmpC.set(s.color ?? 0xffffff);
    const kind = s.kind ?? 0, paint = s.paint === false ? 0 : 1;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(tmpC.r, tmpC.g, tmpC.b); this.meta.push(kind, paint);
    }
    q.dispose(); g.dispose();
  }
  /** Box mit Verjüngung; `at` ist die Mitte der Unterkante in [längs, hoch, quer]. */
  block(at: number[], size: number[], taper: number, s: PartStyle) {
    const [l, h, w] = size, g = new THREE.BoxGeometry(w, h, l), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * (1 - taper)); p.setZ(i, p.getZ(i) * (1 - taper * 0.6)); }
    g.computeVertexNormals();
    this.add(g, new THREE.Matrix4().makeTranslation(at[2], at[1] + h / 2, -at[0]), s);
  }
  cyl(at: number[], r0: number, r1: number, h: number, seg: number, s: PartStyle, scaleL = 1, tilt = 0) {
    const g = new THREE.CylinderGeometry(r1, r0, h, seg, 1);
    const m = new THREE.Matrix4().makeTranslation(at[2], at[1], -at[0]);
    m.multiply(new THREE.Matrix4().makeRotationX(tilt)).multiply(new THREE.Matrix4().makeScale(1, 1, scaleL)).multiply(new THREE.Matrix4().makeTranslation(0, h / 2, 0));
    this.add(g, m, s);
  }
  /** Stab zwischen zwei Punkten in [längs, hoch, quer]. */
  rod(a: number[], b: number[], r: number, s: PartStyle, seg = 5) {
    const A = new THREE.Vector3(a[2], a[1], -a[0]), B = new THREE.Vector3(b[2], b[1], -b[0]), d = B.clone().sub(A), l = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    this.add(new THREE.CylinderGeometry(r, r, l, seg, 1), new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)), s);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3)); g.setAttribute('aMeta', new THREE.Float32BufferAttribute(this.meta, 2));
    g.computeBoundingSphere();
    return g;
  }
}
