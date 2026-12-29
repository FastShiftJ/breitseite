import * as THREE from 'three';
import { G } from './shared';

const SEG = 56, calm = matchMedia('(prefers-reduced-motion: reduce)');
const rr = (a: number, b: number) => a + (b - a) * Math.random();

/** Blitz als gezackter Leuchtpfad mit Verästelungen. Der Himmel hellt einmal weich auf, nie flackernd. */
export class Lightning {
  private mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>; private a: THREE.InstancedBufferAttribute; private b: THREE.InstancedBufferAttribute;
  private t = 9;
  constructor(private scene: THREE.Scene) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(SEG * 4), 4); this.b = new THREE.InstancedBufferAttribute(new Float32Array(SEG * 4), 4); g.setAttribute('aA', this.a); g.setAttribute('aB', this.b); g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uCam: G.uCam, uLod: G.uLod, uK: { value: 0 } },
      vertexShader: 'attribute vec4 aA,aB; uniform vec3 uCam; uniform float uLod; varying float vX; varying float vB; void main(){ vec3 p=mix(aA.xyz,aB.xyz,position.y), d=normalize(aB.xyz-aA.xyz); float w=max(aA.w*9.0, distance(p,uCam)*0.0042*uLod*aA.w); p+=normalize(cross(d,uCam-p))*position.x*w; vX=position.x; vB=aB.w; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }',
      fragmentShader: 'uniform float uK; varying float vX; varying float vB; void main(){ float x=1.0-abs(vX); gl_FragColor=vec4(mix(vec3(0.35,0.5,1.0),vec3(1.0),pow(x,5.0))*2.6,(pow(x,2.2)*0.55+pow(x,9.0))*vB*uK);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 8; this.mesh.visible = false; scene.add(this.mesh);
  }
  strike(x: number, z: number) {
    let n = 0; const seg = (p: THREE.Vector3, q: THREE.Vector3, w: number, b: number) => { if (n < SEG) { this.a.setXYZW(n, p.x, p.y, p.z, w); this.b.setXYZW(n++, q.x, q.y, q.z, b); } };
    const walk = (p: THREE.Vector3, dir: THREE.Vector3, steps: number, w: number, b: number, split: number) => {
      for (let i = 0; i < steps; i++) {
        const q = p.clone().add(dir).add(new THREE.Vector3(rr(-1, 1), rr(-0.25, 0.25), rr(-1, 1)).multiplyScalar(dir.length() * 0.62)); if (split && i === steps - 1) q.set(x, 0, z); seg(p, q, w, b);
        if (split && i > 1 && i < steps - 2 && Math.random() < 0.3) walk(q.clone(), new THREE.Vector3(rr(-60, 60), -48, rr(-60, 60)), 4, w * 0.5, b * 0.45, 0);
        p = q;
      }
    };
    walk(new THREE.Vector3(x + rr(-260, 260), 1150, z + rr(-260, 260)), new THREE.Vector3(0, -72, 0), 16, 1, 1, 1);
    this.mesh.geometry.instanceCount = n; this.a.needsUpdate = this.b.needsUpdate = true; this.t = 0;
  }
  /** Helligkeit des Himmels 0..1. */
  get flash() { return calm.matches || this.t > 1 ? 0 : Math.min(1, this.t / 0.07) * Math.exp(-this.t * 4.6) * 0.8; }
  update(dt: number) { this.t += dt; const k = this.t < 0.9 ? Math.min(1, this.t / 0.04) * Math.exp(-this.t * 5) : 0; this.mesh.visible = k > 0.01; this.mesh.material.uniforms.uK.value = k; }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
