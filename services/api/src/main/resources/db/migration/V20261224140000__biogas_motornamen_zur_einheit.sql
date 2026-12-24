-- =============================================================================
-- V20261224140000 - Ein Motor hat genau einen Namen: den seiner Erzeugungseinheit. DATEN.
-- -----------------------------------------------------------------------------
-- Der Schritt Biogas konnte einem Motor einen zweiten Namen geben (geraet.biogas_namen -> 'm'), den nur die
-- Biogas-Lage zeigte; Motorzeile, Befund und Meldung nennen die Einheit (geraet_teil.bezeichnung). Ab jetzt heißt
-- ein Motor überall wie seine Einheit, und biogas_namen trägt nur noch Behälter (b) und Antriebe (a).
--
-- Damit kein eingetragener Name verloren geht, zieht er in die Bezeichnung der Einheit, die der Motorblock im Bild
-- nennt: die jüngste Lesung von biogas.m[n].einheit der Steuerung, so wie die Biogas-Lage sie liest. Nur eine
-- eingebaute Einheit ohne Bezeichnung bekommt ihn; eine vorhandene Bezeichnung bleibt, denn die zeigt das Portal
-- schon überall. Nennen zwei Motorblöcke dieselbe Einheit, gilt der Name des kleineren Blocks. Danach verliert
-- biogas_namen den Abschnitt m; ein leeres Objekt wird NULL.
--
-- Läuft als Flyway-Benutzer mit BYPASSRLS, also für alle Mandanten. Wiederholbar: ein zweiter Lauf findet keinen
-- Abschnitt m mehr.
-- =============================================================================

WITH motorname AS (
    SELECT g.tenant_id, g.id AS geraet_id, n.key::int AS nr, btrim(n.value) AS name
      FROM geraet g
     CROSS JOIN LATERAL jsonb_each_text(g.biogas_namen -> 'm') AS n(key, value)
     WHERE jsonb_typeof(g.biogas_namen -> 'm') = 'object'
       AND n.key ~ '^[0-9]{1,2}$'
       AND btrim(n.value) <> ''
),
ziel AS (
    SELECT DISTINCT ON (m.tenant_id, m.geraet_id, l.te) m.tenant_id, m.geraet_id, l.te, m.name
      FROM motorname m
      JOIN geraet_komponente v ON v.geraet_id = m.geraet_id AND v.gueltig_ab <= now()
                              AND (v.gueltig_bis IS NULL OR v.gueltig_bis > now())
      JOIN measurement_point p ON p.id = v.entity_id AND p.entity_type = 'anlagensteuerung'
     CROSS JOIN LATERAL (
          SELECT coalesce(d.decoded_numeric, d.raw_numeric) AS te
            FROM device_measurement_sample d
           WHERE d.tenant_id = m.tenant_id AND d.entity_id = v.entity_id
             AND d.point_key = 'biogas.m[' || m.nr || '].einheit'
             AND d.role IS DISTINCT FROM 'spiegel'
           ORDER BY d.time DESC
           LIMIT 1) l
     WHERE l.te IS NOT NULL
     ORDER BY m.tenant_id, m.geraet_id, l.te, m.nr
)
UPDATE geraet_teil t
   SET bezeichnung = z.name
  FROM ziel z
 WHERE t.tenant_id = z.tenant_id
   AND t.geraet_id = z.geraet_id
   AND t.te_nr = z.te
   AND t.teilart = 'erzeugungseinheit'
   AND t.eingebaut_am <= now()
   AND (t.ausgebaut_am IS NULL OR t.ausgebaut_am > now())
   AND (t.bezeichnung IS NULL OR btrim(t.bezeichnung) = '');

UPDATE geraet
   SET biogas_namen = NULLIF(biogas_namen - 'm', '{}'::jsonb)
 WHERE biogas_namen ? 'm';
