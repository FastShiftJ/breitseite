import type { Ammo } from '../sim/entities';

export type Action = 'camera' | 'gunView' | 'map' | 'pause' | 'help' | 'score' | 'lock' | 'ability' | 'damageControl' | 'weapon1' | 'weapon2' | 'weapon3' | 'recall' | 'throttleUp' | 'throttleDown' | 'nextWeapon' | 'horn';
export type Weapon = Ammo | 'torpedo';

const KEYS: Record<string, Action> = {
  KeyC: 'camera', ShiftLeft: 'gunView', ShiftRight: 'gunView', KeyM: 'map', Escape: 'pause', KeyP: 'pause', KeyH: 'help', Tab: 'score', KeyX: 'lock', KeyF: 'ability', KeyR: 'damageControl',
  Digit1: 'weapon1', Digit2: 'weapon2', Digit3: 'weapon3', KeyV: 'recall', KeyW: 'throttleUp', ArrowUp: 'throttleUp', KeyS: 'throttleDown', ArrowDown: 'throttleDown', KeyG: 'horn',
};
export const KEY_HELP: [string, string][] = [
  ['W / S', 'Maschinentelegraf: Fahrt stufenweise'], ['A / D', 'Ruder Backbord / Steuerbord'], ['Maus', 'Zielen: seitlich Vorhalt, vertikal Entfernung'], ['Linksklick / Leertaste', 'Feuern, Torpedos los, Angriff der Staffel'],
  ['Rechtsklick / Umschalt', 'Geschützansicht'], ['Mausrad', 'Vergrößerung'], ['1 / 2 / 3', 'Panzergranate, Sprenggranate, Torpedo oder Minen (Träger: Staffeln)'], ['C', 'Kamera: Verfolger, Brücke, Geschütz'], ['X', 'Ziel erfassen oder lösen'],
  ['F', 'Klassenfähigkeit'], ['R', 'Schadensabwehr'], ['V', 'Staffel zurückrufen'], ['M', 'Übersichtskarte mit Autopilot'], ['Tab', 'Gefechtstabelle'], ['G', 'Schiffshorn'], ['Esc', 'Pause'],
];

export const TOUCH_HELP: [string, string][] = [
  ['Wischen', 'Zielen: seitlich Vorhalt, vertikal Entfernung'], ['Regler unten links', 'Ruder, in der Luft Kurs der Staffel'], ['＋ / −', 'Fahrt stufenweise, in der Luft beschleunigt ＋'],
  ['Feuer', 'Halten feuert, dabei ziehen zielt weiter'], ['Zwei Finger', 'Vergrößerung'], ['Waffenfelder', 'Munition, Torpedos, Minen, Staffeln, Fähigkeit, Schadensabwehr'],
  ['Punktestand', 'Gefechtstabelle öffnen und schließen'], ['Minikarte', 'Übersichtskarte, Tippen setzt einen Kurs'],
];

/** Vereinheitlicht Tastatur, Maus, Gamepad und Touch zu Achsen und Aktionen. Kennt weder UI noch Simulation. */
export class Controls {
  /** Aufgelaufene Blickbewegung in Pixeln seit dem letzten Abruf. */
  private dx = 0; private dy = 0; private wheel = 0;
  private keys = new Set<string>(); private mouseFire = false;
  private pad: boolean[] = []; private padStick = { rudder: 0, x: 0, y: 0, fire: false }; padActive = false;
  touchRudder = 0; touchFire = false; touchBoost = false;
  /** Folgt dem zuletzt benutzten Gerät: Finger blendet die Touch-Tasten ein, Maus wieder aus. */
  touch = matchMedia('(pointer: coarse)').matches;
  onTouchChange: () => void = () => {};
  /** Eingaben zählen nur im laufenden Gefecht. */
  enabled = false; locked = false; private lockFails = 0;
  private edge = { x: 0, y: 0 };
  onAction: (a: Action) => void = () => {};
  onLockLost: () => void = () => {};

