package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.repo.DeviceChargerStatusRepository;
import com.voltpilot.api.repo.DeviceRepository;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Die Dinge einer Anlage, die es mehrfach geben kann. Ein Ding hat den Schlüssel {@code <art>:<kennung>}; er steht im
 * Bezug einer Regel ({@code bezug.ding}) und im Bezug-Kennzeichen ihrer Instanzen und Meldungen
 * ({@code anlage:<id>;ding=<ding>}) und bleibt deshalb stabil.
 */
@Component
public class Dinge {

    /**
     * @param ding   Schlüssel, unter dem Regel und Instanz geführt werden
     * @param aliase weitere Schlüssel desselben Dings (eine übernommene Wallbox-Kennung; der Speicher, der sich seine
     *               Datenquelle mit dem Wechselrichter teilt)
     */
    public record Teil(String ding, String name, Set<String> aliase) {
        Teil(String ding, String name) {
            this(ding, name, Set.of());
        }

        boolean ist(String schluessel) {
            return ding.equals(schluessel) || aliase.contains(schluessel);
        }
    }

    private final JdbcTemplate jdbc;
    private final DeviceRepository geraete;
    private final DeviceChargerStatusRepository chargers;

    public Dinge(JdbcTemplate jdbc, DeviceRepository geraete, DeviceChargerStatusRepository chargers) {
        this.jdbc = jdbc;
        this.geraete = geraete;
        this.chargers = chargers;
    }

    static String schluessel(String art, Object kennung) {
        return art + ":" + kennung;
    }

    static String art(String ding) {
        int i = ding.indexOf(':');
        return i < 0 ? ding : ding.substring(0, i);
    }

    static String kennung(String ding) {
        return ding.substring(ding.indexOf(':') + 1);
    }

    /** Die Teile, in die eine Wertart an dieser Anlage zerfällt; leer: sie wird für die Anlage als Ganzes gelesen. */
    List<Teil> teile(WerteKatalog.Eintrag eintrag, UUID anlageId) {
        return switch (eintrag.leser().art() + "/" + eintrag.leser().feld()) {
            case "zustand/box_erreichbar", "ereignis/null" -> boxen(anlageId);
            case "zustand/datenquelle_status" -> quellen(anlageId);
            case "ladepunkt/wallbox_meldet_sich_nicht", "ladepunkt/ziel_wird_knapp", "ladepunkt/auto_angesteckt",
                    "ladepunkt/ladung_fertig" -> wallboxen(anlageId);
            case "pv_befund/liefert_nichts", "pv_befund/unter_erwartung", "geraet_meldet/stoerung",
                    "string_befund/string_auffaellig", "string_befund/string_hinweis" -> wechselrichter(anlageId);
            case "geraet_meldet/motor_stoerung", "biogas_befund/motor_steht", "biogas_befund/motor_steht_ohne_grund" ->
                    motoren(anlageId);
            case "anlagenfluss/speicher_ladestand" -> {
                List<Teil> s = speicher(anlageId);
                // Ein einzelner Speicher ist der Speicher der Anlage: sein Wert bleibt der, den das Portal zeigt.
                yield s.size() > 1 ? s : List.of();
            }
            default -> List.of();
        };
    }

    List<Teil> boxen(UUID anlageId) {
        return geraete.findClaimedForSite(anlageId).stream()
                .map(d -> new Teil(schluessel(Fertigmeldungen.BOX, d.id()),
                        d.name() != null && !d.name().isBlank() ? d.name() : d.externalRef()))
                .toList();
    }

    List<Teil> wallboxen(UUID anlageId) {
        return chargers.forSite(anlageId).chargers().stream()
                .map(p -> new Teil(schluessel(Fertigmeldungen.WALLBOX, p.chargePointId()),
                        p.label() != null && !p.label().isBlank() ? p.label() : "Wallbox " + p.chargePointId(),
                        p.formerIds().stream().map(id -> schluessel(Fertigmeldungen.WALLBOX, id))
                                .collect(java.util.stream.Collectors.toSet())))
                .toList();
    }

    /**
     * Die Wechselrichter und jede Komponente, über die eine PV-Einheit gelesen wird (etwa eine Anlagensteuerung):
     * deren PV-Befunde hätten sonst kein Gerät.
     */
    List<Teil> wechselrichter(UUID anlageId) {
        return komponenten(anlageId, Fertigmeldungen.WECHSELRICHTER, "m.role IN ('pv-generation', 'battery-hybrid') "
                + "OR m.id IN (SELECT coalesce(eg.measurement_point_id, k.entity_id) FROM einheit_geraet eg "
                + "JOIN register_einheit re ON re.id = eg.einheit_id AND re.art = 'pv' AND re.site_id = s.id "
                + "LEFT JOIN geraet_komponente k ON k.teil_id = eg.geraet_teil_id AND k.gueltig_bis IS NULL)");
    }

    List<Teil> speicher(UUID anlageId) {
        return komponenten(anlageId, Fertigmeldungen.SPEICHER, "m.role = 'battery-hybrid'");
    }

