import * as THREE from 'three';
import { BALANCE } from '../config/balancing';
import { CLASS_NAMES } from '../config/registry';
import type { SquadronType } from '../config/types';
import { DEG, TAU, bearing, clamp, dirX, dirZ, dist2, wrap } from '../core/math';
import { halfBreadth } from '../core/hull';
import { TELEGRAPH, type PlayerController } from '../app/player';
import type { Action } from '../input/controls';
import type { CameraRig } from '../render/cameraRig';
import type { ShipView } from '../render/shipView';
import type { Ship, SimEvent } from '../sim/entities';
import { dropAhead } from '../sim/squadrons';
import type { World } from '../sim/world';
import { $, clock, dec, el, esc, glyphPath, glyphSvg, icon, km, num } from './dom';
import { ACCENT, ALLY, FOE, drawMap, terrainImage } from './minimap';

const SQ: Record<SquadronType, string> = { recon: 'Aufklärer', dive: 'Sturzbomber', torpedo: 'Torpedobomber', fighter: 'Jäger' };
const ABILITY = { repair: 'Reparaturtrupp', smoke: 'Rauchwand', hydro: 'Horchgerät', fighters: 'Jagdschutz', overdrive: 'Kesselüberlast' };
const RESULT = { citadel: 'Zitadelle', penetration: 'Durchschlag', overpenetration: 'Überdurchschlag', ricochet: 'Abgeprallt', shatter: 'Kein Durchschlag' };
const STATUS = { fire: 'Feuer an Bord', flood: 'Wassereinbruch', rudder: 'Ruderausfall', engine: 'Maschinenschaden', turret: 'Turm ausgefallen', turretLost: 'Turm zerstört' };
const ZONES = { bow: 'Bug', mid: 'Mittschiffs', stern: 'Heck', super: 'Aufbauten', turret: 'Turm' };

interface Float { x: number; y: number; z: number; text: string; t: number; hot: boolean }

export class Hud {
  readonly root: HTMLElement; private cv: HTMLCanvasElement; private g: CanvasRenderingContext2D; private mini: CanvasRenderingContext2D; private sil: CanvasRenderingContext2D; private comp: CanvasRenderingContext2D;
  private base: HTMLCanvasElement; private full: HTMLElement; private fullCtx: CanvasRenderingContext2D; mapOpen = false; scoreOpen = false;
  private v = new THREE.Vector3(); private floats: Float[] = []; private hitFlash = 0; private hitHot = false; private slow = 0; private W = 0; private H = 0; private dpr = 1;
  private ribbonSum = new Map<string, { n: number; dmg: number; el: HTMLElement; t: number }>(); private hurt: { a: number; t: number }[] = []; private readyPrev = 0; private hint: HTMLElement; private hintUntil = 0;
  onAction: (a: Action) => void = () => {}; onReady: () => void = () => {}; onTouch: (k: 'rudder' | 'fire' | 'boost', v: number) => void = () => {}; onLook: (dx: number, dy: number) => void = () => {};

