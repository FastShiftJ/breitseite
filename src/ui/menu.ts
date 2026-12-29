import type { Difficulty, ModeId } from '../config/balancing';
import { CLASS_NAMES, FLAGS, MAPS, PAINTS, RESEARCH, SHIPS, buildSpec, getMap, getShip, type ShipSpec } from '../config/registry';
import type { MapConfig } from '../config/types';
import { DEG } from '../core/math';
import { fbm } from '../core/rng';
import { KEY_HELP, TOUCH_HELP } from '../input/controls';
import { DAILY_BONUS, GOALS, dayKey, progressOf, rollDay, tasksOf } from '../progression/goals';
import { LEAGUES, leagueOf, type ProfileStore, type Rewards } from '../progression/profile';
import { drawFlag } from '../render/shipModel';
import { QUALITY_NAMES } from '../render/renderer';
import type { World } from '../sim/world';
import { $, clock, dec, el, esc, icon, km, num } from './dom';
import { scoreTable } from './hud';

const MODES: { id: ModeId; name: string; text: string }[] = [
  { id: 'defense', name: 'Hafen verteidigen', text: 'Fünf Angriffswellen, am Ende kommt der Leviathan.' },
  { id: 'tdm', name: 'Teamgefecht', text: 'Zwei Flotten, Punkte für jede Versenkung.' }, { id: 'conquest', name: 'Eroberung', text: 'Drei Kontrollpunkte einnehmen und halten.' },
  { id: 'convoy', name: 'Geleitschutz', text: 'Drei von fünf Frachtern ans Ziel bringen.' }, { id: 'duel', name: 'Duell', text: 'Eins gegen eins, drei Versenkungen zum Sieg.' },
];
const DIFF: { id: Difficulty; name: string }[] = [{ id: 'recruit', name: 'Rekrut' }, { id: 'veteran', name: 'Veteran' }, { id: 'admiral', name: 'Admiral' }];
type Tab = 'battle' | 'goals' | 'yard' | 'paint' | 'rank' | 'settings';
const TABS: [Tab, string][] = [['battle', 'Gefecht'], ['goals', 'Einsätze'], ['yard', 'Werft'], ['paint', 'Anstrich'], ['rank', 'Rangliste'], ['settings', 'Einstellungen']];

/** Kleine Kartenzeichnung direkt aus den Kartendaten. */
function mapSketch(cv: HTMLCanvasElement, m: MapConfig) {
  const S = m.size, W = cv.width, H = cv.height, k = W / (2 * S), x = cv.getContext('2d')!, X = (v: number) => (v + S) * k, Y = (v: number) => H / 2 + v * k;
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#1c4658'); g.addColorStop(1, '#12303f'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  for (const pass of [1.16, 1]) for (const f of m.features) {
    x.fillStyle = pass > 1 ? 'rgba(120,196,200,.28)' : f.type === 'reef' ? 'rgba(150,214,205,.35)' : f.type === 'island' ? '#8f8a6c' : '#b9b5aa'; x.beginPath();
    if (f.type === 'mole') { if (pass > 1) continue; x.strokeStyle = '#b9b5aa'; x.lineWidth = Math.max(2, f.width * k * 1.4); x.moveTo(X(f.x1), Y(f.z1)); x.lineTo(X(f.x2), Y(f.z2)); x.stroke(); continue; }
    if (f.type === 'quay') { if (pass === 1) x.fillRect(X(f.x - f.w / 2), Y(f.z - f.d / 2), f.w * k, f.d * k); continue; }
    for (let a = 0; a <= 64; a++) { const t = (a / 64) * Math.PI * 2, c = Math.cos(f.rot * DEG), s = Math.sin(f.rot * DEG), r = pass * (1 - (fbm(Math.cos(t) * 1.6 + 5, Math.sin(t) * 1.6 + 5, f.seed) - 0.5) * f.rough * 1.6), lx = Math.cos(t) * f.rx * r, lz = Math.sin(t) * f.rz * r; x.lineTo(X(f.x + lx * c - lz * s), Y(f.z + lx * s + lz * c)); } x.fill();
  }
  x.font = '600 20px system-ui'; x.textAlign = 'center'; for (const p of m.capturePoints) { x.strokeStyle = 'rgba(255,255,255,.75)'; x.lineWidth = 1.5; x.beginPath(); x.arc(X(p.x), Y(p.z), p.radius * k, 0, 7); x.stroke(); }
}

