import * as THREE from 'three';
import { PAINTS, FLAGS } from '../config/registry';
import type { ShipConfig, StructurePart, TurretConfig } from '../config/types';
import { clamp, smooth } from '../core/math';
import { deckHeight, halfBreadth } from '../core/hull';
import { turretRadius } from '../sim/damage';
import { Builder, KIND, type PartStyle } from './builder';
import { G, NOISE_GLSL, patchFog } from './shared';

const STEEL: PartStyle = { kind: KIND.steel }, DARK: PartStyle = { color: 0x23282c, paint: false }, HOUSE: PartStyle = { kind: KIND.house };
const BLACK: PartStyle = { color: 0x121416, paint: false }, WHITE: PartStyle = { color: 0xd8d8d2, paint: false };

// ---------------------------------------------------------------- Rumpf

function hullGeometry(b: Builder, c: ShipConfig, detail: number) {
  const h = c.hull, L2 = h.length / 2, st = detail === 0 ? 56 : detail === 1 ? 28 : 14;
  const rows = detail === 2 ? [1, 0.45, 0, -0.5, -1] : [1, 0.82, 0.62, 0.4, 0.2, 0, -0.35, -0.75, -1];
  const point = (i: number, r: number, side: number): [number, number, number] => {
    const u = -1 + (2 * i) / st, deck = deckHeight(h, u), y = r >= 0 ? r * deck : -r * -h.draft;
    const flare = smooth(0.25, 1, u) * 0.42 + smooth(0.2, 1, -u) * 0.1;
    let w = halfBreadth(h, u);
    if (r >= 0) w *= 1 - flare * Math.pow(1 - r, 1.4);
    else w *= (1 - flare) * Math.pow(1 - Math.pow(-r, 2.6), 0.55) * (1 - 0.35 * -r * smooth(0.3, 1, Math.abs(u)));
    const rake = h.rake * smooth(0.55, 1, u) * (r >= 0 ? Math.pow(1 - r, 1.25) : 1.0 + -r * 0.35);
    const sternUp = r < 0 ? smooth(0.6, 1, -u) * -r * h.draft * 0.75 : 0;
    return [side * w, y + sternUp, -(u * L2 - rake)];
  };
  const pos: number[] = [], idx: number[] = [], R = rows.length;
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= st; i++) for (let k = 0; k < R; k++) pos.push(...point(i, rows[k], side));
    for (let i = 0; i < st; i++) for (let k = 0; k < R - 1; k++) {
      const a = base + i * R + k, q = a + 1, d = a + R, e = d + 1;
      if (side > 0) idx.push(a, q, d, d, q, e); else idx.push(a, d, q, d, e, q);
    }
  }
  // Spiegelheck
  const o = st * R + R;
  for (let k = 0; k < R - 1; k++) idx.push(k, k + 1, o + k, o + k, k + 1, o + k + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  b.add(g, null, { kind: KIND.hull });

  const dp: number[] = [], di: number[] = [];
  for (let i = 0; i <= st; i++) { const [x, y, z] = point(i, 1, 1); dp.push(-x, y - 0.05, z, 0, y + 0.25, z, x, y - 0.05, z); }
  for (let i = 0; i < st; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k; di.push(a, a + 1, a + 3, a + 3, a + 1, a + 4); }
  const d = new THREE.BufferGeometry();
  d.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3)); d.setIndex(di); d.computeVertexNormals();
  const wood = c.class === 'battleship' || c.class === 'cruiser';
  b.add(d, null, { kind: wood ? KIND.wood : KIND.steel, color: wood ? 0xa98c66 : 0x5c5550, paint: false });

  if (detail < 2) {
    // Scheuerleiste, Anker und Schanzkleid am Bug
    for (const s of [-1, 1]) {
      for (let i = Math.floor(st * 0.83); i < st - 1; i++) {
        const a = point(i, 1, s), e = point(i + 1, 1, s);
        b.rod([-a[2], a[1] + 0.5, a[0]], [-e[2], e[1] + 0.5, e[0]], h.length * 0.0022, STEEL, 4);
      }
      const an = point(Math.floor(st * 0.93), 0.72, s);
      b.block([-an[2], an[1] - 1, an[0] + s * 0.25], [h.length * 0.012, h.length * 0.012, 0.6], 0.3, DARK);
    }
    // Schrauben und Ruder (sichtbar beim Sinken)
    b.block([-L2 * 0.9, -h.draft * 0.95, 0], [h.length * 0.028, h.draft * 0.7, 0.8], 0, DARK);
    for (const s of [-1, 1]) b.cyl([-L2 * 0.84, -h.draft * 0.9, s * h.beam * 0.17], h.draft * 0.24, h.draft * 0.24, 0.5, 8, { color: 0xa07a3c, paint: false }, 1, Math.PI / 2);
  }
  if (h.flightDeck) {
    const f = h.flightDeck, y = h.freeboard + f.height, bow = f.length / 2;
    const sh = new THREE.Shape();
    const w = f.width / 2;
    sh.moveTo(-w * 0.72, bow); sh.lineTo(w * 0.72, bow); sh.lineTo(w, bow - 22); sh.lineTo(w, -bow + 14); sh.lineTo(w * 0.8, -bow); sh.lineTo(-w * 0.8, -bow); sh.lineTo(-w, -bow + 14); sh.lineTo(-w, bow - 22);
    const e = new THREE.ExtrudeGeometry(sh, { depth: 1.3, bevelEnabled: false });
    b.add(e, new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, y - 1.3, 0), { kind: KIND.flight, color: 0x50565b, paint: false });
    if (detail < 2) for (let i = -5; i <= 5; i++) for (const s of [-1, 1]) {
      const a = (i / 5.6) * L2, hb = halfBreadth(h, a / L2);
      b.rod([a, h.freeboard - 0.5, s * hb * 0.97], [a, y - 1.2, s * w * 0.94], 0.45, STEEL, 5);
    }
    if (detail === 0) for (const s of [-1, 1]) for (let i = 0; i < 3; i++) b.block([L2 * (0.45 - i * 0.42), y - 3.4, s * (w + 1.4)], [16, 1.1, 3], 0, DARK);
  }
}

