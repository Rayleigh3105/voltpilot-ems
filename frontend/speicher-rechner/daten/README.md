# Jahresdaten des Speicher-Rechners

`speicher-rechner-daten.bin` ist die eine Datendatei des Rechners, im Format von `packe` und `entpacke` (`src/datenpaket.ts`).
Ihr Kopf enthält alle Werte aus `werte.json` und unter `reihen` die Herkunft jeder Reihe.
Die Oberfläche zeigt `stand` und nennt die Quellen.

| Inhalt | Reihen oder Feld |
|---|---|
| Netzpreise 2027, sieben Verteilnetzbetreiber | `netze` |
| Umlagen, Stromsteuer, Konzessionsabgabe, Umsatzsteuer | `abgaben` |
| Vergütung und Einspeisegrenze nach EEG 2027 | `eeg` |
| Strompreise, Speicherpreise, Annahmen | `strompreis`, `speicher`, `annahmen` |
| Börsenpreise 2025 (Basis) und 2026 (Gegenprobe) | `boerse2025`, `boerse2026` |
| Solarertrag, fünf Regionen, vier Dachrichtungen, kW je kWp | `solar-<region>-<richtung>` |
| Gemessene Lastgänge, kW | `haushalt-abends`, `haushalt-tags`, `waermepumpe`, `eauto`, `lager`, `institut`, `industrie` |

## Jedes Jahr im Januar erneuern

1. In `werte.json` jeden Block an seiner Quelle prüfen, Werte, `stand` und `geprueft` anpassen, `jahr` hochzählen.
2. In `erzeuge.ts` die Messjahre und die Rechte der Reihen prüfen.
3. `npm run daten` (lädt rund 100 MB, braucht `unzip`), dann `npm test` und `npm run probe:stand`.

Die Börsenpreise nimmt das Skript aus den zwei Jahren vor `jahr`, das Wetter aus dem ersten davon.
`npm run probe:stand` schlägt an, wenn ein Stand älter als ein Jahr ist; der Zeitplan `speicher-rechner-daten.yaml` ruft es jede Woche auf.

## Was nicht dabei ist

- Netzbetreiber der E.ON-Gruppe: ihre Seiten lehnen automatische Abrufe ab. Wer dort angeschlossen ist, trägt Leistungs- und Arbeitspreis selbst ein.
- BDEW-Standardlastprofile: ohne schriftliche Erlaubnis nicht verwendet.
- Lastgänge für Handwerk und Schule: im Messdatensatz ist der Verbrauch der Handwerkshalle nicht bestimmbar (Solaranlage ohne Einspeisezähler), die Schulen sind höchstens ein halbes Jahr gemessen.
- Das Börsenpreis-Recht: SMARD stellt die Marktdaten unter CC BY 4.0 und weist darauf hin, dass die Lizenzierung der Großhandelspreise im Verfahren HEDWIG überprüft wird. Vor jeder Erneuerung nachlesen.

## Die Beispiele des Konzepts

Gerechnet mit Region Mitte, Speichergröße nach der 2-%-Regel.

- Haushalt (4.500 kWh, 10 kWp Süd): 7 kWh wie im Konzept.
- Betrieb (389 MWh, 100 kWp Ost-West, Netze BW): 50 kWh statt 30 kWh.
  Mit allen neuen Werten und der Solarreihe des Konzepts bleiben es 30 kWh; die Abweichung kommt also allein aus der Solarreihe.
  Diese ist neu aus dem Wetter 2025 (zu den Börsenpreisen 2025 passend, mit sonnigem Frühjahr) und bringt in Würzburg 973 statt der angenommenen 900 kWh je kWp.
  Der Betrieb speist damit mehr Überschuss ein, den ein größerer Speicher aufnehmen kann.
  Je Region kommen 30 kWh (Nord, Ost), 40 kWh (Süd) oder 50 kWh (West, Mitte) heraus; der Gewinn der Größen dazwischen unterscheidet sich in Mitte um bis zu 11 %, sonst um wenige Prozent.
