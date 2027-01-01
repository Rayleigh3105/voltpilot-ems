# Speicher-Rechner: Rechenkern

Rechnet für einen Haushalt oder Betrieb, welche Speichergröße sich lohnt.
Der Kern ist TypeScript ohne fremde Laufzeitbibliotheken und läuft im Web Worker.

## Benutzen

```ts
import { verbinde } from "./dist/speicher-rechner.js";

const rechner = verbinde(new Worker("./dist/speicher-rechner-worker.js", { type: "module" }));
const lastgang = await rechner.lies(bytes); // CSV oder .xlsx
const ergebnis = await rechner.rechne(fall, (anteil, groessen) => {});
```

`Fall` und `Ergebnis` stehen in `src/typen.ts`.
Alle Reihen haben 35.040 Viertelstunden, Leistung in kW und Börsenpreise in €/MWh.
`packe` und `entpacke` sind das Dateiformat für Reihen.

## Daten

Preise, Abgaben, Börsenpreise, Solarertrag und Lastgänge stehen in `daten/speicher-rechner-daten.bin`, jeweils mit Quelle, Stand und Nutzungsrecht; siehe [daten/README.md](daten/README.md).

## Wie gerechnet wird

- Jede Größe fährt dasselbe Jahr; Solarstrom, Lastspitzen, günstiges Laden und Reserve teilen sich einen Speicher.
- Der Fahrplan kennt die Last der Vorwoche, den Solarertrag des Vortags und die Börsenpreise des laufenden Tages; die des Folgetags nimmt er wie heute an.
  Gefahren wird mit den gemessenen Werten der laufenden Viertelstunde.
- Das Ziel für Lastspitzen wird aus demselben Jahreslastgang bestimmt, an dem es geprüft wird.
- Empfohlen wird die kleinste Größe, deren Gewinn nach 15 Jahren höchstens 2 % unter dem höchsten liegt.
- Bringt die größte angesehene Größe den höchsten Gewinn, werden größere gerechnet, höchstens bis 5.000 kWh.
- Liegen Netzentgelte vor, gilt je nach Benutzungsstunden der Preisast unter oder ab 2.500 Stunden.

## Dateien

CSV (UTF-8, Windows-1252 oder UTF-16) und `.xlsx`, Werte in W, kW, Wh, kWh oder MWh, je Viertelstunde oder Stunde.
Alte `.xls`-Dateien und PDF werden mit einer Meldung abgelehnt.
Eine Spalte, die nach Einspeisung, Blindleistung oder Zählerstand aussieht, wird nur gerechnet, wenn der Aufrufer sie wählt (`spalte`).
Bei mehreren Jahren zählen die jüngsten zwölf Monate.
Lücken werden aus Nachbarwochen gefüllt und gezählt.
Ein unvollständiges Jahr wird aus den nächstgelegenen gleichen Wochentagen ergänzt; `ergaenzteMonate` nennt die betroffenen Monate.

## Prüfen

```sh
npm ci
npm run typecheck
npm test
npm run probe:stand     # Datendatei nicht älter als ein Jahr
npm run probe:browser   # gebauter Worker in Chromium (einmalig: npx playwright install chromium)
```

Die Vergleichswerte in `test/referenzen/` schreibt `pruefung/referenz.py` (Python 3.11, numpy, scipy, highspy und die Abhängigkeiten von `services/optimization`).
Sie entstehen unabhängig vom Rechenkern: ein lineares Programm, der Planer aus `services/optimization` und ein Planer ohne Blick in die Zukunft.
