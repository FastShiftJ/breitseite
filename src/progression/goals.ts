import type { Difficulty, ModeId } from '../config/balancing';
import type { ShipClass } from '../config/types';
import { Rng } from '../core/rng';
import type { MatchStats } from '../sim/entities';

/** Alles, was ein beendetes Gefecht über den Spieler verrät. Grundlage für Einsätze und Erfolge. */
export interface MatchReport {
  mode: ModeId; map: string; difficulty: Difficulty; cls: ShipClass; result: 'win' | 'loss' | 'draw'; stats: MatchStats;
  /** Nur Hafen verteidigen: abgewehrte Wellen, gerettete Versorger, Leviathan gesunken. */
  waves: number; saved: number; boss: boolean;
}

export interface DailyTask { id: string; name: string; target: number; reward: number; group: 0 | 1 | 2; value: (r: MatchReport) => number }

/** Drei Gruppen: aus jeder kommt pro Tag genau ein Einsatz, damit der Mix stimmt. Alle sind mit den Startschiffen machbar. */
export const DAILY: DailyTask[] = [
  { group: 0, id: 'play3', name: 'Beende 3 Gefechte', target: 3, reward: 200, value: () => 1 },
  { group: 0, id: 'win1', name: 'Gewinne ein Gefecht', target: 1, reward: 200, value: (r) => +(r.result === 'win') },
  { group: 0, id: 'dmg', name: 'Richte 90.000 Schaden an', target: 90000, reward: 250, value: (r) => r.stats.damage },
  { group: 0, id: 'hits', name: 'Lande 60 Treffer', target: 60, reward: 200, value: (r) => r.stats.hits },
  { group: 1, id: 'sinks', name: 'Versenke 4 Schiffe', target: 4, reward: 300, value: (r) => r.stats.sinks },
  { group: 1, id: 'big', name: 'Schlachtschiff: 60.000 Schaden', target: 60000, reward: 300, value: (r) => (r.cls === 'battleship' ? r.stats.damage : 0) },
  { group: 1, id: 'cruiser', name: 'Kreuzer: 50.000 Schaden', target: 50000, reward: 300, value: (r) => (r.cls === 'cruiser' ? r.stats.damage : 0) },
  { group: 1, id: 'small', name: 'Zerstörer: 35.000 Schaden', target: 35000, reward: 300, value: (r) => (r.cls === 'destroyer' ? r.stats.damage : 0) },
  { group: 1, id: 'under', name: 'Lande 3 Torpedo- oder Minentreffer', target: 3, reward: 300, value: (r) => r.stats.torpedoHits + r.stats.mineHits },
  { group: 2, id: 'waves', name: 'Hafen verteidigen: wehre 4 Wellen ab', target: 4, reward: 350, value: (r) => r.waves },
  { group: 2, id: 'storm', name: 'Beende ein Gefecht am Sturmkap', target: 1, reward: 300, value: (r) => +(r.map === 'sturmkap') },
  { group: 2, id: 'caps', name: 'Nimm 3 Kontrollpunkte ein', target: 3, reward: 350, value: (r) => r.stats.captures },
  { group: 2, id: 'convoy', name: 'Beende ein Gefecht im Geleitschutz', target: 1, reward: 300, value: (r) => +(r.mode === 'convoy') },
];
/** Zusätzlich, wenn alle drei Einsätze eines Tages geschafft sind. */
export const DAILY_BONUS = 300;

export interface Goal { id: string; name: string; text: string; target: number; reward: number; /** Zusätzliche Kosmetik, siehe cosmetics.json. */ prize?: string }
export const GOALS: Goal[] = [
  { id: 'first', name: 'Leinen los', text: 'Beende dein erstes Gefecht', target: 1, reward: 150 },
  { id: 'battles', name: 'Alter Fahrensmann', text: 'Beende 30 Gefechte', target: 30, reward: 1200 },
  { id: 'sinks', name: 'Jäger', text: 'Versenke 25 Schiffe', target: 25, reward: 600 },
  { id: 'sinks2', name: 'Schrecken der Meere', text: 'Versenke 150 Schiffe', target: 150, reward: 2500 },
  { id: 'damage', name: 'Stahlgewitter', text: 'Richte insgesamt 1.000.000 Schaden an', target: 1e6, reward: 1500 },
  { id: 'citadels', name: 'Volltreffer', text: 'Lande 25 Zitadellentreffer', target: 25, reward: 800 },
  { id: 'unsinkable', name: 'Unsinkbar', text: 'Versenke 3 Schiffe in einem Sieg, ohne selbst zu sinken', target: 1, reward: 800 },
  { id: 'classes', name: 'Vielseitig', text: 'Gewinne mit jeder der vier Schiffsklassen', target: 4, reward: 1000 },
  { id: 'maps', name: 'Weltumsegler', text: 'Gewinne in jedem der vier Seegebiete', target: 4, reward: 1000 },
  { id: 'harbor', name: 'Hafenmeister', text: 'Gewinne Hafen verteidigen', target: 1, reward: 700 },
  { id: 'spotless', name: 'Kein Kratzer', text: 'Gewinne Hafen verteidigen mit allen vier Versorgern', target: 1, reward: 1500 },
  { id: 'leviathan', name: 'Leviathan-Bezwinger', text: 'Versenke den Leviathan selbst', target: 1, reward: 1000, prize: 'Anstrich Seeungeheuer' },
  { id: 'storm', name: 'Sturmvogel', text: 'Gewinne 3 Gefechte am Sturmkap', target: 3, reward: 800, prize: 'Flagge Sturmvogel' },
  { id: 'mines', name: 'Lautlose Falle', text: 'Lande 10 Minentreffer', target: 10, reward: 800, prize: 'Flagge Minenkette' },
  { id: 'daily', name: 'Tageswerk', text: 'Erfülle 10 Tageseinsätze', target: 10, reward: 1000 },
];

