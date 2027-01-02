package com.voltpilot.api.biogasbefund;

import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.DoublePredicate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Was der Biogas-Befund-Dienst an Befunden liest und schreibt. RLS-gebunden wie jede Kundenabfrage (der Lauf setzt den
 * {@link com.voltpilot.api.tenant.TenantContext}). Die Messwerte der Anlagensteuerung liest der Dienst über
 * {@link com.voltpilot.api.erzeuger.AnlagensteuerungRepository}, dieselbe Quelle wie die Werte-Fläche der Anlagensteuerung.
 */
@Repository
public class BiogasBefundRepository {

    private final JdbcTemplate jdbc;

    public BiogasBefundRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Ein Befund, wie Meldung und Kachel ihn lesen; {@code einheitNr == null} bei Befunden der Anlage. */
    public record Befund(UUID id, UUID siteId, String art, Integer einheitNr, String einheitName, Instant seit,
            Instant bewertetAm, Double sollKw, Double fuellstandPct, Integer vollInMin, boolean motorSteht,
            Double verlustKwh, Zahlen zahlen) {
        public Befund(UUID id, UUID siteId, String art, Integer einheitNr, String einheitName, Instant seit,
                Instant bewertetAm, Double sollKw, Double fuellstandPct, Integer vollInMin, boolean motorSteht,
                Double verlustKwh) {
            this(id, siteId, art, einheitNr, einheitName, seit, bewertetAm, sollKw, fuellstandPct, vollInMin,
                    motorSteht, verlustKwh, Zahlen.LEER);
        }
    }

    /**
     * Die Zahlen der Befunde zu Druck, Fackel und Gasqualität; jedes Feld {@code null}, wo die Art es nicht trägt oder
     * der Wert unbekannt ist (nie 0). {@code gruende}: kommagetrennt aus h2s, methan, sauerstoff.
     */
    public record Zahlen(Double druckMbar, Double fackelStunden, Double methanPct, Double sauerstoffPct, Double h2sPpm,
            Integer h2sGrenzePpm, String gruende, Integer behaelterNr, Double temperaturC, Double ueblichVonC,
            Double ueblichBisC, Integer dauerMin, Integer ueblichMaxMin) {
        public static final Zahlen LEER = new Zahlen(null, null, null, null, null, null, null);

        public Zahlen(Double druckMbar, Double fackelStunden, Double methanPct, Double sauerstoffPct, Double h2sPpm,
                Integer h2sGrenzePpm, String gruende) {
            this(druckMbar, fackelStunden, methanPct, sauerstoffPct, h2sPpm, h2sGrenzePpm, gruende, null, null, null,
                    null, null, null);
        }

        /** Die Zahlen eines Behälterbefunds: Temperatur gegen den üblichen Bereich. */
        public static Zahlen temperatur(Double temperaturC, Double von, Double bis) {
            return new Zahlen(null, null, null, null, null, null, null, null, temperaturC, von, bis, null, null);
        }

        /** Die Zahlen eines Antriebsbefunds: der Behälter und, beim langen Stillstand, die Dauer und der längste übliche. */
        public static Zahlen antrieb(Integer behaelterNr, Integer dauerMin, Integer ueblichMaxMin) {
            return new Zahlen(null, null, null, null, null, null, null, behaelterNr, null, null, null, dauerMin,
                    ueblichMaxMin);
        }
    }

    /** Der jüngste gute Wert eines Punkts und wann ihn die Box lieferte. */
    public record Probe(Instant zeit, Double zahl) {}

