package com.voltpilot.api.lage;

import com.voltpilot.api.kundenbereich.BeendeteKundenbereiche;
import com.voltpilot.api.lage.AnlageFakten.Kanaele;
import com.voltpilot.api.lage.AnlageFakten.Quelle;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Die Datenbankseite der Lage. Liest die ganze Flotte über die Admin-Rolle ({@code adminJdbcTemplate}), weil die Frage
 * „liegt es an uns?“ nur über alle Kundenbereiche zu beantworten ist. Nach außen geht davon nichts: eine Anlage
 * bekommt ihre Lage erst über eine Antwort, die ihre Anlagen selbst unter RLS gelesen hat
 * ({@code OverviewController}).
 */
@Repository
public class LageRepository {

    private final JdbcTemplate admin;

    /** Ein beendeter Kundenbereich bekommt keine Lage und keine neue Zeile (AP-20, E10 = A); ohne Spring gilt KEINE. */
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    public LageRepository(@Qualifier("adminJdbcTemplate") JdbcTemplate admin) {
        this.admin = admin;
    }

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    /** Alle Anlagen mit Box und je gespeichertem Wert; die jüngste Zeile je Anlage über ihren Index. */
    List<AnlageFakten> flotte() {
        Map<UUID, List<Quelle>> quellen = quellen();
        return admin.query(
                "SELECT s.id, s.tenant_id, d.boxen, d.herzschlag, t.time, t.received_at, "
                        + "t.pv_power_kw IS NOT NULL AS pv, t.load_kw IS NOT NULL AS haus, "
                        + "t.power_kw IS NOT NULL AS netz, t.soc_pct IS NOT NULL AS ladestand, "
                        + "EXISTS (SELECT 1 FROM asset a WHERE a.site_id = s.id AND a.type = 'battery') AS speicher "
                        + "FROM site s "
                        + "JOIN LATERAL (SELECT count(*) AS boxen, max(x.device_status_seen_at) AS herzschlag "
                        + "  FROM device x WHERE x.site_id = s.id AND x.ausgebaut_am IS NULL) d ON d.boxen > 0 "
                        + "JOIN LATERAL (SELECT x.time, x.received_at, x.pv_power_kw, x.load_kw, x.power_kw, x.soc_pct "
                        + "  FROM telemetry x WHERE x.site_id = s.id AND NOT EXISTS (SELECT 1 FROM device e "
                        + "    WHERE e.id = x.device_id AND e.ausgebaut_am IS NOT NULL) "
                        + "  ORDER BY x.time DESC LIMIT 1) t ON true "
                        + "WHERE NOT (s.tenant_id = ANY (?::uuid[]))",
                (rs, n) -> {
                    UUID site = rs.getObject("id", UUID.class);
                    Instant messzeit = zeit(rs, "time");
                    Instant ankunft = zeit(rs, "received_at");
                    return new AnlageFakten(site, rs.getObject("tenant_id", UUID.class), rs.getInt("boxen"),
                            zeit(rs, "herzschlag"), messzeit, ankunft == null ? messzeit : ankunft,
                            new Kanaele(rs.getBoolean("pv"), rs.getBoolean("haus"), rs.getBoolean("netz"),
                                    rs.getBoolean("ladestand")),
                            rs.getBoolean("speicher"), quellen.getOrDefault(site, List.of()));
                }, (Object) beendete.sqlFeld());
    }

    /** Die Messpunkte, wie die Boxen im Betrieb sie zuletzt gemeldet haben. */
    private Map<UUID, List<Quelle>> quellen() {
        Map<UUID, List<Quelle>> je = new HashMap<>();
        admin.query(
                "SELECT s.site_id, s.device_id, s.source_id, s.kind, s.role, s.health, s.read_at, s.reported_at, "
                        + "s.pv_kw, s.power_kw, s.load_kw, s.soc_pct FROM device_source_status s "
                        + "JOIN device d ON d.id = s.device_id AND d.ausgebaut_am IS NULL AND d.site_id = s.site_id "
                        + "ORDER BY s.device_id, (s.kind <> 'primary'), s.source_id",
                rs -> {
                    je.computeIfAbsent(rs.getObject("site_id", UUID.class), k -> new ArrayList<>())
                            .add(new Quelle(rs.getObject("device_id", UUID.class), rs.getString("source_id"),
                                    rs.getString("kind"), rs.getString("role"), rs.getString("health"),
                                    zeit(rs, "read_at"), zeit(rs, "reported_at"), zahl(rs, "pv_kw"),
                                    zahl(rs, "power_kw"), zahl(rs, "load_kw"), zahl(rs, "soc_pct")));
                });
        return je;
    }

