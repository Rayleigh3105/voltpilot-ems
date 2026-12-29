package com.voltpilot.api.strings;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.sql.Date;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Repository;

/**
 * Was „Strings und Anomalien“ liest und schreibt, RLS-gebunden unter dem
 * {@link com.voltpilot.api.tenant.TenantContext}; jede Abfrage auf Messdaten geht über {@code site}
 * ({@code SiteScopeArchitekturTest}).
 */
@Repository
public class StringRepository {

    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcTemplate jdbc;

    public StringRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Ein Wechselrichter an einer eingebauten Box. */
    public record Komponente(UUID siteId, UUID entityId, UUID deviceId, String boxRef, String geraetId, String name,
            String familie) {}

    private static final String KOMPONENTEN = "SELECT m.site_id, m.id, m.device_id, d.external_ref, "
            + "coalesce(m.edge_source_id, 'inverter') AS geraet_id, "
            + "coalesce(nullif(m.label, ''), nullif(concat_ws(' ', m.brand, m.model), ''), 'Wechselrichter') AS name, "
            + "m.family FROM measurement_point m JOIN site s ON s.id = m.site_id "
            + "JOIN device d ON d.id = m.device_id AND d.ausgebaut_am IS NULL WHERE m.family = ANY (?) ";

    private static Komponente komponente(ResultSet rs, int i) throws SQLException {
        return new Komponente(rs.getObject("site_id", UUID.class), rs.getObject("id", UUID.class),
                rs.getObject("device_id", UUID.class), rs.getString("external_ref"), rs.getString("geraet_id"),
                rs.getString("name"), rs.getString("family"));
    }

    private List<Komponente> komponenten(String zusatz, Object... werte) {
        return jdbc.query(con -> {
            var ps = con.prepareStatement(KOMPONENTEN + zusatz + " ORDER BY m.site_id, name, m.id");
            ps.setArray(1, con.createArrayOf("text",
                    StringVertrag.vertrag().komponentenFamilien().toArray()));
            for (int i = 0; i < werte.length; i++) {
                ps.setObject(i + 2, werte[i]);
            }
            return ps;
        }, StringRepository::komponente);
    }

    public List<Komponente> alle() {
        return komponenten("");
    }

    public List<Komponente> derAnlage(UUID siteId) {
        return komponenten("AND m.site_id = ?", siteId);
    }

    public Komponente eine(UUID entityId) {
        List<Komponente> l = komponenten("AND m.id = ?", entityId);
        return l.isEmpty() ? null : l.get(0);
    }

    /** Anlagen mit mindestens einem Wechselrichter, der Eingänge nennt. */
    public List<UUID> anlagenMitEingaengen() {
        StringVertrag v = StringVertrag.vertrag();
        return alle().stream().filter(k -> v.familie(k.familie()) != null).map(Komponente::siteId).distinct().toList();
    }

    /** Ein Fenster: Beginn und je Messpunkt das Mittel der guten Werte darin. */
    public record Fenster(Instant beginn, Map<String, Double> werte) {}

