import { expect, it } from 'vitest';
import { BALANCE, type ModeId } from '../src/config/balancing';
import { World } from '../src/sim/world';

export function runMatch(map: string, mode: ModeId, seed = 7) {
  const w = new World({ map, mode, difficulty: 'veteran', teamSize: 6, seed, player: null });
  const n = Math.ceil((w.duration + 5) / BALANCE.tick);
  for (let i = 0; i < n && !w.over; i++) { w.step(); w.drainEvents(); }
  return w;
}
/** Eine Testdatei pro Karte: vitest verteilt Dateien auf die CPU-Kerne. */
export function matchTests(map: string) {
  for (const mode of ['duel', 'tdm', 'conquest', 'convoy', 'defense'] as ModeId[]) it(`${map} / ${mode} endet regulär`, () => {
    const w = runMatch(map, mode);
    expect(w.over).not.toBeNull();
    expect(w.ships.reduce((a, s) => a + s.stats.damage, 0)).toBeGreaterThan(0);
    for (const s of w.ships) for (const v of [s.x, s.z, s.y, s.heading, s.speed, s.roll, s.pitch, s.hp]) expect(Number.isFinite(v)).toBe(true);
  }, 60000);
}