  constructor(parent: HTMLElement, private w: World, private pc: PlayerController, private rig: CameraRig, private view: (s: Ship) => ShipView | undefined, private touch: boolean) {
    const s = pc.ship, sp = s.spec, cvn = sp.squadrons.length > 0;
    const slots = cvn ? sp.squadrons.map((q, i) => ({ k: `weapon${i + 1}`, key: i + 1, ic: q.type === 'torpedo' ? 'torpedo' : q.type, n: SQ[q.type] }))
      : [{ k: 'weapon1', key: 1, ic: 'ap', n: 'Panzergranate' }, { k: 'weapon2', key: 2, ic: 'he', n: 'Sprenggranate' }, ...(sp.torpedoes ? [{ k: 'weapon3', key: 3, ic: 'torpedo', n: 'Torpedos' }] : sp.mines ? [{ k: 'weapon3', key: 3, ic: 'mine', n: 'Minensperre' }] : [])];
    this.root = el(`<div class="hud${touch ? ' touch' : ''}">
      <canvas class="marks"></canvas>
      <div class="top"><div class="score glass"><div class="team ally"><b data-s0>0</b><i><u data-b0></u></i></div><div class="mid"><span data-clock></span><div class="caps" data-caps></div></div><div class="team foe"><b data-s1>0</b><i><u data-b1></u></i></div></div>
        <canvas class="compass" width="720" height="64"></canvas></div>
      <div class="boss" data-boss hidden><div class="row"><b></b><span></span></div><div class="bar"><u></u>${BALANCE.boss.phases.map((p) => `<s style="left:${p * 100}%"></s>`).join('')}</div></div>
      <div class="banner" data-banner hidden><b></b><span></span></div>
      <div class="feed" data-feed></div><div class="ribbons" data-ribbons></div>
      <div class="hint glass" data-hint hidden></div>
      <div class="status glass"><div class="row"><span class="name">${glyphSvg(sp.class, 18)}${esc(sp.name)}</span><span class="hp" data-hp></span></div><div class="bar"><s data-heal></s><u data-bar></u></div>
        <canvas class="sil" width="600" height="150"></canvas><div class="fx" data-fx></div>
        <div class="row drive"><div class="tele" data-tele>${TELEGRAPH.map((t, i) => `<i data-i="${i}" title="${t.n}"></i>`).join('')}</div><span data-speed></span><div class="rud"><u data-rud></u></div></div></div>
      <div class="arms">${slots.map((q) => `<button class="arm glass" data-a="${q.k}"><kbd>${q.key}</kbd>${icon(q.ic, 26)}<span>${q.n}</span><em data-c="${q.k}"></em></button>`).join('')}
        <span class="gap"></span><button class="arm glass" data-a="ability"><kbd>F</kbd>${icon(sp.ability.type, 26)}<span>${ABILITY[sp.ability.type]}</span><em data-c="ability"></em></button>
        <button class="arm glass" data-a="damageControl"><kbd>R</kbd>${icon('dc', 26)}<span>Schadensabwehr</span><em data-c="damageControl"></em></button></div>
      <div class="mini glass"><canvas width="440" height="440"></canvas><div class="wx" data-wx></div></div>
      <div class="dead glass" data-dead hidden></div>
      <div class="fullmap" hidden><div class="glass"><header><b>Übersichtskarte</b><span>Tippen setzt einen Kurs, das Schiff fährt ihn selbst ab</span><button class="btn small" data-close>Schließen</button></header><canvas width="1200" height="1200"></canvas></div></div>
      <div class="table glass" data-table hidden></div>
      ${touch ? `<div class="tpad"><button data-t="up" aria-label="Schneller">＋</button><button data-t="down" aria-label="Langsamer">－</button></div><div class="tsteer" data-steer><u></u></div><button class="tfire" data-fire>Feuer</button><div class="tutil"><button data-a="gunView" aria-label="Geschützansicht">${icon('scope')}</button><button data-a="camera" aria-label="Kamera">${icon('camera')}</button><button data-a="lock" aria-label="Ziel erfassen">${icon('lock')}</button><button data-a="recall" aria-label="Staffel zurückrufen" hidden>${icon('recon')}</button><button data-a="pause" aria-label="Pause">${icon('pause')}</button></div>` : ''}
    </div>`);
    parent.append(this.root);
    this.cv = $(this.root, '.marks'); this.g = this.cv.getContext('2d')!; this.mini = $<HTMLCanvasElement>(this.root, '.mini canvas').getContext('2d')!; this.sil = $<HTMLCanvasElement>(this.root, '.sil').getContext('2d')!; this.comp = $<HTMLCanvasElement>(this.root, '.compass').getContext('2d')!;
    this.full = $(this.root, '.fullmap'); this.fullCtx = $<HTMLCanvasElement>(this.full, 'canvas').getContext('2d')!; this.hint = $(this.root, '[data-hint]');
    this.base = terrainImage(w.terrain, 600);
    this.root.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]'); if (b) this.onAction(b.dataset.a as Action); });
    $(this.full, '[data-close]').addEventListener('click', () => this.onAction('map'));
    $(this.root, '.mini').addEventListener('click', () => this.onAction('map'));
    const fc = $<HTMLCanvasElement>(this.full, 'canvas');
    fc.addEventListener('click', (e) => { const r = fc.getBoundingClientRect(), S = w.map.size; if (!s.alive) return; s.cmd.waypoint = { x: ((e.clientX - r.left) / r.width) * 2 * S - S, z: ((e.clientY - r.top) / r.height) * 2 * S - S }; if (pc.step < 2) pc.step = 4; });
    if (touch) { this.bindTouch(); $(this.root, '.score').addEventListener('click', () => this.onAction('score')); }
    this.resize(); addEventListener('resize', this.resize);
  }
  private resize = () => { this.dpr = Math.min(devicePixelRatio, 2); this.W = innerWidth; this.H = innerHeight; this.cv.width = this.W * this.dpr; this.cv.height = this.H * this.dpr; };
  private bindTouch() {
    const st = $(this.root, '[data-steer]'), kn = $(st, 'u'), f = $(this.root, '[data-fire]');
    const mv = (e: PointerEvent) => { const r = st.getBoundingClientRect(), v = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1); kn.style.left = `${(v + 1) * 50}%`; this.onTouch('rudder', Math.abs(v) < 0.12 ? 0 : v); };
    st.addEventListener('pointerdown', (e) => { st.setPointerCapture(e.pointerId); mv(e); }); st.addEventListener('pointermove', (e) => { if (st.hasPointerCapture(e.pointerId)) mv(e); });
    const up = () => { kn.style.left = '50%'; this.onTouch('rudder', 0); }; st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
    // Halten feuert, Ziehen richtet dabei weiter
    let fx = 0, fy = 0;
    f.addEventListener('pointerdown', (e) => { e.preventDefault(); f.setPointerCapture(e.pointerId); fx = e.clientX; fy = e.clientY; f.classList.add('on'); this.onTouch('fire', 1); });
    f.addEventListener('pointermove', (e) => { if (!f.hasPointerCapture(e.pointerId)) return; this.onLook(e.clientX - fx, e.clientY - fy); fx = e.clientX; fy = e.clientY; });
    for (const n of ['pointerup', 'pointercancel']) f.addEventListener(n, () => { f.classList.remove('on'); this.onTouch('fire', 0); });
    this.root.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => { const up = b.dataset.t === 'up'; b.addEventListener('pointerdown', (e) => { e.preventDefault(); this.onAction(up ? 'throttleUp' : 'throttleDown'); if (up) this.onTouch('boost', 1); }); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, () => { if (up) this.onTouch('boost', 0); }); });
  }
  dispose() { removeEventListener('resize', this.resize); this.root.remove(); }

  // ---------------------------------------------------------------- Meldungen

  showHint(html: string, seconds: number) { this.hint.innerHTML = html; this.hint.hidden = false; this.hintUntil = this.w.time + seconds; }
  private bannerUntil = 0;
  /** Große Ansage in der Bildmitte, für Wellen und Endgegner. */
  banner(title: string, text: string, hot = false, seconds = 4.2) { const b = $(this.root, '[data-banner]'); $(b, 'b').textContent = title; $(b, 'span').textContent = text; b.classList.toggle('hot', hot); b.hidden = true; void b.offsetWidth; b.hidden = false; this.bannerUntil = this.w.time + seconds; this.root.classList.add('telling'); }
  private feed(html: string) { const f = $(this.root, '[data-feed]'), n = el(`<div>${html}</div>`); f.append(n); while (f.children.length > 5) f.firstElementChild!.remove(); setTimeout(() => n.classList.add('out'), 6500); setTimeout(() => n.remove(), 7000); }
  private ribbon(key: string, label: string, dmg: number, hot: boolean) {
    const box = $(this.root, '[data-ribbons]'); let r = this.ribbonSum.get(key);
    if (!r) { r = { n: 0, dmg: 0, el: el(`<div class="${hot ? 'hot' : ''}"><b></b><span></span></div>`), t: 0 }; box.append(r.el); this.ribbonSum.set(key, r); }
    r.n++; r.dmg += dmg; r.t = this.w.time; $(r.el, 'b').textContent = r.n > 1 ? `${label} ×${r.n}` : label; $(r.el, 'span').textContent = r.dmg >= 1 ? num(r.dmg) : '';
    r.el.classList.remove('pulse'); void r.el.offsetWidth; r.el.classList.add('pulse');
  }
  event(e: SimEvent) {
    const me = this.pc.ship, tn = (s: Ship) => `<span class="${s.team === me.team ? 'ally' : 'foe'}">${esc(s === me ? 'Du' : s.name)}</span>`;
    switch (e.type) {
      case 'hit':
        if (e.attacker === me) {
          if (e.secondary) { this.ribbon('sec', 'Sekundärtreffer', e.damage, false); break; }
          this.ribbon(e.result, RESULT[e.result], e.damage, e.result === 'citadel'); this.hitFlash = 1; this.hitHot = e.result === 'citadel';
          this.floats.push({ x: e.x, y: e.y + 14, z: e.z, text: e.damage >= 1 ? num(e.damage) : RESULT[e.result], t: 0, hot: e.result === 'citadel' || e.result === 'penetration' });
        } else if (e.ship === me) { this.hurt.push({ a: bearing(me.x, me.z, e.attacker.x, e.attacker.z), t: 1 }); if (e.result === 'citadel') this.feed(`<b class="hot">Zitadellentreffer</b> ${ZONES[e.zone]} −${num(e.damage)}`); }
        break;
      case 'torpedoHit': if (e.attacker === me) { this.ribbon('torp', 'Torpedotreffer', e.damage, true); this.floats.push({ x: e.x, y: 24, z: e.z, text: num(e.damage), t: 0, hot: true }); this.hitFlash = 1; this.hitHot = true; } if (e.ship === me) this.feed(`<b class="hot">Torpedotreffer</b> −${num(e.damage)}`); break;
      case 'mineHit': if (e.attacker === me) { this.ribbon('mine', 'Minentreffer', e.damage, true); this.floats.push({ x: e.x, y: 24, z: e.z, text: num(e.damage), t: 0, hot: true }); this.hitFlash = 1; this.hitHot = true; } if (e.ship === me) this.feed(`<b class="hot">Mine getroffen</b> −${num(e.damage)}`); break;
      case 'strike': { const h = e.hits.find((q) => q.ship === me); if (h) { this.hurt.push({ a: bearing(me.x, me.z, e.strike.owner.x, e.strike.owner.z), t: 1 }); this.feed(`<b class="hot">Trommelfeuer</b> −${num(h.damage)}`); } break; }
      case 'wave': if (e.boss) this.banner('Leviathan', 'Der letzte Angreifer läuft ein. Versenkt ihn!', true, 5.5); else this.banner(`Welle ${e.n} von ${e.total}`, `${e.ships} Angreifer im Anmarsch`); break;
      case 'waveClear': this.banner(`Welle ${e.n} abgewehrt`, 'Schiffe werden repariert'); break;
      case 'boss': this.banner(e.phase === 1 ? 'Panzerung aufgerissen' : 'Letztes Aufbäumen', e.phase === 1 ? 'Der Leviathan lädt schneller und feuert auf zwei Ziele' : 'Volle Fahrt und dreifaches Trommelfeuer', true); break;
      case 'bombHit': if (e.attacker === me) { this.ribbon('bomb', 'Bombentreffer', e.damage, true); this.floats.push({ x: e.x, y: e.y + 14, z: e.z, text: num(e.damage), t: 0, hot: true }); } break;
      case 'status': if (e.ship === me) this.feed(`<b class="hot">${STATUS[e.what]}</b>`); else if (e.attacker === me) this.ribbon(`s${e.what}`, STATUS[e.what], 0, false); break;
      case 'sunk': this.feed(e.by === me ? `Du hast ${tn(e.ship)} versenkt` : e.by && e.ship === me ? `${tn(e.by)} hat dich versenkt` : e.by ? `${tn(e.by)} versenkt ${tn(e.ship)}` : `${tn(e.ship)} gesunken`); if (e.by === me) this.ribbon('sink', 'Versenkt', 0, true); break;
      case 'planeDown': if (e.by === me) this.ribbon('plane', 'Flugzeug abgeschossen', 0, false); break;
      case 'capture': this.feed(e.team === -1 ? `Punkt ${esc(e.point)} neutralisiert` : `<span class="${e.team === me.team ? 'ally' : 'foe'}">Punkt ${esc(e.point)} ${e.team === me.team ? 'eingenommen' : 'verloren'}</span>`); break;
      case 'squadron': if (e.ship === me) { if (e.what === 'ready') this.feed(`${SQ[e.kind]} startbereit`); if (e.what === 'lost') this.feed(`<b class="hot">${SQ[e.kind]} verloren</b>`); } break;
      case 'collision': if (e.ship === me) this.feed('<b class="hot">Grundberührung oder Kollision</b>'); break;
    }
  }

  // ---------------------------------------------------------------- Bild für Bild

  private project(x: number, y: number, z: number): { x: number; y: number; ok: boolean } {
    const v = this.v.set(x, y, z).project(this.rig.camera); return { x: (v.x * 0.5 + 0.5) * this.W, y: (-v.y * 0.5 + 0.5) * this.H, ok: v.z < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.3 };
  }
  update(dt: number) {
    this.slow -= dt; this.hitFlash = Math.max(0, this.hitFlash - dt * 2.6);
    if (this.slow <= 0) { this.slow = 0.1; this.panels(); }
    this.marks(dt); this.compass();
  }

  private marks(dt: number) {
    const g = this.g, w = this.w, pc = this.pc, me = pc.ship, team = me.team, gun = this.rig.mode === 'gun', small = this.W < 760;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, this.W, this.H); g.textAlign = 'center'; g.lineJoin = 'round';
    const cx = this.W / 2, cy = this.H / 2, font = (s: number, k = 500) => { g.font = `${k} ${s}px -apple-system, "SF Pro Text", Inter, system-ui, sans-serif`; };
    const text = (s: string, x: number, y: number, c: string) => { g.lineWidth = 3; g.strokeStyle = 'rgba(4,10,16,.55)'; g.strokeText(s, x, y); g.fillStyle = c; g.fillText(s, x, y); };
    if (gun && !this.pc.squad) { const r = Math.max(this.W, this.H) * 0.62, v = g.createRadialGradient(cx, cy, r * 0.62, cx, cy, r); v.addColorStop(0, 'rgba(2,6,10,0)'); v.addColorStop(1, 'rgba(2,6,10,.62)'); g.fillStyle = v; g.fillRect(0, 0, this.W, this.H); }

    for (const p of w.mode.points) { const q = this.project(p.x, 70, p.z); if (!q.ok) continue; const c = p.owner === -1 ? '#ffffff' : p.owner === team ? ALLY : FOE; g.globalAlpha = 0.85; g.strokeStyle = c; g.lineWidth = 1.5; g.save(); g.translate(q.x, q.y); g.rotate(TAU / 8); g.strokeRect(-10, -10, 20, 20); g.restore(); font(13, 650); text(p.id, q.x, q.y + 5, c); font(12); text(`${km(dist2(me.x, me.z, p.x, p.z))} km`, q.x, q.y + 30, '#fff'); g.globalAlpha = 1; }

    // Schiffe
    const labels: [number, number, number][] = [], fits = (x: number, y: number, half: number) => { for (const [a, b, c] of labels) if (Math.abs(a - x) < c + half && Math.abs(b - y) < 14) return false; labels.push([x, y, half]); return true; };
    const list = w.ships.filter((s) => s !== me && s.alive && s.visible[team]).map((s) => ({ s, d: dist2(me.x, me.z, s.x, s.z) })).sort((a, b) => b.d - a.d);
    // Beschriftung zuerst für das Ziel, dann von nah nach fern; Überlappendes entfällt
    const named = new Set<Ship>(); for (const { s } of [...list].reverse().sort((a, b) => +(b.s === pc.target) - +(a.s === pc.target))) { const p = this.view(s)?.pose ?? s, q = this.project(p.x, s.spec.hull.freeboard + s.spec.superHitbox.height + 14, p.z); if (q.ok && fits(q.x, q.y, s.team === team ? 36 : 28)) named.add(s); }
    for (const { s, d } of list) {
      const p = this.view(s)?.pose ?? s, q = this.project(p.x, s.spec.hull.freeboard + s.spec.superHitbox.height + 14, p.z), foe = s.team !== team, c = foe ? FOE : ALLY, tgt = s === pc.target;
      if (!q.ok) { if (tgt) this.edgeArrow(g, s, cx, cy, ACCENT); continue; }
      g.globalAlpha = foe || tgt ? 1 : 0.7; const y = q.y - 8; g.save(); g.translate(q.x - (small ? 8 : 9), y - 26); g.scale(small ? 0.68 : 0.76, small ? 0.68 : 0.76); g.fillStyle = 'rgba(4,10,16,.45)'; g.translate(1, 1); g.fill(glyphPath(s.spec.class), 'evenodd'); g.translate(-1, -1); g.fillStyle = c; g.fill(glyphPath(s.spec.class), 'evenodd'); g.restore();
      const bw = tgt ? 74 : 46; g.fillStyle = 'rgba(4,10,16,.55)'; g.fillRect(q.x - bw / 2 - 1, y - 3, bw + 2, 5); g.fillStyle = c; g.fillRect(q.x - bw / 2, y - 2, (bw * s.hp) / s.maxHp, 3);
      font(12, 580); if (named.has(s) && (tgt || !small)) text(foe ? `${km(d)} km` : s.name, q.x, y + 14, '#fff'); if (tgt) { font(13, 620); text(s.spec.boss ? s.name : `${s.spec.name} · ${s.name}`, q.x, y - 34, '#fff'); }
      if (s.fires.length || s.floods.length) { g.fillStyle = ACCENT; for (let i = 0; i < s.fires.length + s.floods.length; i++) { g.beginPath(); g.arc(q.x + bw / 2 + 6 + i * 6, y - 0.5, 2, 0, TAU); g.fill(); } }
      g.globalAlpha = 1;
    }

    this.strikes(g, text, font); this.minesOnWater(g, me, team);
    // Warnungen: die dringendste zuerst
    let danger = false;
    for (const t of w.torpedoes) {
      if (t.owner.team === team || !t.spotted) continue; const d = dist2(me.x, me.z, t.x, t.z); if (d > 4500) continue;
      const q = this.project(t.x, 5, t.z); if (q.ok) { g.fillStyle = ACCENT; g.beginPath(); g.moveTo(q.x, q.y - 4); g.lineTo(q.x - 6, q.y - 15); g.lineTo(q.x + 6, q.y - 15); g.fill(); }
      const rx = me.x - t.x, rz = me.z - t.z, vx = dirX(t.heading) * t.speed - me.vx, vz = dirZ(t.heading) * t.speed - me.vz, tt = (rx * vx + rz * vz) / (vx * vx + vz * vz);
      if (me.alive && tt > 0 && tt < 25 && Math.hypot(rx - vx * tt, rz - vz * tt) < me.radius + 90) { danger = true; this.radial(g, cx, cy, bearing(me.x, me.z, t.x, t.z), 118, ACCENT); }
    }
    const hail = me.alive && w.strikes.some((q) => q.owner.team !== team && dist2(me.x, me.z, q.x, q.z) < q.r + me.radius * 0.35);
    const mined = me.alive && w.mines.some((m) => { if (!m.spotted || m.owner.team === team) return false; const rx = m.x - me.x, rz = m.z - me.z, al = rx * dirX(me.heading) + rz * dirZ(me.heading); return al > 0 && al < me.radius + 650 && Math.abs(rx * Math.cos(me.heading) + rz * Math.sin(me.heading)) < me.spec.hull.beam / 2 + BALANCE.mine.pull; });
    const warn = hail ? 'Trommelfeuer! Raus aus dem Kreis' : danger ? 'Torpedos! Abdrehen' : mined ? 'Minen voraus' : '';
    this.root.classList.toggle('warned', !!warn);
    if (warn) { const wy = this.root.classList.contains('bossing') ? Math.max(cy - 164, Math.min(this.touch && small ? 296 : 172, cy - 84)) : cy - 164; font(15, 660); const hw = g.measureText(warn).width / 2 + 20; g.globalAlpha = 0.86 + 0.14 * Math.sin(performance.now() / 130); g.fillStyle = ACCENT; g.beginPath(); g.roundRect(cx - hw, wy, hw * 2, 32, 16); g.fill(); g.fillStyle = '#1d0d02'; g.fillText(warn, cx, wy + 21); g.globalAlpha = 1; }
    for (const h of this.hurt) { h.t -= dt * 0.6; g.globalAlpha = clamp(h.t, 0, 1); this.radial(g, cx, cy, h.a, 96, FOE); } this.hurt = this.hurt.filter((h) => h.t > 0); g.globalAlpha = 1;

    if (me.alive) { if (pc.squad) this.squadReticle(g, text, font, cx, cy); else this.reticle(g, text, font, cx, cy, gun); }

    for (const f of this.floats) { f.t += dt; const q = this.project(f.x, f.y + f.t * 7, f.z); if (!q.ok) continue; g.globalAlpha = clamp(2.1 - f.t * 1.4, 0, 1); font(f.hot ? 17 : 13, 650); text(f.text, q.x, q.y, f.hot ? ACCENT : '#fff'); }
    this.floats = this.floats.filter((f) => f.t < 1.5); g.globalAlpha = 1;
    if (this.hitFlash > 0) { g.globalAlpha = this.hitFlash; g.strokeStyle = this.hitHot ? ACCENT : '#fff'; g.lineWidth = 2.5; const a = 9 + (1 - this.hitFlash) * 5, b = a + 9; g.beginPath(); for (const [x, y] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { g.moveTo(cx + x * a, cy + y * a); g.lineTo(cx + x * b, cy + y * b); } g.stroke(); g.globalAlpha = 1; }
  }
  /** Kreise des angekündigten Trommelfeuers auf dem Wasser. Der helle Rand läuft bis zum Einschlag herum. */
  private strikes(g: CanvasRenderingContext2D, text: (s: string, x: number, y: number, c: string) => void, font: (s: number, k?: number) => void) {
    for (const q of this.w.strikes) {
      const c = q.owner.team === this.pc.ship.team ? ALLY : ACCENT, N = 44, pts: { x: number; y: number; ok: boolean }[] = []; for (let i = 0; i <= N; i++) { const a = (i / N) * TAU; pts.push(this.project(q.x + Math.sin(a) * q.r, 2, q.z - Math.cos(a) * q.r)); }
      const mid = this.project(q.x, 2, q.z); if (pts.every((p) => !p.ok)) continue;
      if (pts.every((p) => p.ok)) { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.fillStyle = c; g.globalAlpha = 0.12 + 0.16 * (1 - q.t / q.warn); g.fill(); g.globalAlpha = 1; }
      const line = (to: number, w: number, a: number) => { g.strokeStyle = c; g.lineWidth = w; g.globalAlpha = a; g.beginPath(); let open = false; for (let i = 0; i <= to; i++) { const p = pts[i]; if (!p.ok) { open = false; continue; } if (open) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); open = true; } g.stroke(); g.globalAlpha = 1; };
      line(N, 1.5, 0.55); line(Math.round(N * (1 - q.t / q.warn)), 4, 1); if (mid.ok) { font(15, 660); text(`${Math.ceil(q.t)} s`, mid.x, mid.y + 5, '#fff'); }
    }
  }
  private minesOnWater(g: CanvasRenderingContext2D, me: Ship, team: number) {
    for (const m of this.w.mines) {
      const own = m.owner.team === team; if ((!own && !m.spotted) || m.age < 0) continue; const d = dist2(me.x, me.z, m.x, m.z); if (d > 3200) continue;
      const q = this.project(m.x, 4, m.z); if (!q.ok) continue; g.globalAlpha = clamp(1.5 - d / 2800, 0.25, own ? 0.75 : 1); g.fillStyle = own ? ALLY : ACCENT; g.beginPath(); g.moveTo(q.x, q.y - 14); g.lineTo(q.x + 5, q.y - 9); g.lineTo(q.x, q.y - 4); g.lineTo(q.x - 5, q.y - 9); g.fill(); g.globalAlpha = 1;
    }
  }
  private radial(g: CanvasRenderingContext2D, cx: number, cy: number, a: number, r: number, c: string) { const k = a - this.pc.aim.yaw - TAU / 4; g.strokeStyle = c; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.arc(cx, cy, r, k - 0.16, k + 0.16); g.stroke(); g.lineCap = 'butt'; }
  private edgeArrow(g: CanvasRenderingContext2D, s: Ship, cx: number, cy: number, c: string) { const d = wrap(bearing(this.pc.ship.x, this.pc.ship.z, s.x, s.z) - this.pc.aim.yaw) > 0 ? 1 : -1, x = cx + d * (this.W / 2 - 28); g.fillStyle = c; g.beginPath(); g.moveTo(x + d * 9, cy); g.lineTo(x - d * 5, cy - 9); g.lineTo(x - d * 5, cy + 9); g.fill(); }

  private reticle(g: CanvasRenderingContext2D, text: (s: string, x: number, y: number, c: string) => void, font: (s: number, k?: number) => void, cx: number, cy: number, gun: boolean) {
    const pc = this.pc, me = pc.ship, m = me.spec.main, torp = pc.weapon === 'torpedo';
    const c = this.project(me.cmd.aimX, 0, me.cmd.aimZ), y0 = pc.aim.lift > 0 ? c.y : cy;
    if (torp) { if (me.spec.mines) this.minePreview(g, text, font); else this.torpedoFan(g); if (pc.torpLead) { const q = this.project(pc.torpLead.x, 1, pc.torpLead.z); if (q.ok) { g.strokeStyle = ACCENT; g.lineWidth = 2; g.beginPath(); g.moveTo(q.x, q.y - 60); g.lineTo(q.x, q.y + 6); g.stroke(); font(12, 600); text('Vorhalt', q.x, q.y - 66, ACCENT); } } }
    // Vorhaltemarke der Feuerleitung
    if (!torp && pc.lead && pc.target) {
      const q = this.project(pc.lead.x, 0, pc.lead.z), t = this.project(pc.target.x, 2, pc.target.z), inR = pc.lead.dist <= pc.maxRange, col = inR ? ACCENT : 'rgba(255,255,255,.55)';
      if (q.ok) { g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(t.x, t.y); g.lineTo(q.x, q.y); g.stroke(); g.setLineDash([]); g.lineWidth = 2; g.beginPath(); g.arc(q.x, q.y, 8, 0, TAU); g.stroke(); g.fillStyle = col; g.beginPath(); g.arc(q.x, q.y, 2, 0, TAU); g.fill(); }
    }
    g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineWidth = 1.5; g.beginPath(); const L = gun ? 190 : 44; g.moveTo(cx - L, y0); g.lineTo(cx - 10, y0); g.moveTo(cx + 10, y0); g.lineTo(cx + L, y0); g.moveTo(cx, y0 + 10); g.lineTo(cx, y0 + (gun ? 90 : 26));
    if (gun) for (let i = 1; i <= 6; i++) for (const s of [-1, 1]) { const x = cx + s * i * 30; g.moveTo(x, y0 - (i % 2 ? 4 : 8)); g.lineTo(x, y0 + (i % 2 ? 4 : 8)); } g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(cx, y0, 1.7, 0, TAU); g.fill();
    // Sturm: die Flügel neigen sich mit dem Schiff und leuchten, solange es ruhig genug zum Feuern liegt
    if (m && this.w.weather.sea > BALANCE.ballistics.rollSea[0]) {
      const p = this.w.rollPenalty(me), a = clamp(me.roll * 2.6, -0.8, 0.8), r = Math.min(L + 22, this.W / 2 - 46), c = p < 0.18 ? ACCENT : 'rgba(255,255,255,.6)'; g.strokeStyle = c; g.lineWidth = p < 0.18 ? 4 : 2.5; g.lineCap = 'round'; g.beginPath(); for (const s of [-1, 1]) { g.moveTo(cx + s * r * Math.cos(a), y0 + s * r * Math.sin(a)); g.lineTo(cx + s * (r + 24) * Math.cos(a), y0 + s * (r + 24) * Math.sin(a)); } g.stroke(); g.lineCap = 'butt';
    }
    if (m && !torp) {
      // Stand jedes Turms: Ring schließt sich beim Nachladen, orange = feuerbereit
      me.turrets.forEach((t, i) => {
        const b = me.turretBearing(i), q = this.project(me.x + dirX(b) * pc.aim.range, 0, me.z + dirZ(b) * pc.aim.range); if (!q.ok || t.destroyed) return;
        const rdy = t.reload <= 0 && t.aligned; g.globalAlpha = t.disabled > 0 ? 0.35 : 1; g.lineWidth = 2; g.strokeStyle = rdy ? ACCENT : 'rgba(255,255,255,.7)'; g.beginPath(); g.arc(q.x, y0, 14 + i * 3.4, -TAU / 4, -TAU / 4 + TAU * (1 - t.reload / m.reload)); g.stroke(); g.globalAlpha = 1;
      });
      const a = pc.aim.range, tx = this.touch && this.W < 641 ? 14 : cx + 58, d = pc.lead ? a - pc.lead.dist : 0; g.textAlign = 'left'; font(15, 600); text(`${km(a)} km`, tx, y0 + 34, '#fff'); font(12);
      if (pc.lead && pc.target) { text(`Flugzeit ${dec(pc.lead.time)} s`, tx, y0 + 50, 'rgba(255,255,255,.85)'); if (Math.abs(d) > 120) text(d > 0 ? `${num(d)} m zu weit` : `${num(-d)} m zu kurz`, tx, y0 + 65, ACCENT); else { const s = this.pc.drift.side; if (Math.abs(s) > 6 && !me.spec.windComputer) text(`Wind versetzt ${num(Math.abs(s))} m ${s > 0 ? 'rechts' : 'links'}`, tx, y0 + 65, 'rgba(255,255,255,.7)'); } }
      if (a >= pc.maxRange * 0.999) { font(12); text('Maximale Reichweite', tx, y0 + 80, 'rgba(255,255,255,.7)'); } g.textAlign = 'center';
    }
    if (gun) { font(12, 600); text(`${dec(this.rig.zoom)}×`, cx - 72, y0 + 34, 'rgba(255,255,255,.85)'); }
  }
  /** Lage der Sperre auf dem Wasser, bevor sie geworfen wird. */
  private minePreview(g: CanvasRenderingContext2D, text: (s: string, x: number, y: number, c: string) => void, font: (s: number, k?: number) => void) {
    const s = this.pc.ship, M = s.spec.mines!, t = this.w.mineTarget(s, s.cmd.aimX, s.cmd.aimZ), c = s.mines.charges ? ACCENT : 'rgba(255,255,255,.45)', pts = Array.from({ length: M.count }, (_, i) => { const o = (i - (M.count - 1) / 2) * M.spacing; return this.project(t.x + Math.cos(t.heading) * o, 2, t.z + Math.sin(t.heading) * o); });
    g.strokeStyle = g.fillStyle = c; g.lineWidth = 1.5; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.stroke(); for (const p of pts) { if (!p.ok) continue; g.beginPath(); g.arc(p.x, p.y, 4.5, 0, TAU); g.fill(); }
    const m = pts[(M.count - 1) >> 1]; if (m.ok) { font(12, 600); text(`${km(t.dist)} km · ${dec(t.time)} s Flug`, m.x, m.y + 26, '#fff'); }
  }
  private torpedoFan(g: CanvasRenderingContext2D) {
    const s = this.pc.ship, T = s.spec.torpedoes!, yaw = this.pc.aim.yaw, i = s.launchers.findIndex((l, k) => l.reload <= 0 && this.w.launcherBears(s, k, yaw)), n = T.launchers[0].tubes, h = ((n - 1) / 2) * BALANCE.torpedo.spread * DEG;
    g.strokeStyle = i >= 0 ? ACCENT : 'rgba(255,255,255,.35)'; g.lineWidth = 1.6; for (const a of [-h, h]) { g.beginPath(); let open = false; for (let d = 150; d <= T.range; d *= 1.22) { const q = this.project(s.x + dirX(yaw + a) * d, 1, s.z + dirZ(yaw + a) * d); if (!q.ok) { open = false; continue; } if (open) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); open = true; } g.stroke(); }
  }
  private squadReticle(g: CanvasRenderingContext2D, text: (s: string, x: number, y: number, c: string) => void, font: (s: number, k?: number) => void, cx: number, _cy: number) {
    const q = this.pc.squad!, ah = dropAhead(q), px = q.x + dirX(q.heading) * ah, pz = q.z + dirZ(q.heading) * ah, live = q.state === 'cruise' || q.state === 'attack';
    if (q.cfg.ordnance && live) {
      const torp = q.cfg.type === 'torpedo', n = q.planes.length, a = torp ? 60 : 95, b = torp ? (n * 42) / 2 : 62; g.strokeStyle = q.state === 'attack' ? ACCENT : 'rgba(255,255,255,.85)'; g.lineWidth = 2; g.beginPath();
      for (let i = 0; i <= 40; i++) { const t = (i / 40) * TAU, al = Math.cos(t) * a, si = Math.sin(t) * b, p = this.project(px + dirX(q.heading) * al + Math.cos(q.heading) * si, 1, pz + dirZ(q.heading) * al + Math.sin(q.heading) * si); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); } g.stroke();
      if (torp) { g.setLineDash([6, 6]); g.beginPath(); for (const e of [-1, 1]) for (const [i, d] of [0, 1500].entries()) { const p = this.project(px + dirX(q.heading) * d + Math.cos(q.heading) * b * e, 1, pz + dirZ(q.heading) * d + Math.sin(q.heading) * b * e); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); } g.stroke(); g.setLineDash([]); }
    }
    font(14, 600); const y = this.H * 0.27; text(`${SQ[q.cfg.type]} · ${q.planes.length} von ${q.cfg.planes}`, cx, y, '#fff'); font(12);
    text(q.state === 'attack' ? 'Angriffsflug' : q.state === 'return' ? 'Rückflug' : q.cfg.ordnance ? `Treibstoff ${Math.ceil(q.fuel)} s · Feuern löst den Angriff aus` : `Treibstoff ${Math.ceil(q.fuel)} s · Gegner in Reichweite werden aufgeklärt`, cx, y + 18, q.state === 'attack' ? ACCENT : 'rgba(255,255,255,.85)');
  }

  private compass() {
    const x = this.comp, W = 720, me = this.pc.ship, yaw = this.pc.aim.yaw, span = 110 * DEG; x.clearRect(0, 0, W, 64); x.textAlign = 'center';
    for (let d = 0; d < 360; d += 5) { const a = wrap(d * DEG - yaw); if (Math.abs(a) > span / 2) continue; const p = W / 2 + (a / span) * W, big = d % 45 === 0, mid = d % 15 === 0; x.globalAlpha = 1 - Math.pow(Math.abs(a) / (span / 2), 3); x.fillStyle = big ? '#fff' : 'rgba(255,255,255,.8)'; x.fillRect(p - 1, 4, 2, big ? 14 : mid ? 10 : 6); if (mid) { x.font = big ? '650 25px system-ui' : '500 22px system-ui'; x.fillText(big ? ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][d / 45] : String(d), p, 42); } }
    x.globalAlpha = 1; const h = wrap(me.heading - yaw); if (Math.abs(h) < span / 2) { const p = W / 2 + (h / span) * W; x.fillStyle = '#fff'; x.beginPath(); x.moveTo(p, 50); x.lineTo(p - 9, 63); x.lineTo(p + 9, 63); x.fill(); }
    for (const s of this.w.ships) { if (!s.alive || s.team === me.team || !s.visible[me.team]) continue; const a = wrap(bearing(me.x, me.z, s.x, s.z) - yaw); if (Math.abs(a) < span / 2) { x.fillStyle = s === this.pc.target ? ACCENT : FOE; x.fillRect(W / 2 + (a / span) * W - 3, 0, 6, 6); } }
  }

  // ---------------------------------------------------------------- Tafeln (10 Hz)

  private set(sel: string, v: string) { const n = $(this.root, sel); if (n.textContent !== v) n.textContent = v; }
  private panels() {
    const w = this.w, s = this.pc.ship, m = w.mode, me = s.team, sp = s.spec;
    const conv = m.convoy.length > 0, tgt = conv ? BALANCE.match.convoyNeeded : m.target;
    const siege = m.waves > 0, safe = m.guard.filter((q) => q.alive).length, foes = siege ? w.ships.filter((q) => q.team !== me && q.alive).length : 0, s0 = siege ? safe : m.score[me], s1 = siege ? foes : m.score[1 - me];
    this.set('[data-s0]', num(s0)); this.set('[data-s1]', num(s1)); this.set('[data-clock]', clock(w.duration - (w.endedAt || w.time)));
    $(this.root, '[data-b0]').style.width = `${clamp((100 * s0) / (siege ? m.guard.length : tgt), 0, 100)}%`; $(this.root, '[data-b1]').style.width = `${clamp((100 * s1) / (siege ? w.config.teamSize : tgt), 0, 100)}%`;
    const caps = conv ? '<span>angekommen · versenkt</span>' : siege ? `<span>${m.waveIn > 0 ? `${m.wave + 1 === m.waves ? 'Leviathan' : `Welle ${m.wave + 1}`} in ${Math.ceil(m.waveIn)} s` : m.wave < m.waves ? `Welle ${m.wave} von ${m.waves}` : 'Letzte Welle'}</span>` : m.points.map((p) => `<i class="${p.owner === -1 ? '' : p.owner === me ? 'ally' : 'foe'}${p.contested ? ' hot' : ''}">${p.id}</i>`).join(''); const cb = $(this.root, '[data-caps]'); if (cb.innerHTML !== caps) cb.innerHTML = caps;
    const bs = m.boss, bb = $(this.root, '[data-boss]'); bb.hidden = !bs || !bs.alive; this.root.classList.toggle('bossing', !bb.hidden); if (bs?.alive) { $(bb, 'b').textContent = bs.name; $(bb, 'span').textContent = `${num(bs.hp)}${bs.visible[me] ? '' : ' · nicht in Sicht'}`; $(bb, 'u').style.width = `${(100 * bs.hp) / bs.maxHp}%`; }
    const bn = $(this.root, '[data-banner]'); if (!bn.hidden && w.time > this.bannerUntil) { bn.hidden = true; this.root.classList.remove('telling'); }
    if (this.touch) { const fly = !!this.pc.squad; this.set('[data-fire]', fly ? 'Angriff' : this.pc.weapon === 'torpedo' ? (sp.mines ? 'Minen' : 'Torpedo') : 'Feuer'); $(this.root, '[data-a=recall]').hidden = !fly; $(this.root, '[data-a=lock]').hidden = $(this.root, '[data-a=camera]').hidden = $(this.root, '[data-a=gunView]').hidden = fly; }
    this.set('[data-hp]', this.touch ? num(s.hp) : `${num(s.hp)} / ${num(s.maxHp)}`); const bar = $(this.root, '[data-bar]'); bar.style.width = `${(100 * s.hp) / s.maxHp}%`; bar.classList.toggle('low', s.hp < s.maxHp * 0.3); $(this.root, '[data-heal]').style.width = `${Math.min(100, (100 * (s.hp + (sp.ability.type === 'repair' ? s.healable : 0))) / s.maxHp)}%`;
    this.set('[data-speed]', `${Math.round(Math.abs(s.speed) / BALANCE.movement.knotsToMs)} kn`); $(this.root, '[data-rud]').style.left = `${50 + s.rudder * 50}%`; $(this.root, '[data-rud]').classList.toggle('jam', s.rudderJam > 0);
    $(this.root, '[data-tele]').querySelectorAll('i').forEach((n, i) => n.classList.toggle('on', i === this.pc.step));
    const fx = [s.fires.length ? `<span>${icon('fire', 15)}${s.fires.length}</span>` : '', s.floods.length ? `<span>${icon('flood', 15)}${s.floods.length}</span>` : '', s.rudderJam > 0 ? `<span>${icon('rudder', 15)}${Math.ceil(s.rudderJam)} s</span>` : '', s.engineHit > 0 ? `<span>${icon('engine', 15)}${Math.ceil(s.engineHit)} s</span>` : '', s.visible[1 - me] ? '<span class="seen">Entdeckt</span>' : '<span class="hid">Verborgen</span>'].join(''); const fb = $(this.root, '[data-fx]'); if (fb.innerHTML !== fx) fb.innerHTML = fx;
    // Waffen und Fähigkeiten
    const card = (k: string, t: string, on: boolean, off: boolean) => { const c = $(this.root, `[data-c="${k}"]`), b = c.parentElement!; if (c.textContent !== t) c.textContent = t; b.classList.toggle('on', on); b.classList.toggle('off', off); };
    if (sp.squadrons.length) sp.squadrons.forEach((q, i) => { const h = s.hangar[q.type], act = w.squadrons.find((k) => k.owner === s && k.cfg.type === q.type); card(`weapon${i + 1}`, act ? 'in der Luft' : h.ready ? 'bereit' : `${Math.ceil(h.prep)} s`, this.pc.squad?.cfg.type === q.type, !h.ready); });
    else {
      const live = s.turrets.filter((t) => !t.destroyed && t.disabled <= 0), rl = live.length ? Math.max(...live.map((t) => t.reload)) : 0, rdy = live.filter((t) => t.reload <= 0).length, t1 = rl > 0 ? `${dec(rl)} s` : 'bereit';
      card('weapon1', t1, this.pc.weapon === 'ap', rdy === 0); card('weapon2', t1, this.pc.weapon === 'he', rdy === 0); if (rdy === live.length && rdy && this.readyPrev < rdy) this.onReady(); this.readyPrev = rdy;
      if (sp.mines) { const q = s.mines; card('weapon3', q.charges ? `${q.charges} von ${sp.mines.charges}` : `${Math.ceil(q.reload)} s`, this.pc.weapon === 'torpedo', !q.charges && !q.queue); }
      if (sp.torpedoes) { const l = s.launchers.filter((q) => q.reload <= 0).length; card('weapon3', l ? `${l} von ${s.launchers.length}` : `${Math.ceil(Math.min(...s.launchers.map((q) => q.reload)))} s`, this.pc.weapon === 'torpedo', !l); }
    }
    card('ability', s.abilityActive > 0 ? `aktiv ${Math.ceil(s.abilityActive)} s` : s.abilityCooldown > 0 ? `${Math.ceil(s.abilityCooldown)} s` : 'bereit', s.abilityActive > 0, s.abilityCooldown > 0 && s.abilityActive <= 0);
    card('damageControl', s.dcCooldown > 0 ? `${Math.ceil(s.dcCooldown)} s` : 'bereit', s.immune > 0 && s.dcCooldown > 0, s.dcCooldown > 0); $(this.root, '[data-a="damageControl"]').classList.toggle('urge', s.dcCooldown <= 0 && s.fires.length + s.floods.length > 0);
    this.silhouette(s);
    drawMap(this.mini, 440, w, this.base, s, this.pc.aim.yaw, false); if (this.mapOpen) drawMap(this.fullCtx, 1200, w, this.base, s, this.pc.aim.yaw, true);
    const W = w.weather, tag = W.storm > 0.15 ? 'Sturm' : W.rain > 0.35 ? 'Regen' : W.fog > 0.38 ? 'Nebel' : W.night > 0.5 ? 'Dämmerung' : W.cloud > 0.6 ? 'Bewölkt' : 'Klar', hh = Math.floor(W.hour), wx = `<span>${String(hh).padStart(2, '0')}:${String(Math.floor((W.hour - hh) * 60)).padStart(2, '0')} · ${tag}</span><span>Sicht ${km(W.visibility)} km</span><span class="wind"><i style="transform:rotate(${W.windDir / DEG}deg)">↑</i>${Math.round(W.wind)} m/s</span>`; const wb = $(this.root, '[data-wx]'); if (wb.innerHTML !== wx) wb.innerHTML = wx;
    for (const [k, r] of this.ribbonSum) if (w.time - r.t > 5) { r.el.remove(); this.ribbonSum.delete(k); }
    const d = $(this.root, '[data-dead]'); d.hidden = s.alive || !!w.over; if (!s.alive) d.innerHTML = `<b>Schiff gesunken</b><span>${s.lastAttacker ? `Versenkt von ${esc(s.lastAttacker.name)} (${esc(s.lastAttacker.spec.name)})` : 'Verloren'}</span><strong>Zurück in ${Math.ceil(s.respawnIn)} s</strong>`;
    if (!this.hint.hidden && w.time > this.hintUntil) this.hint.hidden = true;
    const tb = $(this.root, '[data-table]'); tb.hidden = !this.scoreOpen; if (this.scoreOpen) tb.innerHTML = scoreTable(w, s);
    this.root.classList.toggle('flying', !!this.pc.squad);
  }
  /** Aufsicht des eigenen Schiffs: Zonenzustand und Nachladen pro Turm. */
  private silhouette(s: Ship) {
    const x = this.sil, W = 600, H = 150, h = s.spec.hull, k = (W - 40) / h.length, by = Math.min((H - 44) / h.beam, k * 1.55), P = (al: number, si: number): [number, number] => [W / 2 + al * k, H / 2 + si * by], Z = BALANCE.zones.hpShare; x.clearRect(0, 0, W, H);
    const col = (f: number) => (f > 0.66 ? 'rgba(255,255,255,.34)' : f > 0.33 ? 'rgba(255,190,120,.55)' : f > 0 ? 'rgba(255,122,26,.75)' : 'rgba(255,74,52,.8)');
    for (const [z, a, b] of [['stern', -1, -0.56], ['mid', -0.56, 0.52], ['bow', 0.52, 1]] as const) { x.beginPath(); for (let i = 0; i <= 14; i++) { const u = a + ((b - a) * i) / 14; x.lineTo(...P((u * h.length) / 2, halfBreadth(h, u))); } for (let i = 14; i >= 0; i--) { const u = a + ((b - a) * i) / 14; x.lineTo(...P((u * h.length) / 2, -halfBreadth(h, u))); } x.closePath(); x.fillStyle = col(s.zoneHp[z] / (Z[z] * s.maxHp)); x.fill(); }
    const sb = s.spec.superHitbox, a = P(sb.from, -sb.width / 2), b = P(sb.to, sb.width / 2); if (!h.flightDeck) { x.fillStyle = col(s.zoneHp.super / (Z.super * s.maxHp)); x.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
    s.spec.main?.turrets.forEach((t, i) => {
      const q = s.turrets[i], [px, py] = P(t.at[0], t.at[2]), r = 19, rdy = q.reload <= 0 && !q.destroyed && q.disabled <= 0; x.save(); x.translate(px, py); x.fillStyle = 'rgba(8,14,20,.82)'; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fill(); const ang = (t.facing * Math.PI) / 180 + q.offset; x.rotate(ang); x.fillStyle = q.destroyed ? 'rgba(255,74,52,.7)' : '#fff'; for (let j = 0; j < t.barrels; j++) x.fillRect(4, (j - (t.barrels - 1) / 2) * 6 - 1.7, 24, 3.4); x.rotate(-ang);
      x.lineWidth = 5; x.strokeStyle = 'rgba(255,255,255,.2)'; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.stroke(); x.strokeStyle = rdy ? ACCENT : q.disabled > 0 || q.destroyed ? '#ff4a34' : '#fff'; x.beginPath(); x.arc(0, 0, r, -TAU / 4, -TAU / 4 + TAU * (q.disabled > 0 || q.destroyed ? 1 : 1 - q.reload / s.spec.main!.reload)); x.stroke(); x.restore();
    });
  }
}

export function scoreTable(w: World, me: Ship | null): string {
  const t = me?.team ?? 0, rows = (team: number) => w.ships.filter((s) => s.team === team && s.deployed && s.spec.class !== 'freighter').sort((a, b) => b.stats.damage - a.stats.damage).map((s) => `<tr class="${s === me ? 'me' : ''}"><td>${glyphSvg(s.spec.class, 17)}<b>${esc(s.name)}</b><small>${esc(s.spec.name)}, ${CLASS_NAMES[s.spec.class]}</small></td><td>${num(s.stats.damage)}</td><td>${s.stats.sinks}</td><td>${s.stats.deaths}</td></tr>`).join('');
  const tab = (team: number, n: string, c: string) => `<table class="${c}"><thead><tr><th>${n}</th><th>Schaden</th><th>Versenkt</th><th>Verloren</th></tr></thead><tbody>${rows(team)}</tbody></table>`;
  return `<div class="teams">${tab(t, 'Eigenes Team', 'ally')}${tab(1 - t, 'Gegner', 'foe')}</div>`;
}