// ---------------------------------------------------------------- Aufbauten

function structure(b: Builder, c: ShipConfig, p: StructurePart, detail: number) {
  const small = p.t === 'aa' || p.t === 'boat';
  if (detail === 2 && (small || p.t === 'crane' || p.t === 'sec')) return;
  if (detail === 1 && p.t === 'aa') return;
  const n = p.repeat?.[0] ?? 1, step = p.repeat?.[1] ?? 0;
  for (let i = 0; i < n; i++) for (const m of p.mirror ? [1, -1] : [1]) {
    const al = p.at[0] + i * step, deck = deckHeight(c.hull, al / (c.hull.length / 2));
    part(b, p, [al, deck + p.at[1], p.at[2] * m], m * Math.sign(p.at[2] || 1), detail);
  }
}

function part(b: Builder, p: StructurePart, at: number[], side: number, detail: number) {
  const [x, y, z] = at, s = p.size, tp = p.taper ?? 0, seg = detail === 0 ? 12 : detail === 1 ? 8 : 6;
  switch (p.t) {
    case 'block':
      b.block([x, y, z], [s[0], s[1], s[2]], tp, HOUSE);
      if (detail < 2) b.block([x, y + s[1] - 0.02, z], [s[0] * (1 - tp * 0.6) + 0.9, 0.35, s[2] * (1 - tp) + 0.9], 0, STEEL);
      break;
    case 'tower': {
      const levels = Math.max(2, s[2]), lh = s[1] / levels;
      for (let k = 0; k < levels; k++) {
        const r = s[0] * (1 - (tp * k) / levels);
        b.cyl([x, y + k * lh, z], r, r * 0.94, lh, detail === 0 ? 10 : 7, HOUSE, 1.15);
        if (detail < 2) {
          b.cyl([x, y + (k + 1) * lh - 0.3, z], r * 1.24, r * 1.24, 0.45, detail === 0 ? 10 : 7, STEEL, 1.12);
          if (detail === 0 && k > 0) for (const m of [-1, 1]) b.block([x + r * 0.4, y + k * lh + 0.3, z + m * r * 1.02], [r * 0.6, lh * 0.45, r * 0.5], 0.1, STEEL);
        }
      }
      if (detail < 2) b.block([x + s[0] * 0.7, y + s[1] * 0.52, z], [s[0] * 0.7, lh * 0.6, s[0] * 1.9], 0.05, { kind: KIND.house });
      break;
    }
    case 'funnel': {
      const tilt = 0.1, r = s[2] / 2, sl = s[0] / s[2];
      b.cyl([x, y, z], r, r * 0.92, s[1], seg + 6, STEEL, sl, tilt);
      b.cyl([x - s[1] * 0.86 * Math.sin(tilt), y + s[1] * 0.86 * Math.cos(tilt), z], r * 1.06, r * 1.0, s[1] * 0.17, seg + 6, BLACK, sl, tilt);
      if (detail === 0) {
        for (const f of [0.28, 0.6]) b.cyl([x - s[1] * f * Math.sin(tilt), y + s[1] * f, z], r * 1.05, r * 1.05, 0.35, seg + 6, STEEL, sl, tilt);
        for (const m of [-1, 1]) b.rod([x + s[0] * 0.42, y, z + m * r * 0.62], [x + s[0] * 0.32 - s[1] * 0.1, y + s[1] * 1.08, z + m * r * 0.62], 0.28, STEEL, 5);
        b.block([x, y, z], [s[0] * 1.15, 1.6, s[2] * 1.2], 0.15, STEEL);
      }
      break;
    }
    case 'mast': {
      const h = s[0], r = Math.max(0.16, h * 0.012);
      b.rod([x, y, z], [x - h * 0.03, y + h, z], r, STEEL, 5);
      if (detail < 2) {
        for (const m of [-1, 1]) b.rod([x - h * 0.2, y, z + m * h * 0.09], [x - h * 0.02, y + h * 0.66, z], r * 0.8, STEEL, 4);
        for (const [f, w] of [[0.66, 0.34], [0.84, 0.2]]) b.rod([x - h * 0.025, y + h * f, z - h * w * 0.5], [x - h * 0.025, y + h * f, z + h * w * 0.5], r * 0.55, STEEL, 4);
        b.block([x - h * 0.03, y + h * 0.9, z], [r * 2, h * 0.07, h * 0.13], 0, DARK); // Radarmatratze
        b.cyl([x, y + h * 0.5, z], r * 4, r * 5, h * 0.05, 7, STEEL); // Krähennest
      }
      break;
    }
    case 'director': {
      const r = s[0] / 2;
      b.cyl([x, y, z], r * 0.72, r * 0.66, r * 0.8, seg, STEEL);
      b.block([x, y + r * 0.7, z], [r * 1.7, r * 0.95, r * 1.5], 0.16, STEEL);
      if (detail < 2) b.rod([x + r * 0.2, y + r * 1.15, z - r * 1.75], [x + r * 0.2, y + r * 1.15, z + r * 1.75], r * 0.2, STEEL, 6);
      if (detail === 0) for (const m of [-1, 1]) b.block([x + r * 0.35, y + r * 0.95, z + m * r * 1.7], [r * 0.32, r * 0.4, r * 0.25], 0, BLACK);
      break;
    }
    case 'sec': {
      const r = s[0] / 2, a = side * 0.9;
      b.cyl([x, y, z], r * 0.95, r * 0.95, r * 0.35, seg, STEEL);
      b.cyl([x, y + r * 0.35, z], r * 0.92, r * 0.7, r * 1.0, 8, STEEL);
      if (detail === 0) for (const o of [-0.26, 0.26]) b.rod([x + o * r, y + r * 0.9, z], [x + o * r + r * 2.6 * Math.cos(a) * 0.35, y + r * 1.35, z + side * r * 2.7], r * 0.11, DARK, 5);
      break;
    }
    case 'aa': {
      const r = s[0] / 2;
      b.cyl([x, y, z], r * 1.25, r * 1.35, r * 0.75, 8, STEEL);
      b.block([x, y + r * 0.5, z], [r * 0.7, r * 0.7, r * 0.7], 0.2, DARK);
      for (const o of [-0.22, 0.22]) b.rod([x + o * r, y + r * 1.1, z], [x + o * r, y + r * 2.4, z + side * r * 1.7], r * 0.085, DARK, 4);
      break;
    }
    case 'boat': {
      const l = s[0], g = new THREE.SphereGeometry(0.5, 8, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
      b.add(g, new THREE.Matrix4().makeScale(l * 0.28, l * 0.3, l).setPosition(z, y + l * 0.2, -x), WHITE);
      b.block([x, y + l * 0.17, z], [l * 0.9, 0.25, l * 0.24], 0.1, { color: 0x6a5a44, paint: false });
      break;
    }
    case 'crane': {
      const h = s[0];
      b.cyl([x, y, z], h * 0.05, h * 0.04, h * 0.55, 6, STEEL);
      b.rod([x, y + h * 0.15, z], [x - h * 0.85, y + h * 0.75, z + side * h * 0.05], h * 0.028, STEEL, 4);
      b.rod([x, y + h * 0.55, z], [x - h * 0.85, y + h * 0.75, z + side * h * 0.05], h * 0.012, DARK, 3);
      break;
    }
    case 'cargo':
      b.block([x, y, z], [s[0], s[1] * 0.35, s[2]], 0, STEEL);
      b.block([x, y + s[1] * 0.35, z], [s[0] * 0.92, s[1] * 0.3, s[2] * 0.9], 0.1, { color: 0x6c6a52, paint: false });
      if (detail < 2) for (let k = 0; k < 6; k++) b.block([x - s[0] * 0.3 + (k % 3) * s[0] * 0.3, y + s[1] * 0.6, z + (k < 3 ? -1 : 1) * s[2] * 0.2], [s[0] * 0.24, s[1] * 0.5, s[2] * 0.28], 0.05, { color: [0x7a4a32, 0x4a5a3c, 0x8a7a54][k % 3], paint: false });
      break;
  }
}

/** Reling als Linien, nur im Nahbereich. */
function railing(c: ShipConfig): THREE.BufferGeometry | null {
  if (c.hull.flightDeck) return null;
  const h = c.hull, L2 = h.length / 2, p: number[] = [], n = Math.floor(h.length / 3.4);
  for (const s of [-1, 1]) for (let i = 1; i < n * 0.9; i++) {
    const a = -1 + (2 * i) / n, e = -1 + (2 * (i + 1)) / n;
    const A = [s * halfBreadth(h, a) * 0.985, deckHeight(h, a), -a * L2], B = [s * halfBreadth(h, e) * 0.985, deckHeight(h, e), -e * L2];
    p.push(A[0], A[1], A[2], A[0], A[1] + 1.15, A[2]);
    for (const y of [0.6, 1.15]) p.push(A[0], A[1] + y, A[2], B[0], B[1] + y, B[2]);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  return g;
}

// ---------------------------------------------------------------- Türme

export interface TurretGeometry { house: THREE.BufferGeometry; barrels: THREE.BufferGeometry; pivot: [number, number]; length: number }

function turretGeometry(caliber: number, tc: TurretConfig, detail: number): TurretGeometry {
  const r = turretRadius(caliber, tc.barrels), k = caliber / 381, h = r * 0.62, w = r * (1.35 + tc.barrels * 0.12), len = r * 2.25;
  const b = new Builder();
  // Turmhaus: schräge Front, abgekantete Flanken, nach hinten ausladend
  const sh = new THREE.Shape();
  sh.moveTo(-w * 0.36, len * 0.44); sh.lineTo(w * 0.36, len * 0.44); sh.lineTo(w * 0.5, len * 0.16); sh.lineTo(w * 0.5, -len * 0.38); sh.lineTo(w * 0.32, -len * 0.56); sh.lineTo(-w * 0.32, -len * 0.56); sh.lineTo(-w * 0.5, -len * 0.38); sh.lineTo(-w * 0.5, len * 0.16);
  const e = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, steps: 1 }), p = e.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getZ(i) > h * 0.5) { const f = p.getY(i) > 0 ? 0.62 : 0.93; p.setY(i, p.getY(i) * f); p.setX(i, p.getX(i) * 0.88); }
  e.computeVertexNormals();
  b.add(e, new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.3, 0), STEEL);
  if (detail < 2) {
    if (caliber > 180) b.rod([-len * 0.34, h * 0.78, -w * 0.62], [-len * 0.34, h * 0.78, w * 0.62], r * 0.1, STEEL, 6);
    if (detail === 0) {
      b.block([-len * 0.2, h + 0.3, 0], [r * 0.5, r * 0.12, r * 0.5], 0.2, STEEL);
      for (const s of [-1, 1]) b.block([len * 0.02, h + 0.3, s * w * 0.24], [r * 0.24, r * 0.14, r * 0.2], 0.2, DARK);
      if (caliber > 250) b.cyl([-len * 0.36, h + 0.3, w * 0.2], r * 0.24, r * 0.27, r * 0.2, 8, STEEL);
    }
  }
  const g = new Builder(), L = caliber * 0.045, gap = (w * 0.74) / Math.max(1, tc.barrels), r0 = 0.62 * k + 0.12, seg = detail === 0 ? 10 : 6;
  for (let i = 0; i < tc.barrels; i++) {
    const z = (i - (tc.barrels - 1) / 2) * gap;
    g.rod([0, 0, z], [L * 0.32, 0, z], r0 * 1.15, STEEL, seg);
    g.rod([L * 0.3, 0, z], [L * 0.7, 0, z], r0 * 0.86, STEEL, seg);
    g.rod([L * 0.68, 0, z], [L, 0, z], r0 * 0.68, STEEL, seg);
    if (detail < 2) {
      g.rod([L * 0.97, 0, z], [L * 1.005, 0, z], r0 * 0.84, STEEL, seg);
      g.rod([L * 1.003, 0, z], [L * 1.008, 0, z], r0 * 0.5, BLACK, seg);
      g.add(new THREE.SphereGeometry(r0 * 1.75, 8, 6), new THREE.Matrix4().makeTranslation(z, 0, -r0 * 0.6), { color: 0x34393c, paint: false });
    }
  }
  return { house: b.build(), barrels: g.build(), pivot: [len * 0.36, 0.3 + h * 0.5], length: L };
}

