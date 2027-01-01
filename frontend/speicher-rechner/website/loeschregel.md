# Speicher-Rechner-Anfragen nach 6 Monaten löschen

Noch nicht eingeschaltet.
Der Datenschutz-Abschnitt aus [entwuerfe.md](entwuerfe.md) darf die Löschfrist erst zusammen mit dieser Aktion veröffentlichen.

## Geplante Aktion in Odoo

- `ir.cron` „Speicher-Rechner: Anfragen nach 6 Monaten löschen“
- Modell `crm.lead`, Art „Python-Code ausführen“
- täglich, läuft mit den Rechten des Benutzers, der sie anlegt

```python
grenze = datetime.datetime.now() - dateutil.relativedelta.relativedelta(months=6)
alle = env['crm.lead'].with_context(active_test=False)
faellig = alle.search([
    '|', ('name', '=like', 'Speicher-Rechner:%'),
         ('description', 'ilike', 'Herkunft: Speicher-Rechner'),
    ('create_date', '<', grenze),
])


def ist_kunde(lead):
    gewonnen = ['|', ('stage_id.is_won', '=', True), ('order_ids.state', '=', 'sale')]
    wer = [('id', '=', lead.id)]
    if lead.email_normalized:
        wer = [('email_normalized', '=', lead.email_normalized)]
    if alle.search_count(wer + gewonnen):
        return True
    firma = lead.partner_id.commercial_partner_id
    return bool(firma) and bool(env['sale.order'].search_count(
        [('partner_id', 'child_of', firma.id), ('state', '=', 'sale')]))


weg = faellig.filtered(lambda lead: not ist_kunde(lead))
if weg:
    log("Speicher-Rechner: Leads gelöscht, ids %s" % weg.ids)
    weg.unlink()
```

## Was sie tut

- Sie fasst nur Leads mit der Herkunft Speicher-Rechner an (Betreff oder Zeile „Herkunft: Speicher-Rechner“), auch archivierte und verlorene.
- Sie löscht sie 6 Monate nach Eingang samt Bericht, Messwert-Dateien und Verlauf am Lead.
- Kunden bleiben: der Lead oder dieselbe E-Mail-Adresse ist gewonnen oder hat einen bestätigten Auftrag, oder der verknüpfte Kontakt hat einen.

## Grenzen

- Auch ein noch offenes, nicht gewonnenes Angebot wird nach 6 Monaten gelöscht.
- Wird ein Rechner-Lead mit einem anderen Lead zusammengeführt, geht der zusammengeführte mit.
- Nicht erfasst: die Benachrichtigungs-E-Mails im Vertriebspostfach, von Hand angelegte Kontakte und Datensicherungen.

## Einschalten

1. Aktion wie oben anlegen.
2. Einmal sofort laufen lassen und prüfen, dass sie ohne Fehler lief und aktiv blieb.
   Solange kein Lead mit dieser Herkunft älter als 6 Monate ist, löscht sie nichts.

## Weg zurück

Die geplante Aktion deaktivieren oder löschen.
Bereits gelöschte Leads kommen nur aus einer Datensicherung zurück.
