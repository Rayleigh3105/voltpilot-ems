package com.voltpilot.api.geraetemeldung;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Liest die Stör- und Zustandswörter aus {@code device_measurement_sample}. Mandantenbezogen: der
 * {@code @Primary}-{@link JdbcTemplate} läuft unter der Zeilensicherheit des gesetzten Mandanten. Nur lesend.
 */
@Repository
public class GeraeteMeldungenRepository {

    /**
     * Ein gespeicherter Messwert eines Worts. Die Box schreibt die Zahl als {@code decoded_numeric}/{@code raw_numeric}
     * und mehrere Wörter als Hex-Text in {@code raw_text}; beide Formen sind verschieden zu lesen.
     */
    public record Probe(Instant zeit, String punkt, UUID entityId, String guete, BigDecimal zahl, String hex) {}

    private final JdbcTemplate jdbc;

    public GeraeteMeldungenRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Die Familie der Motorwörter. Sie hängt nicht an einer Zeile mit Familie, sondern an der Anlagensteuerung: deren
     * Box kommt über die Zuständigkeit ihrer Datenquelle, wie ErzeugerWerteLeser sie liest.
     */
    public static final String MOTOR_FAMILIE = "voltpilot.biogas_bild_v1";

    /**
     * Die eingebauten Anlagensteuerungen mit der Box, die ihre Datenquelle jetzt liest (Spalten: Mandant, Anlage,
     * Komponente, Box). Gemeinsam mit dem Abgleich, damit beide dieselben Komponenten meinen.
     */
    static final String ANLAGENSTEUERUNG_MIT_BOX = """
            SELECT DISTINCT m.tenant_id, m.site_id, m.id AS entity_id, a.device_id
              FROM measurement_point m
              JOIN geraet_komponente v ON v.entity_id = m.id AND v.gueltig_ab <= now()
               AND (v.gueltig_bis IS NULL OR v.gueltig_bis > now())
              JOIN geraet g ON g.id = v.geraet_id AND g.geraeteart = 'controller' AND g.ausgebaut_am IS NULL
              JOIN data_source q ON q.id = g.data_source_id AND q.archiviert_am IS NULL
              JOIN data_source_assignment a ON a.data_source_id = q.id AND a.zurueckgenommen_am IS NULL
               AND a.effective_from <= now() AND (a.effective_to IS NULL OR a.effective_to > now())
              JOIN device d ON d.id = a.device_id AND d.ausgebaut_am IS NULL
             WHERE m.entity_type = 'anlagensteuerung'
            """;

    /** Eine Komponente einer Anlage an einer eingebauten Box; {@code motor}: eine Anlagensteuerung mit Motorwörtern. */
    public record Komponente(UUID entityId, UUID deviceId, boolean motor) {}