// ---------------------------------------------------------------- Material

export interface ShipUniforms { uBurn: { value: THREE.Vector4 }; uBase: { value: THREE.Color }; uSec: { value: THREE.Color }; uPattern: { value: number }; uShip: { value: THREE.Vector4 } }

export function createShipMaterial(c: ShipConfig | null, paintId: string): { material: THREE.MeshStandardMaterial; uniforms: ShipUniforms } {
  const p = PAINTS.find((x) => x.id === paintId) ?? PAINTS[0];
  const uniforms: ShipUniforms = {
    uBurn: { value: new THREE.Vector4(0, 0, 0, 0) }, uBase: { value: new THREE.Color(p.base) }, uSec: { value: new THREE.Color(p.secondary) }, uPattern: { value: p.pattern },
    uShip: { value: new THREE.Vector4(c ? c.hull.length / 2 : 100, c ? c.hull.freeboard : 8, c ? c.hull.beam / 2 : 10, c?.hull.flightDeck ? 1 : 0) },
  };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.18, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    patchFog(s);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aMeta; varying vec2 vMeta; varying vec3 vL; varying vec3 vNl;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vMeta = aMeta;
        vL = position; vNl = normal;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vMeta; varying vec3 vL; varying vec3 vNl; uniform vec4 uBurn, uShip; uniform vec3 uBase, uSec; uniform float uPattern;
        float gGlow; float gRough;
        ${NOISE_GLSL}
        // Linie im Raster, blendet mit der Entfernung aus statt zu flimmern
        float gridLine(float x, float w){ float f = fwidth(x), d = abs(fract(x - 0.5) - 0.5); return (1.0 - smoothstep(w, w + f * 1.5, d)) * (1.0 - smoothstep(0.12, 0.5, f)); }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          float kind = floor(vMeta.x + 0.5); vec3 n = abs(normalize(vNl)); float al = -vL.z; gGlow = 0.0; gRough = 0.0;
          float tang = n.x > n.z ? vL.z : vL.x;
          vec3 c = diffuseColor.rgb;
          if (vMeta.y > 0.5) {
            float k = 0.0; vec2 q = vec2(al, vL.y);
            if (uPattern > 0.5 && uPattern < 1.5) k = step(0.5, fract((al * 0.62 + vL.y * 1.7 + vL.x * 0.3) / 47.0 + floor(al / 38.0) * 0.37 + step(0.0, sin(al * 0.09 + vL.y * 0.22)) * 0.31));
            else if (uPattern > 1.5 && uPattern < 2.5) k = step(0.5, fract((al + sign(sin(al * 0.045)) * vL.y * 1.9) / 21.0));
            else if (uPattern > 2.5 && uPattern < 3.5) { float a = mod(al + vL.y * 1.1, 92.0); k = step(a, 13.0) + step(20.0, a) * step(a, 33.0); }
            else if (uPattern > 3.5) k = smoothstep(-0.05, 0.05, sin(al * 0.085 + sin(vL.y * 0.42 + al * 0.03) * 1.6) + 0.12);
            c = c * mix(uBase, uSec, clamp(k, 0.0, 1.0));
          }
          float grime = fbm(vec2(al * 0.11, vL.y * 0.35 + vL.x * 0.2));
          c *= 0.86 + grime * 0.26;
          if (kind == 1.0) {
            float y = vL.y;
            float plate = max(gridLine(al / 8.5 + floor(y / 2.4) * 0.5, 0.010), gridLine(y / 2.4, 0.022));
            c *= 1.0 - plate * 0.20;
            float rust = smoothstep(0.62, 0.86, vnoise(vec2(al * 0.75, y * 0.09))) * smoothstep(uShip.y * 1.25, 0.5, y);
            c = mix(c, vec3(0.27, 0.13, 0.065), rust * 0.42);
            for (int i = 0; i < 2; i++) {
              vec2 ph = vec2(fract(al / 3.6) - 0.5, (y - uShip.y * (0.42 + 0.30 * float(i))) / 3.6); float f = fwidth(al) / 3.6;
              float hole = (1.0 - smoothstep(0.085, 0.085 + f * 1.5, length(ph))) * step(abs(al), uShip.x * 0.8) * (1.0 - smoothstep(0.08, 0.3, f));
              c = mix(c, vec3(0.03), hole); gGlow += hole * step(0.55, hash21(vec2(floor(al / 3.6), float(i))));
            }
            c = mix(c, vec3(0.022), smoothstep(2.0, 1.75, y)); c = mix(c, vec3(0.24, 0.055, 0.04), smoothstep(0.35, 0.15, y));
            gRough = -smoothstep(3.2, 0.6, y) * 0.32; c *= mix(0.72, 1.0, smoothstep(0.3, 3.0, y));
          } else if (kind == 2.0) {
            float pl = vL.x / 0.34, id = hash21(vec2(floor(pl), floor(al / 7.0 + hash21(vec2(floor(pl), 3.0)) * 7.0)));
            c *= mix(1.0, 0.82 + id * 0.36, 1.0 - smoothstep(0.2, 0.8, fwidth(pl))); c *= 1.0 - gridLine(pl, 0.05) * 0.45; gRough = 0.25;
          } else if (kind == 3.0) {
            if (n.y < 0.5) {
              float row = vL.y / 2.75, col = tang / 2.1, fr = fwidth(row) + fwidth(col);
              vec2 w = vec2(abs(fract(col) - 0.5), abs(fract(row) - 0.52)); vec2 id = vec2(floor(col), floor(row) + floor(n.x + 0.5) * 31.0);
              float win = step(w.x, 0.20) * step(w.y, 0.15) * step(0.38, hash21(id)) * (1.0 - smoothstep(0.25, 0.9, fr));
              c = mix(c, vec3(0.045, 0.06, 0.07), win * 0.92); gGlow += win * step(0.58, hash21(id + 5.0)); gRough -= win * 0.4;
              c *= 1.0 - gridLine(row, 0.03) * 0.22; c *= 1.0 - gridLine(tang / 6.3, 0.012) * 0.16;
              float run = smoothstep(0.66, 0.9, vnoise(vec2(tang * 0.9, vL.y * 0.11))); c = mix(c, c * vec3(0.72, 0.6, 0.5), run * 0.55);
            } else c *= vec3(0.62, 0.62, 0.64);
          } else if (kind == 4.0) {
            if (vNl.y > 0.5) {
              c *= 0.9 + 0.2 * hash21(vec2(floor(al / 1.2), floor(vL.x / 9.0))) * (1.0 - smoothstep(0.3, 1.5, fwidth(al))); c *= 1.0 - gridLine(al / 9.0, 0.012) * 0.35;
              float dash = step(abs(vL.x), 0.35) * step(fract(al / 14.0), 0.62), side = step(abs(abs(vL.x) - uShip.z * 0.86), 0.28);
              float lift = 0.0; for (int i = 0; i < 3; i++) { vec2 e = abs(vec2(al - uShip.x * (0.5 - 0.48 * float(i)), vL.x)); lift = max(lift, step(max(e.x, e.y) , 7.3) * step(7.0, max(e.x, e.y))); }
              float thr = step(uShip.x * 0.83, -al) * step(-al, uShip.x * 0.90) * step(0.5, fract(vL.x / 3.0)) * step(abs(vL.x), uShip.z * 0.8);
              c = mix(c, vec3(0.74), max(max(dash, side), thr) * 0.8); c = mix(c, vec3(0.06), lift * 0.8);
              c *= 1.0 - 0.35 * smoothstep(0.55, 0.8, vnoise(vec2(al * 0.03, vL.x * 0.5)));
            }
          } else if (kind == 0.0) { c *= 1.0 - gridLine(vL.y / 2.6, 0.018) * 0.12; if (vNl.y > 0.7 && vMeta.y > 0.5) c *= 0.74; }
          // Schwarze Treffer- und Brandspuren je Zone
          float u = al / uShip.x, b = vL.y > uShip.y * 1.5 ? uBurn.w : u > 0.5 ? uBurn.x : u < -0.54 ? uBurn.z : uBurn.y;
          float soot = smoothstep(0.95 - b * 0.85, 1.25 - b * 0.7, fbm(vL.zy * 0.12 + vL.x * 0.05) + fbm(vL.zy * 0.5) * 0.4 + b * 0.12);
          c = mix(c, vec3(0.018, 0.016, 0.015), soot * min(1.0, b * 1.4) * 0.93); gRough += soot * 0.3;
          diffuseColor.rgb = c;
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + gRough, 0.12, 1.0);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.62, 0.28) * gGlow * clamp(uNight * 2.2 + 0.0, 0.0, 1.0) * 1.5;');
  };
  m.customProgramCacheKey = () => 'ship';
  return { material: m, uniforms };
}

