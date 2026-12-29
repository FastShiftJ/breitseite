import { BALANCE, type Difficulty, type ModeId } from '../config/balancing';
import { buildSpec, getMap, RESEARCH, SHIPS } from '../config/registry';
import type { MapConfig, ShipClass } from '../config/types';
import { DEG, approach, bearing, clamp, dirX, dirZ, dist2, smooth, wrap, type Vec3 } from '../core/math';
import { Rng } from '../core/rng';
import { createWaves, seaScale, waveHeight, type Wave } from '../core/waves';
import { halfBreadth } from '../core/hull';
import { leadPoint, muzzleSpeed, shellPosition, shellVelocity, solveElevation } from './ballistics';
import { BotBrain } from './ai/bot';
import { judgeShell, traceShip, zoneAt, type Impact } from './damage';
import { Ship, type Ammo, type Bomb, type Mine, type Shell, type Strike, type SimEvent, type Smoke, type Squadron, type Team, type Torpedo } from './entities';
import { createMode, type Mode } from './modes';
import { NavGrid } from './nav';
import { updateSquadrons } from './squadrons';
import { Terrain } from './terrain';
import { Weather } from './weather';

export interface MatchConfig {
  map: string; mode: ModeId; difficulty: Difficulty; teamSize: number; seed: number;
  /** Null: reines Bot-Gefecht (Tests, Balancing, Zuschauer). */
  player: { ship: string; modules: string[]; paint: string; flag: string; name: string } | null;
}

const NAMES = ['Falk', 'Brandung', 'Kaltwasser', 'Lotse', 'Möwe', 'Nebelhorn', 'Kielholer', 'Sextant', 'Ankerwinde', 'Backbord', 'Windstärke 9', 'Klabauter',
  'Seekarte', 'Tidenhub', 'Leuchtfeuer', 'Schotstek', 'Bugwelle', 'Fender', 'Ruderblatt', 'Kompassrose', 'Dünung', 'Poller', 'Steuermann', 'Heckwelle'];

/**
 * Autoritative Gefechtssimulation. Kennt weder DOM noch Three.js, läuft mit festem Zeitschritt
 * und ist bei gleichem Seed und gleichen Befehlen deterministisch. Ein späterer Server instanziiert
 * genau diese Klasse.
 */
export class World {
  readonly rng: Rng;
  readonly map: MapConfig;
  readonly terrain: Terrain;
  readonly nav: NavGrid;
  readonly weather: Weather;
  readonly waves: Wave[];
  readonly mode: Mode;
  readonly duration: number;
  time = 0;
  ships: Ship[] = [];
  shells: Shell[] = [];
  torpedoes: Torpedo[] = [];
  squadrons: Squadron[] = [];
  smokes: Smoke[] = [];
  bombs: Bomb[] = [];
  mines: Mine[] = [];
  strikes: Strike[] = [];
  /** Zeitpunkt des Abpfiffs. */
  endedAt = 0;
  /** Restzeit, in der ein Blitz Schiffe um seinen Einschlagort aufdeckt. */
  flash = { t: 0, x: 0, z: 0 };
  private nextBolt = 6;
  player: Ship | null = null;
  events: SimEvent[] = [];
  over: { winner: Team | -1; reason: string } | null = null;
  private brains = new Map<Ship, BotBrain>();
  private nextId = 1;
  private spotTimer = 0;

  constructor(readonly config: MatchConfig) {
    this.rng = new Rng(config.seed);
    this.map = getMap(config.map);
    this.terrain = new Terrain(this.map);
    this.nav = new NavGrid(this.terrain);
    this.weather = new Weather(this.map, this.rng.int(8));
    this.waves = createWaves(this.map.swellDir);
    this.duration = BALANCE.match.duration[config.mode];
    this.setupTeams();
    this.mode = createMode(this);
    this.updateSpotting();
  }

  newId() { return this.nextId++; }
  emit(e: SimEvent) { this.events.push(e); }
  drainEvents() { const e = this.events; this.events = []; return e; }
  get seaScale() { return seaScale(this.weather.sea); }
  brainOf(s: Ship) { return this.brains.get(s); }

  // ---------------------------------------------------------------- Aufstellung

  private setupTeams() {
    const { mode, player, difficulty } = this.config;
    const size = mode === 'duel' ? 1 : this.config.teamSize;
    const names = [...NAMES].sort(() => this.rng.next() - 0.5);
    const tier = BALANCE.ai[difficulty].moduleTier;
    const modules = RESEARCH.nodes.filter((n) => n.tier <= tier).map((n) => n.id);
    const comp: ShipClass[] = ['battleship', 'cruiser', 'destroyer', 'cruiser', 'destroyer', 'battleship', 'cruiser', 'destroyer'];
    if (size >= 4) comp.splice(3, 0, 'carrier');
    const byClass = (c: ShipClass) => SHIPS.filter((s) => s.playable && s.class === c);
    const playerClass = player ? SHIPS.find((s) => s.id === player.ship)!.class : null;
    for (const team of [0, 1] as Team[]) {
      const list = comp.slice(0, size);
      if (mode === 'duel') list[0] = playerClass && playerClass !== 'carrier' ? playerClass : 'cruiser';
      if (team === 0 && player) {
        // Der Spieler übernimmt den Platz seiner Klasse, damit die Teams vergleichbar bleiben.
        const i = Math.max(0, list.indexOf(playerClass!));
        list.splice(i, 1);
        const s = new Ship(this.newId(), player.name, 0, buildSpec(player.ship, player.modules), false, { paint: player.paint, flag: player.flag });
        this.ships.push(s); this.player = s;
      }
      for (const c of list) {
        const cfg = this.rng.pick(byClass(c));
        const s = new Ship(this.newId(), names.pop() ?? 'Bot', team, buildSpec(cfg.id, modules), true,
          { paint: this.rng.pick(['werft', 'sturm', 'splitter', 'baltic', 'woge']), flag: this.rng.pick(['nordwind', 'kompass', 'koralle', 'gezeiten']) });
        this.ships.push(s);
        this.brains.set(s, new BotBrain(this, s));
      }
      if (mode === 'defense') continue;
      const base = buildSpec('frachter', []), freighter = { ...base, durability: { ...base.durability, hp: Math.round(base.durability.hp * (BALANCE.match.convoyHull[this.map.id] ?? 1)) } };
      if (mode === 'convoy' && team === 0) for (let i = 0; i < BALANCE.match.convoyShips; i++) {
        this.ships.push(new Ship(this.newId(), `Frachter ${i + 1}`, 0, freighter, true, { paint: 'werft', flag: 'signal' }));
      }
    }
    if (mode === 'defense') this.setupWaves(names, modules, byClass);
    for (const s of this.ships) if (s.deployed && s.spec.class !== 'freighter') this.placeAtSpawn(s);
  }

