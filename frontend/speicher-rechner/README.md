# Speicher-Rechner

Rechnet für einen Haushalt oder Betrieb, welche Speichergröße sich lohnt.
TypeScript ohne fremde Laufzeitbibliotheken; gerechnet wird im Web Worker, auf dem Gerät des Besuchers.

## Einbauen

`npm run build` legt in `dist/` genau zwei Dateien ab: `speicher-rechner.js` und `speicher-rechner-daten.bin`.
Die Seite braucht dazu nur:

```html
<div id="speicher-rechner" data-daten="/pfad/speicher-rechner-daten.bin"></div>
<script src="/pfad/speicher-rechner.js" defer></script>
```

Ohne `data-daten` wird die Datendatei neben dem Skript gesucht.
Der Rechner zeichnet in ein eigenes Shadow DOM; Kopf, Navigation und Fuß stellt die Website.
Worker, Stil und die Schriften aus `../portal/designsystem/assets/fonts` (SIL OFL, Lizenztexte dort) stecken im Skript.
Eine Content-Security-Policy muss deshalb `worker-src blob:` und `font-src data:` erlauben.

Von selbst verlässt keine Eingabe den Browser.
Bericht und Anfrage gehen über die Website, die dafür `window.VoltPilotSpeicherRechner` setzt:

```js
window.VoltPilotSpeicherRechner = {
  sende: async (anfrage) => {}, // Form in src/ui/anfrage.ts; ein abgelehntes Versprechen zeigt eine Fehlermeldung
  datenschutzUrl: "/datenschutz",
};
```

Wie voltpilot.de die Seite einbaut und den Versand setzt, steht in [website/README.md](website/README.md).

Ohne `sende` bietet die Seite weder Bericht noch Anfrage an und sagt das.
Spamschutz gehört in `sende`, damit er erst beim Absenden lädt.
Die 15-Minuten-Werte als CSV gibt es ohne Angaben.

## Aufbau

`src/ui/` ist die Oberfläche (`seite.ts` der Einstieg), der Rest von `src/` der Rechenkern.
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
npm run probe:browser   # gebaute Seite in Chromium; BROWSER=firefox oder webkit (einmalig: npx playwright install)
```

Die Vergleichswerte in `test/referenzen/` schreibt `pruefung/referenz.py` (Python 3.11, numpy, scipy, highspy und die Abhängigkeiten von `services/optimization`).
Sie entstehen unabhängig vom Rechenkern: ein lineares Programm, der Planer aus `services/optimization` und ein Planer ohne Blick in die Zukunft.