export class Menu {
  readonly root: HTMLElement; private tab: Tab = 'battle'; private thumbs: Record<string, string> = {}; private body: HTMLElement;
  onStart: () => void = () => {}; onShip: () => void = () => {}; onSettings: () => void = () => {}; onSound: (k: 'tap' | 'confirm' | 'deny') => void = () => {}; onTab: (t: Tab) => void = () => {};
  constructor(parent: HTMLElement, private p: ProfileStore) {
    this.root = el(`<div class="menu"><header class="nav"><h1>Breitseite</h1><nav class="glass">${TABS.map(([t, n]) => `<button data-tab="${t}" aria-label="${n}">${t === 'settings' ? `<i>${icon('gear', 20)}</i>` : ''}<span>${n}</span></button>`).join('')}</nav><div class="purse glass"><span data-league></span><span data-credits></span></div></header><main></main></div>`);
    this.body = $(this.root, 'main'); parent.append(this.root);
    this.root.addEventListener('click', (e) => this.click(e)); this.root.addEventListener('input', (e) => this.input(e));
  }
  setThumbs(t: Record<string, string>) { this.thumbs = t; this.render(); }
  get hero() { return this.tab === 'battle' || this.tab === 'paint'; }
  /** Kurze Meldung über dem Menü. */
  toast(html: string) { const t = el(`<div class="toast glass" role="status">${html}</div>`); this.root.append(t); setTimeout(() => t.classList.add('out'), 6500); setTimeout(() => t.remove(), 7000); }
  show(v: boolean) { this.root.hidden = !v; if (v) this.render(); }
  private get sel() { return this.p.data.selected; }