export interface GoalState {
  /** Tag der aktuellen Einsätze (JJJJ-MM-TT, Ortszeit), Fortschritt je Einsatz. */
  day: string; daily: Record<string, number>;
  /** Zähler je Erfolg, für Mengen (Klassen, Karten) die gesammelten Einträge. */
  count: Record<string, number>; sets: Record<string, string[]>; done: string[];
}
export const freshGoals = (): GoalState => ({ day: '', daily: {}, count: {}, sets: {}, done: [] });

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Drei Einsätze des Tages, für alle Aufrufe desselben Tages gleich. */
export function tasksOf(day: string): DailyTask[] {
  let h = 2166136261; for (const c of day) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const r = new Rng(h); for (let i = 0; i < 4; i++) r.next();
  return [0, 1, 2].map((g) => r.pick(DAILY.filter((t) => t.group === g)));
}

interface Totals { battles: number; sinks: number; damage: number }
export interface GoalNews { name: string; reward: number; prize?: string; daily: boolean }

/** Neuer Tag: Einsätze zurücksetzen. Verpasste Tage kosten nichts. */
export function rollDay(g: GoalState, day = dayKey()) { if (g.day !== day) { g.day = day; g.daily = {}; } }

export const progressOf = (g: GoalState, id: string) => (g.sets[id] ? g.sets[id].length : g.count[id] ?? 0);

function award(g: GoalState, t: Totals): GoalNews[] {
  Object.assign(g.count, { first: t.battles, battles: t.battles, sinks: t.sinks, sinks2: t.sinks, damage: t.damage });
  return GOALS.filter((q) => !g.done.includes(q.id) && progressOf(g, q.id) >= q.target).map((q) => { g.done.push(q.id); return { name: q.name, reward: q.reward, prize: q.prize, daily: false }; });
}
/** Alte Spielstände bekommen Erfolge für das, was sie schon geleistet haben. */
export const catchUp = (g: GoalState, t: Totals) => award(g, t);

/** Wertet ein Gefecht aus und liefert alles, was dadurch neu geschafft wurde. */
export function record(g: GoalState, r: MatchReport, t: Totals, day = dayKey()): GoalNews[] {
  rollDay(g, day); const news: GoalNews[] = [], tasks = tasksOf(day), add = (id: string, n: number) => { g.count[id] = (g.count[id] ?? 0) + n; }, collect = (id: string, v: string) => { const s = (g.sets[id] ??= []); if (!s.includes(v)) s.push(v); };
  const open = tasks.filter((q) => (g.daily[q.id] ?? 0) < q.target).length;
  for (const q of tasks) {
    const was = g.daily[q.id] ?? 0; if (was >= q.target) continue;
    g.daily[q.id] = Math.min(q.target, was + q.value(r));
    if (g.daily[q.id] >= q.target) { add('daily', 1); news.push({ name: q.name, reward: q.reward, daily: true }); }
  }
  if (open && tasks.every((q) => (g.daily[q.id] ?? 0) >= q.target)) news.push({ name: 'Alle Tageseinsätze erfüllt', reward: DAILY_BONUS, daily: true });
  const win = r.result === 'win', s = r.stats;
  add('citadels', s.citadels); add('mines', s.mineHits); add('leviathan', s.bossSinks);
  if (win) {
    collect('classes', r.cls); collect('maps', r.map);
    if (s.sinks >= 3 && s.deaths === 0) add('unsinkable', 1);
    if (r.map === 'sturmkap') add('storm', 1);
    if (r.mode === 'defense') { add('harbor', 1); if (r.saved >= 4) add('spotless', 1); }
  }
  return [...news, ...award(g, t)];
}
