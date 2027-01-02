# Netzentgelt nach Uhrzeit (§ 14a EnWG, Modul 3)

- Preis je Viertelstunde = heutiger Preis + (Stufe - normale Stufe) x (1 + USt), auf jedem Tarif; ohne Wahl ändert sich keine Zahl.
- Zwei Rechenstellen: `netz_modul3_aufschlag_ct` (SQL, jede Zahl der API, auch in Java) und `voltpilot_optimization/netzentgelt_modul3.py` (Planer).
  Beide prüft `docs/contracts/netzentgelt-modul3-vectors.json`; gemeinsam ändern.
- Das Portal zeichnet Tagesband, Fahrplanzeile, Steuerung und Preisstreifen nach `frontend/portal/src/netzentgelt.ts`, geprüft gegen dieselben Vektoren; dort steht auch der Zwilling der „Günstig“-Regel.
  Die offene Demo führt Modul 3 an Haus Ulmenrain (`src/demo/modell.ts`).
- Die Wahl ist Teil der Preisfassung (`anlage_preisfassung.modul3*`) samt Netzbetreiber des Tages; `site` trägt nur den heutigen Stand.
  Wer Preise liest, liest die Fassung der Viertelstunde, nie `site`.
- Netzbetreiber ist `site.netzbetreiber_id` (siehe Hochlastzeiten); kein zweites Feld.
- Werte: `netz_modul3` je Netzbetreiber, Jahr und Quartal, geschrieben von `services/market-data` (`netzentgelte`, im `serve`-Lauf einmal am Tag) aus der [Par14a-Database](https://github.com/the78mole/Par14a-Database) (the78mole, CC BY 4.0).
  Wer die Werte zeigt, nennt diese Quelle.
  Aus ihr übernommene Netzbetreiber (`created_by = 'par14a'`) stehen erst mit Anlage oder Veröffentlichung in der Admin-Pflege.
- Fehlt ein Jahr, gilt das jüngste ältere; `voltpilot_netzentgelt_modul3_anlagen_ohne_jahr` meldet das.
  Ein ausgesetztes Quartal zählt als normale Stufe.
- Von Hand eingetragene Stufen stehen je Anlage und gelten für jedes Jahr.
- Mit Leistungsmessung (Leistungspreis oder RLM) gibt es Modul 3 nicht; die Datenbank beendet die Wahl ab dem ersten Tag der Messung, ein künftiger Beginn eingeschlossen.
- „Günstig“ ist bei festem Preis nur mit gewähltem Modul 3 wählbar.
  Der Planer folgt dort je Viertelstunde der billigsten Stufe des Quartals und lädt ohne günstige Stufe nur an einem Ladepunkt (`ev-charger`, `wallbox`) zum normalen Preis, jedes andere Gerät wartet; die gespeicherte Preisgrenze zählt nicht (`guenstige_slots`).
  Das bleibt so, wenn die Wahl später zurückgenommen wird: dann gibt es keine günstige Stufe.
  Beim dynamischen Tarif gilt die Preisgrenze.
