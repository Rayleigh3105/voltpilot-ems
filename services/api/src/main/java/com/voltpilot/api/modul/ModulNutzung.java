package com.voltpilot.api.modul;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Was ein Kunde heute wirklich nutzt und was davon ein Modul trägt (VOE-156, Teil umstellung). Alles aus den Daten,
 * nichts aus Angaben: ein Speicher unter Steuerung, eigene Überwachungen, Ladepunkte, laufende Direktvermarktung,
 * Messstellen, aktive Regeln und mitlaufende Steuerlogik. Was die Basis des Kunden trägt (Heizstab und Wallbox im
 * Zuhause, die zwei Störmeldungen, ab Werk gesäte Überwachungen), zählt nicht: das endet nie.
 *
 * <p>Die Regeln hier folgen {@code nach_ziel_regel} im Modul-Katalog; {@code ModulNutzungTest} bindet jede Zeile an
 * einen Datenbestand mit allen Fällen.
 */
@Repository
public class ModulNutzung {

    public record Nutzung(String kennung, String modul) {
    }

    /** Die Kennungen sind der Vertrag mit dem Portal ({@code umstellungTexte.ts}); ein Test hält beide gleich. */
    public static final List<Nutzung> ARTEN = List.of(
            new Nutzung("speicher", "speicher-fahrplan"),
            new Nutzung("ueberwachungen", "alarme"),
            new Nutzung("ladepunkte", "ladepark"),
            new Nutzung("erzeuger", "erzeuger-vermarktung"),
            new Nutzung("messstellen", "messstellen-berichte"),
            new Nutzung("regeln", "weitere-geraete-regeln"),
            new Nutzung("steuerlogik", "individuell"));

    /** Entitätstypen, deren Regeln ein anderes Ziel als "weitere Geräte" haben (siehe {@link ZielArt#ausEntitaetstyp}). */
    private static final String ANDERES_ZIEL_AUSGENOMMEN =
            "('wallbox', 'ev-charger', 'battery-hybrid', 'producer', 'anlagensteuerung', 'heating-rod')";

    private static final String SQL = """
            SELECT t.id AS tenant_id,
              EXISTS (SELECT 1 FROM device_battery_control x
                       WHERE x.tenant_id = t.id AND x.control_enabled) AS speicher,
              EXISTS (SELECT 1 FROM ueberwachung x
                       WHERE x.tenant_id = t.id AND x.aktiv AND x.herkunft IN ('eigen', 'vorschlag')) AS ueberwachungen,
              (t.segment <> 'B2C' AND (
                 EXISTS (SELECT 1 FROM device_charge_point x WHERE x.tenant_id = t.id)
                 OR EXISTS (SELECT 1 FROM consumer_policy p JOIN measurement_point mp ON mp.id = p.entity_id
                             WHERE p.tenant_id = t.id AND p.lifecycle = 'active'
                               AND mp.entity_type IN ('wallbox', 'ev-charger')))) AS ladepunkte,
              (EXISTS (SELECT 1 FROM direktvermarktung x
                        WHERE x.tenant_id = t.id AND x.zustand NOT IN ('entwurf', 'beendet'))
               OR EXISTS (SELECT 1 FROM erzeuger_vorgabe x
                           WHERE x.tenant_id = t.id AND x.urheber = 'direktvermarkter')) AS erzeuger,
              EXISTS (SELECT 1 FROM messstelle x
                       WHERE x.tenant_id = t.id AND x.archiviert_am IS NULL) AS messstellen,
              (EXISTS (SELECT 1 FROM consumer_policy p JOIN measurement_point mp ON mp.id = p.entity_id
                        WHERE p.tenant_id = t.id AND p.lifecycle = 'active'
                          AND (mp.entity_type NOT IN %1$s
                               OR (mp.entity_type = 'heating-rod' AND t.segment <> 'B2C')))
               OR EXISTS (SELECT 1 FROM flow_definition f
                           WHERE f.tenant_id = t.id AND f.lifecycle = 'active')) AS regeln,
              EXISTS (SELECT 1 FROM steuerlogik s
                       WHERE s.tenant_id = t.id AND s.zustand = 'mitlaufend') AS steuerlogik
              FROM tenant t
             WHERE (to_jsonb(t) ->> 'beendet_am') IS NULL
            """.formatted(ANDERES_ZIEL_AUSGENOMMEN);

    private final JdbcTemplate jdbc;

    public ModulNutzung(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbcTemplate) {
        this.jdbc = adminJdbcTemplate;
    }

    /** Je nicht beendetem Kunden die Nutzung in der Reihenfolge von {@link #ARTEN}; Kunden ohne Nutzung mit leerer Liste. */
    public Map<UUID, List<Nutzung>> alle() {
        Map<UUID, List<Nutzung>> out = new LinkedHashMap<>();
        jdbc.query(SQL, rs -> {
            List<Nutzung> liste = new ArrayList<>();
            for (Nutzung art : ARTEN) {
                if (rs.getBoolean(art.kennung())) {
                    liste.add(art);
                }
            }
            out.put(rs.getObject("tenant_id", UUID.class), List.copyOf(liste));
        });
        return out;
    }
}
