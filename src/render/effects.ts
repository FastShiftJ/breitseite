import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import type { Shell, Torpedo } from '../sim/entities';
import { shellVelocity } from '../sim/ballistics';
import { Particles, SHAPE, TEX } from './particles';
import { G, SKY_GLSL, SKY_UNIFORMS, WAVE_GLSL, WAVE_UNIFORMS } from './shared';

const R = Math.random, rr = (a: number, b: number) => a + (b - a) * R();

/** Leuchtspuren, Torpedobahnen, Regen und alle Partikeleffekte. */
export class Effects {
  readonly particles: Particles;
  private tracer: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private tA: THREE.InstancedBufferAttribute; private tB: THREE.InstancedBufferAttribute;
  private torp: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private torpA: THREE.InstancedBufferAttribute;
  private rain: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private lights: { l: THREE.PointLight; t: number; i: number }[] = [];

  constructor(private scene: THREE.Scene, max: number, private density: number) {
    this.particles = new Particles(scene, max);
    // --- Leuchtspuren
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.tA = new THREE.InstancedBufferAttribute(new Float32Array(600 * 4), 4).setUsage(THREE.DynamicDrawUsage); this.tB = new THREE.InstancedBufferAttribute(new Float32Array(600 * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aA', this.tA); g.setAttribute('aB', this.tB);
    this.tracer = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uCam: G.uCam, uLod: G.uLod },
      vertexShader: 'attribute vec4 aA,aB; uniform vec3 uCam; uniform float uLod; varying vec2 vQ; varying float vK; void main(){ vec3 d=normalize(aB.xyz), p=aA.xyz; float dist=distance(p,uCam); float w=max(aA.w, dist*0.0011*uLod); p-=d*position.y*aB.w; vec3 s=normalize(cross(d,uCam-p)); p+=s*position.x*w; vQ=position.xy; vK=clamp(aA.w/w*1.3,0.4,1.0); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }',
      fragmentShader: 'varying vec2 vQ; varying float vK; void main(){ float x=1.0-abs(vQ.x), h=1.0-vQ.y; float core=pow(x,3.0)*pow(h,1.6); vec3 c=mix(vec3(1.0,0.36,0.08),vec3(1.0,0.86,0.6),pow(x,4.0)*h); gl_FragColor=vec4(c*2.4,core*vK);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
    }));
    this.tracer.frustumCulled = false; this.tracer.renderOrder = 7; scene.add(this.tracer);
    // --- Torpedolaufbahnen: lange Blasenspur, folgt den Wellen
    const q = new THREE.InstancedBufferGeometry(), pos: number[] = [], idx: number[] = [], N = 14;
    for (let i = 0; i <= N; i++) pos.push(-1, i / N, 0, 1, i / N, 0);
    for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    q.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); q.setIndex(idx);
    this.torpA = new THREE.InstancedBufferAttribute(new Float32Array(160 * 4), 4).setUsage(THREE.DynamicDrawUsage); q.setAttribute('aA', this.torpA);
    this.torp = new THREE.Mesh(q, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { ...WAVE_UNIFORMS(), ...SKY_UNIFORMS() },
      vertexShader: `attribute vec4 aA; varying vec2 vQ; varying vec3 vW; varying float vL; ${WAVE_GLSL}
        void main(){ float l=min(abs(aA.w),240.0); vec2 f=vec2(sin(aA.z),-cos(aA.z)), s=vec2(-f.y,f.x); float k=position.y; vec2 p=aA.xy-f*k*l+s*position.x*(1.1+k*4.2);
        float d=distance(vec3(p.x,0.0,p.y),uCam); vW=vec3(p.x, waveY(p,d)+0.3+d*0.0011, p.y); vQ=vec2(position.x,k); vL=k*l+aA.w; gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.0); }`,
      fragmentShader: `varying vec2 vQ; varying vec3 vW; varying float vL; uniform vec3 uCam; ${SKY_GLSL}
        float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
        void main(){ vec3 d=vW-uCam; float dist=length(d); float e=1.0-abs(vQ.x); float b=mix(0.7,h(floor(vec2(vQ.x*5.0,vL*0.6))),0.55*(1.0-smoothstep(200.0,900.0,dist)));
        float a=smoothstep(0.0,0.5,e)*(1.0-vQ.y)*b*0.85; vec3 c=(uHorizon*0.9+uSunColor*0.35)*mix(1.0,0.75,uNight)+vec3(0.02,0.08,0.08); c=mix(c,hazeColor(d/dist),fogAmount(dist));
        gl_FragColor=vec4(c,a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
    }));
    this.torp.frustumCulled = false; this.torp.renderOrder = 3; scene.add(this.torp);
    // --- Regen
    const rp: number[] = []; for (let i = 0; i < 1800; i++) { const x = R(), y = R(), z = R(); rp.push(x, y, z, 0, x, y, z, 1); }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(3600 * 3), 3)); rg.setAttribute('aR', new THREE.Float32BufferAttribute(rp, 4));
    this.rain = new THREE.LineSegments(rg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTime: G.uTime, uCam: G.uCam, uHorizon: G.uHorizon, uAmount: { value: 0 }, uWind: G.uWind },
      vertexShader: 'attribute vec4 aR; uniform float uTime; uniform vec3 uCam; uniform vec2 uWind; varying float vA; void main(){ vec3 v=vec3(uWind.x*0.9,-46.0,uWind.y*0.9); vec3 B=vec3(70.0,46.0,70.0); vec3 p=aR.xyz*B+v*uTime; p=mod(p-uCam+B*0.5,B)-B*0.5+uCam; p+=v*aR.w*0.028; vA=(1.0-aR.w)*0.8+0.2; vA*=smoothstep(36.0,8.0,distance(p,uCam)); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }',
      fragmentShader: 'uniform vec3 uHorizon; uniform float uAmount; varying float vA; void main(){ gl_FragColor=vec4(uHorizon*0.95+0.08,vA*uAmount*0.42);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
    }));
    this.rain.frustumCulled = false; this.rain.renderOrder = 9; scene.add(this.rain);
    for (let i = 0; i < 3; i++) { const l = new THREE.PointLight(0xffa050, 0, 900, 1.6); scene.add(l); this.lights.push({ l, t: 0, i: 0 }); }
  }

  private n(k: number) { return Math.max(1, Math.round(k * this.density)); }
  flash(p: Vec3, power: number) {
    const f = this.lights.reduce((a, b) => (a.t < b.t ? a : b));
    f.l.position.set(p.x, p.y + 6, p.z); f.t = 0.22; f.i = power;
  }

  muzzle(pos: Vec3[], dx: number, dy: number, dz: number, caliber: number, near: boolean) {
    const k = caliber / 381, s = Math.pow(k, 0.7), P = this.particles;
    for (const p of pos) {
      for (let i = 0; i < this.n(near ? 5 : 3); i++) {
        const v = rr(20, 150) * s;
        P.spawn({ x: p.x, y: p.y, z: p.z, vx: dx * v + rr(-9, 9) * s, vy: dy * v + rr(-4, 9) * s, vz: dz * v + rr(-9, 9) * s, life: rr(0.12, 0.34), s0: 7 * s, s1: rr(18, 34) * s, r: 5, g: 2.1, b: 0.55, a: 1, glow: 1, tex: TEX.fire, drag: 5 });
      }
      for (let i = 0; i < this.n(near ? 7 : 4); i++) {
        const v = rr(15, 105) * s, w = rr(0.35, 0.62);
        P.spawn({ x: p.x, y: p.y, z: p.z, vx: dx * v + rr(-8, 8) * s, vy: dy * v + rr(-1, 8) * s, vz: dz * v + rr(-8, 8) * s, life: rr(3, 7) * (0.6 + 0.4 * s), delay: 0.05, s0: 8 * s, s1: rr(38, 72) * s, r: w, g: w * 0.9, b: w * 0.8, a: 0.5, drag: 1.9, wind: 0.8 });
      }
      if (near && caliber > 180) P.spawn({ x: p.x + dx * 26 * s, y: 0, z: p.z + dz * 26 * s, life: 1.5, s0: 14 * s, s1: 78 * s, r: 0.95, g: 1, b: 1, a: 0.42, tex: TEX.foam, shape: SHAPE.flat });
    }
    if (near) this.flash({ x: pos[0].x + dx * 15, y: pos[0].y, z: pos[0].z + dz * 15 }, 52000 * k);
  }

  splash(x: number, z: number, caliber: number, dist: number) {
    const s = Math.pow(caliber / 381, 0.62), P = this.particles, far = dist > 4200;
    const h = 72 * s;
    for (let i = 0; i < (far ? 1 : this.n(3)); i++) P.spawn({ x: x + rr(-3, 3) * s, y: 0, z: z + rr(-3, 3) * s, life: rr(2.5, 3.3) * (0.55 + 0.45 * s), s0: rr(24, 34) * s, s1: h * rr(0.72, 1.1), r: 1.05, g: 1.1, b: 1.13, a: 0.94, tex: TEX.plume, shape: SHAPE.plume, delay: i * 0.07 });
    if (caliber < 100) return;
    for (let i = 0; i < (far ? 1 : this.n(5)); i++) P.spawn({ x: x + rr(-6, 6) * s, y: 2, z: z + rr(-6, 6) * s, vx: rr(-9, 9) * s, vy: rr(8, 24) * s, vz: rr(-9, 9) * s, life: rr(1.6, 2.7), s0: 10 * s, s1: rr(30, 46) * s, r: 1, g: 1.05, b: 1.08, a: 0.4, gravity: 7, drag: 1, wind: 0.6 });
    P.spawn({ x, y: 0, z, life: rr(6, 9), s0: 16 * s, s1: 52 * s, r: 1, g: 1, b: 1, a: 0.75, tex: TEX.foam, shape: SHAPE.flat });
  }

  sparks(x: number, y: number, z: number, n: number, s: number, vx = 0, vy = 0, vz = 0) {
    for (let i = 0; i < this.n(n); i++) this.particles.spawn({ x, y, z, vx: vx + rr(-60, 60) * s, vy: vy + rr(10, 75) * s, vz: vz + rr(-60, 60) * s, life: rr(0.4, 1.3), s0: 0.5 * s, s1: 0.12, r: 6, g: 2.6, b: 0.7, a: 1, glow: 1, tex: TEX.fire, shape: SHAPE.spark, gravity: 55, drag: 0.8 });
  }
  /** Dunkle Trümmer, die im Bogen ins Wasser fallen. */
  debris(x: number, y: number, z: number, n: number, s: number) {
    for (let i = 0; i < this.n(n); i++) { const w = rr(0.03, 0.12); this.particles.spawn({ x: x + rr(-4, 4) * s, y, z: z + rr(-4, 4) * s, vx: rr(-34, 34) * s, vy: rr(22, 66) * s, vz: rr(-34, 34) * s, life: rr(1.8, 3.6), s0: rr(0.4, 1.1) * s, s1: 0.4 * s, r: w, g: w, b: w, a: 1, shape: SHAPE.spark, gravity: 22, drag: 0.35 }); }
  }
  /** Druckwelle, die als heller Ring über das Wasser läuft. */
  ring(x: number, z: number, s: number) { this.particles.spawn({ x, y: 0, z, life: 1.1, s0: 24 * s, s1: 250 * s, r: 1, g: 1.02, b: 1.05, a: 0.42, tex: TEX.foam, shape: SHAPE.flat }); }
  /** Dünner Rauchfaden aus einem heißen Rohr. */
  wisp(x: number, y: number, z: number, s: number) { const w = rr(0.5, 0.7); this.particles.spawn({ x, y, z, vx: rr(-0.6, 0.6), vy: rr(1.5, 3.5), vz: rr(-0.6, 0.6), life: rr(1.2, 2.4), s0: 1.2 * s, s1: rr(5, 10) * s, r: w, g: w, b: w, a: 0.26, drag: 0.6, wind: 1 }); }
  /** Bug schlägt in eine Welle: breite Gischtwand zu beiden Seiten. */
  slam(x: number, y: number, z: number, rx: number, rz: number, vx: number, vz: number, s: number) {
    for (let i = 0; i < this.n(20); i++) { const q = i % 2 ? 1 : -1, v = rr(6, 26) * s; this.particles.spawn({ x: x + rr(-5, 5) * s, y: Math.max(1, y), z: z + rr(-5, 5) * s, vx: vx + rx * q * v, vy: rr(9, 27) * s, vz: vz + rz * q * v, life: rr(1.3, 2.6), s0: 6 * s, s1: rr(16, 32) * s, r: 1.05, g: 1.1, b: 1.13, a: 0.55, gravity: 11, drag: 0.7, wind: 0.6 }); }
  }
  /** Rakete des Trommelfeuers: steigt auf (up) oder schlägt steil ein. */
  rocket(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    const P = this.particles; P.spawn({ x, y, z, vx, vy, vz, life: 1.5, s0: 2.4, s1: 1.4, r: 6, g: 2.6, b: 0.8, a: 1, glow: 1, tex: TEX.fire, shape: SHAPE.spark, drag: 0.02 });
    for (let i = 0; i < this.n(5); i++) { const k = i / 5, w = rr(0.4, 0.6); P.spawn({ x: x + vx * k * 0.8, y: y + vy * k * 0.8, z: z + vz * k * 0.8, vx: rr(-2, 2), vy: rr(-1, 3), vz: rr(-2, 2), life: rr(2, 4), delay: k * 0.8, s0: 3, s1: rr(12, 20), r: w, g: w, b: w, a: 0.42, wind: 0.7 }); }
  }
  /** Feuerball mit nachziehendem schwarzem Rauch. */
  explosion(x: number, y: number, z: number, s: number, smoke = 1) {
    const P = this.particles;
    for (let i = 0; i < this.n(6 + s * 3); i++) P.spawn({ x: x + rr(-2, 2) * s, y: y + rr(-1, 2) * s, z: z + rr(-2, 2) * s, vx: rr(-15, 15) * s, vy: rr(2, 24) * s, vz: rr(-15, 15) * s, life: rr(0.3, 0.8) * (0.7 + s * 0.2), s0: 5 * s, s1: rr(14, 26) * s, r: 4.4, g: 1.55, b: 0.35, a: 1, glow: 1, tex: TEX.fire, drag: 3 });
    for (let i = 0; i < this.n((5 + s * 2) * smoke); i++) { const w = rr(0.06, 0.2); P.spawn({ x: x + rr(-3, 3) * s, y: y + rr(0, 3) * s, z: z + rr(-3, 3) * s, vx: rr(-7, 7) * s, vy: rr(5, 18) * s, vz: rr(-7, 7) * s, life: rr(2.5, 6), delay: 0.08, s0: 8 * s, s1: rr(26, 52) * s, r: w, g: w * 0.95, b: w * 0.9, a: 0.72, drag: 1.1, wind: 0.9 }); }
    this.sparks(x, y, z, 7 + s * 5, 0.6 + s * 0.3);
    if (s > 1) this.flash({ x, y, z }, 22000 * s);
  }
  torpedoBlast(x: number, z: number, s = 1) {
    this.splash(x, z, 620 * s, 0); this.splash(x + rr(-9, 9), z + rr(-9, 9), 460 * s, 0);
    this.explosion(x, 4, z, 2.2 * s, 0.7);
    this.particles.spawn({ x, y: 0, z, life: 2.6, s0: 20, s1: 170 * s, r: 1, g: 1, b: 1, a: 0.5, tex: TEX.foam, shape: SHAPE.flat });
  }
  ground(x: number, y: number, z: number, caliber: number) {
    const s = Math.pow(caliber / 381, 0.7);
    for (let i = 0; i < this.n(7); i++) { const w = rr(0.3, 0.5); this.particles.spawn({ x, y, z, vx: rr(-14, 14) * s, vy: rr(14, 46) * s, vz: rr(-14, 14) * s, life: rr(1.6, 4), s0: 8 * s, s1: rr(26, 46) * s, r: w, g: w * 0.82, b: w * 0.62, a: 0.75, gravity: 7, drag: 1.2, wind: 0.6 }); }
    this.sparks(x, y, z, 4, s);
  }
  flak(x: number, y: number, z: number) {
    this.particles.spawn({ x, y, z, life: 0.14, s0: 5, s1: 11, r: 5, g: 2.6, b: 0.9, a: 1, glow: 1, tex: TEX.fire });
    this.particles.spawn({ x, y, z, life: rr(2, 3.6), s0: 7, s1: 22, r: 0.1, g: 0.1, b: 0.11, a: 0.75, wind: 1 });
  }
  fire(x: number, y: number, z: number, s: number) {
    const P = this.particles;
    P.spawn({ x: x + rr(-2, 2) * s, y, z: z + rr(-2, 2) * s, vx: rr(-1, 1), vy: rr(5, 11) * s, vz: rr(-1, 1), life: rr(0.5, 1.1), s0: 6 * s, s1: 2.5 * s, r: 4, g: 1.35, b: 0.28, a: 0.95, glow: 1, tex: TEX.fire, wind: 0.5 });
    if (R() < 0.6 * this.density) { const w = rr(0.035, 0.1); P.spawn({ x: x + rr(-2, 2), y: y + 4 * s, z: z + rr(-2, 2), vx: rr(-1.5, 1.5), vy: rr(8, 15), vz: rr(-1.5, 1.5), life: rr(5, 9), s0: 7 * s, s1: rr(38, 64) * s, r: w, g: w, b: w, a: 0.6, drag: 0.25, wind: 1 }); }
  }
  funnel(x: number, y: number, z: number, s: number, load: number) {
    const w = rr(0.16, 0.28);
    this.particles.spawn({ x, y, z, vx: rr(-1, 1), vy: rr(5, 9), vz: rr(-1, 1), life: rr(4, 7), s0: 3.5 * s, s1: rr(18, 30) * s, r: w, g: w, b: w * 1.05, a: 0.1 + 0.16 * load, drag: 0.5, wind: 1 });
  }
  bowSpray(x: number, z: number, vx: number, vz: number, s: number) {
    this.particles.spawn({ x, y: 1, z, vx, vy: rr(3, 8) * s, vz, life: rr(0.8, 1.5), s0: 3.5 * s, s1: rr(9, 15) * s, r: 1.05, g: 1.1, b: 1.12, a: 0.5, gravity: 8, drag: 0.9, wind: 0.3 });
  }
  smokeScreen(x: number, z: number, r: number, life: number) {
    for (let i = 0; i < this.n(10); i++) {
      const a = R() * 6.28, d = Math.sqrt(R()) * r * 0.72, w = rr(0.72, 0.92);
      this.particles.spawn({ x: x + Math.cos(a) * d * 0.4, y: rr(8, 26), z: z + Math.sin(a) * d * 0.4, vx: Math.cos(a) * d * 0.2, vy: rr(0.3, 1.2), vz: Math.sin(a) * d * 0.2, life: life * rr(0.85, 1.1), s0: 45, s1: rr(150, 230), r: w, g: w, b: w * 1.02, a: 0.55, drag: 0.35, wind: 0.05, delay: R() * 1.2 });
    }
  }
  oil(x: number, z: number, r: number) {
    this.particles.spawn({ x: x + rr(-r, r), y: 0, z: z + rr(-r, r), life: rr(10, 18), s0: 14, s1: rr(40, 80), r: 0.9, g: 0.95, b: 1, a: 0.5, tex: TEX.foam, shape: SHAPE.flat });
  }

  /** Bewegliche Dinge pro Bild neu setzen. */
  update(dt: number, simTime: number, alpha: number, shells: Shell[], torps: Torpedo[], team: number, rain: number, tick: number) {
    this.particles.now = simTime; this.particles.flush();
    let n = 0; const v: Vec3 = { x: 0, y: 0, z: 0 };
    for (const s of shells) {
      if (n >= 600) break;
      const t = s.t - (1 - alpha) * tick; if (t < 0.02) continue;
      shellVelocity(s.v, s.wx, s.wz, s.t, v);
      const b = (1 - alpha) * tick;
      this.tA.setXYZW(n, s.p.x - v.x * b, s.p.y - v.y * b, s.p.z - v.z * b, 0.35 + s.caliber * 0.0042); this.tB.setXYZW(n, v.x, v.y, v.z, Math.min(18 + s.caliber * 0.3, t * 700)); n++;
    }
    this.tracer.geometry.instanceCount = n; this.tA.needsUpdate = this.tB.needsUpdate = true;
    n = 0;
    for (const t of torps) {
      if (n >= 160 || (t.owner.team !== team && !t.spotted)) continue;
      const b = t.speed * tick * alpha; this.torpA.setXYZW(n++, t.x + Math.sin(t.heading) * b, t.z - Math.cos(t.heading) * b, t.heading, t.dist);
    }
    this.torp.geometry.instanceCount = n; this.torpA.needsUpdate = true;
    this.rain.visible = rain > 0.04; this.rain.material.uniforms.uAmount.value = rain * (1 + rain);
    for (const f of this.lights) { f.t = Math.max(0, f.t - dt); f.l.intensity = f.i * Math.pow(f.t / 0.22, 2); }
  }
  dispose() {
    this.lights.forEach((f) => this.scene.remove(f.l));
    for (const m of [this.particles.mesh, this.tracer, this.torp, this.rain]) { this.scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
  }
}