  /** Hafen verteidigen: Versorger vor Anker und alle Angriffswellen, die später eintreffen. */
  private setupWaves(names: string[], modules: string[], byClass: (c: ShipClass) => typeof SHIPS) {
    const D = BALANCE.defense, B = BALANCE.boss, n = this.config.teamSize;
    // Gegner aus der normalen Aufstellung gibt es hier nicht
    this.ships = this.ships.filter((s) => s.team === 0); for (const s of this.brains.keys()) if (s.team === 1) this.brains.delete(s);
    const guard = buildSpec('frachter', []); guard.durability.hp = Math.round(guard.durability.hp * D.guardHull);
    this.map.anchorage.forEach(([x, z, h], i) => { const s = new Ship(this.newId(), `Versorger ${i + 1}`, 0, guard, true, { paint: 'werft', flag: 'signal' }); s.reset(x, z, h * DEG); this.ships.push(s); });
    const order: ShipClass[][] = [['destroyer', 'cruiser'], ['cruiser', 'destroyer', 'cruiser'], ['battleship', 'destroyer', 'cruiser'], ['battleship', 'cruiser', 'destroyer', 'cruiser'], ['destroyer', 'cruiser']];
    const foe = this.map.spawns[1], own = this.map.spawns[0], look = bearing(foe.x, foe.z, own.x, own.z);
    D.waves.forEach((share, w) => {
      const last = w === D.waves.length - 1, count = Math.max(last ? 1 : 2, Math.round(n * share)), list: string[] = Array.from({ length: count }, (_, i) => this.rng.pick(byClass(order[w][i % order[w].length])).id);
      if (last) list.unshift('leviathan');
      list.forEach((id, i) => {
        const spec = buildSpec(id, id === 'leviathan' ? [] : modules); if (spec.boss) spec.durability.hp = Math.round(spec.durability.hp * (B.hpBase + B.hpPerShip * n));
        const s = new Ship(this.newId(), spec.boss ? 'Leviathan' : names.pop() ?? `Angreifer ${i + 1}`, 1, spec, true, { paint: spec.boss ? 'glut' : this.rng.pick(['sturm', 'splitter', 'baltic']), flag: spec.boss ? 'admiral' : 'kompass' });
        const off = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 520;
        let x = foe.x * 0.72 + Math.cos(look) * off, z = foe.z * 0.72 + Math.sin(look) * off;
        for (let k = 0; k < 40 && this.nav.isBlocked(x, z); k++) { x += (foe.x - x) * 0.15; z += (foe.z - z) * 0.15; }
        s.reset(x, z, look); s.wave = w + 1; s.deployed = s.alive = false; s.visible = [false, true]; this.ships.push(s); this.brains.set(s, new BotBrain(this, s));
      });
    });
  }

  /** Lässt ein vorbereitetes Schiff der Angriffswelle ins Gebiet einlaufen. */
  deploy(s: Ship) {
    s.reset(s.x, s.z, s.heading); s.deployed = true; s.cmd.throttle = 1; s.speed = s.maxSpeed * 0.7;
    s.cmd.aimX = s.x + dirX(s.heading) * 4000; s.cmd.aimZ = s.z + dirZ(s.heading) * 4000;
    this.emit({ type: 'respawn', ship: s });
  }

  placeAtSpawn(s: Ship) {
    const mates = this.ships.filter((o) => o.team === s.team && o.deployed && o.spec.class !== 'freighter');
    const i = mates.indexOf(s), sp = this.map.spawns[s.team], h = sp.heading * DEG;
    const gap = Math.min(560, (this.map.size * 1.1) / Math.max(1, mates.length));
    let off = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * gap;
    const back = s.spec.class === 'carrier' ? -450 : s.spec.class === 'destroyer' ? 350 : 0;
    if (this.config.mode === 'convoy' && s.team === 0) off *= 0.8;
    let x = sp.x + Math.cos(h) * off + dirX(h) * back, z = sp.z + Math.sin(h) * off + dirZ(h) * back;
    // Verteidiger liegen vor den Versorgern
    if (this.config.mode === 'defense') { x += dirX(h) * 1700; z += dirZ(h) * 1700; }
    if (this.config.mode === 'duel') { x = sp.x * 0.7; z = sp.z * 0.7; }
    for (let k = 0; k < 40 && this.nav.isBlocked(x, z); k++) { x += (sp.x - x) * 0.15; z += (sp.z - z) * 0.15; }
    s.reset(x, z, h);
    s.cmd.throttle = s.isBot ? 1 : s.cmd.throttle;
    s.speed = s.maxSpeed * 0.4;
    s.cmd.aimX = x + dirX(h) * 4000; s.cmd.aimZ = z + dirZ(h) * 4000;
  }

  // ---------------------------------------------------------------- Hauptschritt

  step(dt: number = BALANCE.tick) {
    if (this.over) return;
    this.time += dt;
    this.weather.update(this.time / this.duration);
    this.updateStorm(dt);
    for (const [s, b] of this.brains) if (s.alive) b.update(dt);
    for (const s of this.ships) {
      if (!s.alive) {
        if (s.respawnIn > 0 && (s.respawnIn -= dt) <= 0) { this.placeAtSpawn(s); this.emit({ type: 'respawn', ship: s }); }
        continue;
      }
      s.stats.aliveTime += dt;
      this.moveShip(s, dt);
      this.updateStatus(s, dt);
      this.updateWeapons(s, dt);
    }
    this.collideShips(dt);
    this.updateShells(dt);
    this.updateTorpedoes(dt);
    this.updateMines(dt);
    this.updateStrikes(dt);
    updateSquadrons(this, dt);
    this.updateBombs(dt);
    for (const k of this.smokes) k.age += dt;
    this.smokes = this.smokes.filter((k) => k.age < BALANCE.smoke.life);
    if ((this.spotTimer -= dt) <= 0) { this.spotTimer = 0.25; this.updateSpotting(); if (this.mines.length) this.spotMines(); }
    this.mode.update(dt);
  }

  /** Nach dem Abpfiff läuft die Welt aus: Schiffe gleiten, Granaten fallen, aber nichts zählt mehr. */
  coast(dt: number = BALANCE.tick) {
    this.time += dt;
    for (const s of this.ships) if (s.alive) this.moveShip(s, dt);
    this.updateShells(dt); this.updateTorpedoes(dt); updateSquadrons(this, dt); this.updateBombs(dt);
    for (const k of this.smokes) k.age += dt;
  }

  finish(winner: Team | -1, reason: string) {
    if (this.over) return;
    this.endedAt = this.time;
    this.over = { winner, reason };
    this.emit({ type: 'end', winner, reason });
  }

  // ---------------------------------------------------------------- Bewegung

  /** Ruderlage, um einen Kurs zu halten. */
  helmFor(s: Ship, heading: number) {
    const diff = wrap(heading - s.heading), back = s.speed < -0.5 ? -1 : 1;
    return clamp((diff * 2.1 - s.yawRate * (3 + s.spec.hull.length / 40)) * back, -1, 1);
  }

  /** Autopilot: folgt einem Pfad um Hindernisse herum. Liefert den Sollkurs oder null am Ziel. */
  routeHeading(s: Ship, gx: number, gz: number, arrive = 260): number | null {
    if (dist2(s.x, s.z, gx, gz) < arrive) return null;
    const g = s.pathGoal;
    if (!(Math.hypot(g.x - gx, g.z - gz) < 500) || this.time - g.t > 12) {
      s.path = this.nav.path(s.x, s.z, gx, gz);
      s.pathGoal = { x: gx, z: gz, t: this.time };
    }
    while (s.path.length > 1 && (dist2(s.x, s.z, ...s.path[0]) < 240 || this.nav.clear(s.x, s.z, ...s.path[1]))) s.path.shift();
    const p = s.path[0] ?? [gx, gz];
    return bearing(s.x, s.z, p[0], p[1]);
  }

