package com.voltpilot.api.anlagencheck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.pvbefund.PvBefundDienst;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.LageDto;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der zweite Befund des PV-Befund-Dienstes (VOE-280 Teil pv-befunde): eine Einheit, die der Anlagen-Check als „weniger"
 * einstuft, wird zum Befund {@code unter_erwartung} mit dem Verlust aus Erwartung und Messung; liefert sie wieder wie
 * erwartet, erledigt er sich. Der Dienst fragt den Anlagen-Check nur in der ersten Viertelstunde jeder Stunde.
 * Die Stundenwerte sind Ersatz (gleichmäßig auf die Tagstunden verteilt), keine echten Messreihen.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class PvBefundUnterErwartungIT {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final double BREITE = 48.7;
    private static final double LAENGE = 12.6;

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> APP_USER);
        registry.add("spring.flyway.placeholders.appDbPassword", () -> APP_PW);
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired
    PvBefundDienst dienst;
    @MockitoBean
    LageDienst lage;

    private static JdbcTemplate root;

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
    }

    private static LocalDate gestern() {
        return LocalDate.now(HistoryRange.ZONE).minusDays(1);
    }

    /** Der Beginn der laufenden Stunde: in Berlin Minute 0, also im Fenster, in dem der Dienst den Anlagen-Check fragt. */
    private static Instant stundenbeginn() {
        return Instant.now().truncatedTo(ChronoUnit.HOURS);
    }

    @Test
    void einCarportMitSechzigProzentWirdBefundMitVerlustUndErledigtSichWiederAlsErwartet() {
        UUID t = root.queryForObject("INSERT INTO tenant (name) VALUES ('Unter Erwartung') RETURNING id", UUID.class);
        UUID s = root.queryForObject("INSERT INTO site (tenant_id, name, latitude, longitude) VALUES (?, 'Hof', ?, ?) "
                + "RETURNING id", UUID.class, t, BREITE, LAENGE);
        UUID sued = einheit(t, s, "Dach Süd");
        UUID carport = einheit(t, s, "Carport");
        UUID wr1 = messpunkt(t, s, "Kaco 1");
        UUID wr2 = messpunkt(t, s, "Kaco 2");
        zuordnen(t, sued, wr1);
        zuordnen(t, carport, wr2);
        when(lage.fuer(any())).thenReturn(new LageDto("aktuell", Instant.now(), Instant.now(), Instant.now(), null,
                null, null, null, null));
        for (int i = 0; i < 7; i++) {
            LocalDate d = gestern().minusDays(i);
            erwartung(t, s, sued, d, 50.0);
            erwartung(t, s, carport, d, 50.0);
            stunden(t, s, wr1, d, 50.0);
            stunden(t, s, wr2, d, 30.0);
        }

        lauf(t, stundenbeginn());

        assertThat(root.queryForObject("SELECT count(*) FROM pv_befund WHERE site_id = ?", Integer.class, s))
                .as("nur der Carport").isEqualTo(1);
        var b = root.queryForMap("SELECT art, einheit_id, zustand, verlust_kwh FROM pv_befund WHERE site_id = ?", s);
        assertThat(b.get("art")).isEqualTo("unter_erwartung");
        assertThat(b.get("einheit_id")).isEqualTo(carport);
        assertThat(((Number) b.get("verlust_kwh")).doubleValue()).as("erwartet 350 kWh, gemessen 210 kWh")
                .isCloseTo(140.0, within(0.5));

        root.update("DELETE FROM telemetry_v2_rollup_1h WHERE entity_id = ?", wr2.toString());
        for (int i = 0; i < 7; i++) {
            stunden(t, s, wr2, gestern().minusDays(i), 50.0);
        }
        lauf(t, stundenbeginn().plusSeconds(3600 * 24));

        assertThat(root.queryForObject("SELECT zustand FROM pv_befund WHERE site_id = ?", String.class, s))
                .isEqualTo("behoben");
    }

    private void lauf(UUID mandant, Instant jetzt) {
        TenantContext.set(mandant);
        try {
            dienst.lauf(jetzt);
        } finally {
            TenantContext.clear();
        }
    }

    private static UUID einheit(UUID t, UUID s, String name) {
        return root.queryForObject("INSERT INTO register_einheit (tenant_id, site_id, art, bezeichnung, "
                + "inbetriebnahme, leistung_kwp, bestaetigt_am) VALUES (?, ?, 'pv', ?, '2020-01-01', 10, now()) "
                + "RETURNING id", UUID.class, t, s, name);
    }

    private static UUID messpunkt(UUID t, UUID s, String label) {
        return root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label) "
                + "VALUES (?, ?, 'pv-generation', ?) RETURNING id", UUID.class, t, s, label);
    }

    private static void zuordnen(UUID t, UUID einheit, UUID mp) {
        root.update("INSERT INTO einheit_geraet (tenant_id, einheit_id, measurement_point_id) VALUES (?, ?, ?)", t,
                einheit, mp);
    }

    private static void erwartung(UUID t, UUID s, UUID einheit, LocalDate d, double kwh) {
        root.update("INSERT INTO solar_erwartung_einheit (day, tenant_id, site_id, einheit_id, model, lead_days, "
                + "erwartet_kwh, leistung_kwp) VALUES (?, ?, ?, ?, 'pv-physical', 1, ?, 10)", d, t, s, einheit, kwh);
    }

    private static void stunden(UUID t, UUID s, UUID mp, LocalDate d, double kwh) {
        List<Instant> hell = AnlagenCheckService.stundenDesTages(d).stream().filter(h -> SonnenStand.hoehe(BREITE,
                LAENGE, h.plus(Duration.ofMinutes(30))) > AnlagenCheckRegel.TAG_AB_GRAD).toList();
        for (Instant h : hell) {
            root.update("INSERT INTO telemetry_v2_rollup_1h (bucket, tenant_id, site_id, entity_id, channel, "
                    + "avg_value, min_value, max_value, last_value, n_samples) "
                    + "VALUES (?, ?, ?, ?, 'pv_power_kw', ?, 0, 0, 0, 720)",
                    Timestamp.from(h), t, s, mp.toString(), kwh / hell.size());
        }
    }
}