    List<Schreibweg.Zeile> schreibweg() {
        return admin.query(
                "SELECT thema, partition, verarbeitet_bis, verarbeitet_am, rueckstand, gemeldet_am "
                        + "FROM schreibweg_fortschritt",
                (rs, n) -> new Schreibweg.Zeile(rs.getString("thema"), rs.getInt("partition"),
                        zeit(rs, "verarbeitet_bis"), zeit(rs, "verarbeitet_am"),
                        rs.getObject("rueckstand", Long.class), zeit(rs, "gemeldet_am")));
    }

    /** Nimmt die Datenbank Schreibzugriffe an? Wirft, wenn nicht. */
    void schreibprobe() {
        admin.update("INSERT INTO schreibweg_probe (id, geschrieben_am) VALUES (1, now()) "
                + "ON CONFLICT (id) DO UPDATE SET geschrieben_am = now()");
    }

    /** Ende der jüngsten gebildeten Viertelstunde je Anlage. */
    Map<UUID, Instant> verdichtetBis(Collection<UUID> anlagen) {
        Map<UUID, Instant> je = new HashMap<>();
        if (anlagen.isEmpty()) {
            return je;
        }
        admin.query(con -> {
            var ps = con.prepareStatement("SELECT s.id, (SELECT max(r.bucket) FROM telemetry_rollup_15m r "
                    + "WHERE r.site_id = s.id) AS bucket FROM site s WHERE s.id = ANY (?)");
            ps.setArray(1, con.createArrayOf("uuid", anlagen.toArray()));
            return ps;
        }, rs -> {
            Instant bucket = zeit(rs, "bucket");
            if (bucket != null) {
                je.put(rs.getObject("id", UUID.class), bucket.plus(LageAbleitung.VIERTELSTUNDE));
            }
        });
        return je;
    }

    /** Wann die Verdichtung das nächste Mal läuft; {@code null} = nicht geplant oder läuft gerade. */
    Instant naechsteVerdichtung() {
        return admin.query(
                "SELECT s.next_start FROM timescaledb_information.jobs j "
                        + "JOIN timescaledb_information.job_stats s ON s.job_id = j.job_id "
                        + "WHERE j.proc_name = 'telemetry_rollups_job' AND j.scheduled",
                (rs, n) -> zeit(rs, "next_start")).stream().filter(java.util.Objects::nonNull).findFirst()
                .filter(z -> z.isAfter(Instant.EPOCH)).orElse(null);
    }

    List<Stoerung> stoerungen(Duration zurueck) {
        return admin.query(
                "SELECT beginn, ende, grund FROM voltpilot_stoerung WHERE ende IS NULL OR ende > ? ORDER BY beginn",
                (rs, n) -> new Stoerung(zeit(rs, "beginn"), zeit(rs, "ende"), rs.getString("grund")),
                Timestamp.from(Instant.now().minus(zurueck)));
    }

    void speichere(Stoerung s) {
        admin.update("INSERT INTO voltpilot_stoerung (beginn, ende, grund) VALUES (?, ?, ?) "
                        + "ON CONFLICT (beginn) DO UPDATE SET ende = EXCLUDED.ende, grund = EXCLUDED.grund",
                Timestamp.from(s.beginn()), s.ende() == null ? null : Timestamp.from(s.ende()), s.grund());
    }

    List<LageMerker> merker() {
        return admin.query(
                "SELECT site_id, tenant_id, werte_von, ursache, holt_auf_seit FROM anlage_lage_merker",
                (rs, n) -> new LageMerker(rs.getObject("site_id", UUID.class), rs.getObject("tenant_id", UUID.class),
                        zeit(rs, "werte_von"), rs.getString("ursache"), zeit(rs, "holt_auf_seit"), null));
    }

    /** Schreibt nichts, wenn es die Anlage nicht mehr gibt. */
    void speichere(LageMerker m) {
        admin.update("INSERT INTO anlage_lage_merker (site_id, tenant_id, werte_von, ursache, holt_auf_seit) "
                        + "SELECT s.id, s.tenant_id, ?, ?, ? FROM site s WHERE s.id = ? "
                        + "ON CONFLICT (site_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, "
                        + "werte_von = EXCLUDED.werte_von, ursache = EXCLUDED.ursache, "
                        + "holt_auf_seit = EXCLUDED.holt_auf_seit, geaendert_am = now()",
                Timestamp.from(m.werteVon()), m.ursache(),
                m.holtAufSeit() == null ? null : Timestamp.from(m.holtAufSeit()), m.siteId());
    }

    void loesche(UUID siteId) {
        admin.update("DELETE FROM anlage_lage_merker WHERE site_id = ?", siteId);
    }

    private static Instant zeit(ResultSet rs, String spalte) throws SQLException {
        Timestamp t = rs.getTimestamp(spalte);
        return t == null ? null : t.toInstant();
    }

    private static Double zahl(ResultSet rs, String spalte) throws SQLException {
        double d = rs.getDouble(spalte);
        return rs.wasNull() ? null : d;
    }
}
