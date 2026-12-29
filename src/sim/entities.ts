import type { ShipSpec } from '../config/registry';
import type { SquadronType, SquadronConfig } from '../config/types';
import type { Vec3 } from '../core/math';
import { BALANCE } from '../config/balancing';
import { deckHeight } from '../core/hull';

export type Team = 0 | 1;
export type Ammo = 'ap' | 'he';
export type Zone = 'bow' | 'mid' | 'stern' | 'super' | 'turret';
export type HitResult = 'citadel' | 'penetration' | 'overpenetration' | 'ricochet' | 'shatter';

/**
 * Einzige Schnittstelle, über die ein Schiff gesteuert wird. Spieler, Bots und später
 * Netzwerk-Clients schreiben dieselben Befehle, die Simulation entscheidet, was passiert.
 */
export interface ShipCommand {
  /** -1 (voll zurück) .. 1 (voll voraus) */
  throttle: number;
  /** -1 (Backbord) .. 1 (Steuerbord) */
  rudder: number;
  /** Autopilot-Ziel. Überstimmt `rudder`, solange gesetzt. */
  waypoint: { x: number; z: number } | null;
  aimX: number; aimZ: number;
  fire: boolean; ammo: Ammo; torpedo: boolean;
  ability: boolean; damageControl: boolean;
  launch: SquadronType | null;
  squad: { id: number; steer: number; boost: boolean; attack: boolean; recall: boolean } | null;
}
export const emptyCommand = (): ShipCommand => ({
  throttle: 0, rudder: 0, waypoint: null, aimX: 0, aimZ: 0, fire: false, ammo: 'ap', torpedo: false,
  ability: false, damageControl: false, launch: null, squad: null,
});

export interface TurretState {
  /** Auslenkung gegenüber der Ruhelage (rad). */
  offset: number; elevation: number; reload: number; disabled: number; destroyed: boolean; aligned: boolean;
  /** Verzögerung bis zum Abschuss innerhalb einer Salve; <0 = kein Schuss angefordert. */
  fireIn: number; pendingAmmo: Ammo;
}
export interface LauncherState { reload: number }
export interface HangarState { prep: number; ready: boolean; planes: number }

export interface MatchStats {
  damage: number; sinks: number; shots: number; hits: number; citadels: number; torpedoHits: number;
  planes: number; captures: number; spotting: number; deaths: number; aliveTime: number; damageTaken: number;
  mineHits: number; bossSinks: number;
}
export const emptyStats = (): MatchStats => ({
  damage: 0, sinks: 0, shots: 0, hits: 0, citadels: 0, torpedoHits: 0, planes: 0, captures: 0, spotting: 0, deaths: 0, aliveTime: 0, damageTaken: 0, mineHits: 0, bossSinks: 0,
});

export class Ship {
  cmd = emptyCommand();
  stats = emptyStats();
  alive = true;
  /** Zählt Respawns; das Rendering erkennt daran ein neues Schiff. */
  life = 0;
  respawnIn = 0;
  /** Angriffswelle, zu der das Schiff gehört (0 = von Anfang an dabei). Bis zum Eintreffen ist `deployed` falsch. */
  wave = 0; deployed = true;
  /** Phase des Endgegners (0..2). */
  phase = 0;
  x = 0; z = 0; y = 0; heading = 0; speed = 0; yawRate = 0; rudder = 0;
  roll = 0; pitch = 0; rollVel = 0; pitchVel = 0; list = 0;
  hp: number;
  /** Noch reparierbarer Anteil des erlittenen Schadens. */
  healable = 0;
  zoneHp!: Record<Exclude<Zone, 'turret'>, number>;
  fires: { t: number; owner: Ship | null; along: number }[] = [];
  floods: { t: number; owner: Ship | null; side: number }[] = [];
  rudderJam = 0; engineHit = 0; immune = 0;
  dcCooldown = 0; abilityCooldown = 0; abilityActive = 0; smokeTimer = 0;
  fired = 0;
  turrets: TurretState[] = [];
  launchers: LauncherState[] = [];
  /** Minensperren auf Vorrat, Nachladezeit, noch zu werfende Minen der laufenden Sperre und deren Mitte. */
  mines = { charges: 0, reload: 0, queue: 0, next: 0, x: 0, z: 0 };
  hangar: Record<string, HangarState> = {};
  secTimer: [number, number] = [0, 0];
  visible: [boolean, boolean] = [false, false];
  lastSeen: [{ x: number; z: number; t: number } | null, { x: number; z: number; t: number } | null] = [null, null];
  /** Letzter Pfad des Autopiloten. */
  path: [number, number][] = [];
  pathGoal = { x: NaN, z: NaN, t: 0 };
  lastAttacker: Ship | null = null;
  grounded = 0;

