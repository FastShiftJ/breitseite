# Breitseite

3D-Seeschlacht für den Browser: ein Schiff pro Gefecht, Bots auf beiden Seiten, Einzelspieler. Three.js, TypeScript, Vite.

## Starten

```bash
npm install
npm run dev
```

| Befehl | Zweck |
| --- | --- |
| `npm run build` | Typprüfung und Produktions-Build. Ergebnis ist eine einzige Datei: `dist/index.html` |
| `npm test` | Simulationstests (Ballistik, Panzerung, Karten, Minen, Endgegner, Fortschritt, ganze Gefechte, Determinismus) |
| `npm run balance` | Bots fahren auf allen Karten gegeneinander, Ausgabe je Schiff. `SEEDS=7 MODES=convoy npm run balance` grenzt ein |

## Inhalt

- **Schiffe:** 9 fahrbare in 4 Klassen (Schlachtschiff, Kreuzer, Zerstörer, Flugzeugträger), dazu Frachter und der Endgegner Leviathan
- **Modi:** Hafen verteidigen (fünf Wellen mit Endgegner), Teamgefecht, Eroberung, Geleitschutz, Duell
- **Karten:** Offene See, Klippenküste, Hafen Sankt Elm, Sturmkap (hoher Seegang, Blitze), jeweils mit Wetterverlauf und fortschreitender Tageszeit
- **Fortschritt:** 12 Module je Schiff, 6 Ligen, 10 Anstriche, 8 Flaggen, 15 Erfolge, täglich drei Einsätze, gespeichert im Browser

## Steuerung

| Eingabe | Wirkung |
| --- | --- |
| W / S, A / D | Maschinentelegraf, Ruder |
| Maus | Zielen: seitlich Vorhalt, vertikal Entfernung |
| Linksklick, Leertaste | Feuern, Torpedos, Angriff der Staffel |
| Rechtsklick, Umschalt | Geschützansicht, Mausrad vergrößert |
| 1 / 2 / 3 | Panzergranate, Sprenggranate, Torpedo oder Minensperre (Träger: Staffel starten) |
| C, M, Tab | Kamera, Übersichtskarte mit Autopilot, Gefechtstabelle |
| X, F, R, V | Ziel erfassen, Klassenfähigkeit, Schadensabwehr, Staffel zurückrufen |

Auf Handy und Tablet erscheinen Touch-Tasten, sobald ein Finger den Bildschirm berührt: Regler unten links für das Ruder, ＋ und − für die Fahrt, Wischen zum Zielen, Feuerknopf rechts (beim Halten ziehbar), zwei Finger zum Vergrößern. Mit der Maus verschwinden sie wieder.

Gamepad funktioniert ebenfalls. Die Belegung steht im Spiel unter Einstellungen.

## Neues Schiff anlegen

Eine JSON-Datei in `src/config/ships/` ablegen, am einfachsten als Kopie eines vorhandenen Schiffs. Rumpf, Aufbauten, Panzerung, Waffen und 3D-Modell entstehen daraus, Code muss nicht geändert werden. Die Felder beschreibt `src/config/types.ts`.

## Weiterlesen

- [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md): Module, Datenfluss, Physik-Entscheidung, Weg zum Mehrspieler
- [docs/BALANCING.md](docs/BALANCING.md): Stellschrauben und gemessene Werte
