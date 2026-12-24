import { expect, test } from 'vitest';
import { World } from '../src/sim/world';

/** Geradeausfahrt vom Startpunkt: Verbündete dürfen den Spieler nicht festhalten. */
test.each([['albatros', 'klippenkueste'], ['hohenfels', 'hafen-sankt-elm']])('%s wird auf %s nicht von Verbündeten blockiert', (ship, map) => {
  const w = new World({ map, mode: 'tdm', difficulty: 'recruit', teamSize: 6, seed: 4711, player: { ship, modules: [], paint: 'werft', flag: 'signal', name: 'Test' } }), p = w.player!;
  p.cmd.throttle = 0.5; let slow = 0;
  for (let i = 0; i < 30 * 90; i++) { w.step(1 / 30); w.drainEvents(); if (i > 900 && p.alive && p.grounded <= 0 && p.speed < p.maxSpeed * 0.2) slow++; }
  expect(slow / 30).toBeLessThan(12);
}, 60000);