  constructor(
    readonly id: number, readonly name: string, readonly team: Team, readonly spec: ShipSpec, readonly isBot: boolean,
    readonly cosmetics: { paint: string; flag: string },
  ) {
    this.hp = spec.durability.hp;
    this.reset(0, 0, 0);
  }
  get maxHp() { return this.spec.durability.hp; }
  get radius() { return this.spec.hull.length / 2; }
  get maxSpeed() { return this.spec.movement.maxSpeedKn * BALANCE.movement.knotsToMs; }
  get vx() { return Math.sin(this.course) * this.speed; }
  get vz() { return -Math.cos(this.course) * this.speed; }
  /** Kurs über Grund: das Schiff rutscht in der Drehung nach außen. */
  get course() { return this.heading - this.yawRate * 1.6 * Math.sign(this.speed || 1); }

  reset(x: number, z: number, heading: number) {
    const s = this.spec, hp = s.durability.hp, h = BALANCE.zones.hpShare;
    this.alive = true; this.respawnIn = 0; this.life++;
    this.x = x; this.z = z; this.heading = heading; this.speed = 0; this.yawRate = 0; this.rudder = 0;
    this.roll = this.pitch = this.rollVel = this.pitchVel = this.list = 0;
    this.hp = hp; this.healable = 0;
    this.zoneHp = { bow: hp * h.bow, mid: hp * h.mid, stern: hp * h.stern, super: hp * h.super };
    this.fires = []; this.floods = []; this.rudderJam = this.engineHit = this.fired = this.grounded = 0;
    this.immune = 4; this.dcCooldown = 0; this.abilityCooldown = 0; this.abilityActive = 0;
    this.turrets = (s.main?.turrets ?? []).map(() => ({
      offset: 0, elevation: 0.03, reload: 3, disabled: 0, destroyed: false, aligned: false, fireIn: -1, pendingAmmo: 'ap',
    }));
    this.launchers = (s.torpedoes?.launchers ?? []).map(() => ({ reload: 20 }));
    this.mines = { charges: s.mines?.charges ?? 0, reload: 0, queue: 0, next: 0, x: 0, z: 0 };
    this.hangar = {};
    for (const q of s.squadrons) this.hangar[q.type] = { prep: q.prep * 0.35, ready: false, planes: q.planes };
    this.path = []; this.pathGoal = { x: NaN, z: NaN, t: 0 };
    this.visible = [this.team === 0, this.team === 1];
    this.lastAttacker = null;
  }
  /** Lokale Schiffskoordinaten (längs, Höhe über Wasser, quer) -> Welt. */
  toWorld(along: number, up: number, side: number, out: Vec3): Vec3 {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    out.x = this.x + s * along + c * side; out.y = this.y + up; out.z = this.z - c * along + s * side;
    return out;
  }
  turretWorld(i: number, out: Vec3): Vec3 {
    const t = this.spec.main!.turrets[i];
    return this.toWorld(t.at[0], this.deckAt(t.at[0]) + t.at[1] + 1.8, t.at[2], out);
  }
  deckAt(along: number) { return deckHeight(this.spec.hull, along / (this.spec.hull.length / 2)); }
  turretBearing(i: number) {
    return this.heading + (this.spec.main!.turrets[i].facing * Math.PI) / 180 + this.turrets[i].offset;
  }
}

