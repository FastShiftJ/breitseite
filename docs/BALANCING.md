# Balancing

Drei Orte, sonst keine Zahlen im Code verstreut:

| Datei | Inhalt |
| --- | --- |
| `src/config/balancing.ts` | globale Regeln, jede Gruppe kommentiert |
| `src/config/ships/*.json` | Werte je Schiff |
| `src/config/research.json` | Module: Kosten, Voraussetzungen, Wirkung |

## Rollen

| Klasse | Stark gegen | Schwach gegen |
| --- | --- | --- |
| Schlachtschiff | Kreuzer, die die Breitseite zeigen | Torpedos, Brände |
| Kreuzer | Zerstörer | Schlachtschiffe auf mittlere Distanz |
| Zerstörer | Schlachtschiffe, Kontrollpunkte | Kreuzer, Horchgerät |
| Flugzeugträger | einzelne, langsame Schiffe | Flugabwehr im Verband |

## Wichtigste Stellschrauben

| Wert | Mehr davon bewirkt |
| --- | --- |
| `ballistics.velocityScale` | kürzere Flugzeit, leichteres Treffen |
| `ballistics.gravity` | steilere Bahnen, mehr Feuer über Inseln |
| `armor.ricochetStart` / `ricochetAlways` | Anwinkeln lohnt sich weniger |
| `damageFactor.citadel` | höhere Belohnung für gute Treffer, kürzere Gefechte |
| `effects.fireDps`, `floodDps` | Sprenggranaten und Torpedos stärker |
| `detection.firingReveal` | Schießen verrät die Position weiter |
| `ai.*.aimError` | Bots treffen schlechter |
| `match.convoyHull` | Frachter halten je Karte mehr aus |
| `ballistics.rollDispersion`, `rollFree` | Seegang verreißt Salven stärker, ruhiges Schiff trifft besser |
| `mine.*`, `ships/irrlicht.json` | Sog, Schärfung und Entdeckung von Minen, Schaden je Mine |
| `defense.waves` | mehr Angreifer je Welle (Anteil der eigenen Teamgröße) |
| `boss.hpBase`, `hpPerShip`, `strike*` | Endgegner hält mehr aus, Trommelfeuer trifft härter |

## Gemessene Werte

`npm run balance`: Bots gegen Bots, Stufe Veteran, 6 gegen 6.

| Modus | Dauer im Mittel je Karte | Gefechte je Karte |
| --- | --- | --- |
| Teamgefecht | 10,8 bis 12,0 min | 12 |
| Eroberung | 12,1 bis 12,8 min | 12 |
| Geleitschutz | 7,6 bis 11,2 min | 3 |
| Duell | 6,9 bis 7,6 min | 3 |

Seitenverteilung: In 72 Gefechten (Teamgefecht und Eroberung) gewann das südliche Team 37-mal.

Geleitschutz, Siege der Eskorte beim Einstellen: Offene See 3 von 7, Klippenküste 4 von 7, Hafen 5 von 8.

Werte je Schiff aus 27 Gefechten (alle Modi außer Duell):

| Schiff | Schaden je Gefecht | Versenkt | Verluste |
| --- | --- | --- | --- |
| Hohenfels | 105.100 | 2,1 | 1,3 |
| Titan | 113.500 | 2,2 | 1,6 |
| Nordlicht | 107.100 | 2,2 | 1,8 |
| Wotan | 71.900 | 1,7 | 1,7 |
| Säbel | 78.100 | 1,7 | 2,0 |
| Windhund | 54.300 | 1,4 | 2,2 |
| Albatros | 26.600 | 0,6 | 0,3 |
| Kondor | 52.100 | 0,7 | 0,2 |

Update „Hafen und Sturm“, Teamgefecht auf vier Karten, je fünf Gefechte, kurz vor der letzten Feinabstimmung der Irrlicht (Schaden je Mine danach von 4.900 auf 4.300 gesenkt): Irrlicht 101.500, Säbel 69.100, Windhund 50.200, Nordlicht 97.600, Wotan 70.400.

Hafen verteidigen, nur Bots, 6 Schiffe, je Karte, gemessen vor den letzten Senkungen der Irrlicht: Rekrut 8 Siege in 8 Gefechten, Admiral 1 Sieg in 4. Mit den endgültigen Werten: Veteran 7 Siege in 8. Dauer 9 bis 15 min.

Einordnung: Träger verursachen in Bot-Händen wenig Schaden, verlieren dafür kaum ein Schiff und klären auf. Wotan liegt trotz höherer Stufe hinter Nordlicht und ist der erste Kandidat zum Nachstellen. Bots spielen anders als Menschen, die Werte sind ein Ausgangspunkt.
