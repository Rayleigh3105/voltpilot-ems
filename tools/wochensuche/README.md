# Wochensuche Ausschreibungen

`wochensuche.py` sucht in den offenen Daten des Datenservice Öffentlicher Einkauf (oeffentlichevergabe.de) nach Ausschreibungen und Vergaben, die zur VoltPilot Box passen.

Das Werkzeug ist nur lesend.
Es braucht keine Anmeldung, kein Entgelt und nur Python 3.9 oder neuer ohne weitere Pakete.
Die Anfragen enthalten keine Nutzer- oder Projektdaten.

Es gehört nicht zu Build oder Auslieferung.
Es wird von Hand oder durch einen Zeitauftrag gestartet, der nicht in diesem Repository liegt.

## Aufruf

```bash
python3 -I tools/wochensuche/wochensuche.py 2026-12-29 2027-01-03
```

Das erste Argument ist der erste Tag, das zweite der letzte Tag, jeweils als JJJJ-MM-TT.
Der letzte Tag ist höchstens gestern; der heutige Tag wird vom Datenservice mit HTTP 400 abgelehnt.

Bereits geladene eForms-ZIPs lassen sich ohne Download prüfen:

```bash
python3 -I tools/wochensuche/wochensuche.py --zip HEUTE DATEI [DATEI ...]
```

Bei einem Downloadfehler bricht das Werkzeug ab.
Der Lauf gilt dann als fehlgeschlagen; er wird mit demselben Zeitraum wiederholt.

## Zeitplan

Ein Lauf pro Woche, montags früh, für die vorige Woche von Montag bis Sonntag.
Ein Lauf dauert 8 bis 18 Sekunden.
Ein verpasster Lauf wird mit dem Tag nach dem letzten erfassten Tag nachgeholt.

## Schritte je Lauf

1. Die erste Ausgabezeile nennt Anzahl der Bekanntmachungen, nicht lesbare, Treffer und aussortierte Zeilen nach Grund.
   Nicht lesbar muss 0 sein.
   Eine normale Woche hat etwa 2.500 bis 4.500 Bekanntmachungen; außerhalb einer Feiertagswoche deutlich weniger ist ein Fehler, keine ruhige Woche.
2. Jede weitere Zeile ist ein Projekt, Vergaben zuerst.
   Das Feld `stelle` zeigt die Textstelle, die getroffen hat.
   Eine Zeile streichen, wenn die Textstelle oder die Unterlagen zeigen, dass der Regler eines anderen Herstellers bereits feststeht.
3. Zeilen mit `?` sind Anlagen ohne veröffentlichte Größe.
   Den Link im Feld `url` öffnen oder `https://oeffentlichevergabe.de/ui/de/search/details?noticeId=<id>` aufrufen.
   Die Zeile bleibt nur, wenn mindestens 75 kW (etwa 180 Module) bestätigt sind.
4. Nationale Bekanntmachungen haben eine rein numerische ID.
   Die offenen Daten nennen ihren Gewinner nicht.
   Gewinner und Ort stehen auf der Portalseite oder in der Datei Bekanntmachung.pdf, lesbar ohne Anmeldung.
5. Bei IDs mit Buchstaben den öffentlichen Link holen:
   POST auf `https://api.ted.europa.eu/v3/notices/search` mit `{"query":"notice-identifier=<id>","fields":["publication-number","publication-date"],"limit":2}`,
   danach `https://ted.europa.eu/de/notice/-/detail/<publication-number>`.
6. Mit der Meldung des letzten Laufs vergleichen, damit nichts doppelt gemeldet wird.
   Eine Vergabe zu einer schon genannten Ausschreibung ist neu und wird gemeldet.
7. Eine Meldung senden.
   Sie nennt Projekt, Ort, Größe oder Wert, den Gewinner mit Ort, den Link und bei einer offenen Ausschreibung die Frist.
   Ohne Treffer ist sie ein Satz, dass nichts passte.

## Suchworte

Die Suche läuft im Volltext einschließlich der Eignungskriterien.