    /**
     * Der jüngste gute Wert dieses Punkts der Anlagensteuerung der Anlage; {@code null} = nie. Ein Punkt ohne Sample ist
     * unbekannt (Gültig-Bit 0 oder Biogas-Bild nicht gelesen), und die Meldung sagt dann nie „in Ordnung".
     */
    public Probe letzterWert(UUID siteId, String pointKey) {
        List<Probe> l = jdbc.query("SELECT l.time, l.zahl FROM measurement_point m CROSS JOIN LATERAL "
                + "(SELECT d.time, coalesce(d.decoded_numeric, d.raw_numeric) AS zahl FROM device_measurement_sample d WHERE d.tenant_id = m.tenant_id "
                + "AND d.entity_id = m.id AND d.point_key = ? AND d.quality = 'good' "
                + "AND d.role IS DISTINCT FROM 'spiegel' ORDER BY d.time DESC LIMIT 1) l "
                + "WHERE m.site_id = ? AND m.entity_type = '" + AnlagensteuerungRepository.ENTITY_TYPE + "' "
                + "ORDER BY l.time DESC LIMIT 1",
                (rs, n) -> new Probe(rs.getTimestamp(1).toInstant(),
                        rs.getBigDecimal(2) == null ? null : rs.getBigDecimal(2).doubleValue()),
                pointKey, siteId);
        return l.isEmpty() ? null : l.get(0);
    }

    /**
     * Wann dieser Punkt der Anlagensteuerung der Anlage zum ersten Mal einen guten Wert hatte; {@code null} = nie.
     * Die erste Probe ändert sich nicht mehr, wenn es sie gibt: sie wird gemerkt, denn die Überwachung fragt alle
     * fünfzehn Sekunden.
     */
    public Instant ersteProbe(UUID siteId, String pointKey) {
        String k = siteId + "/" + pointKey;
        Instant gemerkt = erste.get(k);
        if (gemerkt != null) {
            return gemerkt;
        }
        List<Instant> l = jdbc.query("SELECT d.time FROM measurement_point m JOIN device_measurement_sample d "
                + "ON d.tenant_id = m.tenant_id AND d.entity_id = m.id AND d.point_key = ? AND d.quality = 'good' "
                + "AND d.role IS DISTINCT FROM 'spiegel' WHERE m.site_id = ? AND m.entity_type = '"
                + AnlagensteuerungRepository.ENTITY_TYPE + "' ORDER BY d.time LIMIT 1",
                (rs, n) -> rs.getTimestamp(1).toInstant(), pointKey, siteId);
        if (l.isEmpty()) {
            return null;
        }
        erste.put(k, l.get(0));
        return l.get(0);
    }

    private final java.util.Map<String, Instant> erste = new java.util.concurrent.ConcurrentHashMap<>();

    /** Die erste gute Probe eines Punkts der Anlagensteuerung, gemerkt wie {@link #ersteProbe}; {@code null} = nie. */
    private Instant ersteProbe(UUID tenantId, UUID entityId, String pointKey) {
        String k = entityId + "/" + pointKey;
        Instant gemerkt = erste.get(k);
        if (gemerkt != null) {
            return gemerkt;
        }
        List<Instant> l = jdbc.query("SELECT d.time FROM device_measurement_sample d WHERE d.tenant_id = ? "
                + "AND d.entity_id = ? AND d.point_key = ? AND d.quality = 'good' AND d.role IS DISTINCT FROM 'spiegel' "
                + "ORDER BY d.time LIMIT 1", (rs, n) -> rs.getTimestamp(1).toInstant(), tenantId, entityId, pointKey);
        if (!l.isEmpty()) {
            erste.put(k, l.get(0));
        }
        return l.isEmpty() ? null : l.get(0);
    }

