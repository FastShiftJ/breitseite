import type { ShipConfig, MapConfig, ResearchConfig, PaintConfig, FlagConfig, ModuleEffects, ShipClass } from './types';
import researchJson from './research.json';
import cosmeticsJson from './cosmetics.json';

/** Jede JSON-Datei im Ordner wird automatisch geladen: neue Schiffe/Karten brauchen keine Code-Änderung. */
const shipFiles = import.meta.glob('./ships/*.json', { eager: true, import: 'default' }) as Record<string, ShipConfig>;
const mapFiles = import.meta.glob('./maps/*.json', { eager: true, import: 'default' }) as Record<string, MapConfig>;

const classOrder: ShipClass[] = ['battleship', 'cruiser', 'destroyer', 'carrier', 'freighter'];
const mapOrder = ['offene-see', 'klippenkueste', 'hafen-sankt-elm', 'sturmkap'];

export const SHIPS: ShipConfig[] = Object.values(shipFiles)
  .sort((a, b) => classOrder.indexOf(a.class) - classOrder.indexOf(b.class) || a.tier - b.tier);
export const MAPS: MapConfig[] = Object.values(mapFiles)
  .sort((a, b) => (mapOrder.indexOf(a.id) + 99) % 99 - (mapOrder.indexOf(b.id) + 99) % 99);
export const RESEARCH = researchJson as unknown as ResearchConfig;
export const PAINTS = cosmeticsJson.paints as PaintConfig[];
export const FLAGS = cosmeticsJson.flags as FlagConfig[];

export const CLASS_NAMES: Record<ShipClass, string> = {
  battleship: 'Schlachtschiff', cruiser: 'Kreuzer', destroyer: 'Zerstörer', carrier: 'Flugzeugträger', freighter: 'Frachter',
};

export function getShip(id: string): ShipConfig {
  const s = SHIPS.find((x) => x.id === id);
  if (!s) throw new Error(`Unbekanntes Schiff: ${id}`);
  return s;
}
export function getMap(id: string): MapConfig {
  const m = MAPS.find((x) => x.id === id);
  if (!m) throw new Error(`Unbekannte Karte: ${id}`);
  return m;
}

/** Schiff mit eingerechneten Modulen. Die Simulation arbeitet nur mit dieser Form. */
export interface ShipSpec extends ShipConfig { windComputer: boolean; floodResist: number; turretTraverse: number }

export function buildSpec(id: string, modules: string[]): ShipSpec {
  const s = structuredClone(getShip(id)) as ShipSpec;
  const e: Required<Omit<ModuleEffects, 'windComputer' | 'floodResist'>> = {
    rangeMul: 1, reloadMul: 1, armorMul: 1, hpMul: 1, rudderShiftMul: 1, turnRadiusMul: 1,
    dispersionMul: 1, turretTurnMul: 1, speedMul: 1, aaMul: 1,
  };
  s.windComputer = false;
  s.floodResist = 1;
  for (const n of RESEARCH.nodes) {
    if (!modules.includes(n.id)) continue;
    for (const k of Object.keys(e) as (keyof typeof e)[]) e[k] *= n.effects[k] ?? 1;
    if (n.effects.windComputer) s.windComputer = true;
    if (n.effects.floodResist) s.floodResist *= n.effects.floodResist;
  }
  s.movement.maxSpeedKn *= e.speedMul;
  s.movement.rudderShift *= e.rudderShiftMul;
  s.movement.turnRadius *= e.turnRadiusMul;
  s.durability.hp = Math.round(s.durability.hp * e.hpMul);
  for (const k of Object.keys(s.durability.armor) as (keyof typeof s.durability.armor)[]) s.durability.armor[k] *= e.armorMul;
  s.antiAir.dps *= e.aaMul;
  if (s.main) {
    s.main.range *= e.rangeMul;
    s.main.reload *= e.reloadMul;
    s.main.turnRate *= e.turretTurnMul;
    s.main.dispersion = [s.main.dispersion[0] * e.dispersionMul, s.main.dispersion[1] * e.dispersionMul];
  }
  if (s.secondary) { s.secondary.range *= e.rangeMul; s.secondary.reload *= e.reloadMul; }
  if (s.torpedoes) s.torpedoes.reload *= e.reloadMul;
  for (const q of s.squadrons) { q.fuel *= e.rangeMul; q.prep *= e.reloadMul; q.planeHp *= e.armorMul; }
  s.turretTraverse = (s.main?.turnRate ?? 0) * Math.PI / 180;
  return s;
}
