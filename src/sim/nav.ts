import { Terrain } from './terrain';

/** Grobes Wegfindungsraster mit Sicherheitsabstand zum Land (A*). */
export class NavGrid {
  readonly n = 112;
  readonly cell: number;
  readonly ext: number;
  /** Kosten je Zelle; Infinity = gesperrt. */
  readonly cost: Float32Array;

  constructor(terrain: Terrain) {
    this.ext = terrain.map.size;
    this.cell = (2 * this.ext) / this.n;
    const land = new Uint8Array(this.n * this.n);
    this.cost = new Float32Array(this.n * this.n).fill(1);
    for (let j = 0; j < this.n; j++) for (let i = 0; i < this.n; i++) {
      const [x, z] = this.pos(i, j);
      let m = -99;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) m = Math.max(m, terrain.height(x + a * this.cell * 0.4, z + b * this.cell * 0.4));
      if (m > -13) land[j * this.n + i] = 1;
    }
    for (let j = 0; j < this.n; j++) for (let i = 0; i < this.n; i++) {
      let near = 9;
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
        const x = i + a, y = j + b;
        if (x >= 0 && y >= 0 && x < this.n && y < this.n && land[y * this.n + x]) near = Math.min(near, Math.hypot(a, b));
      }
      const k = j * this.n + i;
      if (near === 0) this.cost[k] = Infinity;
      else if (near <= 1.5) this.cost[k] = 7;
      else if (near <= 2.9) this.cost[k] = 2.2;
      if (i < 2 || j < 2 || i > this.n - 3 || j > this.n - 3) this.cost[k] += 6;
    }
  }
  pos(i: number, j: number): [number, number] { return [(i + 0.5) * this.cell - this.ext, (j + 0.5) * this.cell - this.ext]; }
  private index(x: number, z: number) {
    const c = (v: number) => Math.min(this.n - 1, Math.max(0, Math.floor((v + this.ext) / this.cell)));
    return c(z) * this.n + c(x);
  }
  isBlocked(x: number, z: number) {
    if (Math.abs(x) > this.ext || Math.abs(z) > this.ext) return true;
    return this.cost[this.index(x, z)] === Infinity;
  }
  /** Freie Fahrt auf gerader Linie, ohne küstennahe Zellen? */
  clear(ax: number, az: number, bx: number, bz: number, maxCost = 3) {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (this.cell * 0.6)));
    for (let i = 1; i <= n; i++) if (this.cost[this.index(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n)] > maxCost + 6) return false;
      else if (this.cost[this.index(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n)] === 7) return false;
    return true;
  }
  private nearestFree(k: number) {
    if (this.cost[k] !== Infinity) return k;
    const ci = k % this.n, cj = Math.floor(k / this.n);
    for (let r = 1; r < 24; r++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
      if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
      const i = ci + a, j = cj + b;
      if (i >= 0 && j >= 0 && i < this.n && j < this.n && this.cost[j * this.n + i] !== Infinity) return j * this.n + i;
    }
    return k;
  }
  /** Wegpunkte von A nach B (geglättet). Leere Liste, wenn kein Weg existiert. */
  path(ax: number, az: number, bx: number, bz: number): [number, number][] {
    if (this.clear(ax, az, bx, bz)) return [[bx, bz]];
    const s = this.nearestFree(this.index(ax, az)), g = this.nearestFree(this.index(bx, bz)), n = this.n;
    const gi = g % n, gj = Math.floor(g / n);
    const dist = new Float32Array(n * n).fill(Infinity), prev = new Int32Array(n * n).fill(-1), closed = new Uint8Array(n * n);
    const heap: [number, number][] = [];
    const push = (f: number, k: number) => {
      let i = heap.push([f, k]) - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1; let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
        }
      }
      return top[1];
    };
    dist[s] = 0; push(0, s);
    while (heap.length) {
      const k = pop();
      if (k === g) break;
      if (closed[k]) continue;
      closed[k] = 1;
      const i = k % n, j = Math.floor(k / n);
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        if (!a && !b) continue;
        const x = i + a, y = j + b;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const q = y * n + x, c = this.cost[q];
        if (c === Infinity || closed[q]) continue;
        const d = dist[k] + (a && b ? 1.414 : 1) * c;
        if (d < dist[q]) { dist[q] = d; prev[q] = k; push(d + Math.hypot(x - gi, y - gj), q); }
      }
    }
    if (dist[g] === Infinity) return [];
    const raw: [number, number][] = [];
    for (let k = g; k !== -1; k = prev[k]) raw.push(this.pos(k % n, Math.floor(k / n)));
    raw.reverse();
    const out: [number, number][] = [];
    let cx = ax, cz = az, i = 0;
    while (i < raw.length) {
      let j = raw.length - 1;
      while (j > i && !this.clear(cx, cz, raw[j][0], raw[j][1])) j--;
      out.push(raw[j]); [cx, cz] = raw[j]; i = j + 1;
    }
    if (this.cost[this.index(bx, bz)] !== Infinity) out[out.length - 1] = [bx, bz];
    return out;
  }
}