    /**
     * Die Werte der Punkte einer Komponente in Fenstern von {@code minuten}. Ein Punkt ohne guten Wert im Fenster fehlt;
     * er wird nie zu 0.
     */
    public List<Fenster> fenster(Komponente k, List<String> punkte, Instant von, Instant bis, int minuten) {
        TreeMap<Instant, Map<String, Double>> out = new TreeMap<>();
        if (punkte.isEmpty()) {
            return List.of();
        }
        long s = minuten * 60L;
        jdbc.query(
                "SELECT floor(extract(epoch FROM x.time) / " + s + ")::bigint * " + s + " AS beginn, x.point_key, "
                        + "avg(x.decoded_numeric) AS wert FROM device_measurement_sample x "
                        + "JOIN site st ON st.id = x.site_id "
                        + "WHERE x.site_id = ? AND x.device_id = ? AND (x.entity_id = ? OR x.entity_id IS NULL) "
                        + "AND x.role IS DISTINCT FROM 'spiegel' AND x.quality = 'good' "
                        + "AND x.decoded_numeric IS NOT NULL AND x.point_key = ANY (?) AND x.time >= ? AND x.time < ? "
                        + "GROUP BY 1, 2",
                ps -> {
                    ps.setObject(1, k.siteId());
                    ps.setObject(2, k.deviceId());
                    ps.setObject(3, k.entityId());
                    ps.setArray(4, ps.getConnection().createArrayOf("text", punkte.toArray()));
                    ps.setTimestamp(5, Timestamp.from(von));
                    ps.setTimestamp(6, Timestamp.from(bis));
                },
                (RowCallbackHandler) rs -> out
                        .computeIfAbsent(Instant.ofEpochSecond(rs.getLong("beginn")), t -> new java.util.HashMap<>())
                        .put(rs.getString("point_key"), rs.getDouble("wert")));
        return out.entrySet().stream().map(e -> new Fenster(e.getKey(), e.getValue())).toList();
    }

