/** Datenformate aller Konfigurationsdateien. Einheiten: Meter, Sekunden, Grad, Knoten, Millimeter. */

export type ShipClass = 'battleship' | 'cruiser' | 'destroyer' | 'carrier' | 'freighter';
export type AbilityType = 'repair' | 'smoke' | 'hydro' | 'fighters' | 'overdrive';
export type SquadronType = 'recon' | 'dive' | 'torpedo' | 'fighter';

export interface HullConfig {
  length: number; beam: number; draft: number;
  /** Deckshöhe über der Wasserlinie mittschiffs. */
  freeboard: number;
  /** Zusätzliche Deckshöhe am Bug. */
  sheer: number;
  /** Vorwärtsneigung des Stevens in Metern. */
  rake: number;
  /** Heckbreite relativ zur Schiffsbreite (0..1). */
  stern: number;
  /** Nur Träger: Flugdeck. */
  flightDeck?: { height: number; width: number; length: number };
}

export interface ArmorConfig {
  bow: number; belt: number; stern: number; deck: number; turret: number; superstructure: number;
}

export interface TurretConfig {
  /** [längs (+ = Bug), Höhe über Deck, quer (+ = Steuerbord)] */
  at: [number, number, number];
  barrels: number;
  /** Ruhelage: 0 = Bug, 180 = Heck. */
  facing: number;
  /** Halber Schwenkbereich um die Ruhelage. */
  arc: number;
}

export interface GunConfig {
  caliber: number;
  reload: number;
  range: number;
  muzzleVelocity: number;
  /** Schwenkgeschwindigkeit in Grad/s. */
  turnRate: number;
  /** Streuung (1 Sigma) in Metern auf 10 km: quer und in Schussrichtung. */
  dispersion: [number, number];
  ap: { damage: number; penetration: number };
  he: { damage: number; penetration: number; fireChance: number };
  turrets: TurretConfig[];
}

export interface SecondaryConfig {
  caliber: number; range: number; reload: number; damage: number;
  /** Rohre pro Seite, die gleichzeitig feuern können. */
  perSide: number;
}

export interface TorpedoConfig {
  speedKn: number; range: number; damage: number; reload: number;
  launchers: { at: [number, number, number]; tubes: number; side: -1 | 0 | 1 }[];
}

/** Minenwerfer: schleudert eine Minensperre quer zur Schussrichtung an den Zielpunkt. */
export interface MineConfig {
  /** Minen je Kette, Ketten auf Vorrat und Sekunden, bis eine Kette nachgeladen ist. */
  count: number; charges: number; reload: number; damage: number;
  /** Wurfweite und Abstand zwischen zwei Minen der Sperre (m). */
  range: number; spacing: number;
}

export interface SquadronConfig {
  type: SquadronType; planes: number; planeHp: number; speed: number; fuel: number; prep: number;
  /** Schaden je Bombe/Torpedo und Anzahl je Flugzeug. */
  damage: number; penetration: number; ordnance: number;
}

export interface StructurePart {
  t: 'block' | 'tower' | 'funnel' | 'mast' | 'director' | 'aa' | 'sec' | 'boat' | 'crane' | 'cargo';
  at: [number, number, number];
  /** block/cargo: [Länge, Höhe, Breite]; tower: [Radius, Höhe, Stufen]; funnel: [Länge, Höhe, Breite]; sonst [Größe]. */
  size: number[];
  /** Verjüngung nach oben (0 = keine). */
  taper?: number;
  /** An der Mittellinie spiegeln. */
  mirror?: boolean;
  /** Wiederholungen entlang der Längsachse: [Anzahl, Abstand]. */
  repeat?: [number, number];
}

export interface ShipConfig {
  id: string; name: string; class: ShipClass; tier: number; playable: boolean;
  /** Gesamt-XP der Klasse, ab der das Schiff verfügbar ist. */
  unlockXp: number;
  description: string;
  strengths: string[]; weaknesses: string[];
  hull: HullConfig;
  movement: { maxSpeedKn: number; accelTime: number; turnRadius: number; rudderShift: number };
  durability: { hp: number; armor: ArmorConfig; torpedoProtection: number };
  /** Entfernung, auf die das Schiff bei klarer Sicht entdeckt wird. */
  concealment: number;
  main: GunConfig | null;
  secondary: SecondaryConfig | null;
  torpedoes: TorpedoConfig | null;
  mines?: MineConfig;
  /** Endgegner: eigene Lebensleiste, Phasen und Trommelfeuer (siehe BALANCE.boss). */
  boss?: boolean;
  antiAir: { range: number; dps: number };
  squadrons: SquadronConfig[];
  ability: { type: AbilityType; duration: number; cooldown: number; power: number };
  /** Trefferkasten der Aufbauten: von/bis längs, Höhe über Deck, Breite, seitlicher Versatz. */
  superHitbox: { from: number; to: number; height: number; width: number; side?: number };
  structures: StructurePart[];
}

export type TerrainFeature =
  | { type: 'island' | 'reef'; x: number; z: number; rx: number; rz: number; rot: number; height: number; seed: number; rough: number }
  | { type: 'mole'; x1: number; z1: number; x2: number; z2: number; width: number; height: number }
  | { type: 'quay'; x: number; z: number; w: number; d: number; rot: number; height: number };

export interface WeatherKey {
  /** Anteil der Matchdauer (0..1). */
  t: number;
  fog: number; rain: number; cloud: number; wind: number; windDir: number; /** 0..1 normaler Seegang, bis 1,6 schwerer Sturm. */ sea: number;
  /** Gewitter: 0..1, bestimmt die Häufigkeit der Blitze. */
  storm?: number;
}

export interface MapConfig {
  id: string; name: string; description: string;
  /** Halbe Kantenlänge des Gefechtsgebiets. */
  size: number;
  features: TerrainFeature[];
  spawns: [{ x: number; z: number; heading: number }, { x: number; z: number; heading: number }];
  capturePoints: { id: string; x: number; z: number; radius: number }[];
  convoyRoute: [number, number][];
  /** Liegeplätze der Versorger für den Modus Hafen verteidigen: [x, z, Kurs]. */
  anchorage: [number, number, number][];
  /** Uhrzeit zu Beginn und Ende des Matches. */
  hours: [number, number];
  weather: WeatherKey[][];
  swellDir: number;
  props: 'none' | 'coast' | 'harbor';
}

export interface ModuleEffects {
  rangeMul?: number; reloadMul?: number; armorMul?: number; hpMul?: number;
  rudderShiftMul?: number; turnRadiusMul?: number; dispersionMul?: number; turretTurnMul?: number;
  speedMul?: number; aaMul?: number; floodResist?: number; windComputer?: boolean;
}
export interface ResearchNode {
  id: string; name: string; branch: string; tier: number; cost: number; requires: string[];
  effect: string; effects: ModuleEffects;
}
export interface ResearchConfig { branches: { id: string; name: string }[]; nodes: ResearchNode[] }

export interface PaintConfig {
  id: string; name: string; base: string; secondary: string; pattern: number; cost: number; league: number;
  /** Nur über diesen Erfolg erhältlich. */
  goal?: string;
}
export interface FlagConfig {
  id: string; name: string; colors: string[]; design: 'stripesH' | 'stripesV' | 'diagonal' | 'disc' | 'chevron' | 'wave';
  cost: number; league: number; goal?: string;
}
