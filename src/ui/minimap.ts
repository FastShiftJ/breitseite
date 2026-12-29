import type { World } from '../sim/world';
import type { Ship } from '../sim/entities';
import type { Terrain } from '../sim/terrain';
import { TAU, clamp } from '../core/math';
import { glyphPath } from './dom';

export const ALLY = '#8fd6f2', FOE = '#ff5d55', ACCENT = '#ff7a1a';

/** Kartenbild aus dem Höhenfeld, einmal pro Gefecht. */
export function terrainImage(t: Terrain, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d')!, img = x.createImageData(size, size), S = t.map.size;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const px = ((i + 0.5) / size) * 2 * S - S, pz = ((j + 0.5) / size) * 2 * S - S, h = t.height(px, pz), k = (j * size + i) * 4;
    let r = 14, g = 38, b = 54; const sh = clamp((h + 34) / 34, 0, 1);
    if (h > 0) { const l = clamp((t.height(px - 40, pz - 40) - t.height(px + 40, pz + 40)) / 70, -0.35, 0.35) + clamp(h / 260, 0, 0.5); r = 116 + l * 110; g = 116 + l * 110; b = 98 + l * 100; } else { r += 30 * sh; g += 62 * sh; b += 60 * sh; }
    img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = h > 0 ? 255 : 150 + sh * 60;
  }
  x.putImageData(img, 0, 0); return c;
}

