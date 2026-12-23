package com.voltpilot.api.modul;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.profile.AnwendungKatalog;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Was ein Kunde heute wirklich nutzt und was davon ein Modul trägt (VOE-156, Teil umstellung). Alles aus den Daten,
 * nichts aus Angaben: ein Speicher unter Steuerung, eigene Überwachungen, Ladepunkte, laufende Direktvermarktung
 * und Erzeugersteuerung, Lastspitzen, Messstellen, aktive Regeln und Flows, laufende und scharfe Steuerlogik. Was die Basis des
 * Kunden trägt (Heizstab und Wallbox im Zuhause, die vier Meldungen der Basis, ab Werk gesäte Überwachungen), zählt nicht:
 * das endet nie.
 *
 * <p>Die Regeln folgen dem Tor: {@code nach_ziel_regel} im Modul-Katalog, {@code SteuerlogikAuslieferung} und
 * {@code FlowActivationService} ordnen Logiken und Flows nach demselben Ziel ein. {@code ModulUmstellungTest} bindet
 * jede Zeile an einen Datenbestand mit allen Fällen.
 */
@Repository
public class ModulNutzung {

    public record Nutzung(String kennung, String modul) {
    }

    /** Die Kennungen sind der Vertrag mit dem Portal ({@code umstellungTexte.ts}); ein Test hält beide gleich. */
    public static final List<Nutzung> ARTEN = List.of(
            new Nutzung("speicher", "speicher-fahrplan"),
            new Nutzung("lastspitzen", "lastspitzen"),
            new Nutzung("ueberwachungen", "alarme"),
            new Nutzung("ladepunkte", "ladepark"),
            new Nutzung("erzeuger", "erzeuger-vermarktung"),
            new Nutzung("messstellen", "messstellen-berichte"),
            new Nutzung("regeln", "weitere-geraete-regeln"),
            new Nutzung("steuerlogik", "individuell"));

    /** Entitätstypen, deren Regeln ein anderes Ziel als "weitere Geräte" haben (siehe {@link ZielArt#ausEntitaetstyp}). */
    private static final String ANDERES_ZIEL_AUSGENOMMEN =
            "('wallbox', 'ev-charger', 'battery-hybrid', 'producer', 'anlagensteuerung', 'heating-rod')";

    /** Wie {@link ZielArt#ausEntitaetstyp}: die Entitätstypen, die das Tor als Erzeugersteuerung sperrt. */
    private static final String ERZEUGER_ZIEL = "('producer', 'anlagensteuerung')";

