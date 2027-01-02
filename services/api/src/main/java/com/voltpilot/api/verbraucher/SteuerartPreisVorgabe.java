package com.voltpilot.api.verbraucher;

import com.voltpilot.api.optimizer.OptimizerProperties;
import com.voltpilot.api.optimizer.SlotEconomics;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Die VORGABE der Preisgrenze fuer die Quelle „Guenstige Stunden"
 * (Captain-Entscheid <b>E7</b>: „Preisgrenze in ct mit Vorgabe aus den letzten
 * 7 Tagen").
 *
 * <p><b>⚠ Es ist der BEZUGSPREIS, nicht der Boersenpreis.</b> Die Bedingung der
 * Steuerart lautet {@code market.import_price_ct_kwh < X}; eine Vorgabe aus dem
 * nackten Spot laege systematisch zu tief und der Kunde bekaeme eine Regel, die
 * nie greift. Gerechnet wird deshalb mit der EINEN Kompositions-Wahrheit
 * {@link SlotEconomics#importPriceCtSql} - demselben Ausdruck, mit dem der
 * Optimierer plant und die Erloese bewerten.
 *
 * <p><b>⚠ Ohne belastbare Preise gibt es KEINE Vorgabe</b> ({@code null}): das
 * Feld startet dann leer und der Kunde traegt seine Grenze selbst ein. Eine
 * erfundene Zahl waere hier besonders teuer - sie entschiede, wann sein Geraet
 * laeuft.
 *
 * <p>Das Quantil ist {@link #QUANTIL}: „guenstig" heisst das billigste Viertel
 * des Tages. Ein Median waere die Haelfte und damit kein Sparen; ein sehr
 * niedriges Quantil ergaebe Fenster, die es an einem flachen Tag nie gibt.
 */
@Component
public class SteuerartPreisVorgabe {

    private static final Logger log = LoggerFactory.getLogger(SteuerartPreisVorgabe.class);

    /** Das billigste Viertel - die Vorgabe, die der Kunde dann verschiebt. */
    public static final double QUANTIL = 0.25;
    /** Das Rueckschau-Fenster (E7). */
    public static final Duration RUECKSCHAU = Duration.ofDays(7);

    private final JdbcTemplate jdbc;
    /** Der Bezugspreis-Ausdruck, EINMAL gebaut - das EarningsRepository-Muster. */
    private final String importPriceCt;

    public SteuerartPreisVorgabe(JdbcTemplate jdbc, OptimizerProperties optimizer) {
        this.jdbc = jdbc;
        this.importPriceCt = SlotEconomics.importPriceCtSql("p.price_eur_mwh", "p.ts",
                optimizer.defaultSupplyComponents());
    }

    /**
     * Die Preisgrenze, unter der die letzten sieben Tage im billigsten Viertel
     * lagen - auf 0,5 ct gerundet, damit sie wie eine gewaehlte Zahl aussieht.
     * {@code null}, wenn diese Anlage keine Zone oder keinen Preis hat. Beim festen
     * Tarif gilt statt dessen {@link #zwischenDenStufen}.
     *
     * <p>Die Aufloesungen werden NICHT gemischt: liegen Viertelstunden-Preise
     * im Fenster, zaehlen nur sie - sonst waeren Stunden, die in beiden Formen
     * vorliegen, doppelt gewichtet.
     */
    public BigDecimal fuerAnlage(UUID siteId, Instant jetzt) {
        Instant von = jetzt.minus(RUECKSCHAU);
        try {
            if (fest(siteId)) {
                return zwischenDenStufen(siteId, jetzt);
            }
            BigDecimal q = jdbc.queryForObject(
                    "SELECT percentile_cont(?) WITHIN GROUP (ORDER BY " + importPriceCt + ") "
                            + "FROM site s "
                            // Der HEUTIGE Tarif: die Grenze steuert ab jetzt, nicht rückwirkend
                            // (eine Vorgabe, keine Erlösrechnung - vp-tarif-ab-tag).
                            + SlotEconomics.heutigePreisFassungJoinSql("s.id")
                            + "JOIN day_ahead_prices p ON p.bidding_zone = s.bidding_zone "
                            + "WHERE s.id = ? AND p.ts >= ? AND p.ts < ? "
                            + "AND p.resolution = (CASE WHEN EXISTS ("
                            + "  SELECT 1 FROM day_ahead_prices q WHERE q.bidding_zone = s.bidding_zone "
                            + "  AND q.resolution = 'PT15M' AND q.ts >= ? AND q.ts < ?"
                            + ") THEN 'PT15M' ELSE 'PT60M' END)",
                    BigDecimal.class, QUANTIL, siteId, java.sql.Timestamp.from(von),
                    java.sql.Timestamp.from(jetzt), java.sql.Timestamp.from(von),
                    java.sql.Timestamp.from(jetzt));
            return runden(q);
        } catch (RuntimeException e) {
            // Eine fehlende Vorgabe ist ein leeres Feld, nie ein Fehler auf der
            // Steuerungsseite - dieselbe Fail-soft-Haltung wie jede andere
            // Zusatzquelle dieses Aggregats.
            log.warn("Preis-Vorgabe der Anlage {} nicht berechenbar: {}", siteId, e.toString());
            return null;
        }
    }

    private boolean fest(UUID siteId) {
        return !jdbc.queryForList("SELECT 1 FROM site s " + SlotEconomics.heutigePreisFassungJoinSql("s.id")
                + "WHERE s.id = ? AND pf.tarif_art = 'fest'", siteId)
                .isEmpty();
    }

    /**
     * Beim festen Tarif mit Netzentgelt nach Uhrzeit folgt „Günstig" im Planer den günstigen Zeiten, nicht dieser
     * Zahl ({@code voltpilot_optimization/pricing.py}, {@code guenstige_slots}). Sie füllt das Feld der Regel: mitten
     * zwischen günstiger und normaler Stufe, ohne günstigere Stufe in den nächsten sieben Tagen der Preis selbst.
     * {@code null} ohne Wahl oder ohne hinterlegten Preis. Nicht auf halbe Cent gerundet: bei kleinem Abstand fiele
     * die Grenze auf eine Stufe.
     */
    private BigDecimal zwischenDenStufen(UUID siteId, Instant jetzt) {
        return jdbc.queryForList(
                "SELECT round(t.tarif + least(t.tief, 0) / 2, 2) FROM ("
                        + "SELECT pf.tarif_param_ct_kwh AS tarif, min(netz_modul3_aufschlag_ct("
                        + "pf.modul3_netzbetreiber_id, pf.modul3_eigen, COALESCE(pf.ust_pct, 19), g.slot)) AS tief "
                        + "FROM generate_series(time_bucket('15 minutes', ?::timestamptz), ?::timestamptz,"
                        + " interval '15 minutes') AS g(slot) "
                        + "JOIN anlage_preiszeitraum pf ON pf.site_id = ? AND g.slot >= pf.von AND g.slot < pf.bis "
                        + "WHERE pf.modul3 AND pf.tarif_art = 'fest' "
                        + "GROUP BY pf.tarif_param_ct_kwh ORDER BY min(g.slot) LIMIT 1) t",
                BigDecimal.class, java.sql.Timestamp.from(jetzt),
                java.sql.Timestamp.from(jetzt.plus(RUECKSCHAU)), siteId)
                .stream().filter(java.util.Objects::nonNull).findFirst().orElse(null);
    }

    /** Auf 0,5 ct kaufmaennisch, nie unter 0 - und {@code null} bleibt {@code null}. */
    static BigDecimal runden(BigDecimal ct) {
        if (ct == null) {
            return null;
        }
        BigDecimal halbe = ct.multiply(BigDecimal.valueOf(2))
                .setScale(0, RoundingMode.HALF_UP)
                .divide(BigDecimal.valueOf(2), 1, RoundingMode.HALF_UP);
        return halbe.signum() < 0 ? BigDecimal.ZERO.setScale(1) : halbe;
    }
}
