import * as THREE from 'three';
import { halfBreadth } from '../core/hull';
import type { Ship } from '../sim/entities';
import { SKY_GLSL, SKY_UNIFORMS, WAVE_GLSL, WAVE_UNIFORMS } from './shared';

const HULL = 10, TAIL = 34, SEG = HULL + TAIL, ACROSS = 7, LIFE = 26;
interface Track { x: number; z: number; h: number; v: number; t: number }

/** Schaumteppich um den Rumpf und Kielwasser dahinter: ein Mesh für alle Schiffe. */
export class Wakes {
  private mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private pos: THREE.BufferAttribute; private dat: THREE.BufferAttribute;
  private tracks = new Map<Ship, { life: number; pts: Track[]; next: number }>();
  constructor(private scene: THREE.Scene, private max: number) {
    const V = max * (SEG + 1) * ACROSS, g = new THREE.BufferGeometry(), idx: number[] = [];
    this.pos = new THREE.BufferAttribute(new Float32Array(V * 3), 3).setUsage(THREE.DynamicDrawUsage); this.dat = new THREE.BufferAttribute(new Float32Array(V * 4), 4).setUsage(THREE.DynamicDrawUsage);
    for (let s = 0; s < max; s++) for (let i = 0; i < SEG; i++) for (let k = 0; k < ACROSS - 1; k++) { const a = (s * (SEG + 1) + i) * ACROSS + k, b = a + ACROSS; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    g.setAttribute('position', this.pos); g.setAttribute('aD', this.dat); g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { ...WAVE_UNIFORMS(), ...SKY_UNIFORMS() },
      // aD: quer (-1..1), Alter 0..1, Stärke, Laufmeter
      vertexShader: `attribute vec4 aD; varying vec4 vD; varying vec3 vW; ${WAVE_GLSL} void main(){ vD=aD; vec2 p=position.xz; float d=distance(vec3(p.x,0.0,p.y),uCam); vW=vec3(p.x,waveY(p,d)+0.25+d*0.0012,p.y); gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.0); }`,
      fragmentShader: `varying vec4 vD; varying vec3 vW; uniform vec3 uCam; uniform float uTime; ${SKY_GLSL}
        float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){ float a=abs(vD.x), age=vD.y; if(vD.z<0.01) discard; vec2 q=vW.xz;
          float t=n(q*0.16)*0.55+n(q*0.47+3.0)*0.32+n(q*1.3)*0.18;
          float arm=smoothstep(0.55,0.86,a)*(1.0-smoothstep(0.88,1.0,a)), core=1.0-smoothstep(0.10,0.52,a);
          float m=max(arm*(1.0-age*0.9), core*(1.0-smoothstep(0.35,1.0,age))*0.95); m=max(m,(1.0-smoothstep(0.7,1.0,a))*0.30*(1.0-age));
          float f=smoothstep(0.62-m*0.55,0.98-m*0.42,t+m*0.28)*m*(1.0-smoothstep(0.75,1.0,age))*vD.z;
          vec3 d=vW-uCam; float dist=length(d); vec3 c=uHorizon*0.82+uSunColor*0.38*clamp(uSunDir.y*3.0,0.2,1.0); c*=mix(1.0,0.6,uNight); c=mix(c,hazeColor(d/dist),fogAmount(dist));
          gl_FragColor=vec4(c,clamp(f*1.25,0.0,0.9));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; scene.add(this.mesh);
  }
  /** `pose` liefert die interpolierte Lage, `shown` die Sichtbarkeit. */
  update(time: number, ships: Ship[], pose: (s: Ship) => { x: number; z: number; h: number; v: number; shown: boolean }) {
    const P = this.pos.array as Float32Array, D = this.dat.array as Float32Array;
    let n = -1;
    for (const s of ships) {
      if (!s.alive) continue;
      const p = pose(s), hull = s.spec.hull, L2 = hull.length / 2;
      let tr = this.tracks.get(s);
      if (!tr || tr.life !== s.life) this.tracks.set(s, (tr = { life: s.life, pts: [], next: 0 }));
      const sx = p.x - Math.sin(p.h) * L2 * 0.95, sz = p.z + Math.cos(p.h) * L2 * 0.95;
      if (time >= tr.next || time < tr.next - 2) { tr.next = time + LIFE / TAIL; tr.pts.unshift({ x: sx, z: sz, h: p.h, v: Math.abs(p.v), t: time }); if (tr.pts.length > TAIL + 1) tr.pts.pop(); }
      if (!p.shown || n + 1 >= this.max) continue;
      n++;
      const vm = s.maxSpeed, put = (seg: number, x: number, z: number, h: number, w: number, age: number, str: number, run: number) => {
        const c = Math.cos(h), q = Math.sin(h);
        for (let k = 0; k < ACROSS; k++) { const u = (k / (ACROSS - 1)) * 2 - 1, i = (n * (SEG + 1) + seg) * ACROSS + k; P[i * 3] = x + c * u * w; P[i * 3 + 1] = 0; P[i * 3 + 2] = z + q * u * w; D[i * 4] = u; D[i * 4 + 1] = age; D[i * 4 + 2] = str; D[i * 4 + 3] = run; }
      };
      const sp = Math.min(1, Math.abs(p.v) / vm);
      for (let i = 0; i <= HULL; i++) {
        const u = 1.02 - (i / HULL) * 1.97, al = u * L2 - hull.rake * 0.75 * Math.max(0, u - 0.6) * 2.4;
        put(i, p.x + Math.sin(p.h) * al, p.z - Math.cos(p.h) * al, p.h, halfBreadth(hull, Math.min(u, 1)) * 0.93 + 1.2 + (i / HULL) * hull.beam * 0.42 * sp + (i ? 1.8 : 0), 0, 0.25 + sp * 0.75, al);
      }
      for (let i = 1; i <= TAIL; i++) {
        const q = tr.pts[Math.min(i, tr.pts.length - 1)] ?? { x: sx, z: sz, h: p.h, v: 0, t: time }, age = Math.min(1, (time - q.t) / LIFE);
        put(HULL + i, q.x, q.z, q.h, hull.beam * 0.95 + age * hull.beam * 2.6 + 2, i < tr.pts.length ? age : 1, Math.min(1, q.v / vm), i);
      }
    }
    // Nur belegte Spuren hochladen und zeichnen
    n++; const v = n * (SEG + 1) * ACROSS; this.mesh.geometry.setDrawRange(0, n * SEG * (ACROSS - 1) * 6); this.pos.clearUpdateRanges(); this.dat.clearUpdateRanges(); this.pos.addUpdateRange(0, v * 3); this.dat.addUpdateRange(0, v * 4);
    this.pos.needsUpdate = this.dat.needsUpdate = n > 0;
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
