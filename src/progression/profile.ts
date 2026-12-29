import { BALANCE, type Difficulty, type ModeId } from '../config/balancing';
import { FLAGS, MAPS, PAINTS, RESEARCH, SHIPS, getShip } from '../config/registry';
import type { ShipClass } from '../config/types';
import { Rng } from '../core/rng';
import type { MatchStats } from '../sim/entities';
import { catchUp, freshGoals, record, rollDay, type GoalNews, type GoalState } from './goals';

const KEY = 'breitseite.profil.v1';

export interface ShipProgress { xp: number; total: number; modules: string[]; paint: string; flag: string; battles: number }
export interface Settings { quality: number; adaptive: boolean; volume: number; music: number; haptics: boolean; sensitivity: number; invertY: boolean; rangeAssist: boolean; shake: boolean }
export interface HistoryEntry { ship: string; mode: ModeId; map: string; result: 'win' | 'loss' | 'draw'; damage: number; sinks: number; xp: number; rank: number }
export interface Profile {
  name: string; credits: number; rank: number; selected: string;
  ships: Record<string, ShipProgress>; paints: string[]; flags: string[];
  totals: { battles: number; wins: number; sinks: number; damage: number; shots: number; hits: number; alive: number; deaths: number; planes: number; captures: number; bestDamage: number; bestSinks: number };
  history: HistoryEntry[]; settings: Settings; last: { mode: ModeId; map: string; difficulty: Difficulty; teamSize: number }; seenHelp: boolean; tips: string[]; goals: GoalState;
}

export const LEAGUES = [
  { name: 'Bronze', min: 0, color: '#c08457' }, { name: 'Silber', min: 200, color: '#b8c2cc' }, { name: 'Gold', min: 450, color: '#e3b54a' },
  { name: 'Platin', min: 750, color: '#8fd3d1' }, { name: 'Diamant', min: 1100, color: '#8db4ff' }, { name: 'Admiral', min: 1500, color: '#ff8a3c' },
];
export const leagueOf = (rank: number) => { let i = 0; while (i < LEAGUES.length - 1 && rank >= LEAGUES[i + 1].min) i++; return i; };

const fresh = (): Profile => ({
  name: 'Kapitän', credits: 500, rank: 60, selected: 'hohenfels', ships: {}, paints: ['werft'], flags: ['signal'],
  totals: { battles: 0, wins: 0, sinks: 0, damage: 0, shots: 0, hits: 0, alive: 0, deaths: 0, planes: 0, captures: 0, bestDamage: 0, bestSinks: 0 },
  history: [], seenHelp: false,
  settings: { quality: matchMedia('(pointer: coarse)').matches ? 1 : 2, adaptive: true, volume: 0.7, music: 0.5, haptics: true, sensitivity: 1, invertY: false, rangeAssist: true, shake: true },
  last: { mode: 'tdm', map: 'klippenkueste', difficulty: 'recruit', teamSize: 6 }, goals: freshGoals(), tips: [],
});

