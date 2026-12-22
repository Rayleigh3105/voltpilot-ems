package com.voltpilot.api.repo;

import com.voltpilot.api.consumers.StufenVerlauf;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Der Speicher des Stufen-Verlaufs ({@code consumer_stage_event}, Migration V20261222100000): append-only,
 * RLS-gefenced auf den laufenden Mandanten wie {@link RuleEventRepository}. Geschrieben wird aus dem
 * Verbraucher-Zuhörer unter dem Mandanten des Topics, gelesen über die Kunden-Route unter dem Mandanten des Tokens.
 */
@Repository
public class ConsumerStageEventRepository {

    /** Eine gespeicherte Zeile. */
    public record Row(long id, String kind, Instant occurredAt, Instant gapFrom, List<Integer> phasen,
            String quelle, String reglerCode, String reasonCode, String state,
            java.math.BigDecimal energieTagKwh, java.math.BigDecimal energieVorherKwh) {
    }

    private static final String SPALTEN = "id, kind, occurred_at, gap_from, phasen, quelle, regler_code, "
            + "reason_code, state, energie_tag_kwh, energie_vorher_kwh";

    private final JdbcTemplate jdbc;

    public ConsumerStageEventRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Anhängen; der Mandant kommt aus der RLS-Sitzung, nie aus dem Aufruf (das WITH CHECK stempelt die Zeile). */
    public void append(UUID siteId, UUID deviceId, UUID entityId, List<StufenVerlauf.Zeile> zeilen) {
        for (StufenVerlauf.Zeile z : zeilen) {
            jdbc.update(
                    "INSERT INTO consumer_stage_event (tenant_id, site_id, device_id, entity_id, kind, "
                            + "occurred_at, gap_from, phasen, quelle, regler_code, reason_code, state, "
                            + "energie_tag_kwh, energie_vorher_kwh) VALUES ("
                            + "NULLIF(current_setting('app.tenant_id', true), '')::uuid, "
                            + "?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    siteId, deviceId, entityId, z.kind(), Timestamp.from(z.occurredAt()),
                    z.gapFrom() == null ? null : Timestamp.from(z.gapFrom()),
                    z.phasen() == null ? null : z.phasen().toArray(Integer[]::new), z.quelle(),
                    z.reglerCode(), z.reasonCode(), z.state(), z.energieTagKwh(), z.energieVorherKwh());
        }
    }

    /** Wie viele Zeilen dieser Verbraucher seit {@code seit} schon getragen hat (der Tages-Deckel zählt sie). */
    public int countSince(UUID entityId, Instant seit) {
        Integer n = jdbc.queryForObject(
                "SELECT count(*) FROM consumer_stage_event WHERE entity_id = ? AND occurred_at >= ?",
                Integer.class, entityId, Timestamp.from(seit));
        return n == null ? 0 : n;
    }

    /** Ob die jüngste Zeile des Verbrauchers seit {@code seit} schon der Deckel-Vermerk ist. */
    public boolean deckelVermerkSeit(UUID entityId, Instant seit) {
        Integer n = jdbc.queryForObject(
                "SELECT count(*) FROM consumer_stage_event WHERE entity_id = ? AND kind = 'gedeckelt' "
                        + "AND occurred_at >= ?", Integer.class, entityId, Timestamp.from(seit));
        return n != null && n > 0;
    }

    /** Aufräumen: alles älter als {@code cutoff}, gedeckelt je Aufruf (RLS setzt das Mandanten-Prädikat). */
    public int prune(Instant cutoff, int limit) {
        return jdbc.update(
                "DELETE FROM consumer_stage_event WHERE ctid IN ("
                        + "SELECT ctid FROM consumer_stage_event WHERE occurred_at < ? LIMIT ?)",
                Timestamp.from(cutoff), limit);
    }

    /**
     * Die Zeilen im Fenster {@code [von, bis]} (beide inklusive: die Tag-Zeile der Mitternacht schließt den Tag) und
     * eine Lücke, die im Fenster beginnt und erst danach endet - ihre Zeile trägt das Ende, also steht sie erst später.
     */
    public List<Row> imFenster(UUID entityId, Instant von, Instant bis) {
        return jdbc.query("SELECT " + SPALTEN + " FROM consumer_stage_event WHERE entity_id = ? "
                        + "AND kind <> 'gedeckelt' AND ((occurred_at >= ? AND occurred_at <= ?) "
                        + "OR (kind = 'luecke' AND gap_from < ? AND occurred_at > ?)) "
                        + "ORDER BY occurred_at, id",
                (rs, i) -> map(rs), entityId, Timestamp.from(von), Timestamp.from(bis), Timestamp.from(bis),
                Timestamp.from(bis));
    }

    /** Der Stand, der in das Fenster hineinreicht: die jüngste Wechsel-/Tag-Zeile VOR {@code von}. */
    public Optional<Row> standVor(UUID entityId, Instant von) {
        return jdbc.query("SELECT " + SPALTEN + " FROM consumer_stage_event WHERE entity_id = ? "
                        + "AND kind IN ('wechsel', 'tag') AND occurred_at < ? "
                        + "ORDER BY occurred_at DESC, id DESC LIMIT 1",
                (rs, i) -> map(rs), entityId, Timestamp.from(von)).stream().findFirst();
    }

    /** Die Deckel-Vermerke im Fenster (an diesem Tag wurde ab hier nicht weiter protokolliert). */
    public List<Row> deckelVermerke(UUID entityId, Instant von, Instant bis) {
        return jdbc.query("SELECT " + SPALTEN + " FROM consumer_stage_event WHERE entity_id = ? "
                        + "AND kind = 'gedeckelt' AND occurred_at >= ? AND occurred_at < ? "
                        + "ORDER BY occurred_at, id",
                (rs, i) -> map(rs), entityId, Timestamp.from(von), Timestamp.from(bis));
    }

    /** Die erste Zeile des Verbrauchers überhaupt: der Beginn der Aufzeichnung ("Verlauf beginnt am …"). */
    public Optional<Instant> aufzeichnungSeit(UUID entityId) {
        return jdbc.query("SELECT min(occurred_at) AS t FROM consumer_stage_event WHERE entity_id = ?",
                (rs, i) -> rs.getTimestamp("t") == null ? null : rs.getTimestamp("t").toInstant(), entityId)
                .stream().filter(java.util.Objects::nonNull).findFirst();
    }

    private static Row map(java.sql.ResultSet rs) throws java.sql.SQLException {
        java.sql.Array arr = rs.getArray("phasen");
        List<Integer> phasen = null;
        if (arr != null) {
            phasen = new ArrayList<>();
            for (Object o : (Object[]) arr.getArray()) {
                phasen.add(((Number) o).intValue());
            }
        }
        return new Row(rs.getLong("id"), rs.getString("kind"), rs.getTimestamp("occurred_at").toInstant(),
                rs.getTimestamp("gap_from") == null ? null : rs.getTimestamp("gap_from").toInstant(),
                phasen == null ? null : List.copyOf(phasen), rs.getString("quelle"), rs.getString("regler_code"),
                rs.getString("reason_code"), rs.getString("state"), rs.getBigDecimal("energie_tag_kwh"),
                rs.getBigDecimal("energie_vorher_kwh"));
    }
}