// ---------------------------------------------------------------- Flagge

const flagCache = new Map<string, THREE.Texture>();
export function drawFlag(ctx: CanvasRenderingContext2D, id: string, W: number, H: number) {
  const f = FLAGS.find((x) => x.id === id) ?? FLAGS[0], [a, b, c = b] = f.colors;
  ctx.fillStyle = a; ctx.fillRect(0, 0, W, H);
  switch (f.design) {
    case 'disc': ctx.fillStyle = b; ctx.beginPath(); ctx.arc(W * 0.42, H / 2, H * 0.28, 0, 7); ctx.fill(); break;
    case 'stripesH': ctx.fillStyle = b; ctx.fillRect(0, H / 3, W, H / 3); ctx.fillStyle = c; ctx.fillRect(0, (2 * H) / 3, W, H / 3); break;
    case 'stripesV': ctx.fillStyle = b; ctx.fillRect(W / 3, 0, W / 3, H); ctx.fillStyle = c; ctx.fillRect((2 * W) / 3, 0, W / 3, H); break;
    case 'diagonal': ctx.fillStyle = b; ctx.beginPath(); ctx.moveTo(W * 0.15, H); ctx.lineTo(W * 0.45, H); ctx.lineTo(W * 0.95, 0); ctx.lineTo(W * 0.65, 0); ctx.fill(); break;
    case 'chevron': ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W * 0.62, H / 2); ctx.lineTo(0, H); ctx.fill(); ctx.fillStyle = b; ctx.beginPath(); ctx.moveTo(0, H * 0.16); ctx.lineTo(W * 0.42, H / 2); ctx.lineTo(0, H * 0.84); ctx.fill(); break;
    case 'wave': for (const [y, col] of [[0.42, b], [0.66, c]] as const) { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, H); for (let x = 0; x <= W; x += 4) ctx.lineTo(x, H * y + Math.sin((x / W) * 9) * H * 0.08); ctx.lineTo(W, H); ctx.fill(); } break;
  }
}
function flagTexture(id: string) {
  let t = flagCache.get(id);
  if (!t) {
    const c = document.createElement('canvas'); c.width = 192; c.height = 120; drawFlag(c.getContext('2d')!, id, 192, 120);
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; flagCache.set(id, t);
  }
  return t;
}
export function createFlag(id: string, size: number): THREE.Mesh {
  const g = new THREE.PlaneGeometry(size, size * 0.62, 14, 5).translate(size / 2, 0, 0);
  const m = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uTime: G.uTime, uMap: { value: flagTexture(id) }, uSunColor: G.uSunColor, uHorizon: G.uHorizon, uSize: { value: size } },
    vertexShader: 'uniform float uTime,uSize; varying vec2 vUv; varying float vS; void main(){ vUv=uv; vec3 p=position; float k=uv.x; float ph=k*7.0-uTime*7.5+uv.y*1.2; p.z+=sin(ph)*k*uSize*0.075; p.y-=k*k*uSize*0.06; vS=cos(ph)*k; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }',
    fragmentShader: 'uniform sampler2D uMap; uniform vec3 uSunColor,uHorizon; varying vec2 vUv; varying float vS; void main(){ vec3 c=texture2D(uMap,vUv).rgb*(uHorizon*0.7+uSunColor*0.55)*(0.86+vS*0.3); gl_FragColor=vec4(c,1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
  });
  return new THREE.Mesh(g, m);
}