export interface Shell {
  id: number; owner: Ship; o: Vec3; v: Vec3; wx: number; wz: number; t: number; p: Vec3;
  caliber: number; ammo: Ammo; damage: number; pen: number; fireChance: number; v0: number; secondary: boolean;
  /** Ziel beim Abfeuern, nur für die Trefferquote und Ansagen. */
  dead: boolean;
}
export interface Torpedo {
  id: number; owner: Ship; x: number; z: number; heading: number; speed: number; dist: number; range: number;
  damage: number; arming: number; spotted: boolean; dead: boolean;
}
export interface Mine { id: number; owner: Ship; x: number; z: number; /** Startpunkt des Wurfs und Flugdauer; `age` ist im Flug negativ. */ fx: number; fz: number; fly: number; age: number; spotted: boolean; dead: boolean }
/** Angekündigtes Trommelfeuer: Kreis auf dem Wasser, `t` zählt bis zum Einschlag herunter. */
export interface Strike { id: number; owner: Ship; x: number; z: number; r: number; t: number; warn: number }
export interface Smoke { id: number; x: number; z: number; age: number; r: number }
export interface Bomb { id: number; owner: Ship; x: number; z: number; y0: number; t: number; damage: number; pen: number; sx: number; sz: number }
export type SquadState = 'cruise' | 'attack' | 'return' | 'patrol';
export interface Squadron {
  id: number; owner: Ship; cfg: SquadronConfig; x: number; z: number; y: number; heading: number; pitch: number; bank: number;
  speed: number; planes: number[]; state: SquadState; fuel: number; runTime: number; dropped: boolean;
  controlled: boolean; target: Ship | null; think: number; dead: boolean; steer: number;
}

export type SimEvent =
  | { type: 'muzzle'; ship: Ship; turret: number; pos: Vec3[]; dirX: number; dirY: number; dirZ: number; caliber: number }
  | { type: 'secondary'; ship: Ship; x: number; y: number; z: number; caliber: number }
  | { type: 'splash'; x: number; z: number; caliber: number }
  | { type: 'ground'; x: number; y: number; z: number; caliber: number }
  | { type: 'hit'; ship: Ship; attacker: Ship; x: number; y: number; z: number; zone: Zone; result: HitResult; damage: number; caliber: number; ammo: Ammo; secondary: boolean }
  | { type: 'torpedoLaunch'; ship: Ship; x: number; z: number }
  | { type: 'torpedoHit'; ship: Ship; attacker: Ship; x: number; z: number; damage: number }
  | { type: 'torpedoGround'; x: number; z: number }
  | { type: 'bombHit'; ship: Ship; attacker: Ship; x: number; y: number; z: number; damage: number }
  | { type: 'planeDown'; x: number; y: number; z: number; by: Ship; owner: Ship; heading: number; speed: number }
  | { type: 'flak'; x: number; y: number; z: number; ship: Ship }
  | { type: 'status'; ship: Ship; attacker: Ship | null; what: 'fire' | 'flood' | 'rudder' | 'engine' | 'turret' | 'turretLost' }
  | { type: 'sunk'; ship: Ship; by: Ship | null }
  | { type: 'respawn'; ship: Ship }
  | { type: 'capture'; point: string; team: Team | -1 }
  | { type: 'ability'; ship: Ship; ability: string }
  | { type: 'damageControl'; ship: Ship }
  | { type: 'squadron'; ship: Ship; squad: Squadron | null; what: 'launch' | 'landed' | 'lost' | 'ready'; kind: SquadronType }
  | { type: 'mineLaunch'; ship: Ship; x: number; y: number; z: number; dirX: number; dirZ: number }
  | { type: 'mineDrop'; ship: Ship; x: number; z: number }
  | { type: 'mineHit'; ship: Ship; attacker: Ship; x: number; z: number; damage: number }
  | { type: 'strikeWarn'; strike: Strike }
  | { type: 'strike'; strike: Strike; hits: { ship: Ship; damage: number }[] }
  | { type: 'boss'; ship: Ship; phase: number }
  | { type: 'wave'; n: number; total: number; boss: boolean; ships: number }
  | { type: 'waveClear'; n: number }
  | { type: 'lightning'; x: number; z: number }
  | { type: 'collision'; ship: Ship; hard: boolean }
  | { type: 'end'; winner: Team | -1; reason: string };