    /**
     * Seit wann die Messreihe dieses Punkts ununterbrochen zeigt, was {@code gilt}: die älteste Probe vor {@code jetzt},
     * zwischen der und {@code jetzt} keine andere dagegen spricht und keine Lücke länger als {@code luecke} liegt.
     * Höchstens {@link #RUECKBLICK_TAGE} Tage zurück; {@code null} = die Reihe belegt es nicht.
     */
    public Instant belegtSeit(UUID tenantId, UUID entityId, String pointKey, DoublePredicate gilt, Instant jetzt,
            Duration luecke) {
        return jdbc.query("SELECT d.time, coalesce(d.decoded_numeric, d.raw_numeric) FROM device_measurement_sample d "
                + "WHERE d.tenant_id = ? AND d.entity_id = ? AND d.point_key = ? AND d.time > ? AND d.time <= ? "
                + "AND d.quality = 'good' AND d.role IS DISTINCT FROM 'spiegel' ORDER BY d.time DESC",
                rs -> {
                    Instant seit = null;
                    Instant danach = jetzt;
                    while (rs.next()) {
                        Instant zeit = rs.getTimestamp(1).toInstant();
                        java.math.BigDecimal wert = rs.getBigDecimal(2);
                        if (wert == null || !gilt.test(wert.doubleValue())
                                || Duration.between(zeit, danach).compareTo(luecke) > 0) {
                            break;
                        }
                        seit = zeit;
                        danach = zeit;
                    }
                    return seit;
                },
                tenantId, entityId, pointKey, Timestamp.from(jetzt.minus(Duration.ofDays(RUECKBLICK_TAGE))),
                Timestamp.from(jetzt));
    }

    private static final int RUECKBLICK_TAGE = 7;

    /** Eine gute Probe eines Punkts. */
    public record PunktProbe(Instant zeit, String pointKey, double wert) {}

    /** Die guten Proben dieser Punkte von {@code von} bis {@code bis}, älteste zuerst. */
    public List<PunktProbe> proben(UUID tenantId, UUID entityId, List<String> pointKeys, Instant von, Instant bis) {
        List<Object> args = new java.util.ArrayList<>(List.of(tenantId, entityId));
        args.addAll(pointKeys);
        args.add(Timestamp.from(von));
        args.add(Timestamp.from(bis));
        return jdbc.query("SELECT d.time, d.point_key, coalesce(d.decoded_numeric, d.raw_numeric) "
                + "FROM device_measurement_sample d WHERE d.tenant_id = ? AND d.entity_id = ? AND d.point_key IN ("
                + String.join(",", java.util.Collections.nCopies(pointKeys.size(), "?")) + ") AND d.time >= ? "
                + "AND d.time <= ? AND d.quality = 'good' AND d.role IS DISTINCT FROM 'spiegel' "
                + "AND coalesce(d.decoded_numeric, d.raw_numeric) IS NOT NULL ORDER BY d.time",
                (rs, n) -> new PunktProbe(rs.getTimestamp(1).toInstant(), rs.getString(2), rs.getDouble(3)),
                args.toArray());
    }

    /** Anlagen, deren Anlagensteuerung diesen Punkt des Biogas-Bilds je gesendet hat (Behälter 1, Antrieb 1). */
    public List<UUID> anlagenMitPunkt(String pointKey) {
        return jdbc.queryForList("SELECT DISTINCT m.site_id FROM measurement_point m WHERE m.entity_type = '"
                + AnlagensteuerungRepository.ENTITY_TYPE + "' AND EXISTS (SELECT 1 FROM device_measurement_sample d "
                + "WHERE d.tenant_id = m.tenant_id AND d.entity_id = m.id AND d.point_key = ?)", UUID.class, pointKey);
    }

    /** Die Motorgrenze für Schwefelwasserstoff (ppm) der Anlagensteuerung; {@code null} = nicht eingetragen. */
    public Integer h2sGrenzePpm(UUID geraetId) {
        List<Integer> l = jdbc.query("SELECT biogas_h2s_grenze_ppm FROM geraet WHERE id = ?",
                (rs, n) -> (Integer) rs.getObject(1), geraetId);
        return l.isEmpty() ? null : l.get(0);
    }