export function drawMap(x: CanvasRenderingContext2D, size: number, w: World, base: HTMLCanvasElement, me: Ship | null, yaw: number, full: boolean) {
  const S = w.map.size, P = (v: number) => ((v + S) / (2 * S)) * size, k = size / (2 * S), team = me?.team ?? 0, u = full ? 1.5 : 1;
  x.clearRect(0, 0, size, size); x.drawImage(base, 0, 0, size, size);
  x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 1; x.beginPath(); for (let i = 1; i < 8; i++) { x.moveTo((i * size) / 8, 0); x.lineTo((i * size) / 8, size); x.moveTo(0, (i * size) / 8); x.lineTo(size, (i * size) / 8); } x.stroke();
  if (full) { x.fillStyle = 'rgba(255,255,255,.45)'; x.font = '500 12px system-ui'; x.textAlign = 'left'; for (let i = 0; i < 8; i++) { x.fillText('ABCDEFGH'[i], 5, (i * size) / 8 + 15); x.fillText(String(i + 1), (i * size) / 8 + 18, 15); } }
  for (const p of w.mode.points) {
    const c = p.owner === -1 ? '#e8edf0' : p.owner === team ? ALLY : FOE; x.beginPath(); x.arc(P(p.x), P(p.z), p.radius * k, 0, TAU); x.globalAlpha = 0.18; x.fillStyle = c; x.fill(); x.globalAlpha = 1; x.strokeStyle = c; x.lineWidth = 1.5; x.stroke();
    if (Math.abs(p.progress) < 1 && p.progress) { x.strokeStyle = (p.progress > 0) === (team === 0) ? ALLY : FOE; x.lineWidth = 3; x.beginPath(); x.arc(P(p.x), P(p.z), p.radius * k, -TAU / 4, -TAU / 4 + TAU * Math.abs(p.progress)); x.stroke(); }
    x.fillStyle = c; x.font = `600 ${full ? 18 : 12}px system-ui`; x.textAlign = 'center'; x.fillText(p.id, P(p.x), P(p.z) + (full ? 6 : 4));
  }
  if (w.mode.convoy.length) { x.setLineDash([5, 5]); x.strokeStyle = 'rgba(255,255,255,.5)'; x.beginPath(); w.map.convoyRoute.forEach(([a, b], i) => (i ? x.lineTo(P(a), P(b)) : x.moveTo(P(a), P(b)))); x.stroke(); x.setLineDash([]); const e = w.map.convoyRoute[w.map.convoyRoute.length - 1]; x.beginPath(); x.arc(P(e[0]), P(e[1]), 7 * u, 0, TAU); x.stroke(); }
  for (const s of w.smokes) { x.fillStyle = 'rgba(235,240,243,.28)'; x.beginPath(); x.arc(P(s.x), P(s.z), s.r * k * clamp(s.age / 5, 0.35, 1), 0, TAU); x.fill(); }
  if (me?.alive) {
    const R = me.spec.main?.range ?? me.spec.antiAir.range; x.strokeStyle = 'rgba(255,255,255,.22)'; x.lineWidth = 1; x.beginPath(); x.arc(P(me.x), P(me.z), R * k, 0, TAU); x.stroke();
    x.strokeStyle = 'rgba(255,255,255,.14)'; x.setLineDash([3, 4]); x.beginPath(); x.arc(P(me.x), P(me.z), w.concealmentOf(me) * k, 0, TAU); x.stroke(); x.setLineDash([]);
    const a = yaw - TAU / 4; x.fillStyle = 'rgba(255,255,255,.10)'; x.beginPath(); x.moveTo(P(me.x), P(me.z)); x.arc(P(me.x), P(me.z), R * k, a - 0.32, a + 0.32); x.fill();
    if (me.cmd.waypoint) { x.strokeStyle = ACCENT; x.setLineDash([4, 4]); x.beginPath(); x.moveTo(P(me.x), P(me.z)); for (const [a2, b2] of me.path) x.lineTo(P(a2), P(b2)); x.stroke(); x.setLineDash([]); x.beginPath(); x.arc(P(me.cmd.waypoint.x), P(me.cmd.waypoint.z), 5 * u, 0, TAU); x.stroke(); }
  }
  for (const t of w.torpedoes) if (t.owner.team === team || t.spotted) { x.fillStyle = t.owner.team === team ? 'rgba(143,214,242,.8)' : ACCENT; x.fillRect(P(t.x) - 1.2 * u, P(t.z) - 1.2 * u, 2.4 * u, 2.4 * u); }
  for (const m of w.mines) if (m.age >= 0 && (m.owner.team === team || m.spotted)) { x.fillStyle = m.owner.team === team ? ALLY : ACCENT; x.beginPath(); x.arc(P(m.x), P(m.z), 1.8 * u, 0, TAU); x.fill(); }
  for (const q of w.strikes) { const c = q.owner.team === team ? ALLY : ACCENT, r = Math.max(q.r * k, 7 * u); x.strokeStyle = x.fillStyle = c; x.lineWidth = 2; x.globalAlpha = 0.3; x.beginPath(); x.arc(P(q.x), P(q.z), r, 0, TAU); x.fill(); x.globalAlpha = 1; x.stroke(); }
  const ship = (s: Ship, px: number, pz: number, col: string, a: number, sc: number) => { x.save(); x.globalAlpha = a; x.translate(px, pz); x.rotate(s.heading); x.scale(sc, sc); x.translate(-12, -12); x.fillStyle = col; x.fill(glyphPath(s.spec.class), 'evenodd'); x.restore(); };
  for (const s of w.ships) {
    if (!s.alive || s === me) continue;
    if (s.visible[team]) { ship(s, P(s.x), P(s.z), s.team === team ? ALLY : FOE, 1, (s.spec.boss ? 1.15 : 0.62) * u); if (full) { x.fillStyle = 'rgba(255,255,255,.75)'; x.font = '600 15px system-ui'; x.textAlign = 'center'; x.fillText(s.name, P(s.x), P(s.z) + 27); } }
    else { const l = s.lastSeen[team]; if (l && w.time - l.t < 60) ship(s, P(l.x), P(l.z), FOE, 0.35 * (1 - (w.time - l.t) / 60) + 0.1, 0.55 * u); }
  }
  for (const q of w.squadrons) { const c = q.owner.team === team ? ALLY : FOE; x.save(); x.translate(P(q.x), P(q.z)); x.rotate(q.heading); x.fillStyle = c; x.beginPath(); x.moveTo(0, -5 * u); x.lineTo(4 * u, 4 * u); x.lineTo(0, 2 * u); x.lineTo(-4 * u, 4 * u); x.fill(); x.restore(); }
  if (me?.alive) ship(me, P(me.x), P(me.z), '#ffffff', 1, 0.78 * u);
}
