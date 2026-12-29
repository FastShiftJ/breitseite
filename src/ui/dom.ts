import type { ShipClass } from '../config/types';

export const esc = (s: string | number) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export function el<T extends HTMLElement = HTMLElement>(html: string): T { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as T; }
export const $ = <T extends Element = HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;
export const num = (v: number) => Math.round(v).toLocaleString('de-DE');
export const km = (m: number) => (m / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const clock = (s: number) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Klassensymbol als Aufsicht: Rumpf mit Turmstrichen, Träger mit Flugdeck. Bug zeigt nach oben, 24x24. */
const GLYPH: Record<ShipClass, string> = {
  battleship: 'M12 1C16 5 17.5 9 17.5 14V23H6.5V14C6.5 9 8 5 12 1ZM8.6 9.2V11.2H15.4V9.2ZM8.6 13.4V15.4H15.4V13.4ZM8.6 17.6V19.6H15.4V17.6Z',
  cruiser: 'M12 1.5C15 5.5 16.2 9.5 16.2 14V22.5H7.8V14C7.8 9.5 9 5.5 12 1.5ZM9.5 10.6V12.6H14.5V10.6ZM9.5 15.8V17.8H14.5V15.8Z',
  destroyer: 'M12 3C14 7 14.8 10.5 14.8 14.5V21H9.2V14.5C9.2 10.5 10 7 12 3ZM10.6 13V15H13.4V13Z',
  carrier: 'M8 1.5H16L18 5V22.5H6V5ZM11.2 5V9H12.8V5ZM11.2 11V15H12.8V11ZM11.2 17V20.5H12.8V17Z',
  freighter: 'M8.5 3H15.5V21H8.5ZM10.2 9.5V14.5H13.8V9.5Z',
};
const paths = {} as Record<ShipClass, Path2D>;
export const glyphPath = (c: ShipClass) => (paths[c] ??= new Path2D(GLYPH[c]));
export const glyphSvg = (c: ShipClass, size = 22) => `<svg class="glyph" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${GLYPH[c]}"/></svg>`;

const I: Record<string, string> = {
  ap: '<path d="M12 2c3 3.4 4 6.4 4 10v6H8v-6c0-3.600 1-6.600 4-10Z" fill="currentColor"/><path d="M8 20h8v2H8z" fill="currentColor"/>',
  he: '<path d="M12 2c3 3.400 4 6.400 4 10v6H8v-6c0-3.600 1-6.600 4-10Z" fill="none" stroke="currentColor" stroke-width="1.800"/><path d="m12 7 1.200 2.600 2.800.4-2 2 .5 2.800-2.500-1.300-2.500 1.300.5-2.800-2-2 2.800-.4Z" fill="currentColor"/><path d="M8 20h8v2H8z" fill="currentColor"/>',
  torpedo: '<path d="M2 12c0-2 1.500-3.500 4-3.500h12v7H6C3.500 15.500 2 14 2 12Zm17-5 3-1.500v13L19 17Z" fill="currentColor"/>',
  mine: '<circle cx="12" cy="13" r="6" fill="currentColor"/><path d="M12 3.500V7M12 19v3M3 13h3M18 13h3M5.600 6.600 8 9M18.400 6.600 16 9M5.600 19.400 8 17M18.400 19.400 16 17" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" fill="none"/>',
  overdrive: '<path d="M13.500 2 4.500 13.500H11L9.500 22 19.500 9.500H13Z" fill="currentColor"/>',
  gear: '<path d="M10.500 2h3l.5 2.600 1.800.8L18 3.900 20.100 6l-1.500 2.200.8 1.800 2.600.5v3l-2.600.5-.8 1.800 1.500 2.200-2.100 2.100-2.200-1.500-1.800.8-.5 2.600h-3l-.5-2.600-1.800-.8L6 20.100 3.900 18l1.500-2.200-.8-1.800L2 13.500v-3l2.600-.5.8-1.800L3.900 6 6 3.900l2.200 1.500 1.800-.8ZM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7Z" fill="currentColor"/>',
  star: '<path d="m12 2 3 6.500 7 .8-5.200 4.800 1.400 7L12 17.600 5.800 21.100l1.400-7L2 9.300l7-.8Z" fill="currentColor"/>',
  repair: '<path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7Z" fill="currentColor"/>',
  smoke: '<path d="M7 18a4 4 0 0 1-.6-7.950A5.500 5.500 0 0 1 17 9.100 4.500 4.500 0 0 1 17 18Z" fill="currentColor"/>',
  hydro: '<circle cx="12" cy="12" r="2.500" fill="currentColor"/><path d="M12 5a7 7 0 0 1 7 7M12 1.500A10.500 10.500 0 0 1 22.500 12M12 19a7 7 0 0 1-7-7M12 22.500A10.500 10.500 0 0 1 1.500 12" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round"/>',
  fighters: '<path d="M12 2c.8 0 1.300 1.500 1.300 4v2.500L22 13v2l-8.700-1.500-.4 5 2.600 1.700V22H8.500v-1.800l2.600-1.700-.4-5L2 15v-2l8.700-4.500V6c0-2.500.5-4 1.300-4Z" fill="currentColor"/>',
  dc: '<path d="M14.500 3.200a5.500 5.500 0 0 0-5 7.500L3 17.200 6.800 21l6.500-6.500a5.500 5.500 0 0 0 7.300-6.700l-3.400 3.400-3-1-1-3 3.400-3.400a5.500 5.500 0 0 0-2.100-.6Z" fill="currentColor"/>',
  recon: '<path d="M12 5C6.500 5 2.800 9 1.500 12c1.300 3 5 7 10.500 7s9.200-4 10.500-7C21.200 9 17.500 5 12 5Zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8Z" fill="currentColor"/>',
  dive: '<path d="M10.500 2h3v5l6 3v2l-6-1v4l2 1.500V18h-7v-1.500l2-1.500v-4l-6 1v-2l6-3ZM12 19l2.500 3h-5Z" fill="currentColor"/>',
  fire: '<path d="M12 2c.5 3.500 5.500 6 5.500 11.500a5.500 5.500 0 0 1-11 0c0-2.500 1.200-4 2.300-5.300.3 1.600 1 2.500 1.900 2.800C10.200 7.800 10.500 4.500 12 2Z" fill="currentColor"/>',
  flood: '<path d="M2 14c2 0 2-1.500 5-1.500S10 14 12 14s2-1.500 5-1.500S20 14 22 14v3c-2 0-2-1.500-5-1.500S14 17 12 17s-2-1.500-5-1.500S4 17 2 17Zm5-3 5-8 5 8c-2.500 0-3 1.200-5 1.200S9.500 11 7 11Z" fill="currentColor"/>',
  rudder: '<path d="M11 2h2v5h-2zM8 8h8v6c0 4-2 6-4 8-2-2-4-4-4-8Z" fill="currentColor"/>',
  engine: '<path d="M10.500 2h3l.5 2.600 1.800.8L18 3.900 20.100 6l-1.500 2.200.8 1.800 2.600.5v3l-2.600.5-.8 1.800 1.500 2.200-2.100 2.100-2.200-1.500-1.800.8-.5 2.600h-3l-.5-2.600-1.800-.8L6 20.100 3.900 18l1.500-2.200-.8-1.800L2 13.500v-3l2.600-.5.8-1.800L3.900 6 6 3.900l2.200 1.500 1.800-.8ZM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7Z" fill="currentColor"/>',
  camera: '<path d="M4 7h3l1.500-2.500h7L17 7h3a1.500 1.500 0 0 1 1.500 1.500v9A1.500 1.500 0 0 1 20 19H4a1.500 1.500 0 0 1-1.500-1.500v-9A1.500 1.500 0 0 1 4 7Zm8 2a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" fill="currentColor"/>',
  map: '<path d="m9 3 6 2.500L21 3v15.500L15 21l-6-2.500L3 21V5.500Zm0 2.500v11l6 2.500V8Z" fill="currentColor"/>',
  scope: '<path d="M11 2h2v3.100A7 7 0 0 1 18.900 11H22v2h-3.100A7 7 0 0 1 13 18.900V22h-2v-3.100A7 7 0 0 1 5.100 13H2v-2h3.100A7 7 0 0 1 11 5.100Zm1 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 3.500a1.500 1.500 0 1 1 0 3 1.500 1.500 0 0 1 0-3Z" fill="currentColor"/>',
  pause: '<path d="M7 4h3.500v16H7zM13.500 4H17v16h-3.500z" fill="currentColor"/>',
  lock: '<path d="M6 10V8a6 6 0 0 1 12 0v2h1.500v11h-15V10Zm2.500 0h7V8a3.500 3.500 0 0 0-7 0Z" fill="currentColor"/>',
  check: '<path d="m4 12.500 5.200 5.200L20 7" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/>',
};
export const icon = (n: string, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${I[n] ?? ''}</svg>`;

/** Zahl mit einer Nachkommastelle in deutscher Schreibweise. */
export const dec = (v: number) => v.toFixed(1).replace('.', ',');