    /** Die eingetragenen Namen des Biogas-Bilds als JSON-Text; {@code null} = nichts eingetragen. */
    public String biogasNamen(UUID geraetId) {
        List<String> l = jdbc.query("SELECT biogas_namen::text FROM geraet WHERE id = ?",
                (rs, n) -> rs.getString(1), geraetId);
        return l.isEmpty() ? null : l.get(0);
    }

    /** Trägt Motorgrenze und Namen ein; {@code null} löscht den jeweiligen Eintrag. */
    public void biogasEinrichten(UUID geraetId, Integer h2sGrenzePpm, String namenJson) {
        jdbc.update("UPDATE geraet SET biogas_h2s_grenze_ppm = ?, biogas_namen = ?::jsonb WHERE id = ?",
                h2sGrenzePpm, namenJson, geraetId);
    }

    /**
     * Die mittleren 90 % (5. bis 95. Perzentil) der guten Werte je Punkt seit {@code von}; ein Punkt mit weniger als
     * {@code mindestens} Werten fehlt in der Antwort (zu wenig gelernt, nie ein Bereich aus drei Werten).
     */
    public java.util.Map<String, BiogasLageDienst.Ueblich> ueblich(UUID tenantId, UUID entityId, List<String> keys,
            Instant von, int mindestens) {
        java.util.Map<String, BiogasLageDienst.Ueblich> out = new java.util.HashMap<>();
        if (keys.isEmpty()) {
            return out;
        }
        jdbc.query("SELECT d.point_key, count(*) AS n, percentile_cont(0.05) WITHIN GROUP (ORDER BY w.z) AS lo, "
                + "percentile_cont(0.95) WITHIN GROUP (ORDER BY w.z) AS hi FROM device_measurement_sample d "
                + "CROSS JOIN LATERAL (SELECT coalesce(d.decoded_numeric, d.raw_numeric) AS z) w "
                + "WHERE d.tenant_id = ? AND d.entity_id = ? AND d.point_key = ANY(?::text[]) AND d.time >= ? "
                + "AND d.quality = 'good' AND d.role IS DISTINCT FROM 'spiegel' AND w.z IS NOT NULL "
                + "GROUP BY d.point_key HAVING count(*) >= ?",
                rs -> {
                    out.put(rs.getString("point_key"),
                            new BiogasLageDienst.Ueblich(rs.getDouble("lo"), rs.getDouble("hi")));
                },
                tenantId, entityId, keys.toArray(String[]::new), Timestamp.from(von), mindestens);
        return out;
    }

    /** Der übliche Bereich einer Temperatur und seit wann es Werte gibt. */
    public record Gelernt(double von, double bis, Instant erste) {}

    /**
     * Die mittleren 90 % (5. bis 95. Perzentil) der guten Werte je Punkt zwischen {@code von} und {@code bis} und die
     * Zeit der ersten Probe überhaupt. Das Ende liegt vor dem Fenster, das gerade bewertet wird, damit zwei Stunden
     * außerhalb den Bereich nicht selbst verschieben. Ein Punkt mit weniger als {@code mindestens} Werten fehlt.
     */
    public java.util.Map<String, Gelernt> gelernt(UUID tenantId, UUID entityId, List<String> keys, Instant von,
            Instant bis, int mindestens) {
        java.util.Map<String, Gelernt> out = new java.util.HashMap<>();
        if (keys.isEmpty()) {
            return out;
        }
        jdbc.query("SELECT d.point_key, count(*) AS n, "
                + "percentile_cont(0.05) WITHIN GROUP (ORDER BY w.z) AS lo, "
                + "percentile_cont(0.95) WITHIN GROUP (ORDER BY w.z) AS hi FROM device_measurement_sample d "
                + "CROSS JOIN LATERAL (SELECT coalesce(d.decoded_numeric, d.raw_numeric) AS z) w "
                + "WHERE d.tenant_id = ? AND d.entity_id = ? AND d.point_key = ANY(?::text[]) "
                + "AND d.time >= ? AND d.time < ? AND d.quality = 'good' AND d.role IS DISTINCT FROM 'spiegel' "
                + "AND w.z IS NOT NULL GROUP BY d.point_key HAVING count(*) >= ?",
                rs -> {
                    String key = rs.getString("point_key");
                    Instant erste = ersteProbe(tenantId, entityId, key);
                    if (erste != null) {
                        out.put(key, new Gelernt(rs.getDouble("lo"), rs.getDouble("hi"), erste));
                    }
                },
                tenantId, entityId, keys.toArray(String[]::new), Timestamp.from(von), Timestamp.from(bis), mindestens);
        return out;
    }