    /**
     * {@code ziel}: wohin aktive Regeln und Logiken des Kunden wirken - der Entitätstyp ihres Geräts, "heating-rod"
     * für den Heizstab-Regler, "regel" für eine übersetzte Regel (Ziel: weitere Geräte). Eine Steuerlogik von Hand
     * (jede andere Herkunft) gehört zu Individuell.
     */
    private static final String SQL = """
            WITH ziel AS (
              SELECT p.tenant_id, mp.entity_type
                FROM consumer_policy p JOIN measurement_point mp ON mp.id = p.entity_id
               WHERE p.lifecycle = 'active'
              UNION ALL
              SELECT s.tenant_id, mp.entity_type
                FROM steuerlogik s JOIN measurement_point mp ON mp.id = s.herkunft_geraet
               WHERE s.zustand IN ('mitlaufend', 'scharf') AND s.herkunft = 'steuerart'
              UNION ALL
              SELECT s.tenant_id, 'heating-rod'
                FROM steuerlogik s WHERE s.zustand IN ('mitlaufend', 'scharf') AND s.herkunft = 'heizstab'
              UNION ALL
              SELECT s.tenant_id, 'regel'
                FROM steuerlogik s WHERE s.zustand IN ('mitlaufend', 'scharf') AND s.herkunft = 'regel')
            SELECT t.id AS tenant_id, t.segment,
              (EXISTS (SELECT 1 FROM device_battery_control x
                        WHERE x.tenant_id = t.id AND x.control_enabled)
               OR EXISTS (SELECT 1 FROM ziel z WHERE z.tenant_id = t.id AND z.entity_type = 'battery-hybrid')) AS speicher,
              (t.segment <> 'B2C'
               AND EXISTS (SELECT 1 FROM site s WHERE s.tenant_id = t.id
                 AND ((s.leistungspreis_eur_kw IS NOT NULL
                       AND (EXISTS (SELECT 1 FROM device_battery_control x
                                     WHERE x.site_id = s.id AND x.control_enabled)
                            OR EXISTS (SELECT 1 FROM consumer_policy c
                                        WHERE c.site_id = s.id AND c.lifecycle = 'active')))
                      OR (s.peak_reserve_soc_pct IS NOT NULL
                          AND EXISTS (SELECT 1 FROM device_battery_control x
                                       WHERE x.site_id = s.id AND x.control_enabled))))) AS lastspitzen,
              EXISTS (SELECT 1 FROM ueberwachung x
                       WHERE x.tenant_id = t.id AND x.aktiv AND x.herkunft IN ('eigen', 'vorschlag')) AS ueberwachungen,
              (t.segment <> 'B2C' AND (
                 EXISTS (SELECT 1 FROM device_charge_point x WHERE x.tenant_id = t.id)
                 OR EXISTS (SELECT 1 FROM ziel z WHERE z.tenant_id = t.id
                             AND z.entity_type IN ('wallbox', 'ev-charger')))) AS ladepunkte,
              (EXISTS (SELECT 1 FROM direktvermarktung x
                        WHERE x.tenant_id = t.id AND x.zustand NOT IN ('entwurf', 'beendet'))
               OR EXISTS (SELECT 1 FROM erzeuger_vorgabe x
                           WHERE x.tenant_id = t.id AND x.urheber = 'direktvermarkter'
                             AND (x.ende IS NULL OR x.ende > now()))
               OR EXISTS (SELECT 1 FROM koppelbild_freigabe x
                           WHERE x.tenant_id = t.id AND x.freigegeben_at IS NOT NULL AND x.widerrufen_at IS NULL)
               OR EXISTS (SELECT 1 FROM device_override x
                           WHERE x.tenant_id = t.id AND x.kind = 'erzeugung_begrenzen'
                             AND (x.ends_at IS NULL OR x.ends_at > now()))
               OR EXISTS (SELECT 1 FROM ziel z WHERE z.tenant_id = t.id AND z.entity_type IN %2$s)) AS erzeuger,
              EXISTS (SELECT 1 FROM messstelle x
                       WHERE x.tenant_id = t.id AND x.archiviert_am IS NULL) AS messstellen,
              EXISTS (SELECT 1 FROM ziel z WHERE z.tenant_id = t.id
                       AND (z.entity_type NOT IN %1$s
                            OR (z.entity_type = 'heating-rod' AND t.segment <> 'B2C'))) AS regeln,
              EXISTS (SELECT 1 FROM steuerlogik s
                       WHERE s.tenant_id = t.id AND s.zustand IN ('mitlaufend', 'scharf')
                         AND COALESCE(s.herkunft, '') NOT IN ('regel', 'steuerart', 'heizstab')) AS steuerlogik
              FROM tenant t
             WHERE (to_jsonb(t) ->> 'beendet_am') IS NULL
            """.formatted(ANDERES_ZIEL_AUSGENOMMEN, ERZEUGER_ZIEL);

    /** Die Flows, die das Tor an die Box lässt: aktiv, auf der Box, mit Artefakt. */
    private static final String FLOWS_SQL = """
            SELECT tenant_id, site_id, flow_id, document::text AS dokument
              FROM flow_definition WHERE lifecycle = 'active' AND runtime = 'edge' AND artifact IS NOT NULL
            """;

    private final JdbcTemplate jdbc;
    private final ModulKatalog katalog;
    private final AnwendungKatalog anwendungen;
    private final ObjectMapper mapper = new ObjectMapper();

    public ModulNutzung(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbcTemplate, ModulKatalog katalog,
            AnwendungKatalog anwendungen) {
        this.jdbc = adminJdbcTemplate;
        this.katalog = katalog;
        this.anwendungen = anwendungen;
    }