  render() {
    const d = this.p.data, l = leagueOf(d.rank);
    this.root.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.tab === this.tab)));
    $(this.root, '[data-league]').innerHTML = `<i style="background:${LEAGUES[l].color}"></i>${LEAGUES[l].name} · ${num(d.rank)}`; $(this.root, '[data-credits]').textContent = `${num(d.credits)} Taler`;
    this.root.dataset.view = this.tab; this.body.innerHTML = { battle: () => this.battle(), goals: () => this.goals(), yard: () => this.yard(), paint: () => this.cosmetics(), rank: () => this.ranking(), settings: () => this.settings() }[this.tab]();
    this.body.querySelectorAll<HTMLCanvasElement>('canvas[data-map]').forEach((c) => mapSketch(c, getMap(c.dataset.map!))); this.body.querySelectorAll<HTMLCanvasElement>('canvas[data-flag]').forEach((c) => drawFlag(c.getContext('2d')!, c.dataset.flag!, c.width, c.height));
    if (this.tab === 'yard') this.links();
    this.onTab(this.tab);
  }

  private shipRow() {
    return `<section class="ships" role="listbox" aria-label="Schiff wählen">${SHIPS.filter((s) => s.playable).map((s) => {
      const ok = this.p.unlocked(s.id), need = s.unlockXp - this.p.classXp(s.class);
      return `<button class="ship glass" data-ship="${s.id}" role="option" aria-selected="${s.id === this.sel}" ${ok ? '' : 'data-locked'}>${this.thumbs[s.id] ? `<img src="${this.thumbs[s.id]}" alt="">` : '<span class="ph"></span>'}<b>${esc(s.name)}</b><small>${ok ? CLASS_NAMES[s.class] : `${icon('lock', 13)} ${num(need)} XP`}</small></button>`;
    }).join('')}</section>`;
  }
  private tasks() {
    const g = this.p.data.goals; rollDay(g); const list = tasksOf(g.day || dayKey());
    return { list: list.map((q) => { const v = Math.min(q.target, g.daily[q.id] ?? 0), ok = v >= q.target; return `<li class="${ok ? 'done' : ''}"><b>${ok ? icon('check', 15) : ''}${esc(q.name)}</b><small>${ok ? 'geschafft' : `${num(v)} von ${num(q.target)}`} · ${num(q.reward)} Taler</small><i><u style="width:${(100 * v) / q.target}%"></u></i></li>`; }).join(''), done: list.filter((q) => (g.daily[q.id] ?? 0) >= q.target).length };
  }
  private goals() {
    const g = this.p.data.goals, t = this.tasks(), open = GOALS.map((q) => ({ q, v: Math.min(q.target, progressOf(g, q.id)), ok: g.done.includes(q.id) })).sort((a, b) => +a.ok - +b.ok || b.v / b.q.target - a.v / a.q.target);
    return `<div class="goals"><section class="glass box today"><h2>Heutige Einsätze</h2><ul class="tasks">${t.list}</ul><p class="note">${t.done === 3 ? 'Alle geschafft. ' : `Alle drei zusammen bringen ${DAILY_BONUS} Taler extra. `}Um Mitternacht kommen neue Einsätze, verpasste Tage kosten nichts.</p></section>
      <section class="glass box feats"><header><h2>Erfolge</h2><span>${g.done.length} von ${GOALS.length}</span></header><ul>${open.map(({ q, v, ok }) => `<li class="${ok ? 'done' : ''}"><span class="medal">${icon(ok ? 'check' : 'star', 20)}</span><div><b>${esc(q.name)}</b><small>${esc(q.text)}</small>${q.prize ? `<small class="prize">${ok ? 'Erhalten' : 'Schaltet frei'}: ${esc(q.prize)}</small>` : ''}${!ok && q.target > 1 ? `<i><u style="width:${(100 * v) / q.target}%"></u></i>` : ''}</div><em>${ok ? 'erreicht' : q.target > 1 ? `${num(v)} / ${num(q.target)}` : `${num(q.reward)} Taler`}</em></li>`).join('')}</ul></section></div>`;
  }
  private battle() {
    const d = this.p.data, s = getShip(this.sel), L = d.last, sp = buildSpec(s.id, this.p.ship(s.id).modules);
    return `<div class="battle"><section class="hero"><p>${CLASS_NAMES[s.class]}</p><h2>${esc(s.name)}</h2><p class="desc">${esc(s.description)}</p>
      <ul class="traits">${s.strengths.map((t) => `<li>${icon('check', 14)}${esc(t)}</li>`).join('')}${s.weaknesses.map((t) => `<li class="weak">${esc(t)}</li>`).join('')}</ul></section>
      <section class="glass box daily"><h3>Heutige Einsätze</h3><ul class="tasks">${this.tasks().list}</ul></section>
      <aside class="setup"><section class="glass box"><h3>Modus</h3><div class="modes">${MODES.map((m) => `<button data-mode="${m.id}" aria-pressed="${m.id === L.mode}"><b>${m.name}</b><small>${m.text}</small></button>`).join('')}</div></section>
        <section class="glass box"><h3>Einsatzgebiet</h3><div class="maps">${MAPS.map((m) => `<button data-mapid="${m.id}" aria-pressed="${m.id === L.map}"><canvas data-map="${m.id}" width="300" height="190"></canvas><b>${esc(m.name)}</b></button>`).join('')}</div><p class="note">${esc(getMap(L.map).description)}</p></section>
        <section class="glass box line"><div class="seg" role="group" aria-label="Gegnerstärke">${DIFF.map((q) => `<button data-diff="${q.id}" aria-pressed="${q.id === L.difficulty}">${q.name}</button>`).join('')}</div><label>Teamgröße <select id="teamSize" data-team>${[3, 4, 6, 8].map((n) => `<option value="${n}" ${n === L.teamSize ? 'selected' : ''}>${n} gegen ${n}</option>`).join('')}</select></label></section>
        <button class="btn go" data-go>Gefecht starten</button></aside>
      <section class="glass box specs">${this.specs(sp)}</section>${this.shipRow()}</div>`;
  }
  private specs(sp: ShipSpec, base?: ShipSpec) {
    const f = (n: string, v: number, max: number, t: string, b?: number) => `<div><span>${n}</span><i><u style="width:${Math.min(100, (100 * v) / max)}%"></u>${b !== undefined && Math.abs(b - v) > 1e-6 ? `<s style="left:${Math.min(100, (100 * b) / max)}%"></s>` : ''}</i><b>${t}</b></div>`, m = sp.main, bm = base?.main;
    return [f('Struktur', sp.durability.hp, 82000, num(sp.durability.hp), base?.durability.hp), f('Gürtelpanzer', sp.durability.armor.belt, 400, `${Math.round(sp.durability.armor.belt)} mm`, base?.durability.armor.belt),
      m ? f('Geschütze', m.turrets.reduce((n, t) => n + t.barrels, 0) * m.ap.damage, 110000, `${m.turrets.reduce((n, t) => n + t.barrels, 0)} × ${m.caliber} mm`) : f('Flugzeuge', sp.squadrons.reduce((n, q) => n + q.planes, 0), 22, `${sp.squadrons.reduce((n, q) => n + q.planes, 0)}`),
      m ? f('Reichweite', m.range, 14000, `${km(m.range)} km`, bm?.range) : '', m ? f('Nachladen', 1 / m.reload, 0.28, `${dec(m.reload)} s`, bm ? 1 / bm.reload : undefined) : '',
      f('Fahrt', sp.movement.maxSpeedKn, 42, `${Math.round(sp.movement.maxSpeedKn)} kn`, base?.movement.maxSpeedKn), f('Ruder', 1 / sp.movement.rudderShift, 0.4, `${dec(sp.movement.rudderShift)} s`, base ? 1 / base.movement.rudderShift : undefined),
      sp.torpedoes ? f('Torpedos', sp.torpedoes.launchers.reduce((n, l) => n + l.tubes, 0), 12, `${sp.torpedoes.launchers.reduce((n, l) => n + l.tubes, 0)} Rohre, ${km(sp.torpedoes.range)} km`) : '', sp.mines ? f('Minen', sp.mines.count * sp.mines.charges, 12, `${sp.mines.charges} × ${sp.mines.count} Stück`) : '', f('Flugabwehr', sp.antiAir.dps, 150, num(sp.antiAir.dps), base?.antiAir.dps), f('Tarnung', 14000 - sp.concealment, 10000, `${km(sp.concealment)} km`)].join('');
  }
  private yard() {
    const id = this.sel, p = this.p.ship(id), s = getShip(id), base = buildSpec(id, []), sp = buildSpec(id, p.modules);
    return `<div class="yard"><section class="glass box tree"><header><h2>Forschung ${esc(s.name)}</h2><span class="xp">${num(p.xp)} XP</span></header><div class="grid"><svg class="links" aria-hidden="true"></svg>
      ${RESEARCH.branches.map((b, x) => `<h3 style="grid-area:1/${x + 1}">${b.name}</h3>`).join('')}
      ${RESEARCH.nodes.map((n) => { const st = this.p.nodeState(id, n.id), x = RESEARCH.branches.findIndex((b) => b.id === n.branch); return `<button class="node ${st}" data-node="${n.id}" style="grid-area:${n.tier + 1}/${x + 1}"><b>${esc(n.name)}</b><small>${esc(n.effect)}</small><em>${st === 'owned' ? `${icon('check', 14)} eingebaut` : st === 'locked' ? `${icon('lock', 13)} ${num(n.cost)} XP` : `${num(n.cost)} XP`}</em></button>`; }).join('')}</div></section>
      <section class="glass box specs"><h2>Werte</h2>${this.specs(sp, base)}<p class="note">Der Strich markiert den Wert ohne Module.</p></section>${this.shipRow()}</div>`;
  }
  private links() {
    const svg = $<SVGSVGElement>(this.body, '.links'); if (!svg) return; const r = svg.getBoundingClientRect(); if (!r.width) return;
    const at = (id: string) => $(this.body, `[data-node="${id}"]`).getBoundingClientRect(), own = this.p.ship(this.sel).modules; svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
    svg.innerHTML = RESEARCH.nodes.flatMap((n) => n.requires.map((q) => { const a = at(q), b = at(n.id), x1 = a.x + a.width / 2 - r.x, y1 = a.bottom - r.y, x2 = b.x + b.width / 2 - r.x, y2 = b.y - r.y, m = (y1 + y2) / 2; return `<path d="M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}" class="${own.includes(q) ? 'on' : ''}"/>`; })).join('');
  }
  private cosmetics() {
    const p = this.p.ship(this.sel), tile = (kind: 'paint' | 'flag', id: string, name: string, cost: number, league: number, art: string, goal?: string) => { const st = this.p.cosmeticState(kind, id), on = p[kind] === id; return `<button class="swatch ${st}" data-cos="${kind}:${id}" aria-pressed="${on}">${art}<b>${esc(name)}</b><small>${on ? 'angebracht' : st === 'owned' ? 'im Besitz' : st === 'locked' ? (goal ? `Erfolg ${esc(GOALS.find((q) => q.id === goal)!.name)}` : `ab ${LEAGUES[league].name}`) : `${num(cost)} Taler`}</small></button>`; };
    const bg = (a: string, b: string, n: number) => (n === 0 ? `linear-gradient(${a} 60%,${b})` : n === 2 ? `repeating-linear-gradient(60deg,${a} 0 11px,${b} 11px 22px)` : n === 3 ? `linear-gradient(105deg,${a} 40%,${b} 40% 50%,${a} 50% 56%,${b} 56% 66%,${a} 66%)` : n === 4 ? `radial-gradient(circle at 20% 120%,${b} 38%,transparent 39%),radial-gradient(circle at 75% 130%,${b} 48%,transparent 49%),${a}` : `linear-gradient(125deg,${a} 32%,${b} 32% 52%,${a} 52% 70%,${b} 70%)`);
    return `<div class="paint"><section class="glass box"><h2>Anstrich</h2><div class="swatches">${PAINTS.map((q) => tile('paint', q.id, q.name, q.cost, q.league, `<span class="chip" style="background:${bg(q.base, q.secondary, q.pattern)}"></span>`, q.goal)).join('')}</div><h2>Flagge</h2><div class="swatches">${FLAGS.map((q) => tile('flag', q.id, q.name, q.cost, q.league, `<canvas data-flag="${q.id}" width="160" height="96"></canvas>`, q.goal)).join('')}</div><p class="note">Anstriche und Flaggen verändern nur das Aussehen.</p></section>${this.shipRow()}</div>`;
  }
  private ranking() {
    const d = this.p.data, t = d.totals, l = leagueOf(d.rank), nx = LEAGUES[l + 1], board = this.p.leaderboard(), me = board.findIndex((e) => e.me), vis = board.filter((_, i) => i < 5 || Math.abs(i - me) < 4);
    const stat = (n: string, v: string) => `<div class="glass box stat"><b>${v}</b><span>${n}</span></div>`;
    return `<div class="rank"><section class="glass box league" style="--lc:${LEAGUES[l].color}"><p>Liga</p><h2>${LEAGUES[l].name}</h2><div class="bar"><u style="width:${nx ? (100 * (d.rank - LEAGUES[l].min)) / (nx.min - LEAGUES[l].min) : 100}%"></u></div><p>${nx ? `Noch ${num(nx.min - d.rank)} Punkte bis ${nx.name}` : 'Höchste Liga erreicht'}</p></section>
      ${stat('Versenkungen', num(t.sinks))}${stat('Trefferquote', t.shots ? `${((100 * t.hits) / t.shots).toFixed(1).replace('.', ',')} %` : '–')}${stat('Schaden gesamt', num(t.damage))}${stat('Mittlere Überlebenszeit', t.battles ? clock(t.alive / (t.deaths + t.battles)) : '–')}${stat('Siege', t.battles ? `${t.wins} von ${t.battles}` : '–')}${stat('Bestes Gefecht', num(t.bestDamage))}
      <section class="glass box board"><h2>Rangliste</h2><table><tbody>${vis.map((e) => `<tr class="${e.me ? 'me' : ''}"><td>${e.place}</td><td>${esc(e.name)}</td><td>${LEAGUES[leagueOf(e.rank)].name}</td><td>${num(e.rank)}</td></tr>`).join('')}</tbody></table><p class="note">Lokale Rangliste. Alle anderen Einträge sind simulierte KI-Kapitäne.</p></section>
      <section class="glass box hist"><h2>Letzte Gefechte</h2>${d.history.length ? `<table><tbody>${d.history.slice(0, 8).map((h) => `<tr><td class="${h.result}">${{ win: 'Sieg', loss: 'Niederlage', draw: 'Remis' }[h.result]}</td><td>${esc(SHIPS.find((s) => s.id === h.ship)?.name ?? '')}<small>${MODES.find((m) => m.id === h.mode)?.name}, ${esc(MAPS.find((m) => m.id === h.map)?.name ?? '')}</small></td><td>${num(h.damage)}</td><td>${h.rank >= 0 ? '+' : '−'}${Math.abs(h.rank)}</td></tr>`).join('')}</tbody></table>` : '<p>Nach dem ersten Gefecht steht hier deine Bilanz.</p>'}</section></div>`;
  }
  settings(inGame = false) {
    const s = this.p.data.settings, sw = (k: string, n: string, t: string, v: boolean) => `<label class="opt"><span><b>${n}</b><small>${t}</small></span><input type="checkbox" id="set-${k}" data-set="${k}" ${v ? 'checked' : ''}></label>`, rg = (k: string, n: string, v: number, a: number, b: number) => `<label class="opt"><span><b>${n}</b></span><input type="range" id="set-${k}" data-set="${k}" min="${a}" max="${b}" step="0.05" value="${v}"></label>`;
    return `<div class="settings"><section class="glass box"><h2>Grafik</h2><div class="opt"><span><b>Qualität</b><small>${['Für schwache Geräte: kein Schatten, wenig Partikel', 'Ausgewogen, für Tablets und ältere Laptops', 'Schatten, Leuchten, volle Wasserdetails', 'Höchste Auflösung und Partikeldichte'][s.quality]}</small></span><div class="seg">${QUALITY_NAMES.map((n, i) => `<button data-q="${i}" aria-pressed="${i === s.quality}">${n}</button>`).join('')}</div></div>${sw('adaptive', 'Dynamische Auflösung', 'Senkt die Auflösung, wenn die Bildrate fällt', s.adaptive)}${sw('shake', 'Kameraerschütterung', 'Salven und Treffer bewegen die Kamera', s.shake)}</section>
      <section class="glass box"><h2>Steuerung und Ton</h2>${rg('volume', 'Lautstärke', s.volume, 0, 1)}${rg('music', 'Musik', s.music, 0, 1)}${'vibrate' in navigator && matchMedia('(pointer: coarse)').matches ? sw('haptics', 'Vibration', 'Spürbare Treffer und Salven auf dem Handy', s.haptics) : ''}${rg('sensitivity', 'Empfindlichkeit', s.sensitivity, 0.3, 2.5)}${sw('rangeAssist', 'Entfernungshilfe', 'Stellt die Entfernung am erfassten Ziel nach, der seitliche Vorhalt bleibt dir überlassen', s.rangeAssist)}${sw('invertY', 'Vertikale umkehren', 'Maus nach oben verkürzt die Entfernung', s.invertY)}</section>
      <section class="glass box keys"><h2>Touch</h2><dl>${TOUCH_HELP.map(([k, t]) => `<div><dt>${k}</dt><dd>${t}</dd></div>`).join('')}</dl></section>
      <section class="glass box keys"><h2>Tasten</h2><dl>${KEY_HELP.map(([k, t]) => `<div><dt>${k}</dt><dd>${t}</dd></div>`).join('')}</dl><p class="note">Gamepad: linker Stick Ruder, Steuerkreuz Fahrt, rechter Stick zielen, RT feuern, LT Geschützansicht, A Fähigkeit, B Schadensabwehr, X Waffe, Y Kamera.</p></section>${inGame ? '' : '<section class="glass box"><h2>Spielstand</h2><label class="opt"><span><b>Kapitänsname</b><small>Steht im Gefecht und in der Rangliste</small></span><input type="text" id="set-name" data-name maxlength="18" value="${esc(this.p.data.name)}"></label><div class="opt"><span><b>Zurücksetzen</b><small>Löscht Fortschritt, Module und Rang in diesem Browser</small></span><button class="btn small ghost" data-reset>Zurücksetzen</button></div></section>'}</div>`;
  }

  private click(e: Event) {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button'); if (!t) return; const d = t.dataset, L = this.p.data.last; let s: 'tap' | 'confirm' | 'deny' = 'tap';
    if (d.tab) this.tab = d.tab as Tab;
    else if (d.ship) { if (!this.p.unlocked(d.ship)) { this.onSound('deny'); return; } this.p.data.selected = d.ship; this.p.save(); this.onShip(); }
    else if (d.mode) L.mode = d.mode as ModeId; else if (d.mapid) L.map = d.mapid; else if (d.diff) L.difficulty = d.diff as Difficulty;
    else if (d.go !== undefined) { this.onSound('confirm'); this.p.save(); this.onStart(); return; }
    else if (d.node) s = this.p.research(this.sel, d.node) ? 'confirm' : 'deny';
    else if (d.cos) { const [k, id] = d.cos.split(':'); s = this.p.applyCosmetic(k as 'paint' | 'flag', id) ? 'confirm' : 'deny'; this.onShip(); }
    else if (d.q) { this.p.data.settings.quality = +d.q; this.onSettings(); }
    else if (d.reset !== undefined) { if (t.dataset.sure) { this.p.reset(); this.onShip(); this.onSettings(); } else { t.dataset.sure = '1'; t.textContent = 'Wirklich löschen?'; this.onSound('deny'); return; } }
    else return;
    this.onSound(s); this.p.save(); const row = this.body.querySelector('.ships')?.scrollLeft ?? 0, top = this.root.scrollTop; this.render(); const r2 = this.body.querySelector('.ships'); if (r2) r2.scrollLeft = row; this.root.scrollTop = d.tab ? 0 : top;
  }
  input(e: Event) {
    const t = e.target as HTMLInputElement; if (t.dataset.team !== undefined) { this.p.data.last.teamSize = +t.value; this.p.save(); return; }
    if (t.dataset.name !== undefined) { this.p.data.name = t.value.trim() || 'Kapitän'; this.p.save(); return; }
    const k = t.dataset.set as keyof typeof this.p.data.settings | undefined; if (!k) return; (this.p.data.settings as unknown as Record<string, unknown>)[k] = t.type === 'checkbox' ? t.checked : +t.value; this.p.save(); this.onSettings();
  }
}

