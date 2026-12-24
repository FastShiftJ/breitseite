import type { SimEvent } from '../sim/entities';
import { clamp } from '../core/math';

/** Komplett synthetischer Klang über Web Audio: keine Dateien, nichts nachzuladen. */
export class GameAudio {
  private ctx: AudioContext | null = null; private master!: GainNode; private noise!: AudioBuffer;
  private engine: { osc: OscillatorNode; osc2: OscillatorNode; f: BiquadFilterNode; g: GainNode } | null = null;
  private sea: GainNode | null = null; private plane: GainNode | null = null; private rain: GainNode | null = null;
  volume = 0.7; private voices = 0; private lastAt: Record<string, number> = {};

  /** Muss aus einer Nutzergeste kommen. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {}); return; }
    try {
      const c = (this.ctx = new AudioContext()); this.master = c.createGain();
      const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 7; comp.release.value = 0.35; this.master.connect(comp).connect(c.destination);
      this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate); const d = this.noise.getChannelData(0); let b = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b = b * 0.86 + w * 0.14; d[i] = w * 0.45 + b * 1.5; }
      const loop = (type: BiquadFilterType, f: number, q: number) => { const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; const bf = c.createBiquadFilter(); bf.type = type; bf.frequency.value = f; bf.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(bf).connect(g).connect(this.master); s.start(); return g; };
      this.sea = loop('lowpass', 420, 0.3); this.rain = loop('highpass', 2600, 0.2);
      const mk = (f: number, type: OscillatorType) => { const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.start(); return o; };
      const osc = mk(32, 'sawtooth'), osc2 = mk(48.4, 'triangle'), f = c.createBiquadFilter(), g = c.createGain(); f.type = 'lowpass'; f.frequency.value = 95; g.gain.value = 0; osc.connect(f); osc2.connect(f); f.connect(g).connect(this.master); this.engine = { osc, osc2, f, g };
      const pg = c.createGain(), pf = c.createBiquadFilter(); pf.type = 'lowpass'; pf.frequency.value = 520; pg.gain.value = 0; for (const q of [88, 91.5, 134]) mk(q, 'sawtooth').connect(pf); pf.connect(pg).connect(this.master); this.plane = pg;
      this.setVolume(this.volume);
    } catch { this.ctx = null; }
  }
  setVolume(v: number) { this.volume = v; if (this.ctx) this.master.gain.setTargetAtTime(v * 0.9, this.ctx.currentTime, 0.05); }

  /** Rauschimpuls mit fallendem Tiefpass plus Bassschlag: Grundbaustein aller Explosionen. */
  private boom(gain: number, dur: number, f0: number, f1: number, sub: number, delay = 0, pan = 0) {
    const c = this.ctx; if (!c || this.voices > 26 || gain < 0.004) return;
    const t = c.currentTime + delay, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
    s.buffer = this.noise; s.loop = true; f.type = 'lowpass'; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0008, t + dur); p.pan.value = pan;
    s.connect(f).connect(g).connect(p).connect(this.master); s.start(t, Math.random() * 2); s.stop(t + dur + 0.05); this.voices++; s.onended = () => { this.voices--; };
    if (sub > 0) { const o = c.createOscillator(), og = c.createGain(); o.frequency.setValueAtTime(sub, t); o.frequency.exponentialRampToValueAtTime(22, t + dur * 0.5); og.gain.setValueAtTime(gain * 1.1, t); og.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.6); o.connect(og).connect(p); o.start(t); o.stop(t + dur * 0.62); }
  }
  private tone(f: number, dur: number, gain: number, type: OscillatorType = 'sine', delay = 0, to = f) {
    const c = this.ctx; if (!c) return; const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + dur); o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  private limit(k: string, gap: number) { const n = performance.now(); if (n - (this.lastAt[k] ?? 0) < gap) return false; this.lastAt[k] = n; return true; }

  ui(kind: 'tap' | 'confirm' | 'deny') { this.unlock(); if (kind === 'tap') this.tone(880, 0.06, 0.05); else if (kind === 'confirm') { this.tone(520, 0.1, 0.07); this.tone(780, 0.16, 0.07, 'sine', 0.08); } else this.tone(180, 0.14, 0.07, 'triangle'); }
  ready() { if (this.limit('ready', 250)) { this.tone(1250, 0.05, 0.05); this.tone(1650, 0.07, 0.045, 'sine', 0.06); } }
  alarm() { if (this.limit('alarm', 900)) for (let i = 0; i < 3; i++) this.tone(740, 0.13, 0.11, 'square', i * 0.2, 700); }
  horn() { for (const f of [98, 123.5, 147]) this.tone(f, 2.1, 0.13, 'sawtooth', 0, f * 0.985); }
  end(win: boolean) { (win ? [392, 494, 587, 784] : [392, 370, 311, 262]).forEach((f, i) => this.tone(f, 0.9, 0.09, 'triangle', i * 0.17)); }

  /** Dauerklänge: Maschine, See, Regen, Staffelmotoren. */
  ambience(speed: number, sea: number, rain: number, plane: boolean, active: boolean) {
    const c = this.ctx; if (!c || !this.engine) return; const t = c.currentTime, k = active ? 1 : 0;
    this.engine.g.gain.setTargetAtTime(k * (plane ? 0.02 : 0.06 + 0.11 * speed), t, 0.4); this.engine.osc.frequency.setTargetAtTime(26 + 20 * speed, t, 0.6); this.engine.osc2.frequency.setTargetAtTime(39 + 31 * speed, t, 0.6); this.engine.f.frequency.setTargetAtTime(80 + 90 * speed, t, 0.6);
    this.sea!.gain.setTargetAtTime(0.03 + k * (0.05 + sea * 0.12 + speed * 0.06), t, 0.8); this.rain!.gain.setTargetAtTime(k * rain * 0.07, t, 0.8); this.plane!.gain.setTargetAtTime(k * (plane ? 0.075 : 0), t, 0.25);
  }

  event(e: SimEvent, cam: { x: number; z: number }, camYaw: number, mine: (s: unknown) => boolean) {
    if (!this.ctx) return;
    const at = (x: number, z: number) => { const d = Math.hypot(x - cam.x, z - cam.z), a = Math.atan2(x - cam.x, -(z - cam.z)) - camYaw; return { v: 1 / (1 + d / 330), delay: Math.min(d / 1100, 5), pan: clamp(Math.sin(a) * 0.7, -0.8, 0.8), dull: 1 / (1 + d / 1500) }; };
    switch (e.type) {
      case 'muzzle': { const q = at(e.pos[0].x, e.pos[0].z), k = e.caliber / 381; if (q.v > 0.03) this.boom(q.v * (0.35 + 0.55 * k), 0.5 + 1.9 * k * (1.4 - q.dull * 0.4), (900 + 2600 * (1 - k * 0.5)) * q.dull + 90, 45, 46 + 40 * (1 - k), q.delay, q.pan); break; }
      case 'secondary': { const q = at(e.x, e.z); if (q.v > 0.1 && this.limit('sec', 70)) this.boom(q.v * 0.16, 0.3, 1900 * q.dull + 100, 140, 90, q.delay, q.pan); break; }
      case 'splash': { const q = at(e.x, e.z); if (q.v > 0.12) this.boom(q.v * 0.42 * (e.caliber / 381 + 0.2), 1.3, 2400 * q.dull, 260, 0, q.delay, q.pan); break; }
      case 'hit': { const q = at(e.x, e.z), own = mine(e.ship); if (q.v < 0.04 && !own) break; if (e.result === 'ricochet') { this.tone(620 + Math.random() * 300, 0.5, q.v * 0.12, 'triangle', q.delay, 240); this.boom(q.v * 0.2, 0.2, 3000, 700, 0, q.delay, q.pan); } else this.boom(q.v * (e.result === 'citadel' ? 0.95 : 0.5), e.result === 'citadel' ? 1.8 : 0.8, 1700 * q.dull + 200, 60, 70, q.delay, q.pan); break; }
      case 'bombHit': { const q = at(e.x, e.z); this.boom(q.v * 0.8, 1.4, 1900 * q.dull + 100, 60, 64, q.delay, q.pan); break; }
      case 'torpedoHit': { const q = at(e.x, e.z); this.boom(q.v * 1.1, 2.6, 900 * q.dull + 80, 38, 52, q.delay, q.pan); break; }
      case 'torpedoLaunch': if (mine(e.ship)) this.boom(0.2, 0.7, 1300, 220, 0); break;
      case 'flak': { const q = at(e.x, e.z); if (q.v > 0.08 && this.limit('flak', 90)) this.boom(q.v * 0.14, 0.22, 1300, 260, 120, q.delay, q.pan); break; }
      case 'planeDown': { const q = at(e.x, e.z); if (q.v > 0.05) this.boom(q.v * 0.35, 0.9, 1500, 130, 80, q.delay, q.pan); break; }
      case 'sunk': { const q = at(e.ship.x, e.ship.z); this.boom(Math.max(q.v, 0.12) * 1.2, 4, 800 * q.dull + 90, 30, 44, q.delay, q.pan); break; }
      case 'status': if (mine(e.ship)) this.alarm(); break;
      case 'collision': if (mine(e.ship)) this.boom(0.55, 1.5, 420, 60, 50); break;
      case 'ability': if (mine(e.ship)) this.ui('confirm'); break;
      case 'damageControl': if (mine(e.ship)) this.ui('confirm'); break;
    }
  }
}