    /** Je nicht beendetem Kunden die Nutzung in der Reihenfolge von {@link #ARTEN}; Kunden ohne Nutzung mit leerer Liste. */
    public Map<UUID, List<Nutzung>> alle() {
        Map<UUID, Set<String>> kennungen = new LinkedHashMap<>();
        Map<UUID, String> segmente = new HashMap<>();
        jdbc.query(SQL, rs -> {
            UUID id = rs.getObject("tenant_id", UUID.class);
            Set<String> an = new LinkedHashSet<>();
            for (Nutzung art : ARTEN) {
                if (rs.getBoolean(art.kennung())) {
                    an.add(art.kennung());
                }
            }
            kennungen.put(id, an);
            segmente.put(id, rs.getString("segment"));
        });
        flowNutzung(kennungen, segmente);
        Map<UUID, List<Nutzung>> out = new LinkedHashMap<>();
        kennungen.forEach((id, an) -> out.put(id, ARTEN.stream().filter(a -> an.contains(a.kennung())).toList()));
        return out;
    }

    /** Aktive Flows nach dem Ziel, dem das Tor sie zuordnet ({@code FlowActivationService#paketTraegt}). */
    private void flowNutzung(Map<UUID, Set<String>> kennungen, Map<UUID, String> segmente) {
        record Flow(UUID tenant, UUID site, UUID flow, String dokument) {
        }
        List<Flow> flows = jdbc.query(FLOWS_SQL, (rs, i) -> new Flow(rs.getObject("tenant_id", UUID.class),
                rs.getObject("site_id", UUID.class), rs.getObject("flow_id", UUID.class), rs.getString("dokument")));
        if (flows.isEmpty()) {
            return;
        }
        Map<UUID, Map<UUID, ZielArt>> erzeugt = new HashMap<>();
        jdbc.query("SELECT site_id, id, entity_type FROM measurement_point WHERE site_id IN"
                + " (SELECT site_id FROM flow_definition WHERE lifecycle = 'active')", rs -> {
            Map<UUID, ZielArt> je = erzeugt.computeIfAbsent(rs.getObject(1, UUID.class), k -> new HashMap<>());
            UUID punkt = rs.getObject(2, UUID.class);
            ZielArt art = ZielArt.ausEntitaetstyp(rs.getString(3));
            je.put(com.voltpilot.api.consumers.ConsumerPolicyCompiler.generatedFlowId(punkt), art);
            je.put(com.voltpilot.api.components.SelfBuildFlowCompiler.generatedFlowId(punkt), art);
        });
        for (Flow f : flows) {
            Set<String> an = kennungen.get(f.tenant());
            if (an == null) {
                continue;
            }
            boolean zuhause = "B2C".equals(segmente.get(f.tenant()));
            ZielArt art = erzeugt.getOrDefault(f.site(), Map.of()).get(f.flow());
            String kennung = art != null ? kennungNachZiel(art, zuhause) : kennungEinerAnwendung(f.dokument(), zuhause);
            if (kennung != null) {
                an.add(kennung);
            }
        }
    }

    /** Die Nutzung, die ein Ziel hinterlässt; null, wenn die Basis es trägt. */
    private static String kennungNachZiel(ZielArt art, boolean zuhause) {
        return switch (art) {
            case HEIZSTAB -> zuhause ? null : "regeln";
            case WALLBOX -> zuhause ? null : "ladepunkte";
            case SPEICHER -> "speicher";
            case ERZEUGER -> "erzeuger";
            default -> "regeln";
        };
    }

    private String kennungEinerAnwendung(String dokument, boolean zuhause) {
        String anwendung = anwendungDesFlows(dokument);
        if (anwendung == null) {
            return "regeln";
        }
        String zuordnung = katalog.anwendungen().get(anwendung);
        if (zuordnung == null || zuordnung.equals("basis") || zuordnung.equals("immer")) {
            return null;
        }
        if (zuordnung.equals("nach-ziel")) {
            return zuhause ? null : "regeln";
        }
        return kennungDesModuls(zuordnung).orElse("regeln");
    }

    private static Optional<String> kennungDesModuls(String modul) {
        return ARTEN.stream().filter(a -> a.modul().equals(modul)).map(Nutzung::kennung).findFirst();
    }

    private String anwendungDesFlows(String dokument) {
        if (dokument == null) {
            return null;
        }
        try {
            List<String> typen = new ArrayList<>();
            for (JsonNode knoten : mapper.readTree(dokument).path("nodes")) {
                typen.add(knoten.path("type").asText());
            }
            for (var a : anwendungen.alle()) {
                if (a.strategieKnoten() != null && typen.contains(a.strategieKnoten())) {
                    return a.id();
                }
            }
        } catch (IOException e) {
            return null;
        }
        return null;
    }
}
