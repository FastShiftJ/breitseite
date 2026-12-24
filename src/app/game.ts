import { BALANCE } from '../config/balancing';
import { GameAudio } from '../audio/audio';
import { Controls, type Action } from '../input/controls';
import { ProfileStore } from '../progression/profile';
import { BattleView } from '../render/battleView';
import { CameraRig } from '../render/cameraRig';
import { MenuScene } from '../render/menuScene';
import { GameRenderer, type Quality } from '../render/renderer';
import { World } from '../sim/world';
import { lerp } from '../core/math';
import { $, el } from '../ui/dom';
import { Hud } from '../ui/hud';
import { Menu, resultScreen } from '../ui/menu';
import { PlayerController } from './player';

interface Battle { world: World; view: BattleView; rig: CameraRig; pc: PlayerController; hud: Hud; acc: number; paused: boolean; ended: number; hints: { at: number; html: string; done?: boolean }[]; ticks: number }

/** Ablaufsteuerung: Menü -> Gefecht -> Ergebnis. Verbindet die Module, enthält selbst keine Spielregeln. */
export class Game {
  readonly profile = new ProfileStore(); readonly renderer: GameRenderer; readonly controls: Controls; readonly audio = new GameAudio();
  private menu: Menu; private scene: MenuScene; battle: Battle | null = null; private pauseEl: HTMLElement | null = null; private last = 0; private frames = { n: 0, t: 0, fps: 0 }; private busy = false;

