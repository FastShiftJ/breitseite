export interface Vec3 { x: number; y: number; z: number }
export const DEG = Math.PI / 180;
export const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Winkel auf (-PI, PI] normieren. */
export const wrap = (a: number) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
export const lerpAngle = (a: number, b: number, t: number) => a + wrap(b - a) * t;
export const approach = (v: number, target: number, step: number) => (v < target ? Math.min(v + step, target) : Math.max(v - step, target));
/** Kompasspeilung: 0 = Nord (-z), 90° = Ost (+x). */
export const bearing = (ax: number, az: number, bx: number, bz: number) => Math.atan2(bx - ax, -(bz - az));
export const dirX = (h: number) => Math.sin(h);
export const dirZ = (h: number) => -Math.cos(h);
export const dist2 = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);
/** Exponentielle Annäherung, unabhängig von der Bildrate. */
export const damp = (a: number, b: number, rate: number, dt: number) => lerp(a, b, 1 - Math.exp(-rate * dt));