/** Spielstand im Browser. Alle Regeln zu Freischaltung und Belohnung liegen hier, nicht in der Oberfläche. */
export class ProfileStore {
  data: Profile;
  /** Nachträglich vergebene Erfolge eines älteren Spielstands, für einen einmaligen Hinweis. */
  news: GoalNews[] = [];
  constructor() {
    const d = fresh();
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Profile> | null;
      if (raw) Object.assign(d, raw, { settings: { ...d.settings, ...raw.settings }, totals: { ...d.totals, ...raw.totals }, last: { ...d.last, ...raw.last }, goals: { ...d.goals, ...raw.goals } });
    } catch { /* gesperrter Speicher: Spiel läuft ohne Spielstand */ }
    if (!SHIPS.some((s) => s.id === d.selected && s.playable)) d.selected = 'hohenfels';
    if (!MAPS.some((m) => m.id === d.last.map)) d.last.map = 'klippenkueste';
    if (!(d.last.mode in BALANCE.match.duration)) d.last.mode = 'tdm';
    this.data = d; rollDay(d.goals); this.news = this.pay(catchUp(d.goals, d.totals)); if (this.news.length) this.save();
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* siehe oben */ } }
  reset() { this.data = fresh(); this.save(); }

  private pay(news: GoalNews[]) { for (const n of news) this.data.credits += n.reward; return news; }

  ship(id: string): ShipProgress { return (this.data.ships[id] ??= { xp: 0, total: 0, modules: [], paint: 'werft', flag: 'signal', battles: 0 }); }
  classXp(c: ShipClass) { return SHIPS.filter((s) => s.class === c).reduce((n, s) => n + (this.data.ships[s.id]?.total ?? 0), 0); }
  unlocked(id: string) { const s = getShip(id); return this.classXp(s.class) >= s.unlockXp; }

  nodeState(ship: string, node: string): 'owned' | 'ready' | 'poor' | 'locked' {
    const p = this.ship(ship), n = RESEARCH.nodes.find((x) => x.id === node)!;
    if (p.modules.includes(node)) return 'owned';
    if (!n.requires.every((r) => p.modules.includes(r))) return 'locked';
    return p.xp >= n.cost ? 'ready' : 'poor';
  }
  research(ship: string, node: string): boolean {
    if (this.nodeState(ship, node) !== 'ready') return false;
    const p = this.ship(ship); p.xp -= RESEARCH.nodes.find((x) => x.id === node)!.cost; p.modules.push(node); this.save(); return true;
  }

  cosmeticState(kind: 'paint' | 'flag', id: string): 'owned' | 'ready' | 'poor' | 'locked' {
    const c = (kind === 'paint' ? PAINTS : FLAGS).find((x) => x.id === id)!;
    if ((kind === 'paint' ? this.data.paints : this.data.flags).includes(id)) return 'owned';
    if (c.goal ? !this.data.goals.done.includes(c.goal) : leagueOf(this.data.rank) < c.league) return 'locked';
    return this.data.credits >= c.cost ? 'ready' : 'poor';
  }
  /** Kaufen (falls nötig) und am gewählten Schiff anbringen. */
  applyCosmetic(kind: 'paint' | 'flag', id: string): boolean {
    const st = this.cosmeticState(kind, id);
    if (st === 'ready') { this.data.credits -= (kind === 'paint' ? PAINTS : FLAGS).find((x) => x.id === id)!.cost; (kind === 'paint' ? this.data.paints : this.data.flags).push(id); }
    else if (st !== 'owned') return false;
    this.ship(this.data.selected)[kind] = id; this.save(); return true;
  }

  finishMatch(ship: string, mode: ModeId, map: string, difficulty: Difficulty, result: 'win' | 'loss' | 'draw', s: MatchStats, beatMates: number, harbor = { waves: 0, saved: 0, boss: false }) {
    const R = BALANCE.rewards, k = R.difficultyMul[difficulty] * (mode === 'duel' ? 0.6 : 1);
    const parts = [
      { label: 'Einsatz', xp: R.xpBase }, { label: 'Schaden', xp: (s.damage / 45000) * 100 * R.xpPerDamagePct }, { label: 'Versenkungen', xp: s.sinks * R.xpPerSink },
      { label: 'Abgewehrte Wellen', xp: harbor.waves * R.xpPerWave }, { label: 'Kontrollpunkte', xp: s.captures * R.xpPerCapture }, { label: 'Flugabwehr', xp: s.planes * R.xpPerPlane }, { label: 'Aufklärung', xp: (s.spotting / 60) * R.xpPerSpotMinute },
    ].map((p) => ({ ...p, xp: Math.round(p.xp * k * (result === 'win' ? R.winMul : 1)) })).filter((p) => p.xp > 0);
    const xp = parts.reduce((n, p) => n + p.xp, 0), credits = Math.round(xp * R.creditsPerXp);
    const before = this.data.rank, base = result === 'win' ? R.rankWin : result === 'loss' ? R.rankLoss : R.rankDraw;
    // beatMates: 0..1, Anteil der Mitspieler, die weniger Schaden gemacht haben
    this.data.rank = Math.max(0, Math.round(before + (base + (beatMates * 2 - 1) * R.rankPerformance) * (base > 0 ? k : 1)));
    const wasLocked = SHIPS.filter((q) => q.playable && !this.unlocked(q.id)).map((q) => q.id);
    const p = this.ship(ship); p.xp += xp; p.total += xp; p.battles++; this.data.credits += credits;
    const t = this.data.totals; t.battles++; if (result === 'win') t.wins++;
    t.sinks += s.sinks; t.damage += s.damage; t.shots += s.shots; t.hits += s.hits; t.alive += s.aliveTime; t.deaths += s.deaths; t.planes += s.planes; t.captures += s.captures;
    t.bestDamage = Math.max(t.bestDamage, Math.round(s.damage)); t.bestSinks = Math.max(t.bestSinks, s.sinks);
    this.data.history.unshift({ ship, mode, map, result, damage: Math.round(s.damage), sinks: s.sinks, xp, rank: this.data.rank - before }); this.data.history.length = Math.min(this.data.history.length, 12);
    const news = this.pay(record(this.data.goals, { mode, map, difficulty, cls: getShip(ship).class, result, stats: s, ...harbor }, t));
    this.save();
    return { news, xp, credits, parts, rankBefore: before, rankAfter: this.data.rank, unlocked: wasLocked.filter((id) => this.unlocked(id)) };
  }

  /** Lokale Rangliste: der Spieler zwischen simulierten KI-Kapitänen. */
  leaderboard() {
    const r = new Rng(4711), names = ['Falk', 'Brandung', 'Kaltwasser', 'Lotse', 'Möwe', 'Nebelhorn', 'Kielholer', 'Sextant', 'Ankerwinde', 'Backbord', 'Klabauter', 'Seekarte', 'Tidenhub', 'Leuchtfeuer', 'Schotstek', 'Bugwelle', 'Fender', 'Ruderblatt', 'Kompassrose', 'Dünung', 'Poller', 'Steuermann', 'Heckwelle', 'Windjammer'];
    const day = this.data.totals.battles;
    const list = names.map((name, i) => ({ name, rank: Math.max(0, Math.round(1720 * Math.pow(1 - i / names.length, 1.5) + r.range(-25, 25) + Math.sin(day * 0.7 + i * 2.1) * 14)), battles: 60 + r.int(400), me: false }));
    list.push({ name: this.data.name, rank: this.data.rank, battles: this.data.totals.battles, me: true });
    return list.sort((a, b) => b.rank - a.rank).map((e, i) => ({ ...e, place: i + 1 }));
  }
}
export type Rewards = ReturnType<ProfileStore['finishMatch']>;
