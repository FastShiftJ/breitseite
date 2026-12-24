import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/config/balancing';
import { MAPS, RESEARCH, SHIPS, buildSpec, getMap } from '../src/config/registry';
import { halfBreadth } from '../src/core/hull';
import { Rng } from '../src/core/rng';
import { leadPoint, muzzleSpeed, shellPosition, solveElevation, windDrift } from '../src/sim/ballistics';
import { judgeShell, traceShip } from '../src/sim/damage';
import { Ship } from '../src/sim/entities';
import { NavGrid } from '../src/sim/nav';
import { Terrain } from '../src/sim/terrain';

const mk = (id: string, team: 0 | 1 = 0) => new Ship(1, 't', team, buildSpec(id, []), false, { paint: 'werft', flag: 'signal' });

describe('Ballistik', () => {
  it('trifft die berechnete Entfernung auf 5 m genau', () => {
    for (const id of ['hohenfels', 'nordlicht', 'windhund']) {
      const g = buildSpec(id, []).main!, v0 = muzzleSpeed(g.muzzleVelocity);
      for (const d of [800, 3000, 6000, g.range]) {
        const s = solveElevation(d, -10, v0), p = { x: 0, y: 0, z: 0 };
        shellPosition({ x: 0, y: 10, z: 0 }, { x: Math.cos(s.elevation) * v0, y: Math.sin(s.elevation) * v0, z: 0 }, 0, 0, s.time, p);
        expect(Math.abs(p.x - d)).toBeLessThan(5);
        expect(Math.abs(p.y)).toBeLessThan(5);
      }
    }
  });
  it('Wind versetzt das Geschoss genau um die angezeigte Abdrift', () => {
    const v0 = 1000, s = solveElevation(9000, 0, v0), p = { x: 0, y: 0, z: 0 }, k = BALANCE.ballistics.windInfluence;
    shellPosition({ x: 0, y: 0, z: 0 }, { x: Math.cos(s.elevation) * v0, y: Math.sin(s.elevation) * v0, z: 0 }, 0, 10 * k, s.time, p);
    expect(p.z).toBeCloseTo(windDrift(0, 10, s.time)[1], 1);
    expect(p.z).toBeGreaterThan(5);
  });
  it('Vorhaltepunkt fällt mit der Zielposition zur Einschlagzeit zusammen', () => {
    const l = leadPoint(0, 0, 8000, 0, 0, 38, 1025);
    expect(l.z).toBeCloseTo(38 * l.time, 0);
  });
});

describe('Schadensmodell', () => {
  const rng = new Rng(1), bb = buildSpec('hohenfels', []);
  const belt = { zone: 'mid', face: 'side', n: [0, 0, 1], along: 0, up: 1, side: 18, turret: -1, x: 0, y: 1, z: 0 } as const;
  const v = (h: object, dir: [number, number, number], ammo: 'ap' | 'he', cal: number, pen: number, spec = bb) =>
    judgeShell(rng, spec, h as never, dir, ammo, cal, pen).result;
  it('unterscheidet Zitadelle, Abpraller, Nichtdurchschlag und Überdurchschlag', () => {
    expect(v(belt, [0, -0.1, -1], 'ap', 381, 600)).toBe('citadel');
    expect(v(belt, [1, 0, -0.35], 'ap', 381, 600)).toBe('ricochet');
    expect(v(belt, [0, 0, -1], 'ap', 203, 250)).toBe('shatter');
    expect(v({ ...belt, zone: 'super' }, [0, 0, -1], 'ap', 381, 600)).toBe('overpenetration');
    expect(v({ ...belt, zone: 'bow' }, [0, 0, -1], 'he', 381, 64)).toBe('penetration');
  });
  it('erkennt Bug, Mitte, Heck und Türme am Auftreffort', () => {
    const s = mk('hohenfels'); s.x = s.z = 0; s.heading = 0; // Bug zeigt nach -z
    const hit = (along: number, y: number) => traceShip(s, { x: 60, y: y + 1, z: -along }, { x: -60, y: y - 1, z: -along });
    expect(hit(105, 4)?.zone).toBe('bow');
    expect(hit(0, 3)?.zone).toBe('mid');
    expect(hit(-105, 3)?.zone).toBe('stern');
    expect(hit(82, 11.5)?.zone).toBe('turret');
    expect(hit(0, 20)?.zone).toBe('super');
    expect(hit(0, 80)).toBeNull();
  });
});

describe('Konfiguration', () => {
  it('jedes Schiff ist vollständig und passt in seinen Rumpf', () => {
    expect(new Set(SHIPS.filter((s) => s.playable).map((s) => s.class)).size).toBe(4);
    for (const s of SHIPS) {
      for (const t of s.main?.turrets ?? []) {
        const u = t.at[0] / (s.hull.length / 2);
        expect(Math.abs(u), s.id).toBeLessThan(0.9);
        expect(halfBreadth(s.hull, u), `${s.id} Turm`).toBeGreaterThan(Math.abs(t.at[2]) + 2);
      }
    }
  });
  it('Module verändern die Werte, ihre Voraussetzungen existieren', () => {
    const ids = RESEARCH.nodes.map((n) => n.id);
    for (const n of RESEARCH.nodes) for (const r of n.requires) expect(ids).toContain(r);
    expect(buildSpec('hohenfels', ['range1']).main!.range).toBeGreaterThan(buildSpec('hohenfels', []).main!.range);
    expect(buildSpec('hohenfels', ids).windComputer).toBe(true);
  });
});

describe('Karten', () => {
  for (const m of MAPS) it(`${m.name}: Startplätze, Punkte und Konvoiroute liegen im Wasser und sind verbunden`, () => {
    const t = new Terrain(getMap(m.id)), nav = new NavGrid(t);
    for (const p of [...m.spawns, ...m.capturePoints]) expect(nav.isBlocked(p.x, p.z), JSON.stringify(p)).toBe(false);
    for (const p of m.capturePoints) for (const s of m.spawns) expect(nav.path(s.x, s.z, p.x, p.z).length).toBeGreaterThan(0);
    m.convoyRoute.slice(1).forEach((p, i) => {
      const [ax, az] = m.convoyRoute[i];
      for (let k = 0; k <= 60; k++) {
        const x = ax + ((p[0] - ax) * k) / 60, z = az + ((p[1] - az) * k) / 60;
        expect(t.height(x, z), `Route ${i} bei ${x | 0},${z | 0}`).toBeLessThan(-9);
      }
    });
  });
});
