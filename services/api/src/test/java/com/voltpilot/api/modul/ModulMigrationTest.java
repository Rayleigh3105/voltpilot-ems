package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * {@code tenant_modul} (VOE-156) gegen echtes TimescaleDB: der Kunde sieht nur die eigenen Buchungen und kann
 * keine schreiben, ein Ende schließt den letzten Tag ein, Zeiträume überschneiden sich nie, und
 * {@link ModulLage} meldet daraus Basis, gebuchte und buchbare Module.
 */
@Testcontainers(disabledWithoutDocker = true)
class ModulMigrationTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;
    private static JdbcTemplate admin;

    @BeforeAll
    static void migrieren() {
        root = new JdbcTemplate(ds(POSTGRES.getUsername(), POSTGRES.getPassword()));
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", APP_USER, "appDbPassword", APP_PW,
                        "adminDbUser", ADMIN_USER, "adminDbPassword", ADMIN_PW)));
        admin = new JdbcTemplate(ds(ADMIN_USER, ADMIN_PW));
    }

    @Test
    void zeilensicherheitIstAnUndErzwungen() {
        Map<String, Object> zeile = root.queryForMap(
                "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'tenant_modul'");
        assertThat(zeile).containsEntry("relrowsecurity", true).containsEntry("relforcerowsecurity", true);
    }

    @Test
    void derKundeLiestNurDieEigenenBuchungenUndSchreibtKeine() {
        UUID a = kunde("A");
        UUID b = kunde("B");
        buchen(a, "alarme", "2026-01-01", null);
        buchen(b, "ladepark", "2026-01-01", null);

        try (SingleConnectionDataSource ds = alsKunde(a)) {
            JdbcTemplate app = new JdbcTemplate(ds);
            assertThat(app.queryForList("SELECT modul FROM tenant_modul", String.class)).containsExactly("alarme");
            assertThatThrownBy(() -> app.update("INSERT INTO tenant_modul (tenant_id, modul, gebucht_ab, gebucht_von)"
                    + " VALUES (?, 'individuell', DATE '2026-01-01', 'kunde')", a))
                    .as("die App-Rolle hat nur SELECT: ein Kunde bucht nicht selbst")
                    .isInstanceOf(DataAccessException.class).rootCause().hasMessageContaining("permission denied");
        }
    }

    @Test
    void dasEndeSchliesstDenLetztenTagEinUndZeitraeumeUeberschneidenSichNie() {
        UUID k = kunde("Ueberlapp");
        buchen(k, "alarme", "2026-03-01", "2026-03-31");

        assertThatThrownBy(() -> buchen(k, "alarme", "2026-03-31", null))
                .as("der 31.03. gehört noch zur ersten Buchung").isInstanceOf(DataAccessException.class);
        buchen(k, "alarme", "2026-04-01", null);
        buchen(k, "ladepark", "2026-03-15", null);
        assertThatThrownBy(() -> buchen(k, "individuell", "2026-05-02", "2026-05-01"))
                .as("ein Ende vor dem Beginn").isInstanceOf(DataAccessException.class);

        ModulRepository repo = new ModulRepository(new JdbcTemplate(alsKunde(k)));
        assertThat(repo.gebuchtAm(java.time.LocalDate.of(2026, 3, 31))).containsExactlyInAnyOrder("alarme", "ladepark");
        assertThat(repo.gebuchtAm(java.time.LocalDate.of(2026, 4, 1))).containsExactlyInAnyOrder("alarme", "ladepark");
        assertThat(repo.gebuchtAm(java.time.LocalDate.of(2026, 3, 14))).containsExactly("alarme");
    }

    @Test
    void dasEndeEinerBuchungNimmtDasModulAmTagDanachWeg() {
        UUID k = kunde("Ende");
        buchen(k, "alarme", "2026-03-01", "2026-03-31");
        ModulRepository repo = new ModulRepository(new JdbcTemplate(alsKunde(k)));
        assertThat(repo.gebuchtAm(java.time.LocalDate.of(2026, 3, 31))).containsExactly("alarme");
        assertThat(repo.gebuchtAm(java.time.LocalDate.of(2026, 4, 1))).isEmpty();
    }

    @Test
    void dieLageMeldetBasisGebuchteUndBuchbareModuleNachDemTagDesBetriebs() {
        UUID k = kunde("Lage");
        buchen(k, "messstellen-berichte", "2026-06-01", null);
        buchen(k, "alarme", "2026-01-01", "2026-06-30");
        // 30.06. 22:30 UTC ist in Berlin schon der 01.07.: die Alarme sind dort zu Ende.
        Clock uhr = Clock.fixed(Instant.parse("2026-06-30T22:30:00Z"), BERLIN);
        ModulLage lage = new ModulLage(ModulKatalogVarianten.unfertig("strings-anomalien"),
                new ModulRepository(new JdbcTemplate(alsKunde(k))), new ModulProperties(false), uhr);

        ModulLage.Lage industrie = lage.fuer("CI");
        assertThat(industrie.basis()).isEqualTo("basis-industrie");
        assertThat(industrie.durchsetzung()).isFalse();
        assertThat(industrie.gebucht()).containsExactly("messstellen-berichte");
        assertThat(industrie.buchbar()).contains("energiemanagement", "alarme")
                .doesNotContain("messstellen-berichte", "strings-anomalien");

        ModulLage.Lage zuhause = lage.fuer("B2C");
        assertThat(zuhause.basis()).isEqualTo("basis-zuhause");
        assertThat(zuhause.buchbar()).isEqualTo(List.of("speicher-fahrplan", "weitere-geraete-regeln", "individuell"));

        assertThat(lage.fuer("ZZ").basis()).isNull();
        assertThat(lage.fuer("ZZ").buchbar()).isEmpty();
    }

    private static UUID kunde(String name) {
        return root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class,
                name + " " + UUID.randomUUID().toString().substring(0, 8));
    }

    private static void buchen(UUID k, String modul, String ab, String bis) {
        admin.update("INSERT INTO tenant_modul (tenant_id, modul, gebucht_ab, endet_am, gebucht_von)"
                + " VALUES (?, ?, ?::date, ?::date, 'VoltPilot')", k, modul, ab, bis);
    }

    /** Eine App-Verbindung, auf der {@code app.tenant_id} wie beim Aufruf eines Kunden gesetzt ist. */
    private static SingleConnectionDataSource alsKunde(UUID tenant) {
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                POSTGRES.getJdbcUrl(), APP_USER, APP_PW, true);
        new JdbcTemplate(ds).queryForObject("SELECT set_config('app.tenant_id', ?, false)", String.class,
                tenant.toString());
        return ds;
    }

    private static PGSimpleDataSource ds(String user, String pw) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(user);
        ds.setPassword(pw);
        return ds;
    }
}