// ---------------------------------------------------------------- Zusammenbau

interface Cached { body: THREE.BufferGeometry[]; rail: THREE.BufferGeometry | null; turrets: TurretGeometry[][]; }
const cache = new Map<string, Cached>();
function geometries(c: ShipConfig): Cached {
  let q = cache.get(c.id);
  if (q) return q;
  const body = [0, 1, 2].map((d) => {
    const b = new Builder();
    hullGeometry(b, c, d);
    for (const s of c.structures) structure(b, c, s, d);
    if (c.main) for (const t of c.main.turrets) {
      const r = turretRadius(c.main.caliber, t.barrels), y = deckHeight(c.hull, t.at[0] / (c.hull.length / 2));
      b.cyl([t.at[0], y - 1, t.at[2]], r * 0.9, r * 0.9, t.at[1] + 1.2, d === 0 ? 18 : 10, STEEL);
    }
    if (c.torpedoes && d < 2) for (const l of c.torpedoes.launchers) {
      const y = deckHeight(c.hull, l.at[0] / (c.hull.length / 2)) + l.at[1], w = 0.85;
      b.cyl([l.at[0], y, l.at[2]], l.tubes * 0.42, l.tubes * 0.42, 0.6, 10, STEEL);
      for (let k = 0; k < l.tubes; k++) b.rod([l.at[0] - 3.6, y + 1.1, l.at[2] + (k - (l.tubes - 1) / 2) * w], [l.at[0] + 4.2, y + 1.1, l.at[2] + (k - (l.tubes - 1) / 2) * w], 0.38, STEEL, 7);
    }
    return b.build();
  });
  q = { body, rail: railing(c), turrets: (c.main?.turrets ?? []).map((t) => [0, 1, 2].map((d) => turretGeometry(c.main!.caliber, t, d))) };
  cache.set(c.id, q);
  return q;
}

