# Architektur

## Leitentscheidung zur Physik

**Ballistik realistisch genug für Taktik, Steuerung arcadig genug für Spaß.**

| Bereich | Umsetzung |
| --- | --- |
| Geschosse | Flugbahn mit Schwerkraft, linearem Luftwiderstand und Wind, geschlossen lösbar. Die Schwerkraft ist auf 36 m/s² erhöht: So entstehen sichtbare Bögen und Vorhalt schon auf spielbaren Entfernungen |
| Panzerung | Auftreffwinkel, Kaliber und Restgeschwindigkeit entscheiden zwischen Abprallen, Zerschellen, Durchschlag, Überdurchschlag und Zitadelltreffer |
| Fahrt | Trägheit, Ruderlegezeit und Fahrtverlust in der Kurve sind echt modelliert, die Geschwindigkeiten aber um den Faktor 2,6 gestrafft |
| Schwimmverhalten | Rollen und Stampfen als gedämpfte Federn, die derselben Welle folgen, die auch der Shader zeichnet |

## Module

```
src/
  config/       Daten: balancing.ts, ships/*.json, maps/*.json, research.json, cosmetics.json
  core/         Mathematik, Zufall mit Startwert, Rumpfform, Wellenmodell
  sim/          Spielregeln und Physik. Kein DOM, kein Three.js
    ai/         Bots
  render/       Three.js: Wasser, Himmel, Schiffe, Effekte, Kameras
  input/        Tastatur, Maus, Gamepad und Touch zu einheitlichen Achsen und Aktionen
  audio/        Synthetischer Klang und mitgehende Musik über Web Audio
  ui/           HUD, Karte, Menü, Ergebnisbild
  progression/  Spielstand, Forschung, Ligen, Statistik, Tageseinsätze und Erfolge (goals.ts)
  app/          Ablauf und Spielerführung, verbindet die Module
```

Abhängigkeiten laufen nur in eine Richtung: `app` kennt alle, `render` und `ui` lesen aus `sim`, `sim` kennt nur `config` und `core`.

## Ablauf eines Bildes

1. `Controls.poll` liefert Eingaben, `PlayerController` übersetzt sie in ein `ShipCommand`.
2. Die Simulation rechnet so viele feste Schritte (30 Hz), wie Zeit vergangen ist.
3. Ereignisse (`Mündungsfeuer`, `Treffer`, `versenkt` ...) gehen an Effekte, HUD und Ton.
4. Das Rendering interpoliert zwischen den letzten beiden Schritten.

## Leistung

- Wasser: ein instanzierter Quadtree, fein in der Nähe und grob am Horizont
- Partikel: ein einziger instanzierter Zeichenaufruf, Bewegung auf der Grafikkarte
- Schiffe: drei Detailstufen
- Vier Qualitätsstufen, dazu dynamische Auflösung unter 50 Bildern pro Sekunde

## Weg zum Mehrspieler

Mehrspieler ist **nicht enthalten**. Vorbereitet ist:

- `sim/` läuft unverändert in Node (die Tests tun genau das) und kann dort als autoritativer Server laufen.
- `ShipCommand` ist die einzige Schnittstelle zur Steuerung. Spieler und Bots nutzen sie schon gleich, Netzwerkspieler würden sie ebenso nutzen.
- Gleicher Startwert und gleiche Befehle ergeben dasselbe Gefecht. Ein Test prüft das.

Noch zu bauen wären: WebSocket-Server, Zustandsabgleich, Vorhersage und Korrektur der eigenen Bewegung, Spielersuche, Konten und eine echte Rangliste.

## Phasen aus dem Konzept

| Phase | Stand |
| --- | --- |
| 1 Prototyp | fertig, als Modus „Duell“ spielbar |
| 2 Klassen, Karten, Wetter, Staffeln | fertig |
| 3 Fortschritt und Rangliste | fertig, Rangliste lokal mit simulierten Kapitänen. Mehrspieler fehlt |
| 4 Kosmetik und Balancing | fertig, Balancing gegen Bots gemessen |
