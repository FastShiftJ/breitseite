// Lässt Bots auf allen Karten parallel gegeneinander fahren und druckt Kennzahlen je Schiff.
// Aufruf: npm run balance   (SEEDS=5 npm run balance für mehr Gefechte)
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'balance-'));
const maps = readdirSync('src/config/maps').map((f) => f.replace('.json', ''));
await Promise.all(maps.map((m) => new Promise((done) => {
  const p = spawn('npx', ['vitest', 'run', 'tests/balance.test.ts', '--reporter=verbose'], { env: { ...process.env, BALANCE: '1', MAP: m, OUT: join(dir, m) } });
  p.stdout.on('data', (d) => String(d).split('\n').filter((l) => l.includes('Dauer') || l.includes('Error')).forEach((l) => console.log(l)));
  p.on('close', done);
})));
const sum = {};
for (const m of maps) for (const [k, r] of Object.entries(JSON.parse(readFileSync(join(dir, m), 'utf8')))) {
  sum[k] ??= {};
  for (const [f, v] of Object.entries(r)) sum[k][f] = (sum[k][f] ?? 0) + v;
}
console.table(Object.fromEntries(Object.entries(sum).sort().map(([k, r]) => [k, {
  n: r.n, schaden: Math.round(r.dmg / r.n), versenkt: +(r.sinks / r.n).toFixed(2), verluste: +(r.deaths / r.n).toFixed(2),
  leben_s: Math.round(r.alive / (r.deaths + r.n)), quote: `${((100 * r.hits) / (r.shots || 1)).toFixed(0)}%`, torp: +(r.torp / r.n).toFixed(2), flugz: +(r.planes / r.n).toFixed(1),
}])));