    /** Der Anstieg eines Füllstands in Prozentpunkten je Tag (Ausgleichsgerade) und seit wann es Werte gibt. */
    public record Anstieg(double proTag, Instant erste) {}

    public java.util.Map<String, Anstieg> anstieg(UUID tenantId, UUID entityId, List<String> keys, Instant von,
            int mindestens) {
        java.util.Map<String, Anstieg> out = new java.util.HashMap<>();
        if (keys.isEmpty()) {
            return out;
        }
        jdbc.query("SELECT d.point_key, count(*) AS n, "
                + "regr_slope(w.z, extract(epoch FROM d.time) / 86400.0) AS steigung "
                + "FROM device_measurement_sample d "
                + "CROSS JOIN LATERAL (SELECT coalesce(d.decoded_numeric, d.raw_numeric) AS z) w "
                + "WHERE d.tenant_id = ? AND d.entity_id = ? AND d.point_key = ANY(?::text[]) AND d.time >= ? "
                + "AND d.quality = 'good' AND d.role IS DISTINCT FROM 'spiegel' AND w.z IS NOT NULL "
                + "GROUP BY d.point_key HAVING count(*) >= ?",
                rs -> {
                    double s = rs.getDouble("steigung");
                    String key = rs.getString("point_key");
                    Instant erste = ersteProbe(tenantId, entityId, key);
                    if (!rs.wasNull() && erste != null) {
                        out.put(key, new Anstieg(s, erste));
                    }
                },
                tenantId, entityId, keys.toArray(String[]::new), Timestamp.from(von), mindestens);
        return out;
    }

    /**
     * Die Stillstände (Zustand aus oder Pause) eines Antriebs seit {@code von}: erste Probe, Zahl der abgeschlossenen
     * Stillstände, der längste davon in Minuten, die erste Probe überhaupt (auch vor {@code von}) und, wenn der Antrieb
     * jetzt steht, seit wann. Ein Stillstand ist abgeschlossen, wenn danach eine Probe in einem anderen Zustand kam oder
     * eine Lücke von mehr als {@link #LUECKE_MIN} Minuten ohne Probe: der Teil vor der Lücke zählt als abgeschlossen und
     * für den längsten, der jetzige beginnt nach der Lücke.
     */
    public record Stillstaende(Instant erste, int abgeschlossen, Integer laengsteMin, Instant stehtSeit) {}

    /**
     * Zeit ohne Probe, ab der ein Stillstand als unterbrochen gilt: was in der Lücke geschah, hat niemand gesehen, und
     * unbekannt ist keine Standzeit. Die Messreihen der Box liefern mindestens alle fünf Minuten einen Wert.
     */
    static final int LUECKE_MIN = 10;

