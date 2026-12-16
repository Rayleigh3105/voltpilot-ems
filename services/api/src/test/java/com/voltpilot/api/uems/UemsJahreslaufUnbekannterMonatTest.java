package com.voltpilot.api.uems;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.measurement.MeasurementCatalog;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der Jahreslauf mit der Monatszeile aus der Produktion (VOE-136): September 2026, Kanal
 * {@code work-mode.export-surplus-power}, 285 Werte, aber weder Mittel noch Min, Max oder Summe - eine
 * ältere Fassung des Laufs schrieb sie endgültig. Sie warf an {@code VerbrauchRegeln} eine
 * NullPointerException, der ganze Stapel wurde zurückgerollt und die Arbeitsliste lief nie leer.
 * Testcontainers, Docker nötig.
 */
@Testcontainers(disabledWithoutDocker = true)
class UemsJahreslaufUnbekannterMonatTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";
    private static final MeasurementCatalog KATALOG = new MeasurementCatalog(new ObjectMapper());
    private static final String KANAL = "sunspec.model_103.w";
    private static final Instant JETZT = Instant.parse("2026-12-16T09:00:00Z");

    private static final UUID MANDANT = UUID.fromString("5a0b0000-0000-0000-0000-000000000001");
    /** Hat den Monat ohne Zahlen. */
    private static final UUID DEFEKT = UUID.fromString("5a0b0000-0000-0000-0000-0000000000a1");
    /** Gesund. */
    private static final UUID GESUND = UUID.fromString("5a0b0000-0000-0000-0000-0000000000b2");
    /** Sein Schreiben scheitert (Auslöser unten): beweist, dass ein Eintrag die anderen nicht aufhält. */
    private static final UUID GIFT = UUID.fromString("5a0b0000-0000-0000-0000-0000000000c3");

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;
    private static PeriodeVerdichter perioden;

    @BeforeAll
    static void aufbauen() {
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration").baselineOnMigrate(true).baselineVersion("0")
                .placeholders(Map.of("appDbUser", APP_USER, "appDbPassword", APP_PW,
                        "adminDbUser", ADMIN_USER, "adminDbPassword", ADMIN_PW)));
        root = new JdbcTemplate(ds(POSTGRES.getUsername(), POSTGRES.getPassword()));
        perioden = new PeriodeVerdichter(new JdbcTemplate(ds(ADMIN_USER, ADMIN_PW)), KATALOG, 50, 40, 2000);

        for (UUID e : new UUID[] {DEFEKT, GESUND, GIFT}) {
            monat(e, LocalDate.of(2026, 8, 1), "2026-07-31T22:00:00Z", "2026-08-31T22:00:00Z", 744, 267000,
                    "12.5", "1.0", "40.0", true);
        }
        monat(DEFEKT, LocalDate.of(2026, 9, 1), "2026-08-31T22:00:00Z", "2026-09-30T22:00:00Z", 720, 285,
                null, null, null, false);
        root.execute("""
                CREATE FUNCTION test_gift() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'Schreiben absichtlich verweigert'; END $$""");
        root.execute("CREATE TRIGGER test_gift BEFORE INSERT OR UPDATE ON messreihe_periode "
                + "FOR EACH ROW WHEN (NEW.entity_id = '" + GIFT + "' AND NEW.art = 'jahr') EXECUTE FUNCTION test_gift()");
        for (UUID e : new UUID[] {DEFEKT, GESUND, GIFT}) {
            root.update("INSERT INTO messreihe_periode_arbeit (tenant_id, entity_id, messkanal, art, tag, grund) "
                    + "VALUES (?, ?, ?, 'jahr', DATE '2026-01-01', 'monat')", MANDANT, e, KANAL);
        }
        perioden.lauf(JETZT);
    }

    /** Der Monat ohne Zahlen ist unbekannt: das Jahr entsteht aus den Monaten, die Zahlen tragen - keine Null, kein Absturz. */
    @Test
    void einMonatMitWertenAberOhneZahlenIstUnbekanntUndBlockiertDasJahrNicht() {
        Map<String, Object> jahr = jahr(DEFEKT);
        assertThat((BigDecimal) jahr.get("mittel")).isEqualByComparingTo("12.5");
        assertThat((BigDecimal) jahr.get("min_wert")).isEqualByComparingTo("1.0");
        assertThat((BigDecimal) jahr.get("max_wert")).isEqualByComparingTo("40.0");
        assertThat(jahr.get("menge_zustand")).isEqualTo("unvollständig");
    }

    /** Der gesunde Nachbar im selben Stapel bekommt sein Jahr wie zuvor. */
    @Test
    void derGesundeNachbarBekommtSeinJahr() {
        assertThat((BigDecimal) jahr(GESUND).get("mittel")).isEqualByComparingTo("12.5");
    }

    /** Ein Eintrag, dessen Schreiben scheitert, hält die anderen nicht auf und bleibt für den nächsten Lauf liegen. */
    @Test
    void einScheiternderEintragBleibtInDerListeUndHaeltKeinenAnderenAuf() {
        assertThat(root.queryForObject("SELECT count(*) FROM messreihe_periode WHERE entity_id = ? AND art = 'jahr'",
                Integer.class, GIFT)).isZero();
        assertThat(root.queryForList("SELECT entity_id FROM messreihe_periode_arbeit", UUID.class))
                .containsExactly(GIFT);
        assertThat(root.queryForObject("SELECT count(*) FROM messreihe_periode WHERE art = 'jahr'", Integer.class))
                .isEqualTo(2);
    }

    private static Map<String, Object> jahr(UUID entity) {
        return root.queryForMap("SELECT * FROM messreihe_periode WHERE entity_id = ? AND art = 'jahr'", entity);
    }

    private static void monat(UUID entity, LocalDate tag, String beginn, String ende, int stunden, int erhalten,
            String mittel, String min, String max, boolean gesund) {
        BigDecimal summe = gesund ? new BigDecimal(mittel).multiply(BigDecimal.valueOf(erhalten)) : null;
        root.update("""
                INSERT INTO messreihe_periode (tag, art, tenant_id, entity_id, messkanal, zeitzone, zeitzone_herkunft,
                    beginn, ende, stunden, teile_erwartet, teile_vorhanden, teile_endgueltig, wertart,
                    erster_wert, erster_zeit, letzter_wert, letzter_zeit, menge_zustand,
                    erhalten, erwartet, kadenz_s, zustand, endgueltig_ab,
                    mittel, min_wert, max_wert, summe, energie, gemessen_s, luecke_innen)
                VALUES (?, 'monat', ?, ?, ?, 'Europe/Berlin', 'standort', ?::timestamptz, ?::timestamptz, ?,
                    30, 30, 30, 'gauge', 5, ?::timestamptz, 5, ?::timestamptz, 'unvollständig',
                    ?, ?, 10, 'endgueltig', ?::timestamptz + INTERVAL '7 days',
                    ?, ?, ?, ?, NULL, ?, ?)
                """, tag, MANDANT, entity, KANAL, beginn, ende, stunden,
                Instant.parse(beginn).plusSeconds(3600).toString(), Instant.parse(ende).minusSeconds(3600).toString(),
                erhalten, erhalten + 1000, ende,
                mittel == null ? null : new BigDecimal(mittel), min == null ? null : new BigDecimal(min),
                max == null ? null : new BigDecimal(max), summe,
                gesund ? erhalten * 10 : null, gesund ? false : null);
    }

    private static DataSource ds(String user, String password) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(user);
        ds.setPassword(password);
        return ds;
    }
}
