import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { BALANCE, type ModeId } from '../src/config/balancing';
import { MAPS } from '../src/config/registry';
import { World } from '../src/sim/world';

/** Balancing-Werkzeug, gestartet von scripts/balance.mjs (ein Prozess je Karte). */
it.runIf(process.env.BALANCE)('Kennzahlen', () => {
  const rows: Record<string, { n: number; dmg: number; sinks: number; deaths: number; shots: number; hits: number; torp: number; planes: number; alive: number }> = {};
  const seeds = Number(process.env.SEEDS ?? 3);
  for (const m of MAPS.filter((q) => !process.env.MAP || q.id === process.env.MAP)) for (const mode of (process.env.MODES?.split(',') ?? ['tdm', 'conquest', 'convoy', 'duel']) as ModeId[]) {
    let time = 0, wins = 0, ms = 0, ticks = 0; const reasons: string[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const w = new World({ map: m.id, mode, difficulty: 'veteran', teamSize: 6, seed, player: null });
      const t0 = performance.now();
      while (!w.over) { w.step(BALANCE.tick); w.drainEvents(); ticks++; }
      ms += performance.now() - t0; time += w.time; if (w.over.winner === 0) wins++;
      reasons.push(`${w.over.winner}:${w.over.reason} ${w.mode.score.map(Math.round).join('-')}`);
      if (mode !== 'duel') for (const s of w.ships) {
        const r = (rows[`${s.spec.class}/${s.spec.id}`] ??= { n: 0, dmg: 0, sinks: 0, deaths: 0, shots: 0, hits: 0, torp: 0, planes: 0, alive: 0 });
        r.n++; r.dmg += s.stats.damage; r.sinks += s.stats.sinks; r.deaths += s.stats.deaths; r.shots += s.stats.shots; r.hits += s.stats.hits; r.torp += s.stats.torpedoHits; r.planes += s.stats.planes; r.alive += s.stats.aliveTime;
      }
    }
    console.log(`${m.id} ${mode}: Dauer ${(time / seeds / 60).toFixed(1)} min, Team0-Siege ${wins}/${seeds}, ${(ms / ticks).toFixed(3)} ms/Tick | ${reasons.join(' | ')}`);
  }
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(rows));
}, 900000);