    public java.util.Map<String, Stillstaende> stillstaende(UUID tenantId, UUID entityId, List<String> keys,
            Instant von) {
        java.util.Map<String, Stillstaende> out = new java.util.HashMap<>();
        if (keys.isEmpty()) {
            return out;
        }
        jdbc.query("WITH s AS (SELECT d.point_key, d.time, coalesce(d.decoded_numeric, d.raw_numeric) AS z "
                + "FROM device_measurement_sample d WHERE d.tenant_id = ? AND d.entity_id = ? "
                + "AND d.point_key = ANY(?::text[]) AND d.time >= ? AND d.quality = 'good' "
                + "AND d.role IS DISTINCT FROM 'spiegel' AND coalesce(d.decoded_numeric, d.raw_numeric) IS NOT NULL), "
                + "g AS (SELECT point_key, time, z, "
                + "(time - lag(time) OVER (PARTITION BY point_key ORDER BY time)) > interval '" + LUECKE_MIN
                + " minutes' AS luecke FROM s), "
                + "m AS (SELECT point_key, time, z, (z IN (0, 2)) AS steht, "
                + "count(*) FILTER (WHERE z NOT IN (0, 2)) OVER (PARTITION BY point_key ORDER BY time) AS lauf, "
                + "count(*) FILTER (WHERE luecke) OVER (PARTITION BY point_key ORDER BY time) AS luecken, "
                + "last_value(z) OVER (PARTITION BY point_key ORDER BY time ROWS BETWEEN UNBOUNDED PRECEDING "
                + "AND UNBOUNDED FOLLOWING) AS letzter FROM g), "
                + "n AS (SELECT point_key, time, steht, lauf, luecken, letzter, "
                + "max(luecken) OVER (PARTITION BY point_key) AS luecken_max, "
                + "max(lauf) OVER (PARTITION BY point_key) AS lauf_max FROM m), "
                + "inseln AS (SELECT point_key, lauf, luecken, min(time) AS ab, max(time) AS bis, "
                + "min(letzter) AS letzter, (lauf = min(lauf_max) AND luecken = min(luecken_max)) AS jetzt "
                + "FROM n WHERE steht GROUP BY point_key, lauf, luecken) "
                + "SELECT point_key, count(*) FILTER (WHERE NOT jetzt) AS abgeschlossen, "
                + "max(extract(epoch FROM (bis - ab)) / 60 + 1) FILTER (WHERE NOT jetzt) AS laengste, "
                + "min(ab) FILTER (WHERE jetzt AND letzter IN (0, 2)) AS steht_seit "
                + "FROM inseln GROUP BY point_key",
                rs -> {
                    double l = rs.getDouble("laengste");
                    Integer laengste = rs.wasNull() ? null : (int) Math.round(l);
                    Timestamp seit = rs.getTimestamp("steht_seit");
                    String key = rs.getString("point_key");
                    Instant erste = ersteProbe(tenantId, entityId, key);
                    if (erste != null) {
                        out.put(key, new Stillstaende(erste, rs.getInt("abgeschlossen"), laengste,
                                seit == null ? null : seit.toInstant()));
                    }
                },
                tenantId, entityId, keys.toArray(String[]::new), Timestamp.from(von));
        return out;
    }

    /** Anlagen mit einer eingebauten Anlagensteuerung, an der ein BHKW-Motor steckt. */
    public List<UUID> anlagenMitBhkw() {
        return jdbc.queryForList("SELECT DISTINCT g.site_id FROM geraet g JOIN geraet_teil t ON t.geraet_id = g.id "
                + "WHERE g.geraeteart = 'controller' AND g.ausgebaut_am IS NULL "
                + "AND t.teilart = 'erzeugungseinheit' AND t.einheit_art = 'bhkw_motor' "
                + "AND t.eingebaut_am <= now() AND (t.ausgebaut_am IS NULL OR t.ausgebaut_am > now())", UUID.class);
    }

    /** Wer die Anlagensteuerung der Anlage eingerichtet hat; leer, wenn es nicht von einer Person kam. */
    public record Einrichtung(String person) {}

    public Einrichtung einrichtung(UUID siteId) {
        List<Einrichtung> l = jdbc.query("SELECT created_by FROM geraet WHERE site_id = ? "
                + "AND geraeteart = 'controller' AND created_by IS NOT NULL AND btrim(created_by) <> '' "
                + "ORDER BY created_at, id LIMIT 1",
                (rs, n) -> new Einrichtung(rs.getString("created_by")),
                siteId);
        return l.isEmpty() ? null : l.get(0);
    }