export interface TurretNode { yaw: THREE.Group; barrels: THREE.Group; rest: number; pivotZ: number }

/** Sichtbares Schiff: LOD-Rumpf, drehbare Türme, Flaggen. */
export class ShipModel {
  readonly root = new THREE.Group();
  readonly turrets: TurretNode[] = [];
  readonly uniforms: ShipUniforms;
  private materials: THREE.Material[] = [];
  private lods: THREE.Object3D[][] = [[], [], []];
  private flags: THREE.Mesh[] = [];
  private level = -1;

  constructor(readonly cfg: ShipConfig, paint: string, flag: string, shadows: boolean) {
    const g = geometries(cfg), { material, uniforms } = createShipMaterial(cfg, paint);
    this.uniforms = uniforms; this.materials.push(material);
    const mk = (geo: THREE.BufferGeometry, lod: number, parent: THREE.Object3D, mat: THREE.Material = material) => {
      const m = new THREE.Mesh(geo, mat); m.castShadow = shadows && lod < 2; m.receiveShadow = shadows && lod === 0; parent.add(m); this.lods[lod].push(m); return m;
    };
    g.body.forEach((b, i) => mk(b, i, this.root));
    if (g.rail) {
      const lm = new THREE.LineBasicMaterial({ color: 0x3f464b, transparent: true, opacity: 0.7 }); this.materials.push(lm);
      const l = new THREE.LineSegments(g.rail, lm); this.root.add(l); this.lods[0].push(l);
    }
    cfg.main?.turrets.forEach((t, i) => {
      const yaw = new THREE.Group(), barrels = new THREE.Group(), tg = g.turrets[i];
      yaw.position.set(t.at[2], deckHeight(cfg.hull, t.at[0] / (cfg.hull.length / 2)) + t.at[1], -t.at[0]);
      barrels.position.set(0, tg[0].pivot[1], -tg[0].pivot[0]);
      tg.forEach((q, d) => { mk(q.house, d, yaw); mk(q.barrels, d, barrels); });
      yaw.add(barrels); this.root.add(yaw);
      this.turrets.push({ yaw, barrels, rest: (-t.facing * Math.PI) / 180, pivotZ: barrels.position.z });
    });
    const fs = Math.max(4.5, cfg.hull.length * 0.03), mast = cfg.structures.find((s) => s.t === 'mast');
    const place = (al: number, up: number, si: number, size: number) => { const f = createFlag(flag, size); f.position.set(si, up, -al); f.rotation.y = -Math.PI / 2; this.root.add(f); this.flags.push(f); };
    place(-cfg.hull.length / 2 + 2, cfg.hull.freeboard + (cfg.hull.flightDeck?.height ?? 0) + fs * 0.75, 0, fs);
    if (mast) place(mast.at[0] - mast.size[0] * 0.04, deckHeight(cfg.hull, 0) + mast.at[1] + mast.size[0] * 0.76, mast.at[2], fs * 0.8);
    this.setLod(0);
  }
  setLod(l: number) {
    if (l === this.level) return;
    this.level = l;
    this.lods.forEach((a, i) => a.forEach((m) => { m.visible = i === l; }));
    this.flags.forEach((f) => { f.visible = l < 2; });
  }
  /** Turmstellung; offset in rad ab Ruhelage, positiv = Steuerbord. */
  setTurret(i: number, offset: number, elevation: number, recoil: number) {
    const t = this.turrets[i];
    t.yaw.rotation.y = t.rest - offset; t.barrels.rotation.x = clamp(elevation, -0.05, 0.6); t.barrels.position.z = t.pivotZ + recoil;
  }
  dispose() { this.materials.forEach((m) => m.dispose()); this.flags.forEach((f) => { f.geometry.dispose(); (f.material as THREE.Material).dispose(); }); this.root.removeFromParent(); }
}