    /** Ob die Box den Zählpunkt ablehnt, weil das Gerät ihn nicht hat (SunSpec ohne Modell 160). */
    public boolean abgelehnt(Komponente k, String punkt) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM device_measurement_selection WHERE device_id = ? AND entity_id = ? "
                        + "AND point_key = ? AND apply_reason = 'driver_unavailable')",
                Boolean.class, k.deviceId(), k.entityId(), punkt));
    }

    public record Lage(Double breite, Double laenge) {}

    public Lage lage(UUID siteId) {
        List<Lage> l = jdbc.query("SELECT latitude, longitude FROM site WHERE id = ?",
                (rs, i) -> new Lage(dbl(rs.getBigDecimal(1)), dbl(rs.getBigDecimal(2))), siteId);
        return l.isEmpty() ? new Lage(null, null) : l.get(0);
    }

    /** Die an der Komponente angegebene Nennleistung in kW, sonst {@code null}. */
    public Double nennKw(Komponente k) {
        List<BigDecimal> l = jdbc.queryForList("SELECT capacity_kwp FROM measurement_point WHERE id = ?",
                BigDecimal.class, k.entityId());
        Double v = l.isEmpty() ? null : dbl(l.get(0));
        return v != null && v > 0 ? v : null;
    }

    // ------------------------------------------------------------------------------------------------ Tage

    public List<StringRegel.Tag> tage(UUID entityId, LocalDate ab) {
        return jdbc.query("SELECT tag, energie::text AS energie, strom::text AS strom, spannung::text AS spannung, "
                + "max_kw, fenster FROM string_tag WHERE entity_id = ? AND tag >= ? ORDER BY tag",
                (rs, i) -> new StringRegel.Tag(rs.getDate("tag").toLocalDate(), karte(rs.getString("energie")),
                        karte(rs.getString("strom")), karte(rs.getString("spannung")), rs.getInt("fenster"),
                        rs.getBigDecimal("max_kw") == null ? 0 : rs.getBigDecimal("max_kw").doubleValue()),
                entityId, Date.valueOf(ab));
    }

    /** Eine Zeile ohne Strom wird ergänzt; hat die Neurechnung keine Fenster mehr, bleibt ihre Energie stehen. */
    public void tagSpeichern(UUID tenantId, Komponente k, StringRegel.Tag t) {
        jdbc.update("INSERT INTO string_tag (tenant_id, site_id, entity_id, tag, energie, strom, spannung, max_kw, "
                + "fenster) VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?, ?) "
                + "ON CONFLICT (entity_id, tag) DO UPDATE SET strom = excluded.strom, spannung = excluded.spannung, "
                + "energie = CASE WHEN excluded.fenster > 0 THEN excluded.energie ELSE string_tag.energie END, "
                + "fenster = CASE WHEN excluded.fenster > 0 THEN excluded.fenster ELSE string_tag.fenster END, "
                + "max_kw = greatest(string_tag.max_kw, excluded.max_kw) WHERE string_tag.strom IS NULL",
                tenantId, k.siteId(), k.entityId(), Date.valueOf(t.datum()), json(t.energie()), json(t.strom()),
                json(t.spannung()), t.maxKw(), t.fenster());
    }

    // ---------------------------------------------------------------------------------------------- Befunde

    public record Befund(UUID id, UUID siteId, UUID entityId, int eingang, String art, Instant seit,
            Instant behobenAm, Instant bewertetAm, double defizitProzent, Map<Integer, Double> anteile,
            Map<Integer, Double> stromAnteile, Map<Integer, Double> spannungAnteile) {}

    private static final String BEFUND = "SELECT id, site_id, entity_id, eingang, art, seit, behoben_am, "
            + "bewertet_am, defizit_pct, anteile::text AS anteile, "
            + "strom_anteile::text AS strom_anteile, spannung_anteile::text AS spannung_anteile FROM string_befund ";

    private static Befund befund(ResultSet rs, int i) throws SQLException {
        Timestamp behoben = rs.getTimestamp("behoben_am");
        return new Befund(rs.getObject("id", UUID.class), rs.getObject("site_id", UUID.class),
                rs.getObject("entity_id", UUID.class), rs.getInt("eingang"), rs.getString("art"),
                rs.getTimestamp("seit").toInstant(), behoben == null ? null : behoben.toInstant(),
                rs.getTimestamp("bewertet_am").toInstant(), rs.getBigDecimal("defizit_pct").doubleValue(),
                karte(rs.getString("anteile")), karte(rs.getString("strom_anteile")),
                karte(rs.getString("spannung_anteile")));
    }

    /** Alle Befunde einer Komponente seit {@code ab}, auch behobene (ihre Tage lernen nicht mit). */
    public List<Befund> befunde(UUID entityId, Instant ab) {
        return jdbc.query(BEFUND + "WHERE entity_id = ? AND (behoben_am IS NULL OR behoben_am >= ?) "
                + "ORDER BY eingang, seit", StringRepository::befund, entityId, Timestamp.from(ab));
    }

    public List<Befund> offene(UUID siteId) {
        return jdbc.query(BEFUND + "WHERE site_id = ? AND zustand = 'offen' ORDER BY seit, eingang",
                StringRepository::befund, siteId);
    }

    public void oeffnen(UUID tenantId, Komponente k, int eingang, String art, Instant seit, Instant jetzt,
            double defizitProzent, Map<Integer, Double> anteile, Map<Integer, Double> strom,
            Map<Integer, Double> spannung) {
        jdbc.update("INSERT INTO string_befund (tenant_id, site_id, entity_id, eingang, art, seit, bewertet_am, "
                + "defizit_pct, anteile, strom_anteile, spannung_anteile) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb) "
                + "ON CONFLICT (entity_id, eingang) WHERE zustand = 'offen' DO NOTHING",
                tenantId, k.siteId(), k.entityId(), eingang, art, Timestamp.from(seit), Timestamp.from(jetzt),
                defizitProzent, json(anteile), json(strom), json(spannung));
    }

    public void bestaetigen(UUID id, Instant jetzt, double defizitProzent) {
        jdbc.update("UPDATE string_befund SET bewertet_am = ?, defizit_pct = ? WHERE id = ?",
                Timestamp.from(jetzt), defizitProzent, id);
    }

    public void schliessen(UUID id, Instant jetzt) {
        jdbc.update("UPDATE string_befund SET zustand = 'behoben', behoben_am = ? WHERE id = ? AND zustand = 'offen'",
                Timestamp.from(jetzt), id);
    }

    private static Double dbl(BigDecimal v) {
        return v == null ? null : v.doubleValue();
    }

    private static String json(Map<Integer, Double> m) {
        try {
            return JSON.writeValueAsString(m);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Map<Integer, Double> karte(String s) {
        if (s == null) {
            return null;
        }
        try {
            return JSON.readValue(s, new TypeReference<TreeMap<Integer, Double>>() {});
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