  constructor(private ui: HTMLElement, canvas: HTMLCanvasElement) {
    this.renderer = new GameRenderer(canvas); this.controls = new Controls(canvas); this.applySettings(true);
    this.scene = new MenuScene(this.renderer); this.menu = new Menu(ui, this.profile);
    this.menu.onSound = (k) => this.audio.ui(k); this.menu.onStart = () => void this.start(); this.menu.onSettings = () => this.applySettings();
    this.menu.onShip = () => this.showShip(); this.menu.onTab = () => this.frameShip();
    // Schiff im Hafen drehen: auf freier Fläche seitlich ziehen, senkrecht bleibt Scrollen
    let drag = -1, dragX = 0; const root = this.menu.root;
    root.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('.glass,button,label,select')) { drag = e.pointerId; dragX = e.clientX; } });
    root.addEventListener('pointermove', (e) => { if (e.pointerId === drag) { this.scene.drag(dragX - e.clientX); dragX = e.clientX; } });
    for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { drag = -1; });
    this.controls.onTouchChange = () => { const b = this.battle; if (!b) return; b.hud.dispose(); b.hud = this.makeHud(b.world, b.view, b.rig, b.pc); };
    addEventListener('resize', () => this.frameShip());
    this.controls.onAction = (a) => this.action(a);
    this.controls.onLockLost = () => { if (this.battle && !this.battle.hud.mapOpen && !this.battle.world.over) this.pause(true); };
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.battle && !this.battle.world.over) this.pause(true); });
    this.showShip(); this.scene.enter(); this.menu.setThumbs(this.scene.thumbnails());
    requestAnimationFrame((t) => { this.last = t; this.loop(t); });
  }
  private frameShip() { const wide = innerWidth >= 1000; this.scene.shift.x = wide ? (this.menu.hero ? 0.13 : 0) : 0; this.scene.shift.y = wide ? -0.05 : this.menu.hero ? 0.1 : 0; }
  private showShip() { const id = this.profile.data.selected, p = this.profile.ship(id); this.scene.show(id, p.paint, p.flag); }

  private applySettings(first = false) {
    const s = this.profile.data.settings; if (first || s.quality !== this.renderer.quality) { this.renderer.setQuality(s.quality as Quality); }
    this.renderer.adaptive = s.adaptive; this.audio.setVolume(s.volume); document.documentElement.classList.toggle('noblur', !this.renderer.q.blur);
    if (this.battle) this.battle.rig.shakeScale = s.shake ? 1 : 0;
  }

  // ---------------------------------------------------------------- Gefecht

  async start(seed = (Math.random() * 1e9) | 0) {
    if (this.busy) return; this.busy = true; this.audio.unlock(); this.controls.requestLock();
    const d = this.profile.data, id = d.selected, p = this.profile.ship(id), load = el('<div class="overlay load"><div class="glass"><b>Seekarte wird gezeichnet</b><i></i></div></div>');
    this.ui.append(load); await new Promise((r) => setTimeout(r, 60));
    this.menu.show(false); this.scene.leave(); this.endBattle();
    const world = new World({ map: d.last.map, mode: d.last.mode, difficulty: d.last.difficulty, teamSize: d.last.teamSize, seed, player: { ship: id, modules: p.modules, paint: p.paint, flag: p.flag, name: d.name } });
    const view = new BattleView(this.renderer, world), rig = new CameraRig(this.renderer.camera), pc = new PlayerController(world, world.player!, rig, d.settings);
    this.controls.enabled = false; const hud = this.makeHud(world, view, rig, pc);
    rig.shakeScale = d.settings.shake ? 1 : 0; view.onShake = (x, z, k) => rig.shakeAt(x, z, k);
    this.battle = { world, view, rig, pc, hud, acc: 0, paused: false, ended: 0, hints: this.hints(), ticks: 0 };
    this.controls.enabled = true; load.classList.add('out'); setTimeout(() => load.remove(), 450); this.audio.horn(); this.busy = false;
    hud.showHint(`<b>${world.mode.name}</b> ${world.mode.goal}`, 6);
  }
  private makeHud(world: World, view: BattleView, rig: CameraRig, pc: PlayerController) {
    const c = this.controls, hud = new Hud(this.ui, world, pc, rig, (s) => view.views.get(s), c.touch);
    hud.onAction = (a) => this.action(a); hud.onReady = () => this.audio.ready(); hud.onLook = (x, y) => c.look(x, y);
    hud.onTouch = (k, v) => { if (k === 'rudder') c.touchRudder = v; else if (k === 'fire') c.touchFire = v > 0; else c.touchBoost = v > 0; };
    return hud;
  }
  private hints() {
    const t = this.controls.touch, cv = this.profile.data.selected && this.profile.ship(this.profile.data.selected).battles === 0; if (!cv) return [];
    const carrier = ['albatros', 'kondor'].includes(this.profile.data.selected);
    return [
      { at: 7, html: t ? '<b>Fahrt</b> Mit ＋ und － den Telegrafen stellen, unten steuern. Große Schiffe reagieren träge.' : '<b>Fahrt</b> W und S stellen den Telegrafen, A und D das Ruder. Große Schiffe reagieren träge.' },
      carrier ? { at: 17, html: t ? '<b>Staffeln</b> Über die Felder unten starten. In der Luft lenkst du durch Wischen, „Angriff“ löst den Angriff aus.' : '<b>Staffeln</b> Mit 1, 2 und 3 starten. In der Luft lenkst du mit der Maus, Feuern löst den Angriff aus.' } : { at: 17, html: '<b>Zielen</b> Bring das Fadenkreuz auf die orange Vorhaltemarke. Das Ziel wandert, bis deine Granaten ankommen.' },
      { at: 30, html: t ? '<b>Geschützansicht</b> Über das Fadenkreuz-Symbol, zoomen mit zwei Fingern.' : '<b>Geschützansicht</b> Rechtsklick oder Umschalt, Mausrad vergrößert.' },
      { at: 43, html: '<b>Munition</b> Panzergranaten gegen flache Breitseiten, Sprenggranaten gegen Bug, Aufbauten und Zerstörer.' },
      { at: 56, html: t ? '<b>Schadensabwehr</b> Der Schraubenschlüssel löscht Brände und stoppt Wassereinbrüche.' : '<b>Schadensabwehr</b> R löscht Brände und stoppt Wassereinbrüche. Danach dauert es, bis sie wieder bereit ist.' },
    ];
  }
  private endBattle() { const b = this.battle; if (!b) return; this.controls.enabled = false; this.controls.resetTouch(); b.hud.dispose(); b.view.dispose(); this.renderer.camera.zoom = 1; this.battle = null; this.pauseEl?.remove(); this.pauseEl = null; }
  private home() { this.endBattle(); this.controls.releaseLock(); this.scene.enter(); this.showShip(); this.menu.show(true); this.audio.ambience(0, 0.2, 0, false, false); }

  private action(a: Action) {
    const b = this.battle; if (!b || b.world.over) return;
    if (a === 'pause') { if (b.hud.mapOpen) this.toggleMap(); else this.pause(!b.paused); return; }
    if (a === 'help') { this.pause(true); return; }
    if (b.paused) return;
    if (a === 'map') { this.toggleMap(); return; }
    if (a === 'score') { b.hud.scoreOpen = !b.hud.scoreOpen; return; }
    if (a === 'horn') { this.audio.horn(); return; }
    if (b.pc.action(a) && a.startsWith('weapon')) this.audio.ui('tap');
  }
  private toggleMap() { const h = this.battle!.hud; h.mapOpen = !h.mapOpen; $(h.root, '.fullmap').hidden = !h.mapOpen; if (h.mapOpen) this.controls.releaseLock(); else this.controls.requestLock(); }

  private pause(on: boolean) {
    const b = this.battle; if (!b || b.paused === on) return; b.paused = on; this.controls.enabled = !on;
    if (!on) { this.pauseEl?.remove(); this.pauseEl = null; this.controls.requestLock(); return; }
    this.controls.releaseLock();
    const e = (this.pauseEl = el(`<div class="overlay pause"><div class="panel"><header><h2>Pause</h2><div><button class="btn ghost" data-p="quit">Gefecht verlassen</button><button class="btn" data-p="go">Weiterfahren</button></div></header><div class="menu inner">${this.menu.settings(true)}</div></div></div>`));
    e.addEventListener('click', (ev) => { const t = (ev.target as HTMLElement).closest<HTMLElement>('button'); if (!t) return; if (t.dataset.p === 'go') this.pause(false); else if (t.dataset.p === 'quit') this.home(); else if (t.dataset.q) { this.profile.data.settings.quality = +t.dataset.q; this.profile.save(); this.applySettings(); $(e, '.inner').innerHTML = this.menu.settings(true); } });
    e.addEventListener('input', (ev) => this.menu.input(ev)); this.ui.append(e);
  }

  private finish() {
    const b = this.battle!, w = b.world, s = w.player!, r = w.over!.winner === -1 ? 'draw' : w.over!.winner === s.team ? 'win' : 'loss', d = this.profile.data;
    const mates = w.ships.filter((q) => q !== s && q.team === s.team && q.spec.class !== 'freighter'), beat = mates.length ? mates.filter((q) => q.stats.damage < s.stats.damage).length / mates.length : 0.5;
    const rew = this.profile.finishMatch(d.selected, w.config.mode, w.config.map, w.config.difficulty, r, s.stats, beat);
    this.controls.enabled = false; this.controls.releaseLock(); const e = resultScreen(w, rew, r); e.addEventListener('click', (ev) => { const k = (ev.target as HTMLElement).closest<HTMLElement>('[data-r]')?.dataset.r; if (!k) return; e.remove(); this.audio.ui('confirm'); if (k === 'again') void this.start(); else this.home(); }); this.ui.append(e);
  }

  // ---------------------------------------------------------------- Schleife

  private loop = (now: number) => {
    requestAnimationFrame(this.loop); const raw = Math.min(0.25, (now - this.last) / 1000); this.last = now; if (raw <= 0) return;
    this.frames.n++; this.frames.t += raw; if (this.frames.t > 0.5) { this.frames.fps = this.frames.n / this.frames.t; this.frames.n = this.frames.t = 0; }
    if (this.battle) this.frame(raw); else this.scene.update(raw);
  };
  /** Ein Bild: Eingabe -> feste Simulationsschritte -> interpoliertes Rendering. */
  frame(raw: number, render = true) {
    const b = this.battle!, w = b.world, T = BALANCE.tick, me = w.player!, dt = b.paused ? 0 : raw;
    if (dt > 0) {
      b.pc.update(dt, this.controls.poll(dt)); b.acc = Math.min(b.acc + dt, T * 8);
      while (b.acc >= T) { b.acc -= T; b.view.capture(); if (!w.over) { w.step(T); b.ticks++; } this.events(); }
    } else this.controls.poll(raw);
    if (!render) return;
    const a = b.acc / T; b.view.interpolate(a);
    const v = b.view.views.get(me), pose = v?.pose ?? { x: me.x, y: me.y, z: me.z, h: me.heading, roll: 0, pitch: 0 }, q = b.pc.squad; if (!me.alive) b.rig.zoom = 1;
    b.rig.update(Math.max(dt, 1e-4), me, pose, b.pc.aim, q, q ? { x: lerp(q.x - Math.sin(q.heading) * q.speed * T, q.x, a), y: q.y, z: lerp(q.z + Math.cos(q.heading) * q.speed * T, q.z, a) } : null, w.terrain);
    if (v) v.model.root.visible = !(b.rig.mode === 'gun' && this.renderer.camera.zoom > 2.2);
    if (dt > 0) b.view.update(dt, a); if (v && b.rig.mode === 'gun' && this.renderer.camera.zoom > 2.2) v.model.root.visible = false;
    const W = w.weather;
    this.renderer.render(raw, w.time - (1 - a) * T, { hour: W.hour, cloud: W.cloud, fog: W.fog, rain: W.rain, night: W.night, visibility: W.visibility, sea: W.sea, windX: W.windX, windZ: W.windZ }, w.seaScale, q && b.rig.mode === 'squad' ? { x: q.x, y: 0, z: q.z } : pose);
    if (!b.paused) b.hud.update(dt);
    this.audio.ambience(Math.abs(me.speed) / me.maxSpeed, W.sea, W.rain, b.rig.mode === 'squad', !b.paused && !w.over);
    for (const h of b.hints) if (!h.done && w.time > h.at) { h.done = true; b.hud.showHint(h.html, 11); }
    if (w.over) { b.ended += raw; if (b.ended > 3.4 && b.ended - raw <= 3.4) this.finish(); }
  }
  private events() {
    const b = this.battle!, w = b.world, me = w.player!, c = this.renderer.camera.position, vis = (e: { ship: typeof me }) => e.ship === me || b.view.seen(e.ship);
    for (const e of w.drainEvents()) {
      // Unentdeckte Gegner verraten sich nicht durch Mündungsfeuer
      if ((e.type === 'muzzle' || e.type === 'secondary' || e.type === 'torpedoLaunch') && !vis(e)) continue;
      b.view.handle(e); b.hud.event(e); this.audio.event(e, c, b.pc.aim.yaw, (s) => s === me);
      if (e.type === 'end') { this.audio.end(e.winner === me.team); b.hud.showHint(`<b>${e.winner === -1 ? 'Unentschieden' : e.winner === me.team ? 'Sieg' : 'Niederlage'}</b> ${e.reason}`, 99); }
    }
  }
  get fps() { return this.frames.fps; }
}
