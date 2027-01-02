# Hochlastzeiten (Prüfung und Betriebsmodell „Hochlastzeiten meiden“)

- Netzbetreiber und Netzebene stehen je ANLAGE (`site.netzbetreiber_id`, `site.netzebene`) mit Kennung aus dem Katalog `netz_betreiber`; sie gelten für jede Anlage, auch ohne Leistungsmessung.
  Wer sie braucht, nutzt `GET`/`PUT /api/v1/sites/{siteId}/netzbetreiber` und legt kein zweites Feld an.
- Der Freitext am Netzanschluss und in den Steuerungseinstellungen wird nie still übernommen; ein Mensch wählt.
- Netzbetreiber und Hochlastzeiten pflegt VoltPilot im Portal (Katalog, Reiter „Hochlastzeiten“); die Liste hat keine Seeds.
  Ab November meldet die Übersicht fehlende Folgejahre genutzter Netzbetreiber.
- Rechenregel: `hochlast/HochlastzeitenRegel.java`.
  Nur Montag bis Freitag ohne bundesweite Feiertage und 24.12. bis 1.1.; regionale Feiertage zählen als Werktag.
  Unter 90 % gemessener Viertelstunden, im Jahr, in den Hochlastzeiten oder in EINER Jahreszeit, gibt es kein Ja und kein Nein.
  Ein Fenster ohne Dauer ist kein Fenster.
- Kunden sehen kW, nie Euro und nichts über Steuern; die Euro-Rechnung bekommt nur `platform-admin`.

## Betriebsmodell „Hochlastzeiten meiden“

- Die Kennung bleibt `atypische-netznutzung`; Kunden sehen nur den Namen „Hochlastzeiten meiden“.
- Freigabe je Anlage durch `platform-admin` (`site_hochlast_freigabe`, Standard aus); die Laufzeitrolle darf sie nur lesen.
- Voraussetzungen und ihre Gründe stehen in `anwendungen/catalog.json`, gemessen in `hochlast/HochlastBetriebService.java`.
- Die Grenze ist die höchste zulässige Spitze in den Hochlastzeiten abzüglich 10 kW Reserve; sie gilt je Jahr und wird im neuen Jahr neu gerechnet.
  Reicht das neue Jahr nicht, bleibt die alte Grenze.
  Wechselt der Netzbetreiber oder die Netzebene, wird sofort neu gerechnet; reicht es nicht, gilt keine Grenze.
- Die Grundlage des ersten Jahres (`nachweis_*`) steht getrennt von der laufenden Grenze.
  Nach dem Ausschalten bleibt die Zeile mit `beendet`, solange der Nachweis eines begonnenen Jahres aussteht.
- Die Fenster gehen an die Box, die der Optimierer beliefert (führende Box, sonst die des Speichers); an ihr werden Freigabe und Fähigkeit geprüft.
- Solange das Modell eingeschaltet ist, plant der Optimierer keine Lastspitzenkappung, auch ohne Fenster in der Vorschau.
- `site_hochlast_fenster` schreibt nur dieses Betriebsmodell, 21 Tage im Voraus, stündlich nachgezogen (`HochlastFensterLaeufer`).
- Anzeige bis 30.09. des ersten Jahres (beginnt die Anlage danach, ist das erste Jahr das folgende), Nachweis bis 30.06. danach.
- Kein Portaltext nennt eine Ersparnis; für das Netzentgelt zählt der Zähler des Netzbetreibers.
Im Portal entscheidet das gewählte Betriebsmodell, nicht die Antwort zur Grenze: ohne Grenze stehen weder Lastspitze noch Ziel noch Ersparnis da, sondern ein Satz (`ohneGrenzeSatz`).
Solange es eingeschaltet ist, liefern die Erlös-Routen kein `peakShaving`, und der Fahrplan zeigt kein Lastspitzen-Ziel.