/** Abschlussbild mit Belohnungen. */
export function resultScreen(w: World, r: Rewards | null, result: 'win' | 'loss' | 'draw'): HTMLElement {
  const s = w.player!, t = s.stats, stat = (n: string, v: string) => `<div><b>${v}</b><span>${n}</span></div>`, dl = r ? r.rankAfter - r.rankBefore : 0;
  return el(`<div class="overlay"><div class="result glass ${result}"><header><h2>${{ win: 'Sieg', loss: 'Niederlage', draw: 'Unentschieden' }[result]}</h2><p>${esc(w.over!.reason)}. ${w.mode.waves ? `${w.mode.repelled} von ${w.mode.waves} Wellen abgewehrt, ${w.mode.guard.filter((q) => q.alive).length} von ${w.mode.guard.length} Versorgern gerettet.` : `Endstand ${num(w.mode.score[0])} zu ${num(w.mode.score[1])} nach ${clock(Math.min(w.duration, w.endedAt || w.time))} Minuten.`}</p></header>
    <div class="stats">${stat('Schaden', num(t.damage))}${stat('Versenkt', String(t.sinks))}${stat('Trefferquote', t.shots ? `${Math.round((100 * t.hits) / t.shots)} %` : 'keine')}${stat('Zitadellen', String(t.citadels))}${s.spec.mines ? stat('Minentreffer', String(t.mineHits)) : stat('Torpedotreffer', String(t.torpedoHits))}${stat('Überlebenszeit', clock(t.aliveTime / (t.deaths + 1)))}</div>
    ${r ? `<div class="gain"><ul>${r.parts.map((p) => `<li><span>${p.label}</span><b>+${num(p.xp)}</b></li>`).join('')}</ul><div class="sum"><b>+${num(r.xp)} XP</b><span>+${num(r.credits)} Taler</span><span class="${dl < 0 ? 'neg' : ''}">${LEAGUES[leagueOf(r.rankAfter)].name}, ${dl >= 0 ? '+' : '−'}${Math.abs(dl)} Rangpunkte</span>${leagueOf(r.rankAfter) > leagueOf(r.rankBefore) ? `<strong>Aufstieg in ${LEAGUES[leagueOf(r.rankAfter)].name}</strong>` : ''}${r.unlocked.map((id) => `<strong>${esc(getShip(id).name)} freigeschaltet</strong>`).join('')}</div></div>${r.news.length ? `<ul class="news">${r.news.map((n) => `<li>${icon(n.daily ? 'check' : 'star', 18)}<span><b>${esc(n.name)}</b><small>${n.daily ? 'Tageseinsatz' : 'Erfolg'}${n.prize ? `, ${esc(n.prize)} freigeschaltet` : ''}</small></span><em>+${num(n.reward)} Taler</em></li>`).join('')}</ul>` : ''}` : ''}
    <div class="scroll">${scoreTable(w, s)}</div><footer><button class="btn ghost" data-r="home">Zum Hafen</button><button class="btn" data-r="again">Nächstes Gefecht</button></footer></div></div>`);
}
