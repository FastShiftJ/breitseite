import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BALANCE } from '../src/config/balancing';
import { FLAGS, PAINTS } from '../src/config/registry';
import { DAILY, GOALS, dayKey, freshGoals, record, tasksOf, type MatchReport } from '../src/progression/goals';
import { emptyStats } from '../src/sim/entities';

const rep = (o: Partial<MatchReport> = {}, s = {}): MatchReport => ({ mode: 'tdm', map: 'offene-see', difficulty: 'recruit', cls: 'cruiser', result: 'win', waves: 0, saved: 0, boss: false, ...o, stats: { ...emptyStats(), ...s } });
const T = { battles: 1, sinks: 0, damage: 0 };

describe('Tageseinsätze', () => {
  it('sind je Tag fest, wechseln und decken alle Gruppen ab', () => {
    const days = Array.from({ length: 60 }, (_, i) => dayKey(new Date(2027, 0, 1 + i)));
    for (const d of days) { expect(tasksOf(d).map((t) => t.id)).toEqual(tasksOf(d).map((t) => t.id)); expect(tasksOf(d).map((t) => t.group)).toEqual([0, 1, 2]); }
    expect(new Set(days.flatMap((d) => tasksOf(d).map((t) => t.id))).size).toBe(DAILY.length);
  });
  it('zählen über mehrere Gefechte, zahlen genau einmal und beginnen am nächsten Tag neu', () => {
    const g = freshGoals(), full = rep({ mode: 'defense', map: 'sturmkap', waves: 5, saved: 1 }, { damage: 1e6, hits: 99, sinks: 9, torpedoHits: 9, captures: 9, deaths: 1 }); let paid = 0;
    for (let i = 0; i < 6; i++) paid += record(g, { ...full, mode: i % 2 ? 'convoy' : 'defense', cls: (['battleship', 'cruiser', 'destroyer'] as const)[i % 3] }, T, '2027-03-01').filter((n) => n.daily).length;
    expect(paid).toBe(4); expect(g.count.daily).toBe(3);
    record(g, rep({ result: 'loss' }), T, '2027-03-02'); expect(g.day).toBe('2027-03-02'); expect(Object.values(g.daily).every((v) => v < 9)).toBe(true);
  });
});
describe('Erfolge', () => {
  it('Boss, Sturm, Klassen und Hafen werden erkannt und nur einmal vergeben', () => {
    const g = freshGoals(), a = record(g, rep({ mode: 'defense', saved: 4, boss: true }, { bossSinks: 1 }), T).map((n) => n.name);
    for (const n of ['Leviathan-Bezwinger', 'Hafenmeister', 'Kein Kratzer', 'Leinen los']) expect(a).toContain(n);
    expect(record(g, rep({ mode: 'defense', saved: 4 }, { bossSinks: 1 }), T).filter((n) => !n.daily)).toEqual([]);
    for (const cls of ['battleship', 'destroyer', 'carrier'] as const) record(g, rep({ cls, map: 'sturmkap' }), T);
    expect(g.done).toContain('classes'); expect(g.done).toContain('storm');
  });
  it('jede Belohnung in cosmetics.json gehört zu einem Erfolg mit Preis', () => {
    for (const c of [...PAINTS, ...FLAGS]) if (c.goal) expect(GOALS.find((q) => q.id === c.goal)?.prize, c.id).toContain(c.name);
  });
});

describe('Alter Spielstand', () => {
  const store = new Map<string, string>();
  beforeEach(() => { store.clear(); vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }); vi.stubGlobal('matchMedia', () => ({ matches: false })); });
  // Genau das Format der ersten veröffentlichten Fassung: ohne goals, music, mineHits
  const old = { name: 'Käpt’n Test', credits: 1234, rank: 512, selected: 'titan', paints: ['werft', 'sturm'], flags: ['signal'], ships: { hohenfels: { xp: 300, total: 6400, modules: ['range1'], paint: 'sturm', flag: 'signal', battles: 9 }, windhund: { xp: 10, total: 1600, modules: [], paint: 'werft', flag: 'signal', battles: 2 } },
    totals: { battles: 31, wins: 14, sinks: 40, damage: 900000, shots: 900, hits: 200, alive: 9000, deaths: 12, planes: 3, captures: 5, bestDamage: 90000, bestSinks: 4 }, history: [], seenHelp: false, settings: { quality: 1, adaptive: false, volume: 0.2, sensitivity: 1.4, invertY: true, rangeAssist: false, shake: false }, last: { mode: 'duel', map: 'hafen-sankt-elm', difficulty: 'admiral', teamSize: 4 } };
  it('behält alles, bekommt Erfolge nachträglich und schaltet das neue Schiff nach XP frei', async () => {
    store.set('breitseite.profil.v1', JSON.stringify(old)); const { ProfileStore } = await import('../src/progression/profile'), p = new ProfileStore(), d = p.data;
    for (const k of ['name', 'rank', 'selected', 'paints', 'flags', 'ships', 'totals', 'last'] as const) expect(d[k], k).toEqual(old[k]);
    expect(d.settings).toEqual({ ...old.settings, music: 0.5, haptics: true });
    const got = p.news.reduce((n, q) => n + q.reward, 0); expect(p.news.map((n) => n.name)).toEqual(['Leinen los', 'Alter Fahrensmann', 'Jäger']); expect(d.credits).toBe(1234 + got);
    expect(p.unlocked('irrlicht')).toBe(true); expect(new ProfileStore().news).toEqual([]);
    const r = p.finishMatch('titan', 'defense', 'sturmkap', 'recruit', 'win', { ...emptyStats(), bossSinks: 1 }, 1, { waves: 5, saved: 4, boss: true });
    expect(r.news.some((n) => n.name === 'Leviathan-Bezwinger')).toBe(true); expect(p.cosmeticState('paint', 'seeungeheuer')).toBe('ready'); expect(r.parts.find((q) => q.label === 'Abgewehrte Wellen')!.xp).toBeGreaterThan(0);
    expect(BALANCE.rewards.xpPerWave).toBeGreaterThan(0);
  });
  it('übersteht kaputte und unbekannte Werte', async () => {
    const { ProfileStore } = await import('../src/progression/profile');
    store.set('breitseite.profil.v1', '{kaputt'); expect(new ProfileStore().data.selected).toBe('hohenfels');
    store.set('breitseite.profil.v1', JSON.stringify({ selected: 'gibtsnicht', last: { map: 'weg', mode: 'weg' } })); const d = new ProfileStore().data; expect([d.selected, d.last.map, d.last.mode]).toEqual(['hohenfels', 'klippenkueste', 'tdm']);
  });
});
