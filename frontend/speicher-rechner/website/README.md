# Speicher-Rechner auf voltpilot.de

Die Seite `/speicher-rechner` der Odoo-Website „VoltPilot“ (Website 3), nach dem Muster von `/eeg-pflichten-rechner`.

| Datei | In Odoo |
|---|---|
| `seite.xml` | QWeb-Ansicht `voltpilot.speicher_rechner` mit der Seite `/speicher-rechner` |
| `einbau.js` | öffentlicher Anhang `speicher-rechner-einbau.js` |
| `../dist/speicher-rechner.js` | öffentlicher Anhang |
| `../dist/speicher-rechner-daten.bin` | öffentlicher Anhang |

## Einspielen

1. `npm ci && npm run build`, dann die drei Dateien als öffentliche Anhänge (`ir.attachment`, `public`) anlegen.
2. In `seite.xml` `__EINBAU__`, `__SKRIPT__` und `__DATEN__` durch `/web/content/<Nummer>/<Dateiname>` ersetzen.
3. Ansicht und `website.page` (`website_id` 3, `is_published` aus) anlegen.
   Seitentitel: „Speicher-Rechner: Welche Speichergröße lohnt sich? | VoltPilot“.
   Beschreibung: „Welcher Batteriespeicher passt zu Haushalt oder Betrieb? Nachvollziehbar gerechnet, auf Wunsch mit Ihren Messwerten.“
4. Veröffentlichen ist ein eigener Schritt (`is_published`) und braucht die Freigabe.

Eine neue Fassung ersetzt nur den Inhalt der Anhänge; die Nummern und damit die Ansicht bleiben.

## Weg zurück

Seite (`website.page`), Ansicht (`ir.ui.view`) und die drei Anhänge löschen.
Die Seite ist eigenständig; keine bestehende Ansicht wird dafür geändert.
Menüeintrag, Links auf anderen Seiten, Datenschutz-Abschnitt und Blogbeitrag sind getrennte Änderungen an bestehenden Ansichten: vor jeder den alten `arch_db` sichern und zum Zurücknehmen wieder schreiben.

## Anfragen

Bericht und Anfrage kommen als Lead in Odoo an (`/website/form/crm.lead`, wie das Kontaktformular, mit reCAPTCHA).
Der Lead trägt „Herkunft: Speicher-Rechner“, Größe, Angaben, bei Anfragen den Wechselrichter, das PDF und nur mit Häkchen die Messdateien.
Vor dem Kauf wird die Größe mit dem Planer aus `services/optimization` nachgerechnet.
Leads ohne Auftrag sind nach 6 Monaten samt Anhängen zu löschen.
Das erledigt die geplante Aktion aus [loeschregel.md](loeschregel.md); der Datenschutz-Abschnitt nennt die Frist nur, solange sie läuft.
Die automatische Firmensuche zu E-Mail-Adressen in Odoo muss auf Abruf stehen, damit keine Adresse an einen weiteren Dienst geht.
Das Zählskript der Website (`voltpilot.messung_layout`) zählt Anfragen dieser Seite als `anfrage_speicher_rechner`.
