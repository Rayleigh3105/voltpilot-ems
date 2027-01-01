# Hochlastzeiten (Prüfung für die atypische Netznutzung)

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
