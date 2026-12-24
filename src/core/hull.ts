import type { HullConfig } from '../config/types';
import { clamp, smooth } from './math';

/**
 * Rumpfform. Physik (Trefferprüfung) und Rendering (Mesh) nutzen dieselbe Funktion,
 * damit sichtbarer Rumpf und Trefferfläche übereinstimmen.
 * u läuft von -1 (Heck) bis +1 (Bug).
 */
export function halfBreadth(h: HullConfig, u: number): number {
  const bow = h.length > 180 ? 0.12 : 0.05;
  let f = 1;
  if (u > bow) { const t = clamp((1 - u) / (1 - bow), 0, 1); f = Math.pow(1 - (1 - t) * (1 - t), 0.86); }
  else if (u < -0.45) { const t = clamp((u + 1) / 0.55, 0, 1); f = h.stern + (1 - h.stern) * Math.sin(t * Math.PI / 2); }
  return f * h.beam / 2;
}
/** Deckshöhe über der Wasserlinie. */
export function deckHeight(h: HullConfig, u: number): number {
  const s = smooth(0.1, 1, u);
  return h.freeboard + h.sheer * s * s;
}