  constructor(private surface: HTMLElement) {
    addEventListener('pointerdown', (e) => {
      const t = e.pointerType !== 'mouse'; if (t === this.touch) return;
      this.touch = t; if (t) { this.locked = false; this.releaseLock(); } else this.resetTouch();
      this.onTouchChange();
    }, true);
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.closest?.('input,select,textarea')) return;
      const a = KEYS[e.code];
      if (this.enabled && (a || e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
      if (!e.repeat && a) this.onAction(a);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouseFire = false; });
    surface.addEventListener('mousedown', (e) => {
      if (!this.enabled || this.touch) return;
      if (e.button === 2) { this.onAction('gunView'); return; }
      if (e.button !== 0) return;
      if (!this.locked && this.lockFails < 2) { this.requestLock(); return; }
      this.mouseFire = true;
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouseFire = false; });
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (!this.enabled || this.touch) return;
      if (this.locked) { if (Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 400) { this.dx += e.movementX; this.dy += e.movementY; } }
      else if (this.lockFails >= 2) {
        // Ohne Mauserfassung: Bewegung zählt direkt, am Bildrand dreht die Kamera weiter.
        this.dx += e.movementX; this.dy += e.movementY;
        const k = (v: number, m: number) => (v < 40 ? -(1 - v / 40) : v > m - 40 ? 1 - (m - v) / 40 : 0); this.edge.x = k(e.clientX, innerWidth); this.edge.y = k(e.clientY, innerHeight) * 0.4;
      }
    });
    surface.addEventListener('wheel', (e) => { if (this.enabled) { e.preventDefault(); this.wheel += Math.sign(e.deltaY); } }, { passive: false });
    document.addEventListener('pointerlockchange', () => { const was = this.locked; this.locked = document.pointerLockElement === surface; if (was && !this.locked && this.enabled) this.onLockLost(); });
    document.addEventListener('pointerlockerror', () => { this.lockFails++; });
    this.bindTouchLook();
  }
  requestLock() {
    if (this.touch || this.locked || this.lockFails >= 2) return;
    try { const p = this.surface.requestPointerLock() as unknown as Promise<void> | undefined; p?.catch?.(() => { this.lockFails++; }); } catch { this.lockFails = 2; }
  }
  resetTouch() { this.touchRudder = 0; this.touchFire = this.touchBoost = false; }
  /** Zielbewegung in Pixeln, etwa vom Feuerknopf, der sich beim Halten ziehen lässt. */
  look(dx: number, dy: number) { this.dx += dx * 1.7; this.dy += dy * 1.7; }
  releaseLock() { this.edge.x = this.edge.y = 0; this.mouseFire = false; if (document.pointerLockElement) document.exitPointerLock(); }

  private bindTouchLook() {
    let id = -1, x = 0, y = 0, pinch = 0; const s = this.surface;
    s.addEventListener('touchstart', (e) => { if (!this.enabled) return; e.preventDefault(); const own = Array.from(e.touches).filter((q) => q.target === s); if (own.length === 2) pinch = Math.hypot(own[0].clientX - own[1].clientX, own[0].clientY - own[1].clientY); const t = e.changedTouches[0]; id = t.identifier; x = t.clientX; y = t.clientY; }, { passive: false });
    s.addEventListener('touchmove', (e) => {
      if (!this.enabled) return; e.preventDefault(); const own = Array.from(e.touches).filter((t) => t.target === s);
      if (own.length === 2) { const d = Math.hypot(own[0].clientX - own[1].clientX, own[0].clientY - own[1].clientY); if (Math.abs(d - pinch) > 44) { this.wheel += d > pinch ? -1 : 1; pinch = d; } return; }
      for (const t of Array.from(e.changedTouches)) if (t.identifier === id) { this.look(t.clientX - x, t.clientY - y); x = t.clientX; y = t.clientY; }
    }, { passive: false });
  }

  private pollPad(dt: number) {
    const p = navigator.getGamepads?.().find((g) => g && g.mapping === 'standard') ?? null; this.padStick.fire = false;
    if (!p) { this.padStick.rudder = this.padStick.x = this.padStick.y = 0; return; }
    const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86), b = p.buttons.map((q) => q.pressed), hit = (i: number) => b[i] && !this.pad[i];
    this.padStick.rudder = dz(p.axes[0]); this.padStick.x = dz(p.axes[2]); this.padStick.y = dz(p.axes[3]); this.padStick.fire = (p.buttons[7]?.value ?? 0) > 0.4;
    if (this.enabled) { const k = 900 * dt; this.dx += this.padStick.x * Math.abs(this.padStick.x) * k; this.dy += this.padStick.y * Math.abs(this.padStick.y) * k; }
    const map: [number, Action][] = [[12, 'throttleUp'], [13, 'throttleDown'], [0, 'ability'], [1, 'damageControl'], [2, 'nextWeapon'], [3, 'camera'], [4, 'lock'], [5, 'recall'], [6, 'gunView'], [8, 'map'], [9, 'pause'], [11, 'horn']];
    for (const [i, a] of map) if (hit(i)) this.onAction(a);
    if (b.some(Boolean) || Math.abs(p.axes[0]) > 0.3 || Math.abs(p.axes[2]) > 0.3) this.padActive = true;
    this.pad = b;
  }
  /** Einmal pro Bild abrufen. */
  poll(dt: number) {
    this.pollPad(dt);
    if (this.edge.x || this.edge.y) { this.dx += this.edge.x * 700 * dt; this.dy += this.edge.y * 700 * dt; }
    const k = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0), on = this.enabled;
    const key = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft');
    const out = { dx: on ? this.dx : 0, dy: on ? this.dy : 0, wheel: on ? this.wheel : 0, rudder: on ? key || this.touchRudder || this.padStick.rudder : 0, fire: on && (this.mouseFire || this.keys.has('Space') || this.touchFire || this.padStick.fire), boost: this.touchBoost || this.keys.has('KeyW') || this.keys.has('ArrowUp') };
    this.dx = this.dy = this.wheel = 0;
    return out;
  }
}
