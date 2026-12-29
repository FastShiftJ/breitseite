import { describe, expect, it } from 'vitest';
import { BALANCE, type ModeId } from '../src/config/balancing';
import { MAPS, SHIPS } from '../src/config/registry';
import type { SimEvent } from '../src/sim/entities';
import { NavGrid } from '../src/sim/nav';
import { Terrain } from '../src/sim/terrain';
import { World } from '../src/sim/world';

const world = (ship: string, map = 'offene-see', mode: ModeId = 'duel', teamSize = 3) => new World({ map, mode, difficulty: 'recruit', teamSize, seed: 5, player: { ship, modules: [], paint: 'werft', flag: 'signal', name: 'Test' } });
const run = (w: World, seconds: number, each: () => void = () => {}) => { const ev: SimEvent[] = []; for (let i = 0; i < seconds * 30 && !w.over; i++) { each(); w.step(); ev.push(...w.drainEvents()); } return ev; };

describe('Minenleger', () => {
  it('wirft eine Sperre an den Zielpunkt, höchstens so weit wie die Wurfweite, und lädt nach', () => {
    const w = world('irrlicht'), p = w.player!, M = p.spec.mines!;
    for (const [d, want] of [[3000, 3000], [9000, M.range]]) {
      w.mines = []; p.cmd.aimX = p.x; p.cmd.aimZ = p.z - d; p.cmd.torpedo = true; const x0 = p.x, z0 = p.z, ev = run(w, 16);
      expect(ev.filter((e) => e.type === 'mineDrop').length).toBe(M.count);
      const mid = w.mines.reduce((n, m) => n + Math.hypot(m.x - x0, m.z - z0), 0) / M.count; expect(Math.abs(mid - want)).toBeLessThan(120);
    }
    expect(p.mines.charges).toBeLessThan(M.charges); run(w, M.reload * 2); expect(p.mines.charges).toBe(M.charges);
  });
  it('Mine trifft den Gegner, der über sie fährt, aber nie das eigene Team', () => {
    const w = world('irrlicht'), p = w.player!, foe = w.ships.find((s) => s.team === 1)!;
    const drop = (s: typeof p) => w.mines.push({ id: w.newId(), owner: p, x: s.x + Math.sin(s.heading) * 180 + Math.cos(s.heading) * 40, z: s.z - Math.cos(s.heading) * 180 + Math.sin(s.heading) * 40, fx: s.x, fz: s.z, fly: 1, age: 9, spotted: false, dead: false });
    p.cmd.throttle = 1; run(w, 5); drop(p); drop(foe); const hp = foe.hp, ev = run(w, 12);
    expect(ev.filter((e) => e.type === 'mineHit').map((e) => (e as { ship: typeof p }).ship)).toEqual([foe]);
    expect(foe.hp).toBeLessThan(hp); expect(p.stats.mineHits).toBe(1);
  });
  it('Kesselüberlast macht spürbar schneller', () => {
    const w = world('irrlicht'), p = w.player!; p.cmd.throttle = 1; run(w, 30); const v = p.speed; p.cmd.ability = true; run(w, 9); expect(p.speed).toBeGreaterThan(v * 1.2);
  });
});

describe('Hafen verteidigen', () => {
  for (const m of MAPS) it(`${m.name}: Liegeplätze sind frei, Wellen laufen ein`, () => {
    const nav = new NavGrid(new Terrain(m)); expect(m.anchorage.length).toBe(4);
    for (const [x, z] of m.anchorage) expect(nav.isBlocked(x, z), `${x},${z}`).toBe(false);
    const w = world('hohenfels', m.id, 'defense', 4); expect(w.ships.filter((s) => s.team === 1 && s.alive).length).toBe(0); expect(w.mode.guard.length).toBe(4);
    const ev = run(w, 40); expect(ev.some((e) => e.type === 'wave' && e.n === 1)).toBe(true); expect(w.ships.some((s) => s.team === 1 && s.alive)).toBe(true);
    for (const s of w.ships.filter((q) => q.wave)) expect(nav.isBlocked(s.x, s.z), s.name).toBe(false);
  });
  it('Leviathan wechselt Phasen, kündigt Trommelfeuer an, und sein Untergang gewinnt das Gefecht', () => {
    const w = world('titan', 'offene-see', 'defense', 4); for (let k = 0; k < 400 && !w.mode.boss; k++) { run(w, 1); for (const s of w.ships) if (s.wave && s.alive && !s.spec.boss) w.damage(s, 1e9, w.player, false); }
    const b = w.mode.boss!; expect(b.spec.id).toBe('leviathan'); const r0 = b.spec.main!.reload;
    b.x = w.player!.x + 3000; b.z = w.player!.z; w.damage(b, b.maxHp * 0.5, w.player, false); const ev = run(w, 25);
    expect(ev.some((e) => e.type === 'boss' && e.phase === 1)).toBe(true); expect(b.spec.main!.reload).toBeLessThan(r0);
    expect(ev.some((e) => e.type === 'strikeWarn')).toBe(true); expect(ev.some((e) => e.type === 'strike')).toBe(true);
    w.damage(b, 1e9, w.player, false); run(w, 1); expect(w.over).toEqual({ winner: 0, reason: 'Leviathan versenkt' }); expect(w.player!.stats.bossSinks).toBe(1);
  });
  it('Trommelfeuer verfehlt, wer den Kreis verlässt', () => {
    const w = world('windhund', 'offene-see', 'defense', 4), p = w.player!, foe = w.ships.find((s) => s.spec.boss)!; run(w, 1);
    w.callStrike(foe, p); const q = w.strikes[0]; q.x = p.x + 5000; const ev = run(w, BALANCE.boss.strikeWarn + 1), hit = ev.find((e) => e.type === 'strike');
    expect(hit && hit.type === 'strike' && hit.hits.length).toBe(0);
  });
});

describe('Sturm', () => {
  it('Krängung kostet nur im Sturm Genauigkeit, Blitze decken auf', () => {
    const calm = world('hohenfels'), storm = world('hohenfels', 'sturmkap'); let c = 0, s = 0, level = 0, n = 0;
    run(calm, 40, () => { c = Math.max(c, calm.rollPenalty(calm.player!)); });
    const ev = run(storm, 90, () => { const r = storm.rollPenalty(storm.player!); s = Math.max(s, r); n++; if (r < 0.15) level++; });
    expect(c).toBe(0); expect(s).toBeGreaterThan(0.3); expect(level / n).toBeGreaterThan(0.2); expect(ev.some((e) => e.type === 'lightning')).toBe(true);
  });
});

it('Endgegner und Frachter sind nicht auswählbar', () => { expect(SHIPS.filter((s) => s.playable).every((s) => !s.boss && s.class !== 'freighter')).toBe(true); });