- Regler: EZA-Regler, EZA-Regelung, EZA-Steuerung, Erzeugungsanlagenregler, Parkregler (auch Parkreglerschrank), Park-Controller, Anlagenregler (nicht DDC-Anlagenregler, das ist Gebäudeautomation), Einspeiseregler, Direktvermarktungsschnittstelle, Fernsteuerbarkeit.
- Fernwirktechnik: Fernwirk..., Einspeisemanagement, Netzsicherheitsmanagement, Redispatch, Direktvermarkt...
- Anlage: Photovoltaik, PV, Solaranlage, Solarpark, Solarstrom, BHKW, Blockheizkraftwerk, Biogas, Klärgasverstromung, Batteriespeicher, Großspeicher, BESS, Windpark, Windenergieanlage, Windkraftanlage, Wasserkraftanlage.
- Mittelspannung: Mittelspannung, Trafostation, Transformatorenstation, Übergabestation, MS-, 10 kV, 20 kV.

## CPV-Codes

- 45261215, 09331... und 09332... zählen als Anlage, auch ohne Suchwort.
- 45311000, 45315300 und 31682210 sind allein zu grob; solche Bekanntmachungen findet man über die Suchworte.
- Ein Los gilt als anderes Gewerk, wenn sein erster CPV-Code mit 4533, 45232, 4524, 45262, 4526141, 4526142, 45111, 4542, 4543, 4544, 50, 34, 35, 65 oder 0931 beginnt und der Titel keine Anlage nennt.
  Immer anderes Gewerk ist ein Code mit 38, 429 oder 438.
  Ein genannter Regler hebt beides auf.
- Ein erster CPV-Code mit 71 bedeutet Planungsleistung.

## Region

- Baden-Württemberg (DE1) und Bayern (DE2): jede passende Anlage.
- Hessen, Rheinland-Pfalz, Sachsen und Thüringen (DE7, DEB, DED, DEG): nur wenn ein Regler genannt wird.
- Sonst: nur wenn der Gewinner in Baden-Württemberg oder Bayern sitzt.

## Passung

- A: Für eine Anlage wird ein Regler genannt.
- B: Für eine Anlage werden Fernwirktechnik oder Einspeisemanagement genannt.
- C: Eine Anlage ab 75 kW (Module zählen 0,42 kWp je Stück), oder ein BHKW oder Biogas mit Mittelspannung, oder ein Anlagenlos ohne Größe mit Mittelspannung oder mit einem Wert ab 100.000 EUR.
- `?`: Ein Anlagenlos ohne Größe und ohne Wert oder mit einem Wert von 50.000 bis 100.000 EUR.

Aussortiert werden: Region falsch, 110 kV und höher, PLEXLOG, IEC 104 ohne IEC 101, reine Wartung, Notstrom oder Stromlieferung, anderes Gewerk, Planung ohne konkrete Anlage, Frist vorbei, Änderung einer laufenden Ausschreibung und Lose ohne Zuschlag.

Die Schwelle von 75 kW folgt der geplanten Direktvermarktungsgrenze für Neuanlagen ab 2027.
Ihre EU-Genehmigung stand auf voltpilot.de noch aus.
Gegen 100 kW ergaben drei Monate nur 6 Zeilen mehr.
Die Schwellen 75 kW, 100.000 EUR und die Regionen stehen oben in der Datei.

## Grenzen

- Kleine Vergaben, die eine Kommune nur auf ihrem eigenen Portal veröffentlicht, fehlen in den offenen Daten.
- Eine verlängerte Frist einer laufenden Ausschreibung wird nicht gemeldet, weil Änderungen aussortiert werden.
- Viele Unterlagen nennen keinen Regler, obwohl die Anlage einen braucht; dafür gibt es Regel C.
- Das Werkzeug wählt für die CPV-Regeln den kleinsten CPV-Code eines Loses, nicht den ersten genannten.
- Bei einem Downloadfehler liefert der Lauf keine Teilergebnisse.
