-- =============================================================================
-- V20261215230000 - Werkstatt-Register: fünf Kundenboxen nachtragen.
-- -----------------------------------------------------------------------------
-- Die Geräte-Liste der Verwaltung zeigt nur Boxen mit Register-Eintrag. Diese
-- fünf stehen beim Kunden, stammen aber aus der Zeit vor der Werkstatt.
--
-- Nachgetragen wird nur eine Kennung, die heute als eingebaute Box bei einem
-- Kunden steht und noch keinen Eintrag hat: auf einer frischen Datenbank und bei
-- einem zweiten Lauf ändert sich nichts. Es entsteht KEINE Abnahme und kein
-- abgehakter Schritt - beides hat nie stattgefunden.
-- =============================================================================

INSERT INTO werkstatt_box (edge_ref, box_art, notiz, angelegt_von, angelegt_von_name, geaendert_von)
SELECT n.edge_ref, n.box_art,
       'Nachgetragen: Die Box war schon vor der Werkstatt beim Kunden. Es gibt keine Abnahme.',
       'migration-werkstatt-nachtrag', 'Nachtrag', 'migration-werkstatt-nachtrag'
  FROM (VALUES
            ('edge-vv6yx5m', 'edge-app'),
            ('edge-45gz7da', 'edge-app'),
            ('edge-5mz8bdd', 'edge-app'),
            ('edge-zay5sdd', 'edge-light'),
            ('edge-h5atkys', 'edge-light')
       ) AS n (edge_ref, box_art)
 WHERE EXISTS (SELECT 1 FROM device d WHERE d.external_ref = n.edge_ref AND d.ausgebaut_am IS NULL)
ON CONFLICT (edge_ref) DO NOTHING;
