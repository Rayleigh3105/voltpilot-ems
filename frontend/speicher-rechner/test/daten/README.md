# Messdaten der Prüfungen

Die Daten, mit denen der Rechner auf der Website rechnet, liegen in [`../../daten`](../../daten/README.md).

Alle Reihen sind auf Viertelstunden und ein gemeinsames Kalenderjahr gebracht, teils auf Jahresverbräuche skaliert.

| Reihe | Inhalt | Quelle | Lizenz |
|---|---|---|---|
| `p25`, `p26` | Börsenpreise Day-Ahead 2025 und 2026 | Bundesnetzagentur, SMARD.de | CC BY 4.0 |
| `S`, `OW` | Solarertrag je kWp, Süd und Ost-West, aus Strahlung und Temperatur 2026, Station 03668 | Deutscher Wetterdienst, Climate Data Center | CC BY 4.0 |
| `H2`, `H5`, `WP`, `EV` in `reihen.bin`; `A`, `B`, `C` in `haushaltsjahre.bin`; die `lastgang-*`-Dateien außer `lastgang-excel-watt.xlsx` | gemessene Haushalte in Konstanz | Open Power System Data, Household Data, Version 2020-04-15 | CC BY 4.0 |
| `D` in `haushaltsjahre.bin` | gemessener Haushalt in Sceaux (Frankreich), 2007 bis 2009 | UCI Machine Learning Repository, Individual Household Electric Power Consumption (Hebrail, Berard) | CC BY 4.0 |
| `LG29` und `lastgang-excel-watt.xlsx` | Lastgang eines Industriebetriebs | Braeuer, Fritz: Load profile data of 50 industrial plants in Germany for one year, Zenodo 3899018 | CC BY 4.0 |

`haushaltsjahre.bin` baut `pruefung/haushaltsjahre.py`.
`B` im Jahr 2016 ist dieselbe Messung wie `H5` und zählt in Vergleichen nur einmal.
