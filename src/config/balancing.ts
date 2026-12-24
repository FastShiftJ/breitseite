/**
 * ZENTRALE BALANCING-DATEI
 *
 * Alle globalen Stellschrauben des Spiels. Schiffsspezifische Werte stehen in `ships/*.json`,
 * Upgrades in `research.json`. Wirkung und Zusammenspiel erklärt `docs/BALANCING.md`.
 *
 * Grundsatzentscheidung: Ballistik realistisch genug für Taktik, Steuerung arcadig genug für Spaß.
 */
export const BALANCE = {
  /** Fester Zeitschritt der Simulation in Sekunden (30 Hz, serverfreundlich; Rendering interpoliert). */
  tick: 1 / 30,

  movement: {
    /** Umrechnung Knoten -> m/s. Real 0,514; hier gestrafft, damit Matches in 10-15 min passen. */
    knotsToMs: 0.514 * 2.6,
    /** Höchstfahrt rückwärts relativ zur Vorausfahrt. */
    reverseFactor: 0.35,
    /** Fahrtverlust bei Hartruder. */
    turnSpeedLoss: 0.24,
    /** Sekunden, die der Rumpf dem Ruder hinterherhängt, je 100 m Schiffslänge. */
    yawInertiaPer100m: 1.15,
    /** Fahrtverlust bei schwerer See (sea = 1). */
    seaSpeedLoss: 0.08,
  },

  ballistics: {
    /** Multiplikator auf die reale Mündungsgeschwindigkeit. Höher = kürzere Flugzeit, weniger Vorhalt. */
    velocityScale: 1.25,
    /** Schwerkraft auf Geschosse (m/s²). Bewusst über 9,81: sichtbare Bögen und Steilfeuer über Inseln. */
    gravity: 36,
    /** Linearer Luftwiderstand (1/s). Koppelt den Wind an das Geschoss. */
    drag: 0.045,
    /** Verstärkung des Windeinflusses auf Geschosse. */
    windInfluence: 1.6,
    /** Zusätzliche Streuung bei Regen = 1 und bei Seegang = 1. */
    rainDispersion: 0.15,
    seaDispersion: 0.15,
    /** Geschosse unter dieser Entfernung streuen nicht weniger als hier (m). */
    minDispersionRange: 1500,
  },

  armor: {
    /** Ab diesem Winkel zur Flächennormalen (Grad) KANN eine Panzergranate abprallen ... */
    ricochetStart: 48,
    /** ... und ab diesem Winkel prallt sie immer ab. */
    ricochetAlways: 63,
    /** Kaliber > Panzerung * Faktor: Abprallen unmöglich. */
    overmatch: 14.3,
    /** Effektive Panzerung < Kaliber / Faktor: Geschoss schlägt durch, ohne innen zu zünden. */
    overpenDivisor: 6.5,
    /** Durchschlagsverlust mit der Restgeschwindigkeit (Exponent). */
    velocityExponent: 1.3,
  },

  /** Anteil des Geschossschadens je Trefferergebnis. */
  damageFactor: { citadel: 1.0, penetration: 0.34, overpenetration: 0.1, ricochet: 0, shatter: 0.05 },

  zones: {
    /** Trefferpunkte je Zone, relativ zur Gesamtstruktur. Leere Zone: weitere Treffer dort zählen weniger. */
    hpShare: { bow: 0.25, mid: 0.6, stern: 0.25, super: 0.3 },
    saturatedFactor: 0.4,
  },

  effects: {
    maxFires: 3,
    fireDuration: 26, /** Schaden pro Sekunde und Brand, Anteil der Maximalstruktur. */ fireDps: 0.0024,
    maxFloods: 3,
    floodDuration: 28, floodDps: 0.0035,
    /** Fahrtverlust je Wassereinbruch. */
    floodSpeedLoss: 0.13,
    rudderJam: [7, 15], engineHit: [8, 16], engineSpeed: 0.55, turretDisabled: [10, 20],
    /** Wahrscheinlichkeiten je durchschlagendem Treffer in der jeweiligen Zone. */
    chance: { bowFlood: 0.14, sternFlood: 0.1, sternRudder: 0.3, midEngine: 0.1, turretDisable: 0.55, turretDestroy: 0.06, apFire: 0.03, torpedoFlood: 0.75 },
  },

  damageControl: { /** Taste R: löscht Brände, lenzt Wasser, repariert Ruder/Antrieb/Türme. */ immunity: 6, cooldown: 55 },

  detection: {
    /** Nach dem Feuern steigt die Entdeckungsreichweite auf diesen Anteil der Geschützreichweite. */
    firingReveal: 0.92, firingTime: 9,
    /** Immer sichtbar innerhalb dieser Entfernung, auch in Rauch oder hinter Inseln. */
    proximity: 1500,
    /** Sichtweite bei klarem Wetter und bei dichtestem Nebel; Nacht multipliziert zusätzlich. */
    clearVisibility: 15000, fogVisibility: 4200, nightFactor: 0.7,
    /** Entdeckung aus der Luft relativ zur Seeentdeckung. */
    airFactor: 0.62, reconBonus: 1.5,
    torpedo: 1500, torpedoHydro: 3800, hydroShip: 4200,
  },

  smoke: { radius: 330, life: 42, interval: 1.6 },

  torpedo: {
    /** Laufstrecke bis zur Schärfung. */
    arming: 350, armingAir: 260, spread: 3.2, triggerRadius: 6,
  },

  squadron: {
    altitude: 230, attackAltitude: 45, turnRate: 0.62, boost: 1.35,
    diveTime: 3.0, torpedoRunTime: 3.4,
    /** Wurfweite der Bomben nach dem Auslösen (m), Fallzeit (s) und Streuung (m). */
    bombThrow: 170, bombFall: 1.2, bombSpread: 42,
    maxActive: 2,
  },
  antiAir: { rainFactor: 0.75, nightFactor: 0.8, fighterDps: 120, fighterRange: 2600 },

  match: {
    respawnDelay: 14,
    /** Angreifer kehren im Geleitschutz später zurück, damit die Eskorte Luft bekommt. */
    convoyAttackerDelay: 34,
    /** Zeitlimit in Sekunden je Modus. */
    duration: { duel: 720, tdm: 720, conquest: 780, convoy: 840 },
    /** Punkte fürs Versenken nach Klasse. */
    sinkScore: { battleship: 100, cruiser: 80, destroyer: 65, carrier: 110, freighter: 0 },
    /** Zielpunkte im Teamgefecht je Schiff pro Team. */
    tdmTargetPerShip: 165,
    /** Duell: so viele Versenkungen bis zum Sieg. */
    duelSinks: 3,
    conquestTarget: 1000, conquestRate: 0.75, conquestSinkFactor: 0.45,
    captureTime: 32,
    convoyShips: 5, convoyNeeded: 3,
    /** Strukturfaktor der Frachter je Karte: gleicht Länge und Deckung der Route aus. */
    convoyHull: { 'offene-see': 0.7, klippenkueste: 0.62, 'hafen-sankt-elm': 1.5 } as Record<string, number>,
  },

  ai: {
    /** Zielfehler in Metern auf 10 km, Reaktionszeit, Nachladezuschlag und Modulstufe der Bots. */
    recruit: { aimError: 330, reaction: 1.4, fireDelay: 3.5, moduleTier: 0, evade: 0.45, damageTaken: 1.1 },
    veteran: { aimError: 200, reaction: 0.7, fireDelay: 1.4, moduleTier: 1, evade: 0.8, damageTaken: 1.0 },
    admiral: { aimError: 105, reaction: 0.3, fireDelay: 0.3, moduleTier: 2, evade: 1.0, damageTaken: 1.0 },
    retreatHp: 0.28,
  },

  rewards: {
    xpPerDamagePct: 9, xpPerSink: 160, xpPerCapture: 90, xpPerPlane: 14, xpPerSpotMinute: 6, xpBase: 120, winMul: 1.5,
    creditsPerXp: 0.6,
    /** Ranglistenpunkte. */
    rankWin: 28, rankLoss: -18, rankDraw: 4, rankPerformance: 14,
    difficultyMul: { recruit: 0.7, veteran: 1.0, admiral: 1.45 },
  },
} as const;

export type Difficulty = 'recruit' | 'veteran' | 'admiral';
export type ModeId = 'duel' | 'tdm' | 'conquest' | 'convoy';