    // ---------------------------------------------------------------------------------------------- Befunde

    private static final String SPALTEN = "b.id, b.site_id, b.art, b.einheit_nr, b.einheit_name, b.seit, "
            + "b.bewertet_am, b.soll_kw, b.fuellstand_pct, b.voll_in_min, b.motor_steht, b.verlust_kwh, b.druck_mbar, "
            + "b.fackel_stunden, b.methan_pct, b.sauerstoff_pct, b.h2s_ppm, b.h2s_grenze_ppm, b.gruende, b.behaelter_nr, "
            + "b.temperatur_c, b.ueblich_von_c, b.ueblich_bis_c, b.dauer_min, b.ueblich_max_min";

    private static Befund befund(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        return new Befund(rs.getObject("id", UUID.class), rs.getObject("site_id", UUID.class), rs.getString("art"),
                (Integer) rs.getObject("einheit_nr"), rs.getString("einheit_name"),
                rs.getTimestamp("seit").toInstant(), rs.getTimestamp("bewertet_am").toInstant(),
                dbl(rs.getBigDecimal("soll_kw")), dbl(rs.getBigDecimal("fuellstand_pct")),
                (Integer) rs.getObject("voll_in_min"), rs.getBoolean("motor_steht"),
                dbl(rs.getBigDecimal("verlust_kwh")),
                new Zahlen(dbl(rs.getBigDecimal("druck_mbar")), dbl(rs.getBigDecimal("fackel_stunden")),
                        dbl(rs.getBigDecimal("methan_pct")), dbl(rs.getBigDecimal("sauerstoff_pct")),
                        dbl(rs.getBigDecimal("h2s_ppm")), (Integer) rs.getObject("h2s_grenze_ppm"),
                        rs.getString("gruende"), (Integer) rs.getObject("behaelter_nr"),
                        dbl(rs.getBigDecimal("temperatur_c")), dbl(rs.getBigDecimal("ueblich_von_c")),
                        dbl(rs.getBigDecimal("ueblich_bis_c")), (Integer) rs.getObject("dauer_min"),
                        (Integer) rs.getObject("ueblich_max_min")));
    }

    /** Die offenen Befunde einer Anlage, bestätigt seit {@code bestaetigtSeit}; der älteste zuerst. */
    public List<Befund> offene(UUID siteId, Instant bestaetigtSeit) {
        return jdbc.query("SELECT " + SPALTEN + " FROM biogas_befund b WHERE b.site_id = ? AND b.zustand = 'offen' "
                + "AND b.bewertet_am >= ? ORDER BY b.seit, b.id", BiogasBefundRepository::befund, siteId,
                Timestamp.from(bestaetigtSeit));
    }

    public Befund offener(UUID siteId, String art, Integer einheitNr) {
        List<Befund> l = jdbc.query("SELECT " + SPALTEN + " FROM biogas_befund b WHERE b.site_id = ? AND b.art = ? "
                + "AND b.einheit_key = coalesce(?, 0) AND b.zustand = 'offen'", BiogasBefundRepository::befund,
                siteId, art, einheitNr);
        return l.isEmpty() ? null : l.get(0);
    }

    public void oeffnen(UUID tenantId, UUID siteId, String art, Integer einheitNr, String einheitName, Instant seit,
            Instant jetzt, Double sollKw, Double fuellstandPct, Integer vollInMin, boolean motorSteht,
            Double verlustKwh) {
        oeffnen(tenantId, siteId, art, einheitNr, einheitName, seit, jetzt, sollKw, fuellstandPct, vollInMin,
                motorSteht, verlustKwh, Zahlen.LEER);
    }