  /** Weicht vom Wunschkurs ab, wenn voraus Land liegt oder eine Kollision mit einem anderen Schiff droht. */
  safeHeading(s: Ship, want: number): number {
    const look = 260 + Math.abs(s.speed) * 9, v = Math.max(5, Math.abs(s.speed));
    const near = this.ships.filter((o) => o !== s && o.alive && dist2(s.x, s.z, o.x, o.z) < s.radius + o.radius + 900);
    // Bots übersehen je nach Stärke einzelne Minen, der Autopilot des Spielers keine
    const care = s.isBot ? BALANCE.ai[this.config.difficulty].evade * 55 : 100;
    const danger = this.mines.filter((m) => m.spotted && m.owner.team !== s.team && (m.id * 37 + s.id * 17) % 100 < care && dist2(s.x, s.z, m.x, m.z) < s.radius + look + 200);
    const free = (h: number) => {
      for (const m of danger) {
        const rx = m.x - s.x, rz = m.z - s.z, al = rx * dirX(h) + rz * dirZ(h);
        if (al > 0 && al < s.radius + look && Math.abs(rx * Math.cos(h) + rz * Math.sin(h)) < s.spec.hull.beam * 0.5 + 55) return false;
      }
      for (const o of near) {
        // Engste Annäherung bei gleichbleibender Fahrt; bei bereits engem Abstand zählt nur, dass er wächst
        const rx = o.x - s.x, rz = o.z - s.z, vx = o.vx - dirX(h) * v, vz = o.vz - dirZ(h) * v, t = clamp(-(rx * vx + rz * vz) / (vx * vx + vz * vz + 0.01), 0, 45);
        if (t > 0.5 && Math.hypot(rx + vx * t, rz + vz * t) < (s.radius + o.radius) * 0.62 + 35) return false;
      }
      for (let k = 1; k <= 5; k++) {
        const d = s.radius + (look * k) / 5;
        if (this.nav.isBlocked(s.x + dirX(h) * d, s.z + dirZ(h) * d)) return false;
      }
      return true;
    };
    if (free(want)) return want;
    for (let a = 15; a <= 165; a += 15) {
      const first = wrap(s.heading - want) > 0 ? 1 : -1;
      if (free(want + first * a * DEG)) return want + first * a * DEG;
      if (free(want - first * a * DEG)) return want - first * a * DEG;
    }
    return want;
  }

  private moveShip(s: Ship, dt: number) {
    const M = BALANCE.movement, m = s.spec.movement, L = s.spec.hull.length, c = s.cmd;
    let rudderCmd = clamp(c.rudder, -1, 1), throttle = clamp(c.throttle, -1, 1);
    if (c.waypoint) {
      const h = this.routeHeading(s, c.waypoint.x, c.waypoint.z, 220 + s.radius);
      if (h === null) c.waypoint = null;
      else rudderCmd = this.helmFor(s, this.safeHeading(s, h));
    }
    if (s.rudderJam <= 0) s.rudder = approach(s.rudder, rudderCmd, (dt * 2) / m.rudderShift);

    let vmax = s.maxSpeed * (1 - M.seaSpeedLoss * this.weather.sea);
    if (s.engineHit > 0) vmax *= BALANCE.effects.engineSpeed;
    vmax *= 1 - BALANCE.effects.floodSpeedLoss * s.floods.length;
    const over = s.abilityActive > 0 && s.spec.ability.type === 'overdrive';
    if (over) vmax *= 1 + s.spec.ability.power;
    if (s.spec.boss) vmax *= BALANCE.boss.speed[s.phase];
    if (Math.max(Math.abs(s.x), Math.abs(s.z)) > this.map.size) {
      // Gebietsgrenze: Fahrt bricht ein, das Schiff wird sanft zurückgedreht.
      vmax *= 0.45;
      s.yawRate += clamp(wrap(bearing(s.x, s.z, 0, 0) - s.heading), -1, 1) * 0.05 * dt;
    }
    let target = throttle * vmax * (throttle < 0 ? M.reverseFactor : 1);
    target *= 1 - M.turnSpeedLoss * Math.abs(s.rudder);
    const a = (vmax / m.accelTime) * (over ? 2.2 : 1);
    s.speed += clamp((target - s.speed) * 0.35, -a * 1.5, a * 1.5) * dt;

    const wantYaw = (s.rudder * s.speed) / m.turnRadius;
    s.yawRate += ((wantYaw - s.yawRate) * dt) / ((M.yawInertiaPer100m * L) / 100);
    s.heading = wrap(s.heading + s.yawRate * dt);
    s.x += s.vx * dt; s.z += s.vz * dt;

    this.ground(s, dt);
    this.floatShip(s, dt);
  }

  private ground(s: Ship, dt: number) {
    s.grounded = Math.max(0, s.grounded - dt);
    if (this.terrain.empty) return;
    const L2 = s.radius, sh = dirX(s.heading), ch = -dirZ(s.heading), depth = -s.spec.hull.draft * 0.7;
    for (const [u, side] of [[0.96, 0], [0.5, 1], [0.5, -1], [0, 1], [0, -1], [-0.6, 1], [-0.6, -1], [-0.98, 0]] as const) {
      const al = u * L2, si = side * halfBreadth(s.spec.hull, u);
      const x = s.x + sh * al + ch * si, z = s.z - ch * al + sh * si, h = this.terrain.height(x, z);
      if (h <= depth) continue;
      const [gx, gz] = this.terrain.downhill(x, z), push = Math.min(26, 5 + (h - depth) * 2.2) * dt;
      s.x += gx * push; s.z += gz * push;
      // Der Rumpf dreht sich vom Hindernis weg.
      s.heading = wrap(s.heading + clamp((gx * ch + gz * sh) * u, -1, 1) * 0.09 * dt);
      const v = Math.abs(s.speed);
      if (v > 7 && s.grounded <= 0) {
        this.damage(s, s.maxHp * 0.0012 * v, null, false);
        this.emit({ type: 'collision', ship: s, hard: v > 18 });
      }
      s.grounded = 1.5;
      s.speed *= Math.max(0, 1 - 1.6 * dt);
    }
  }

  /** Auftrieb, Stampfen und Rollen als gedämpfte Federn, die der Welle folgen. */
  private floatShip(s: Ship, dt: number) {
    const L2 = s.radius * 0.72, B = s.spec.hull.beam, sc = this.seaScale, t = this.time;
    const sh = Math.sin(s.heading), ch = Math.cos(s.heading), w = (al: number, si: number) =>
      waveHeight(this.waves, s.x + sh * al + ch * si, s.z - ch * al + sh * si, t, sc);
    const bow = w(L2, 0), stern = w(-L2, 0), mid = w(0, 0), st = w(0, B), pt = w(0, -B);
    s.y += ((bow + stern + mid * 2) / 4 - s.y) * Math.min(1, dt * 1.6);
    const small = clamp(170 / s.spec.hull.length, 0.6, 1.4);
    const targetPitch = Math.atan2(bow - stern, 2 * L2) * 0.85, targetRoll = Math.atan2(pt - st, 2 * B) * 0.75 * small;
    // Krängung nach außen in der Drehung plus Schlagseite durch Fluten.
    const heel = clamp(s.yawRate * s.speed * 0.045 * small, -0.16, 0.16);
    const flood = s.floods.reduce((n, f) => n + f.side * 0.045, 0);
    s.list += (flood - s.list) * dt * 0.25;
    const wr = 0.95 * small, wp = 1.25 * small;
    s.rollVel += ((targetRoll - heel + s.list - s.roll) * wr * wr - s.rollVel * 0.55 * wr) * dt;
    s.pitchVel += ((targetPitch - s.pitch) * wp * wp - s.pitchVel * 0.9 * wp) * dt;
    s.roll += s.rollVel * dt; s.pitch += s.pitchVel * dt;
  }