    /**
     * Die Komponenten einer Anlage (RLS-sichtbar), deren Familie der Vertrag kennt, und ihre Anlagensteuerungen,
     * sobald der Vertrag Motorwörter führt.
     */
    public List<Komponente> komponenten(UUID siteId, Collection<String> familien) {
        List<Komponente> out = new java.util.ArrayList<>();
        List<String> ohneMotor = familien.stream().filter(f -> !MOTOR_FAMILIE.equals(f)).toList();
        if (!ohneMotor.isEmpty()) {
            List<Object> args = new java.util.ArrayList<>();
            args.add(siteId);
            args.addAll(ohneMotor);
            out.addAll(jdbc.query("""
                    SELECT b.id, b.device_id FROM measurement_point b
                      JOIN device d ON d.id = b.device_id AND d.ausgebaut_am IS NULL
                     WHERE b.site_id = ? AND b.family IN (%s)
                     ORDER BY b.id
                    """.formatted(platzhalter(ohneMotor.size())), (rs, n) -> new Komponente(
                    rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), false), args.toArray()));
        }
        if (familien.contains(MOTOR_FAMILIE)) {
            out.addAll(jdbc.query(ANLAGENSTEUERUNG_MIT_BOX + " AND m.site_id = ? ORDER BY m.id",
                    (rs, n) -> new Komponente(rs.getObject("entity_id", UUID.class),
                            rs.getObject("device_id", UUID.class), true), siteId));
        }
        return out;
    }

    /** Die Anlagen (RLS-sichtbar) mit mindestens einer eingebauten Komponente einer der Familien. */
    public List<UUID> anlagenMitKomponente(Collection<String> familien) {
        if (familien.isEmpty()) {
            return List.of();
        }
        return jdbc.queryForList("""
                SELECT DISTINCT b.site_id FROM measurement_point b
                  JOIN device d ON d.id = b.device_id AND d.ausgebaut_am IS NULL
                 WHERE b.family IN (%s)
                """.formatted(platzhalter(familien.size())), UUID.class, familien.toArray());
    }

    /**
     * Die jüngste Probe je Wort; mit {@code ab} nur eine, die nicht älter ist. Die Tabelle ist in Tage geteilt, ohne
     * Zeitgrenze liest die Abfrage jeden Teil der Aufbewahrung; der Takt der Überwachung setzt sie darum immer.
     */
    public List<Probe> neueste(UUID deviceId, UUID entityId, Collection<String> punkte, Instant ab) {
        if (punkte.isEmpty()) {
            return List.of();
        }
        Object[] args = argumente(deviceId, punkte, entityId);
        if (ab != null) {
            args = java.util.Arrays.copyOf(args, args.length + 1);
            args[args.length - 1] = Timestamp.from(ab);
        }
        return jdbc.query("""
                SELECT DISTINCT ON (point_key) time, point_key, entity_id, quality,
                       coalesce(decoded_numeric, raw_numeric) AS zahl,
                       CASE WHEN decoded_numeric IS NULL AND raw_numeric IS NULL THEN raw_text END AS hex
                  FROM device_measurement_sample
                 WHERE device_id = ? AND point_key IN (%s)
                   AND (entity_id IS NULL OR entity_id = ?)
                   AND role IS DISTINCT FROM 'spiegel'
                   %s
                 ORDER BY point_key, time DESC
                """.formatted(platzhalter(punkte.size()), ab == null ? "" : "AND time >= ?"), (rs, n) -> probe(rs),
                args);
    }

    /**
     * Die Proben je Wort, bei denen sich Wert oder Güte gegenüber der vorigen geändert hat (und die erste ab
     * {@code ab}): daraus ergeben sich die Zeiträume je Code, ohne jede Minute zu lesen.
     */
    public List<Probe> wechsel(UUID deviceId, UUID entityId, Collection<String> punkte, Instant ab) {
        if (punkte.isEmpty()) {
            return List.of();
        }
        Object[] args = argumente(deviceId, punkte, entityId);
        Object[] mit = java.util.Arrays.copyOf(args, args.length + 1);
        mit[args.length] = Timestamp.from(ab);
        return jdbc.query("""
                SELECT time, point_key, entity_id, quality, zahl, hex FROM (
                  SELECT time, point_key, entity_id, quality, zahl, hex, lfd,
                         lag(quality) OVER w AS vorige_guete,
                         lag(wert_text) OVER w AS voriger_wert
                    FROM (
                      SELECT time, point_key, entity_id, quality,
                             coalesce(decoded_numeric, raw_numeric) AS zahl,
                             CASE WHEN decoded_numeric IS NULL AND raw_numeric IS NULL THEN raw_text END AS hex,
                             coalesce(decoded_numeric::text, raw_numeric::text, 'hex:' || raw_text) AS wert_text,
                             row_number() OVER (PARTITION BY point_key ORDER BY time) AS lfd
                        FROM device_measurement_sample
                       WHERE device_id = ? AND point_key IN (%s)
                         AND (entity_id IS NULL OR entity_id = ?)
                         AND role IS DISTINCT FROM 'spiegel'
                         AND time >= ?
                    ) roh
                  WINDOW w AS (PARTITION BY point_key ORDER BY time)
                ) s
                 WHERE lfd = 1 OR quality IS DISTINCT FROM vorige_guete
                    OR coalesce(zahl::text, 'hex:' || hex) IS DISTINCT FROM voriger_wert
                 ORDER BY point_key, time
                """.formatted(platzhalter(punkte.size())), (rs, n) -> probe(rs), mit);
    }

    private static Probe probe(java.sql.ResultSet rs) throws java.sql.SQLException {
        Timestamp t = rs.getTimestamp("time");
        return new Probe(t.toInstant(), rs.getString("point_key"), rs.getObject("entity_id", UUID.class),
                rs.getString("quality"), rs.getBigDecimal("zahl"), rs.getString("hex"));
    }

    private static String platzhalter(int n) {
        return String.join(",", java.util.Collections.nCopies(n, "?"));
    }

    private static Object[] argumente(UUID deviceId, Collection<String> punkte, UUID entityId) {
        Object[] out = new Object[punkte.size() + 2];
        out[0] = deviceId;
        int i = 1;
        for (String p : punkte) {
            out[i++] = p;
        }
        out[i] = entityId;
        return out;
    }
}