    public void oeffnen(UUID tenantId, UUID siteId, String art, Integer einheitNr, String einheitName, Instant seit,
            Instant jetzt, Double sollKw, Double fuellstandPct, Integer vollInMin, boolean motorSteht,
            Double verlustKwh, Zahlen z) {
        jdbc.update("INSERT INTO biogas_befund (tenant_id, site_id, art, einheit_nr, einheit_name, seit, "
                + "bewertet_am, soll_kw, fuellstand_pct, voll_in_min, motor_steht, verlust_kwh, druck_mbar, "
                + "fackel_stunden, methan_pct, sauerstoff_pct, h2s_ppm, h2s_grenze_ppm, gruende, behaelter_nr, temperatur_c, "
                + "ueblich_von_c, ueblich_bis_c, dauer_min, ueblich_max_min) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", tenantId, siteId,
                art, einheitNr, einheitName, Timestamp.from(seit), Timestamp.from(jetzt), sollKw, fuellstandPct,
                vollInMin, motorSteht, verlustKwh, z.druckMbar(), z.fackelStunden(), z.methanPct(),
                z.sauerstoffPct(), z.h2sPpm(), z.h2sGrenzePpm(), z.gruende(), z.behaelterNr(), z.temperaturC(),
                z.ueblichVonC(), z.ueblichBisC(), z.dauerMin(), z.ueblichMaxMin());
    }

    /**
     * Bestätigt einen offenen Befund mit dem jüngsten Stand; {@code einheitName} ersetzt den gespeicherten Namen.
     * Der übliche Bereich bleibt sieben Tage lang der vom Öffnen: ein anhaltendes Abweichen darf ihn nicht selbst
     * verschieben. Danach gilt der übergebene, damit der Befund den Bereich nennt, an dem er gemessen wird.
     */
    public void bestaetigen(UUID id, Instant jetzt, String einheitName, Double sollKw, Double fuellstandPct,
            Integer vollInMin, boolean motorSteht, Double verlustKwh, Zahlen z) {
        Timestamp haltBis = Timestamp.from(jetzt.minus(java.time.Duration.ofDays(BiogasBehaelterRegel.LERNEN_TAGE)));
        jdbc.update("UPDATE biogas_befund SET bewertet_am = ?, einheit_name = ?, soll_kw = ?, fuellstand_pct = ?, "
                + "voll_in_min = ?, motor_steht = ?, verlust_kwh = ?, druck_mbar = ?, fackel_stunden = ?, "
                + "methan_pct = ?, sauerstoff_pct = ?, h2s_ppm = ?, h2s_grenze_ppm = ?, gruende = ?, "
                + "behaelter_nr = ?, temperatur_c = ?, ueblich_von_c = CASE WHEN seit > ? THEN COALESCE(ueblich_von_c, ?) ELSE COALESCE(?, ueblich_von_c) END, "
                + "ueblich_bis_c = CASE WHEN seit > ? THEN COALESCE(ueblich_bis_c, ?) ELSE COALESCE(?, ueblich_bis_c) END, dauer_min = ?, ueblich_max_min = ? WHERE id = ?",
                Timestamp.from(jetzt), einheitName, sollKw, fuellstandPct, vollInMin, motorSteht, verlustKwh,
                z.druckMbar(), z.fackelStunden(), z.methanPct(), z.sauerstoffPct(), z.h2sPpm(), z.h2sGrenzePpm(),
                z.gruende(), z.behaelterNr(), z.temperaturC(), haltBis, z.ueblichVonC(), z.ueblichVonC(), haltBis,
                z.ueblichBisC(), z.ueblichBisC(), z.dauerMin(), z.ueblichMaxMin(), id);
    }

    public void schliessen(UUID id, Instant jetzt) {
        jdbc.update("UPDATE biogas_befund SET zustand = 'behoben', behoben_am = ? WHERE id = ? AND zustand = 'offen'",
                Timestamp.from(jetzt), id);
    }

    private static Double dbl(BigDecimal v) {
        return v == null ? null : v.doubleValue();
    }
}
