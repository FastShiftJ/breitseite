import { expect, it } from 'vitest';
import { matchTests, runMatch } from './matchHelper';

matchTests('hafen-sankt-elm');

it('ist deterministisch', () => {
  const f = () => { const w = runMatch('hafen-sankt-elm', 'duel', 11); return [w.time, w.ships.map((s) => [s.x, s.hp, s.stats.damage])]; };
  expect(f()).toEqual(f());
}, 60000);