  private collideShips(dt: number) {
    const n = this.ships.length;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = this.ships[i], b = this.ships[j];
      if (!a.alive || !b.alive || dist2(a.x, a.z, b.x, b.z) > a.radius + b.radius) continue;
      for (const u of [-0.75, -0.38, 0, 0.38, 0.75]) for (const v of [-0.75, -0.38, 0, 0.38, 0.75]) {
        const ax = a.x + dirX(a.heading) * u * a.radius, az = a.z + dirZ(a.heading) * u * a.radius;
        const bx = b.x + dirX(b.heading) * v * b.radius, bz = b.z + dirZ(b.heading) * v * b.radius;
        const d = dist2(ax, az, bx, bz) || 0.1, min = (a.spec.hull.beam + b.spec.hull.beam) * 0.62;
        if (d >= min) continue;
        const nx = (ax - bx) / d, nz = (az - bz) / d, ma = a.maxHp, mb = b.maxHp, p = (min - d) * Math.min(1, dt * 4);
        a.x += nx * p * (mb / (ma + mb)); a.z += nz * p * (mb / (ma + mb));
        b.x -= nx * p * (ma / (ma + mb)); b.z -= nz * p * (ma / (ma + mb));
        const rel = Math.hypot(a.vx - b.vx, a.vz - b.vz);
        if (rel > 6 && a.grounded <= 0 && b.grounded <= 0) {
          a.grounded = b.grounded = 2;
          const enemy = a.team !== b.team, k = enemy ? 1 : 0.15;
          this.damage(a, Math.min(a.maxHp * 0.3, mb * 0.006 * rel) * k, enemy ? b : null, false);
          this.damage(b, Math.min(b.maxHp * 0.3, ma * 0.006 * rel) * k, enemy ? a : null, false);
          this.emit({ type: 'collision', ship: a, hard: true }); this.emit({ type: 'collision', ship: b, hard: true });
        }
        // Rümpfe schieben sich aneinander vorbei: Drehung von der Berührstelle weg, Fahrtverlust nur beim Auflaufen
        a.heading = wrap(a.heading + clamp((nx * Math.cos(a.heading) + nz * Math.sin(a.heading)) * Math.sign(u), -1, 1) * 0.05 * dt);
        b.heading = wrap(b.heading - clamp((nx * Math.cos(b.heading) + nz * Math.sin(b.heading)) * Math.sign(v), -1, 1) * 0.05 * dt);
        if ((a.vx - b.vx) * nx + (a.vz - b.vz) * nz < -0.5) { a.speed *= 1 - 0.25 * dt; b.speed *= 1 - 0.25 * dt; }
      }
    }
  }

  // ---------------------------------------------------------------- Zustand

  private updateStatus(s: Ship, dt: number) {
    const E = BALANCE.effects, c = s.cmd;
    s.fired = Math.max(0, s.fired - dt);
    s.immune = Math.max(0, s.immune - dt);
    s.rudderJam = Math.max(0, s.rudderJam - dt); s.engineHit = Math.max(0, s.engineHit - dt);
    s.dcCooldown = Math.max(0, s.dcCooldown - dt); s.abilityCooldown = Math.max(0, s.abilityCooldown - dt);
    const dot = s.maxHp * dt * (s.spec.boss ? BALANCE.boss.dotFactor : 1);
    for (const f of s.fires) { f.t -= dt; this.damage(s, E.fireDps * dot, f.owner, true); if (!s.alive) return; }
    for (const f of s.floods) { f.t -= dt; this.damage(s, E.floodDps * dot, f.owner, true); if (!s.alive) return; }
    s.fires = s.fires.filter((f) => f.t > 0); s.floods = s.floods.filter((f) => f.t > 0);

    if (c.damageControl) {
      c.damageControl = false;
      if (s.dcCooldown <= 0) {
        s.dcCooldown = BALANCE.damageControl.cooldown; s.immune = BALANCE.damageControl.immunity;
        s.fires = []; s.floods = []; s.rudderJam = s.engineHit = 0;
        for (const t of s.turrets) t.disabled = 0;
        this.emit({ type: 'damageControl', ship: s });
      }
    }
    const ab = s.spec.ability;
    if (c.ability) {
      c.ability = false;
      if (s.abilityCooldown <= 0 && s.abilityActive <= 0) {
        s.abilityActive = ab.duration; s.abilityCooldown = ab.cooldown + ab.duration; s.smokeTimer = 0;
        this.emit({ type: 'ability', ship: s, ability: ab.type });
      }
    }
    if (s.abilityActive > 0) {
      s.abilityActive -= dt;
      if (ab.type === 'repair') {
        const h = Math.min((s.maxHp * ab.power * dt) / ab.duration, s.healable, s.maxHp - s.hp);
        s.hp += h; s.healable -= h;
      } else if (ab.type === 'smoke' && (s.smokeTimer -= dt) <= 0) {
        s.smokeTimer = BALANCE.smoke.interval;
        this.smokes.push({ id: this.newId(), x: s.x - dirX(s.heading) * s.radius * 0.7, z: s.z - dirZ(s.heading) * s.radius * 0.7, age: 0, r: BALANCE.smoke.radius });
      }
    }
    for (const q of s.spec.squadrons) {
      const h = s.hangar[q.type];
      if (!h.ready && (h.prep -= dt) <= 0) { h.ready = true; h.planes = q.planes; if (s === this.player) this.emit({ type: 'squadron', ship: s, squad: null, what: 'ready', kind: q.type }); }
    }
  }

  /** Zieht Struktur ab, führt Statistik und löst das Versenken aus. */
  damage(s: Ship, amount: number, by: Ship | null, overTime: boolean) {
    if (!s.alive || amount <= 0 || this.over) return 0;
    if (by?.isBot && !s.isBot) amount *= BALANCE.ai[this.config.difficulty].damageTaken;
    const d = Math.min(s.hp, amount);
    s.hp -= d; s.stats.damageTaken += d;
    s.healable += d * (overTime ? 0.9 : 0.45);
    if (by && by.team !== s.team) { by.stats.damage += d; s.lastAttacker = by; }
    if (s.hp <= 0.5) this.sink(s, by ?? s.lastAttacker);
    return d;
  }

  private sink(s: Ship, by: Ship | null) {
    s.alive = false; s.hp = 0; s.stats.deaths++;
    s.fires = []; s.floods = [];
    if (by && by.team !== s.team) { by.stats.sinks++; if (s.spec.boss) by.stats.bossSinks++; }
    this.emit({ type: 'sunk', ship: s, by });
    this.mode.onSunk(s, by);
    if (this.mode.respawns(s)) s.respawnIn = this.config.mode === 'convoy' && s.team === 1 ? BALANCE.match.convoyAttackerDelay : this.config.mode === 'defense' && s.isBot ? BALANCE.defense.allyDelay : BALANCE.match.respawnDelay;
  }

  addFire(s: Ship, by: Ship | null, along: number, chance: number) {
    if (s.immune > 0 || s.fires.length >= BALANCE.effects.maxFires) return;
    if (!this.rng.chance(chance)) return;
    s.fires.push({ t: BALANCE.effects.fireDuration, owner: by, along });
    this.emit({ type: 'status', ship: s, attacker: by, what: 'fire' });
  }
  addFlood(s: Ship, by: Ship | null, side: number, chance: number) {
    if (s.immune > 0 || s.floods.length >= BALANCE.effects.maxFloods) return;
    if (!this.rng.chance(chance * s.spec.floodResist)) return;
    s.floods.push({ t: BALANCE.effects.floodDuration, owner: by, side: Math.sign(side) || 1 });
    this.emit({ type: 'status', ship: s, attacker: by, what: 'flood' });
  }

  // ---------------------------------------------------------------- Waffen

  private updateWeapons(s: Ship, dt: number) {
    const g = s.spec.main, c = s.cmd;
    if (g) {
      const p: Vec3 = { x: 0, y: 0, z: 0 }, v0 = muzzleSpeed(g.muzzleVelocity);
      let queue = 0;
      s.turrets.forEach((t, i) => {
        t.disabled = Math.max(0, t.disabled - dt);
        t.reload = Math.max(0, t.reload - dt);
        if (t.destroyed || t.disabled > 0) { t.aligned = false; t.fireIn = -1; return; }
        const tc = g.turrets[i];
        s.turretWorld(i, p);
        const d = clamp(dist2(p.x, p.z, c.aimX, c.aimZ), 250, g.range);
        const want = wrap(bearing(p.x, p.z, c.aimX, c.aimZ) - s.heading - tc.facing * DEG);
        const lim = tc.arc * DEG, goal = clamp(want, -lim, lim);
        t.offset = approach(t.offset, goal, s.spec.turretTraverse * dt);
        const sol = solveElevation(d, 3 - p.y, v0);
        t.elevation = approach(t.elevation, sol.elevation, 0.16 * dt);
        t.aligned = Math.abs(want) <= lim && Math.abs(t.offset - want) < 0.028 && Math.abs(t.elevation - sol.elevation) < 0.012;
        if (c.fire && t.aligned && t.reload <= 0 && t.fireIn < 0) { t.fireIn = queue++ * 0.11; t.pendingAmmo = c.ammo; }
        if (t.fireIn >= 0 && (t.fireIn -= dt) < 0) { t.fireIn = -1; this.fireTurret(s, i, d, sol.elevation, v0); }
      });
    }
    if (s.spec.secondary) this.fireSecondaries(s, dt);
    if (s.spec.mines) this.layMines(s, dt);
    if (s.spec.torpedoes) {
      for (const l of s.launchers) l.reload = Math.max(0, l.reload - dt);
      if (c.torpedo) { c.torpedo = false; this.fireTorpedoes(s, bearing(s.x, s.z, c.aimX, c.aimZ)); }
    }
  }

  private fireTurret(s: Ship, i: number, d: number, _elev: number, v0: number) {
    const g = s.spec.main!, t = s.turrets[i], tc = g.turrets[i], ammo = t.pendingAmmo, a = g[ammo], B = BALANCE.ballistics;
    t.reload = g.reload;
    const base = s.turretWorld(i, { x: 0, y: 0, z: 0 }), dir = s.turretBearing(i), W = this.weather;
    const spread = (Math.max(d, B.minDispersionRange) / 10000) * (1 + W.rain * B.rainDispersion + W.sea * B.seaDispersion);
    const roll = 1 + B.rollDispersion * this.rollPenalty(s), disp = [g.dispersion[0] * roll, g.dispersion[1] * roll];
    const len = g.caliber * 0.045, pos: Vec3[] = [];
    let sol = solveElevation(d, 3 - base.y, v0);
    for (let k = 0; k < tc.barrels; k++) {
      const lat = this.rng.gauss() * disp[0] * spread, lon = this.rng.gauss() * disp[1] * spread;
      sol = solveElevation(Math.max(200, d + lon), 3 - base.y, v0);
      const h = dir + Math.atan2(lat, d), ce = Math.cos(sol.elevation), off = (k - (tc.barrels - 1) / 2) * g.caliber * 0.0075;
      const o = { x: base.x + dirX(dir) * len + Math.cos(dir) * off, y: base.y + Math.sin(sol.elevation) * len, z: base.z + dirZ(dir) * len + Math.sin(dir) * off };
      pos.push(o);
      this.shells.push({
        id: this.newId(), owner: s, o, v: { x: dirX(h) * ce * v0, y: Math.sin(sol.elevation) * v0, z: dirZ(h) * ce * v0 },
        wx: W.windX * B.windInfluence, wz: W.windZ * B.windInfluence, t: 0, p: { ...o }, caliber: g.caliber, ammo,
        damage: a.damage, pen: a.penetration, fireChance: ammo === 'he' ? g.he.fireChance : BALANCE.effects.chance.apFire, v0, secondary: false, dead: false,
      });
    }
    s.stats.shots += tc.barrels;
    s.fired = BALANCE.detection.firingTime;
    // Rückstoß krängt das Schiff von der Feuerrichtung weg.
    s.rollVel -= Math.sin(dir - s.heading) * tc.barrels * Math.pow(g.caliber / 381, 2) * 0.0062 * (248 / s.spec.hull.length);
    this.emit({ type: 'muzzle', ship: s, turret: i, pos, dirX: dirX(dir), dirY: Math.sin(sol.elevation), dirZ: dirZ(dir), caliber: g.caliber });
  }

  private fireSecondaries(s: Ship, dt: number) {
    const q = s.spec.secondary!, B = BALANCE.ballistics;
    let best: (Ship | null)[] = [null, null], bd = [q.range, q.range];
    for (const e of this.ships) {
      if (!e.alive || e.team === s.team || !e.visible[s.team]) continue;
      const d = dist2(s.x, s.z, e.x, e.z), k = wrap(bearing(s.x, s.z, e.x, e.z) - s.heading) > 0 ? 1 : 0;
      if (d < bd[k]) { bd[k] = d; best[k] = e; }
    }
    for (const k of [0, 1] as const) {
      s.secTimer[k] -= dt;
      const e = best[k];
      if (!e || s.secTimer[k] > 0) continue;
      s.secTimer[k] = (q.reload / q.perSide) * this.rng.range(0.8, 1.2);
      const side = k ? 1 : -1, v0 = muzzleSpeed(780);
      const o = s.toWorld(this.rng.range(-0.3, 0.3) * s.radius, s.spec.hull.freeboard + 5, side * s.spec.hull.beam * 0.42, { x: 0, y: 0, z: 0 });
      if (this.terrain.blocked(o.x, o.y + 15, o.z, e.x, 15, e.z)) continue;
      const L = leadPoint(o.x, o.z, e.x, e.z, e.vx, e.vz, v0, { x: this.weather.windX, z: this.weather.windZ });
      const d0 = dist2(o.x, o.z, L.x, L.z), sc = Math.max(d0, 1500) / 10000;
      const d = d0 + this.rng.gauss() * 150 * sc, h = bearing(o.x, o.z, L.x, L.z) + Math.atan2(this.rng.gauss() * 115 * sc, d0);
      const el = solveElevation(d, 3 - o.y, v0).elevation, ce = Math.cos(el);
      this.shells.push({
        id: this.newId(), owner: s, o, v: { x: dirX(h) * ce * v0, y: Math.sin(el) * v0, z: dirZ(h) * ce * v0 },
        wx: this.weather.windX * B.windInfluence, wz: this.weather.windZ * B.windInfluence, t: 0, p: { ...o }, caliber: q.caliber, ammo: 'he',
        damage: q.damage, pen: q.caliber * 0.19, fireChance: 0.035, v0, secondary: true, dead: false,
      });
      this.emit({ type: 'secondary', ship: s, x: o.x, y: o.y, z: o.z, caliber: q.caliber });
    }
  }

  /** 0 = Schiff liegt waagerecht, 1 = volle Krängung. Zählt nur bei schwerem Sturm. */
  rollPenalty(s: Ship) {
    const B = BALANCE.ballistics, k = smooth(B.rollSea[0], B.rollSea[1], this.weather.sea);
    return k && k * clamp((Math.abs(s.roll) - B.rollFree) / (B.rollFull - B.rollFree), 0, 1);
  }

  // ---------------------------------------------------------------- Minen

  /** Mitte und Flugzeit einer Sperre, die auf (x, z) gezielt wird; die Wurfweite begrenzt den Punkt. */
  mineTarget(s: Ship, x: number, z: number) {
    const B = BALANCE.mine, h = bearing(s.x, s.z, x, z), d = clamp(dist2(s.x, s.z, x, z), B.minRange, s.spec.mines!.range);
    return { x: s.x + dirX(h) * d, z: s.z + dirZ(h) * d, heading: h, dist: d, time: B.flightBase + d / B.flightSpeed };
  }

  private layMines(s: Ship, dt: number) {
    const M = s.spec.mines!, q = s.mines, B = BALANCE.mine;
    if (q.charges < M.charges) { if ((q.reload -= dt) <= 0) { q.charges++; q.reload = q.charges < M.charges ? M.reload : 0; } }
    if (s.cmd.torpedo) {
      s.cmd.torpedo = false;
      if (q.charges > 0 && !q.queue) { if (q.charges === M.charges) q.reload = M.reload; q.charges--; q.queue = M.count; q.next = 0; const t = this.mineTarget(s, s.cmd.aimX, s.cmd.aimZ); q.x = t.x; q.z = t.z; }
    }
    if (!q.queue || (q.next -= dt) > 0) return;
    q.queue--; q.next = B.interval;
    const t = this.mineTarget(s, q.x, q.z), off = (q.queue - (M.count - 1) / 2) * M.spacing, R = this.rng;
    const x = q.x + Math.cos(t.heading) * off + R.gauss() * 9, z = q.z + Math.sin(t.heading) * off + R.gauss() * 9, p = s.toWorld(-s.radius * 0.62, 8, 0, { x: 0, y: 0, z: 0 });
    this.emit({ type: 'mineLaunch', ship: s, x: p.x, y: p.y, z: p.z, dirX: dirX(t.heading), dirZ: dirZ(t.heading) });
    const own = this.mines.filter((m) => m.owner === s); if (own.length >= B.max) own[0].dead = true;
    this.mines.push({ id: this.newId(), owner: s, x, z, fx: p.x, fz: p.z, fly: t.time, age: -t.time, spotted: false, dead: false });
  }

  private updateMines(dt: number) {
    if (!this.mines.length) return;
    const B = BALANCE.mine;
    for (const m of this.mines) {
      const was = m.age; if (m.dead || (m.age += dt) > B.life) { m.dead = true; continue; }
      if (was < 0 && m.age >= 0) { if (this.terrain.height(m.x, m.z) > -3) { m.dead = true; this.emit({ type: 'ground', x: m.x, y: Math.max(1, this.terrain.height(m.x, m.z)), z: m.z, caliber: 150 }); continue; } this.emit({ type: 'mineDrop', ship: m.owner, x: m.x, z: m.z }); }
      if (m.age < B.arming) continue;
      for (const e of this.ships) {
        if (!e.alive || e.team === m.owner.team) continue;
        const dx = m.x - e.x, dz = m.z - e.z, L2 = e.radius;
        if (Math.abs(dx) > L2 + B.pull || Math.abs(dz) > L2 + B.pull) continue;
        const s = Math.sin(e.heading), c = Math.cos(e.heading), al = dx * s - dz * c, si = dx * c + dz * s, u = al / L2, gap = Math.abs(si);
        if (Math.abs(u) < 1.15 && gap < B.pull) { const k = (Math.sign(si) * Math.min(gap, B.pullSpeed * dt)); m.x -= c * k; m.z -= s * k; }
        if (Math.abs(u) > 1.06 || Math.abs(si) > halfBreadth(e.spec.hull, clamp(u, -1, 1)) + B.trigger) continue;
        this.torpedoHit(e, m.owner, m.owner.spec.mines!.damage, m.x, m.z, clamp(u, -1, 1), si, true);
        m.dead = true; break;
      }
    }
    this.mines = this.mines.filter((m) => !m.dead);
  }

  // ---------------------------------------------------------------- Endgegner und Sturm

  /** Kündigt ein Trommelfeuer an: der Kreis liegt dort, wo das Ziel bei gleichem Kurs sein wird. */
  callStrike(owner: Ship, target: Ship) {
    const B = BALANCE.boss, R = this.rng, k = R.range(0.75, 1.05), r = B.strikeRadius;
    const s: Strike = { id: this.newId(), owner, x: target.x + target.vx * B.strikeWarn * k + R.gauss() * 45, z: target.z + target.vz * B.strikeWarn * k + R.gauss() * 45, r, t: B.strikeWarn, warn: B.strikeWarn };
    this.strikes.push(s); this.emit({ type: 'strikeWarn', strike: s });
  }

  private updateStrikes(dt: number) {
    if (!this.strikes.length) return;
    const B = BALANCE.boss;
    for (const q of this.strikes) {
      if ((q.t -= dt) > 0) continue;
      const hits: { ship: Ship; damage: number }[] = [];
      for (const e of this.ships) {
        if (!e.alive || e.team === q.owner.team) continue;
        const d = Math.max(0, dist2(e.x, e.z, q.x, q.z) - e.radius * 0.35); if (d > q.r) continue;
        const dealt = this.damage(e, B.strikeDamage * (1 - 0.6 * (d / q.r) ** 2) * (e.spec.class === 'freighter' ? 0.6 : 1), q.owner, false);
        hits.push({ ship: e, damage: dealt }); if (e.alive) this.addFire(e, q.owner, this.rng.range(-0.5, 0.5) * e.radius, 0.35);
      }
      this.emit({ type: 'strike', strike: q, hits });
    }
    this.strikes = this.strikes.filter((q) => q.t > 0);
  }

  /** Blitze decken für einen Moment alle Schiffe in der Umgebung auf. */
  private updateStorm(dt: number) {
    this.flash.t = Math.max(0, this.flash.t - dt);
    if (this.weather.storm < 0.05 || (this.nextBolt -= dt * this.weather.storm) > 0) return;
    const S = BALANCE.storm, R = this.rng, m = this.map.size * 0.9; this.nextBolt = S.interval * R.range(0.5, 1.6);
    this.flash = { t: S.reveal, x: R.range(-m, m), z: R.range(-m, m) };
    this.emit({ type: 'lightning', x: this.flash.x, z: this.flash.z });
  }

  /** Kann der Werfer in diese Richtung schießen? */
  launcherBears(s: Ship, i: number, dir: number) {
    const l = s.spec.torpedoes!.launchers[i], rel = wrap(dir - s.heading), a = Math.abs(rel);
    return a > 32 * DEG && a < 148 * DEG && (l.side === 0 || Math.sign(rel) === l.side);
  }
  private fireTorpedoes(s: Ship, dir: number) {
    const T = s.spec.torpedoes!, i = s.launchers.findIndex((l, k) => l.reload <= 0 && this.launcherBears(s, k, dir));
    if (i < 0) return;
    s.launchers[i].reload = T.reload;
    const l = T.launchers[i], side = Math.sign(wrap(dir - s.heading)) || 1;
    const p = s.toWorld(l.at[0], 0, side * (s.spec.hull.beam / 2 + 3), { x: 0, y: 0, z: 0 });
    for (let k = 0; k < l.tubes; k++)
      this.torpedoes.push({
        id: this.newId(), owner: s, x: p.x, z: p.z, heading: dir + (k - (l.tubes - 1) / 2) * BALANCE.torpedo.spread * DEG,
        speed: T.speedKn * BALANCE.movement.knotsToMs, dist: 0, range: T.range, damage: T.damage, arming: BALANCE.torpedo.arming, spotted: false, dead: false,
      });
    this.emit({ type: 'torpedoLaunch', ship: s, x: p.x, z: p.z });
  }

  private updateShells(dt: number) {
    const next: Vec3 = { x: 0, y: 0, z: 0 }, vel: Vec3 = { x: 0, y: 0, z: 0 };
    for (const s of this.shells) {
      s.t += dt;
      shellPosition(s.o, s.v, s.wx, s.wz, s.t, next);
      if (Math.min(next.y, s.p.y) < 60) {
        let hit: Impact | null = null, target: Ship | null = null;
        for (const e of this.ships) {
          if (!e.alive || e.team === s.owner.team) continue;
          const r = e.radius + 45;
          if (Math.abs(e.x - next.x) > r || Math.abs(e.z - next.z) > r) continue;
          hit = traceShip(e, s.p, next);
          if (hit) { target = e; break; }
        }
        if (hit && target) {
          shellVelocity(s.v, s.wx, s.wz, s.t, vel);
          this.resolveHit(s, target, hit, vel);
          s.dead = true; continue;
        }
      }
      if (!this.terrain.empty && next.y < this.map.size * 0.05) {
        for (let k = 1; k <= 3 && !s.dead; k++) {
          const f = k / 3, x = s.p.x + (next.x - s.p.x) * f, y = s.p.y + (next.y - s.p.y) * f, z = s.p.z + (next.z - s.p.z) * f;
          const h = this.terrain.height(x, z);
          if (h > 0.3 && y < h) { s.dead = true; this.emit({ type: 'ground', x, y: h, z, caliber: s.caliber }); }
        }
        if (s.dead) continue;
      }
      if (next.y <= 0) {
        const f = s.p.y / (s.p.y - next.y || 1);
        this.emit({ type: 'splash', x: s.p.x + (next.x - s.p.x) * f, z: s.p.z + (next.z - s.p.z) * f, caliber: s.caliber });
        s.dead = true; continue;
      }
      s.p.x = next.x; s.p.y = next.y; s.p.z = next.z;
      if (s.t > 40) s.dead = true;
    }
    this.shells = this.shells.filter((s) => !s.dead);
  }

  private resolveHit(s: Shell, e: Ship, hit: Impact, vel: Vec3) {
    const E = BALANCE.effects.chance, sh = Math.sin(e.heading), ch = Math.cos(e.heading);
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    const pen = s.ammo === 'ap' ? s.pen * Math.pow(speed / s.v0, BALANCE.armor.velocityExponent) : s.pen;
    const v = judgeShell(this.rng, e.spec, hit, [vel.x * sh - vel.z * ch, vel.y, vel.x * ch + vel.z * sh], s.ammo, s.caliber, pen);
    let dmg = s.damage * v.factor;
    if (v.result !== 'citadel') dmg = this.zoneDamage(e, hit.zone, dmg);
    const by = s.owner, through = v.result === 'penetration' || v.result === 'citadel';
    const dealt = this.damage(e, dmg, by, false);
    if (!s.secondary) { by.stats.hits++; if (v.result === 'citadel') by.stats.citadels++; }
    this.emit({ type: 'hit', ship: e, attacker: by, x: hit.x, y: hit.y, z: hit.z, zone: hit.zone, result: v.result, damage: dealt, caliber: s.caliber, ammo: s.ammo, secondary: s.secondary });
    if (!e.alive) return;
    if (s.ammo === 'he' ? hit.zone !== 'turret' : through) this.addFire(e, by, hit.along, s.fireChance * (hit.zone === 'super' ? 1.25 : 1));
    if (through) this.criticals(e, by, hit, s.caliber > 180 ? 1 : 0.45, E);
  }

  zoneDamage(e: Ship, zone: Impact['zone'], dmg: number) {
    if (zone === 'turret') return dmg * 0.6;
    if (e.zoneHp[zone] <= 0) return dmg * BALANCE.zones.saturatedFactor;
    e.zoneHp[zone] -= dmg;
    return dmg;
  }

  /** Folgeschäden je Trefferzone. */
  private criticals(e: Ship, by: Ship, hit: Impact, k: number, E: typeof BALANCE.effects.chance) {
    const R = this.rng, X = BALANCE.effects;
    if (e.immune > 0) return;
    if (hit.zone === 'bow') this.addFlood(e, by, hit.side, E.bowFlood * k);
    if (hit.zone === 'stern') {
      this.addFlood(e, by, hit.side, E.sternFlood * k);
      if (e.rudderJam <= 0 && R.chance(E.sternRudder * k)) {
        e.rudderJam = R.range(X.rudderJam[0], X.rudderJam[1]);
        this.emit({ type: 'status', ship: e, attacker: by, what: 'rudder' });
      }
    }
    if (hit.zone === 'mid' && e.engineHit <= 0 && R.chance(E.midEngine * k)) {
      e.engineHit = R.range(X.engineHit[0], X.engineHit[1]);
      this.emit({ type: 'status', ship: e, attacker: by, what: 'engine' });
    }
    if (hit.zone === 'turret' && hit.turret >= 0) {
      const t = e.turrets[hit.turret];
      const left = e.turrets.filter((q) => !q.destroyed).length;
      if (!t.destroyed && left > 1 && R.chance(E.turretDestroy * k)) { t.destroyed = true; this.emit({ type: 'status', ship: e, attacker: by, what: 'turretLost' }); }
      else if (!t.destroyed && t.disabled <= 0 && R.chance(E.turretDisable * k)) {
        t.disabled = R.range(X.turretDisabled[0], X.turretDisabled[1]);
        this.emit({ type: 'status', ship: e, attacker: by, what: 'turret' });
      }
    }
  }

  private updateTorpedoes(dt: number) {
    const T = BALANCE.torpedo;
    for (const t of this.torpedoes) {
      const d = t.speed * dt;
      t.x += dirX(t.heading) * d; t.z += dirZ(t.heading) * d; t.dist += d;
      if (t.dist > t.range) { t.dead = true; continue; }
      if (this.terrain.height(t.x, t.z) > -2.5) { t.dead = true; this.emit({ type: 'torpedoGround', x: t.x, z: t.z }); continue; }
      if (t.dist < t.arming) continue;
      for (const e of this.ships) {
        if (!e.alive || e.team === t.owner.team) continue;
        const dx = t.x - e.x, dz = t.z - e.z, L2 = e.radius;
        if (Math.abs(dx) > L2 + 10 || Math.abs(dz) > L2 + 10) continue;
        const s = Math.sin(e.heading), c = Math.cos(e.heading), al = dx * s - dz * c, si = dx * c + dz * s, u = al / L2;
        if (Math.abs(u) > 1.01 || Math.abs(si) > halfBreadth(e.spec.hull, clamp(u, -1, 1)) + T.triggerRadius) continue;
        this.torpedoHit(e, t.owner, t.damage, t.x, t.z, u, si);
        t.dead = true; break;
      }
    }
    this.torpedoes = this.torpedoes.filter((t) => !t.dead);
  }

  private torpedoHit(e: Ship, by: Ship, base: number, x: number, z: number, u: number, side: number, mine = false) {
    const zone = zoneAt(u), prot = zone === 'mid' ? 1 - e.spec.durability.torpedoProtection : 0.72;
    const d = this.damage(e, base * prot, by, false);
    if (mine) by.stats.mineHits++; else by.stats.torpedoHits++;
    if (by.spec.class === 'carrier') by.stats.hits++;
    this.emit({ type: mine ? 'mineHit' : 'torpedoHit', ship: e, attacker: by, x, z, damage: d });
    if (!e.alive) return;
    this.addFlood(e, by, side, BALANCE.effects.chance.torpedoFlood * (zone === 'mid' ? 1 - e.spec.durability.torpedoProtection : 1));
    if (zone === 'stern' && e.immune <= 0) { e.rudderJam = Math.max(e.rudderJam, 10); this.emit({ type: 'status', ship: e, attacker: by, what: 'rudder' }); }
  }

  private updateBombs(dt: number) {
    for (const b of this.bombs) {
      if ((b.t -= dt) > 0) continue;
      let target: Ship | null = null, hit: Impact | null = null;
      for (const e of this.ships) {
        if (!e.alive || e.team === b.owner.team || dist2(e.x, e.z, b.x, b.z) > e.radius + 5) continue;
        hit = traceShip(e, { x: b.x, y: 70, z: b.z }, { x: b.x, y: 0, z: b.z });
        if (hit) { target = e; break; }
      }
      if (!target || !hit) { this.emit({ type: 'splash', x: b.x, z: b.z, caliber: 300 }); continue; }
      const armor = hit.zone === 'mid' ? target.spec.durability.armor.deck : target.spec.durability.armor.superstructure;
      const factor = b.pen >= armor ? 0.62 : 0.24;
      const d = this.damage(target, this.zoneDamage(target, hit.zone, b.damage * factor), b.owner, false);
      b.owner.stats.hits++;
      this.emit({ type: 'bombHit', ship: target, attacker: b.owner, x: hit.x, y: hit.y, z: hit.z, damage: d });
      if (target.alive) this.addFire(target, b.owner, hit.along, 0.42);
    }
    this.bombs = this.bombs.filter((b) => b.t > 0);
  }

  // ---------------------------------------------------------------- Aufklärung

  /** Liegt eine Rauchwand zwischen zwei Punkten? */
  private smoked(ax: number, az: number, bx: number, bz: number) {
    for (const k of this.smokes) {
      const r = k.r * clamp(k.age / 5, 0.35, 1), vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz || 1;
      const t = clamp(((k.x - ax) * vx + (k.z - az) * vz) / l2, 0, 1);
      if (dist2(ax + vx * t, az + vz * t, k.x, k.z) < r) return true;
    }
    return false;
  }

  concealmentOf(s: Ship) {
    const D = BALANCE.detection;
    let c = s.spec.concealment;
    if (s.fired > 0 && s.spec.main) c = Math.max(c, s.spec.main.range * D.firingReveal);
    if (s.fires.length) c += 1200;
    return c;
  }

  private updateSpotting() {
    const D = BALANCE.detection, vis = this.weather.visibility;
    for (const s of this.ships) {
      const foe = (1 - s.team) as Team;
      s.visible[s.team] = true;
      if (!s.alive) { s.visible[foe] = false; continue; }
      const lit = this.flash.t > 0 && dist2(s.x, s.z, this.flash.x, this.flash.z) < BALANCE.storm.revealRange * 0.6;
      const c = lit ? BALANCE.storm.revealRange : Math.min(this.concealmentOf(s), vis);
      let seen = false, spotter: Ship | null = null;
      for (const o of this.ships) {
        if (!o.alive || o.team !== foe) continue;
        const d = dist2(s.x, s.z, o.x, o.z), hydro = o.abilityActive > 0 && o.spec.ability.type === 'hydro';
        if (d < D.proximity || (hydro && d < D.hydroShip)) { seen = true; spotter = o; break; }
        if (d > c || this.smoked(o.x, o.z, s.x, s.z)) continue;
        if (this.terrain.blocked(o.x, 28, o.z, s.x, 24, s.z)) continue;
        seen = true; spotter = o; break;
      }
      if (!seen) for (const q of this.squadrons) {
        if (q.owner.team !== foe) continue;
        const r = Math.min(vis, s.spec.concealment * D.airFactor * (q.cfg.type === 'recon' ? D.reconBonus : 1));
        const inSmoke = this.smokes.some((k) => k.age > 1 && dist2(k.x, k.z, s.x, s.z) < k.r * 0.8);
        if (!inSmoke && dist2(q.x, q.z, s.x, s.z) < r) { seen = true; spotter = q.owner; break; }
      }
      s.visible[foe] = seen;
      if (seen) { s.lastSeen[foe] = { x: s.x, z: s.z, t: this.time }; if (spotter) spotter.stats.spotting += 0.25; }
    }
    for (const t of this.torpedoes) {
      if (t.spotted) continue;
      for (const o of this.ships) {
        if (!o.alive || o.team === t.owner.team) continue;
        const r = o.abilityActive > 0 && o.spec.ability.type === 'hydro' ? D.torpedoHydro : D.torpedo;
        if (dist2(t.x, t.z, o.x, o.z) < r) { t.spotted = true; break; }
      }
    }
  }

  private spotMines() {
    const B = BALANCE.mine;
    for (const m of this.mines) {
      if (m.spotted || m.age < 0) continue;
      m.spotted = this.ships.some((o) => o.alive && o.team !== m.owner.team && dist2(m.x, m.z, o.x, o.z) < (o.abilityActive > 0 && o.spec.ability.type === 'hydro' ? B.spotHydro : B.spot));
    }
  }

  /** Effektive Rohrzahl, die aktuell zum Zielpunkt zeigt. */
  readyTurrets(s: Ship) { return s.turrets.filter((t) => t.aligned && t.reload <= 0 && !t.destroyed && t.disabled <= 0).length; }

  shipsOf(team: Team) { return this.ships.filter((s) => s.team === team && s.alive); }
}
export type { Ammo };