    private List<Teil> komponenten(UUID anlageId, String art, String welche) {
        return jdbc.query("SELECT m.id, coalesce(nullif(m.label, ''), nullif(concat_ws(' ', m.brand, m.model), ''), "
                + "'Anlagensteuerung') AS name FROM measurement_point m JOIN site s ON s.id = m.site_id "
                + "WHERE m.site_id = ? AND (" + welche + ") ORDER BY m.created_at, m.id",
                (rs, n) -> new Teil(schluessel(art, rs.getString("id")), rs.getString("name")), anlageId);
    }

    List<Teil> motoren(UUID anlageId) {
        return jdbc.query("SELECT t.te_nr, max(t.bezeichnung) AS name FROM geraet g "
                + "JOIN geraet_teil t ON t.geraet_id = g.id JOIN site s ON s.id = g.site_id "
                + "WHERE g.site_id = ? AND g.geraeteart = 'controller' AND g.ausgebaut_am IS NULL "
                + "AND t.teilart = 'erzeugungseinheit' AND t.einheit_art = 'bhkw_motor' AND t.ausgebaut_am IS NULL "
                + "AND t.te_nr IS NOT NULL GROUP BY t.te_nr ORDER BY t.te_nr",
                (rs, n) -> new Teil(schluessel(Fertigmeldungen.MOTOR, rs.getInt("te_nr")),
                        rs.getString("name") != null ? rs.getString("name") : "Motor " + rs.getInt("te_nr")),
                anlageId);
    }

    /** Zähler, Kennzahlen und Energieziele hängen an keiner Anlage; sie sind selbst das Ding. */
    List<Teil> ohneAnlage() {
        List<Teil> out = new ArrayList<>(benannt(Fertigmeldungen.MESSSTELLE,
                "SELECT id, coalesce(name, kennzeichen) AS name FROM messstelle ORDER BY kennzeichen"));
        out.addAll(benannt(Fertigmeldungen.KENNZAHL, "SELECT id, name FROM kennzahl ORDER BY kennzeichen"));
        out.addAll(benannt(Fertigmeldungen.ENERGIEZIEL,
                "SELECT id, coalesce(nullif(wortlaut, ''), kennzeichen) AS name FROM energieziel ORDER BY kennzeichen"));
        return out;
    }

    private List<Teil> benannt(String art, String sql) {
        return jdbc.query(sql, (rs, n) -> new Teil(schluessel(art, rs.getString("id")), rs.getString("name")));
    }

    boolean hatDirektvermarktung(UUID anlageId) {
        return !jdbc.queryForList("SELECT 1 FROM direktvermarktung WHERE site_id = ? LIMIT 1", Integer.class, anlageId)
                .isEmpty();
    }

    /**
     * Je Datenquelle, die ihren Zustand meldet, ein Teil: unter dem Wechselrichter, sonst dem Speicher, der über sie
     * gelesen wird. Teilen beide die Quelle, ist es eine Meldung, nicht zwei.
     */
    List<Teil> quellen(UUID anlageId) {
        record Zeile(UUID quelle, String name, String komponente, String rolle, String komponentenName) {}
        List<Zeile> zeilen = jdbc.query("""
                SELECT DISTINCT q.id AS quelle, coalesce(nullif(q.name, ''), q.kennzeichen) AS name,
                       m.id::text AS komponente, m.role, nullif(m.label, '') AS komponenten_name
                  FROM device_data_source_status st
                  JOIN data_source q ON q.id = st.data_source_id
                  LEFT JOIN geraet g ON g.data_source_id = q.id AND g.ausgebaut_am IS NULL
                  LEFT JOIN geraet_komponente v ON v.geraet_id = g.id AND v.gueltig_ab <= now()
                       AND (v.gueltig_bis IS NULL OR v.gueltig_bis > now())
                  LEFT JOIN measurement_point m ON m.id = v.entity_id AND m.role IN ('pv-generation', 'battery-hybrid')
                 WHERE st.site_id = ?
                 ORDER BY 1, 3
                """, (rs, n) -> new Zeile(rs.getObject("quelle", UUID.class), rs.getString("name"),
                        rs.getString("komponente"), rs.getString("role"), rs.getString("komponenten_name")), anlageId);
        Map<UUID, List<Zeile>> jeQuelle = new LinkedHashMap<>();
        zeilen.forEach(z -> jeQuelle.computeIfAbsent(z.quelle(), k -> new ArrayList<>()).add(z));
        List<Teil> out = new ArrayList<>();
        jeQuelle.forEach((quelle, z) -> {
            java.util.Set<String> aliase = new java.util.LinkedHashSet<>();
            aliase.add(schluessel(Fertigmeldungen.QUELLE, quelle));
            String ding = null;
            String name = z.get(0).name();
            for (Zeile x : z) {
                if (x.komponente() == null) {
                    continue;
                }
                String wr = schluessel(Fertigmeldungen.WECHSELRICHTER, x.komponente());
                aliase.add(wr);
                if ("battery-hybrid".equals(x.rolle())) {
                    aliase.add(schluessel(Fertigmeldungen.SPEICHER, x.komponente()));
                }
                if (ding == null) {
                    ding = wr;
                    name = x.komponentenName() != null ? x.komponentenName() : name;
                }
            }
            if (ding == null) {
                ding = schluessel(Fertigmeldungen.QUELLE, quelle);
            }
            aliase.remove(ding);
            out.add(new Teil(ding, name, aliase));
        });
        return out;
    }
}
