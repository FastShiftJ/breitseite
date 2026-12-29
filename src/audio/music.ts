/** Akkordfolge in MIDI-Tönen: Grundton und Dreiklang, je zwei Takte. */
const CALM = [[38, 62, 65, 69], [34, 58, 62, 65], [41, 60, 65, 69], [36, 60, 64, 67]], DARK = [[38, 62, 65, 69], [39, 63, 67, 70], [38, 62, 65, 69], [33, 61, 64, 69]];
const BASS = [0, 0, 12, 0, 7, 0, 12, 7], TUNE = [[0, 74, 3], [3, 77, 1], [4, 76, 4], [16, 72, 3], [19, 74, 1], [20, 69, 4], [32, 72, 3], [35, 74, 1], [36, 77, 4], [48, 76, 6]];
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Zurückhaltende Musik aus dem Synthesizer, die mit dem Gefecht mitgeht: Ruhe nur Flächen, Gefahr mit Bass und Trommeln. */
export class Music {
  private out: GainNode; private lp: BiquadFilterNode; private step = 0; private next = 0; private level = 0; private volume = 0.5;
  constructor(private c: AudioContext, master: AudioNode, reverb: AudioNode, private noise: AudioBuffer) {
    this.out = c.createGain(); this.out.gain.value = 0; this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 1500; const send = c.createGain(); send.gain.value = 0.5;
    this.lp.connect(this.out); this.out.connect(master); this.out.connect(send).connect(reverb);
  }
  setVolume(v: number) { this.volume = v; }
  private note(f: number, t: number, dur: number, g: number, type: OscillatorType, attack: number, detune = 0) {
    const o = this.c.createOscillator(), e = this.c.createGain(); o.type = type; o.frequency.value = f; o.detune.value = detune;
    e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + attack); e.gain.setValueAtTime(g, t + Math.max(attack, dur * 0.55)); e.gain.linearRampToValueAtTime(0, t + dur); o.connect(e).connect(this.lp); o.start(t); o.stop(t + dur + 0.02);
  }
  private drum(t: number, g: number) {
    const o = this.c.createOscillator(), e = this.c.createGain(), n = this.c.createBufferSource(), f = this.c.createBiquadFilter(), ne = this.c.createGain();
    o.frequency.setValueAtTime(96, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.22); e.gain.setValueAtTime(g, t); e.gain.exponentialRampToValueAtTime(0.0008, t + 0.55); o.connect(e).connect(this.out); o.start(t); o.stop(t + 0.6);
    n.buffer = this.noise; f.type = 'lowpass'; f.frequency.value = 480; ne.gain.setValueAtTime(g * 0.6, t); ne.gain.exponentialRampToValueAtTime(0.0008, t + 0.16); n.connect(f).connect(ne).connect(this.out); n.start(t, Math.random() * 2, 0.2);
  }
  /** Jedes Bild aufrufen. `heat` 0..1 = Gefahr, `boss` wechselt in die dunkle Folge. */
  update(heat: number, boss: boolean, active: boolean) {
    const c = this.c, t = c.currentTime; if (c.state !== 'running') return;
    this.level += (heat - this.level) * (heat > this.level ? 0.02 : 0.004); this.out.gain.setTargetAtTime(active ? this.volume * 0.5 : 0, t, 0.7); this.lp.frequency.setTargetAtTime(900 + this.level * 2100, t, 0.8);
    if (!this.volume || !active) { this.next = 0; return; }
    if (this.next < t - 0.3) { this.next = t + 0.1; this.step = Math.floor(this.step / 16) * 16; }
    const L = this.level, beat = 60 / (boss ? 96 : 84) / 2, song = boss ? DARK : CALM;
    while (this.next < t + 0.22) {
      const s = this.step, q = this.next, ch = song[Math.floor(s / 16) % 4], k = s % 16;
      if (k === 0) for (const m of ch.slice(1)) for (const d of [-7, 6]) this.note(hz(m - 12), q, beat * 17, 0.028, 'sawtooth', 1.1, d);
      if (k === 0) this.note(hz(ch[0]), q, beat * 16, 0.12, 'triangle', 0.5);
      if (L > 0.3 && (k % 2 === 0 || L > 0.55)) this.note(hz(ch[0] + BASS[k % 8]), q, beat * 0.85, 0.05 + 0.06 * L, 'sawtooth', 0.012);
      if (L > 0.5 && (k === 0 || k === 6 || k === 8 || (L > 0.75 && (k === 11 || k === 14)))) this.drum(q, 0.3 * L * (k % 8 ? 0.7 : 1));
      if (!boss) for (const [at, m, len] of TUNE) if (s % 128 === at + 64) this.note(hz(m - 12), q, beat * len * 1.5, 0.05, 'triangle', 0.09);
      this.step++; this.next += beat;
    }
  }
}
