package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.modul.ModulBuchungRepository.Buchung;
import com.voltpilot.api.repo.TenantRepository;
import com.voltpilot.api.web.dto.TenantDto;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Anlegen mit Modulen, Buchen und Kündigen zu einem Tag (VOE-156, Teil kunde-anlegen) gegen echtes TimescaleDB:
 * nur fertige Module der Basis mit gebuchtem {@code braucht}, ein Fehler legt keinen Kunden an, das Ende schließt
 * den letzten Tag ein, und ein Modul, das ein anderes noch braucht, lässt sich nicht früher beenden.
 */
@Testcontainers(disabledWithoutDocker = true)
class ModulBuchungServiceTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate admin;
    private static ModulBuchungService service;

    @BeforeAll
    static void migrieren() {
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", APP_USER, "appDbPassword", APP_PW,
                        "adminDbUser", ADMIN_USER, "adminDbPassword", ADMIN_PW)));
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(ADMIN_USER);
        ds.setPassword(ADMIN_PW);
        admin = new JdbcTemplate(ds);
        // 15.03. 23:30 UTC ist in Berlin schon der 16.03.
        Clock uhr = Clock.fixed(Instant.parse("2027-03-15T23:30:00Z"), BERLIN);
        service = new ModulBuchungService(ModulKatalogVarianten.unfertig("strings-anomalien"), new ModulBuchungRepository(admin), new ModulAnfrageRepository(admin, admin),
                new TenantRepository(admin), ds, uhr);
    }

    private static final LocalDate HEUTE = LocalDate.of(2027, 3, 16);

    @Test
    void legtDenKundenMitBasisIndustrieUndZweiModulenAn() {
        TenantDto kunde = service.anlegen("Werk A", null, "basis-industrie",
                List.of("messstellen-berichte", "energiemanagement"), "Lena Voss");

        assertThat(kunde.segment()).isEqualTo("CI");
        ModulBuchungService.Stand stand = service.stand(kunde.id());
        assertThat(stand.basis()).isEqualTo("basis-industrie");
        assertThat(stand.buchungen()).extracting(Buchung::modul)
                .containsExactlyInAnyOrder("messstellen-berichte", "energiemanagement");
        assertThat(stand.buchungen()).allSatisfy(b -> {
            assertThat(b.gebuchtAb()).isEqualTo(HEUTE);
            assertThat(b.endetAm()).isNull();
            assertThat(b.gebuchtVon()).isEqualTo("Lena Voss");
        });
        assertThat(stand.buchbar()).doesNotContain("messstellen-berichte", "energiemanagement").contains("alarme");
    }

    @Test
    void basisZuhauseIstB2CUndOhneBasisBleibtEsBeiDemAlten() {
        assertThat(service.anlegen("Haus", null, "basis-zuhause", List.of(), "x").segment()).isEqualTo("B2C");
        assertThat(service.anlegen("Alt", "B2C", null, null, "x").segment()).isEqualTo("B2C");
        assertThat(service.anlegen("Default", null, null, null, "x").segment()).isEqualTo("CI");
    }

    @Test
    void eineUnzulaessigeAuswahlLegtKeinenKundenAn() {
        assertAbgelehnt("Nicht fertig", "basis-industrie", List.of("strings-anomalien"), 409);
        assertAbgelehnt("Falsche Basis", "basis-zuhause", List.of("alarme"), 409);
        assertAbgelehnt("Braucht", "basis-industrie", List.of("energiemanagement"), 409);
        assertAbgelehnt("Unbekannt", "basis-industrie", List.of("gibt-es-nicht"), 400);
        assertThat(admin.queryForObject("SELECT count(*) FROM tenant WHERE name LIKE 'Nicht fertig%' OR name IN"
                + " ('Falsche Basis', 'Braucht', 'Unbekannt')", Integer.class)).isZero();
    }

    @Test
    void basisUndSegmentDuerfenSichNichtWidersprechen() {
        assertThatThrownBy(() -> service.anlegen("Wirr", "CI", "basis-zuhause", List.of(), "x"))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
    }

    @Test
    void einBereitsGebuchtesModulIstEin409UndEinFehlendesBraucht() {
        UUID k = service.anlegen("Doppelt", null, "basis-industrie", List.of("alarme"), "x").id();
        assertThatThrownBy(() -> service.buchen(k, "alarme", "y")).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("schon gebucht");
        assertThatThrownBy(() -> service.buchen(k, "energiemanagement", "y")).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("braucht messstellen-berichte");
        ModulBuchungService.Stand nachher = service.buchen(k, "messstellen-berichte", "Lena Voss");
        assertThat(nachher.buchbar()).contains("energiemanagement");
    }

    @Test
    void kuendigenSetztDenLetztenTagUndDasModulBleibtBisDahinGebucht() {
        UUID k = service.anlegen("Kuendigung", null, "basis-industrie", List.of("alarme"), "x").id();
        ModulBuchungService.Stand stand = service.kuendigen(k, "alarme", LocalDate.of(2027, 3, 31));

        assertThat(stand.buchungen()).singleElement().satisfies(b -> assertThat(b.endetAm())
                .isEqualTo(LocalDate.of(2027, 3, 31)));
        assertThat(stand.buchbar()).as("bis zum Enddatum läuft es noch").doesNotContain("alarme");
        assertThatThrownBy(() -> service.buchen(k, "alarme", "y")).hasMessageContaining("schon gebucht");
    }

    @Test
    void einEnddatumInDerVergangenheitUndEinNichtGebuchtesModulWerdenAbgelehnt() {
        UUID k = service.anlegen("Vergangen", null, "basis-industrie", List.of("alarme"), "x").id();
        assertThatThrownBy(() -> service.kuendigen(k, "alarme", HEUTE.minusDays(1)))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        assertThatThrownBy(() -> service.kuendigen(k, "ladepark", HEUTE))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
    }

    @Test
    void einModulDasEinAnderesBrauchtEndetNichtVorDiesem() {
        UUID k = service.anlegen("Abhaengig", null, "basis-industrie",
                List.of("messstellen-berichte", "energiemanagement"), "x").id();

        assertThatThrownBy(() -> service.kuendigen(k, "messstellen-berichte", HEUTE.plusDays(10)))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("energiemanagement braucht");
        service.kuendigen(k, "energiemanagement", HEUTE.plusDays(10));
        assertThat(service.kuendigen(k, "messstellen-berichte", HEUTE.plusDays(10)).buchungen())
                .allSatisfy(b -> assertThat(b.endetAm()).isEqualTo(HEUTE.plusDays(10)));
    }

    @Test
    void nachDemEndeLaesstSichNeuBuchenUndDerVerlaufBleibt() {
        UUID k = service.anlegen("Neubuchung", null, "basis-industrie", List.of("alarme"), "x").id();
        // Ein gestern beendeter Zeitraum liegt nur in der Tabelle: die Verwaltung setzt keine Enddaten zurück.
        admin.update("UPDATE tenant_modul SET gebucht_ab = '2027-03-01', endet_am = '2027-03-15' WHERE tenant_id = ?", k);

        ModulBuchungService.Stand stand = service.buchen(k, "alarme", "Lena Voss");

        assertThat(stand.buchungen()).hasSize(2);
        assertThat(stand.buchungen()).extracting(Buchung::endetAm).containsExactly(LocalDate.of(2027, 3, 15), null);
    }

    @Test
    void einUnbekannterKundeIstEin404() {
        assertThatThrownBy(() -> service.stand(UUID.randomUUID())).isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
    }

    private void assertAbgelehnt(String name, String basis, List<String> module, int status) {
        assertThatThrownBy(() -> service.anlegen(name, null, basis, module, "x"))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(status));
    }
}
