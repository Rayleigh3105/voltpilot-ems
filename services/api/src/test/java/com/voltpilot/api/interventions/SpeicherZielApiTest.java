package com.voltpilot.api.interventions;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.TestKeycloak;
import com.voltpilot.api.consumers.ReplanClient;
import com.voltpilot.api.entities.EntityRegistryService;
import com.voltpilot.api.repo.BatteryControlRepository;
import com.voltpilot.api.repo.DeviceOverrideRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.BoxFaehigkeiten;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Auftrag: das Ziel setzen, ersetzen und beenden (sofort neu planen), nur angeboten, wo VoltPilot den Speicher steuert
 * und die Box das Ziel kann. Gegen echte Datenbank mit RLS und der neuen Migration.
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
@TestMethodOrder(MethodOrderer.MethodName.class)
class SpeicherZielApiTest {

    private static final UUID MANDANT = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-000000000002");
    private static final String BASE = "/api/v1/sites/" + SITE;

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @Container
    static final TestKeycloak KEYCLOAK = new TestKeycloak();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> "voltpilot_app");
        registry.add("spring.datasource.password", () -> "voltpilot_app_test_pw");
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        registry.add("spring.flyway.placeholders.appDbPassword", () -> "voltpilot_app_test_pw");
        String realm = KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot";
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> realm);
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> realm + "/protocol/openid-connect/certs");
    }

    @LocalServerPort
    int port;

    @Autowired
    TestRestTemplate rest;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    EntityRegistryService registry;

    @Autowired
    BoxFaehigkeiten faehigkeiten;

    @MockitoBean
    ReplanClient replan;

    /** Ein Rechendienst, der frei ist; die Wiederholung bei „besetzt“ prüft SpeicherZielRegelTest. */
    @BeforeEach
    void rechendienstFrei() {
        when(replan.angenommen(any())).thenReturn(true);
    }

    @Test
    void dasZielWirdGesetztErsetztUndBeendetUndPlantSofortNeu() {
        String token = token();
        Instant um17 = Instant.now().plus(Duration.ofHours(7)).truncatedTo(ChronoUnit.SECONDS);
        Map<String, Object> ziel = Map.of("kind", "speicher_ziel", "socPct", 80, "endsAt", um17.toString());

        // Die Speicher-Komponente entsteht aus den Stammdaten; die Dev-Seeds legen sie nicht an.
        imMandanten(() -> registry.bootstrap(SITE));

        // Ein Messkunde: kein Band, kein Ziel, keine Zeile.
        assertThat(eingriffe(token).get("zielBand")).isNull();
        assertThat(post(token, ziel).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat((List<?>) eingriffe(token).get("interventions")).isEmpty();
        verifyNoInteractions(replan);

        // Gesteuert, aber die Box kann das Ziel noch nicht: weiterhin nichts.
        UUID box = imMandanten(() -> {
            UUID device = jdbc.queryForObject(
                    "SELECT device_id FROM asset WHERE site_id = ? AND type = 'battery'", UUID.class, SITE);
            new BatteryControlRepository(jdbc).upsert(device, SITE,
                    BatteryControlRepository.State.of("gesteuert", true, true).orElseThrow());
            return device;
        });
        assertThat(eingriffe(token).get("zielBand")).isNull();

        imMandanten(() -> {
            faehigkeiten.record(box, Instant.now(), List.of("speicher_ziel"));
            return box;
        });
        assertThat(eingriffe(token).get("zielBand")).isNotNull();

        assertThat(post(token, Map.of("kind", "speicher_ziel", "socPct", 82, "endsAt", um17.toString()))
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        ResponseEntity<Map<String, Object>> gesetzt = post(token, ziel);
        assertThat(gesetzt.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(gesetzt.getBody().get("effectivePowerKw")).as("ein Ladestand ist kein kW-Sollwert").isNull();
        verify(replan, timeout(5000)).angenommen(SITE);
        assertThat(zeile(token)).satisfies(row -> {
            assertThat(row.get("kind")).isEqualTo("speicher_ziel");
            assertThat(row.get("targetValueKw")).isNull();
            assertThat(map(row.get("ziel")).get("erreichbarSocPct")).isNull();
        });
        assertThat(num(map(zeile(token).get("ziel")).get("socPct"))).isEqualTo(80);

        // „Im Plan“ kommt aus dem Fahrplan, sobald der Lauf das Ziel kennt.
        imMandanten(() -> jdbc.update("INSERT INTO schedule (time, tenant_id, site_id, plan_id, generated_at, "
                + "battery_kw, curtail_kw, ziel_bis, ziel_erreichbar_soc_pct, ziel_grund) "
                + "VALUES (now(), ?, ?, ?, now(), 0, 0, ?, 63.5, 'grenze_14a')",
                MANDANT, SITE, UUID.randomUUID(), Timestamp.from(um17)));
        assertThat(num(map(zeile(token).get("ziel")).get("erreichbarSocPct"))).isEqualTo(63.5);
        assertThat(map(zeile(token).get("ziel")).get("begrenztDurch")).isEqualTo("grenze_14a");
        // Der Lauf endet vor 17:00: die Ladezeit liegt hinter den bekannten Preisen.
        assertThat(map(zeile(token).get("ziel")).get("ladezeitFolgt")).isEqualTo(true);
        // Steht der Lauf an seinem Ende schon beim Ziel, folgt keine Ladezeit mehr.
        imMandanten(() -> jdbc.update("UPDATE schedule SET soc_pct = 80 WHERE site_id = ?", SITE));
        assertThat(map(zeile(token).get("ziel")).get("ladezeitFolgt")).isEqualTo(false);
        // Es zählt der neueste Lauf: einer ohne dieses Ziel nimmt die alte Zahl zurück.
        imMandanten(() -> jdbc.update("INSERT INTO schedule (time, tenant_id, site_id, plan_id, generated_at, "
                + "battery_kw, curtail_kw) VALUES (now(), ?, ?, ?, now() + interval '1 second', 0, 0)",
                MANDANT, SITE, UUID.randomUUID()));
        assertThat(map(zeile(token).get("ziel")).get("erreichbarSocPct")).isNull();

        // „Halten“ ersetzt das Ziel und plant neu.
        clearInvocations(replan);
        assertThat(post(token, Map.of("kind", "speicher_halten", "durationMinutes", 60)).getStatusCode())
                .isEqualTo(HttpStatus.OK);
        assertThat(zeile(token).get("kind")).isEqualTo("speicher_halten");
        verify(replan, timeout(5000)).angenommen(SITE);

        // „Smart“ beendet es sofort.
        assertThat(post(token, ziel).getStatusCode()).isEqualTo(HttpStatus.OK);
        clearInvocations(replan);
        delete(token, "/battery-override");
        assertThat((List<?>) eingriffe(token).get("interventions")).isEmpty();
        verify(replan, timeout(5000)).angenommen(SITE);

        // Die Pause beendet es auch, und solange sie läuft, gibt es kein neues.
        assertThat(post(token, ziel).getStatusCode()).isEqualTo(HttpStatus.OK);
        clearInvocations(replan);
        assertThat(rest.exchange(url(BASE + "/automation-pause"), HttpMethod.POST,
                new HttpEntity<>(Map.of("kind", "pause", "durationMinutes", 60), bearer(token)),
                new ParameterizedTypeReference<Map<String, Object>>() {}).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat((List<?>) eingriffe(token).get("interventions")).isEmpty();
        verify(replan, timeout(5000)).angenommen(any());
        assertThat(post(token, ziel).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        delete(token, "/automation-pause");
    }

    @Test
    void grenzenErsetzenFremdeAnlageEigeneRegelUndBeendeteSteuerung() {
        String token = token();
        JdbcTemplate root = new JdbcTemplate(new DriverManagerDataSource(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()));
        bereit();
        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        Instant um17 = jetzt.plus(Duration.ofHours(7));

        // 30 Minuten bis 24 Stunden.
        for (Instant bis : List.of(jetzt.plus(Duration.ofMinutes(20)), jetzt.plus(Duration.ofHours(25)))) {
            assertThat(post(token, ziel(80, bis)).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }

        // Ein neues Ziel ersetzt das alte, „Laden“ ersetzt das Ziel.
        assertThat(post(token, ziel(80, um17)).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(post(token, ziel(60, um17)).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(num(map(zeile(token).get("ziel")).get("socPct"))).isEqualTo(60);

        // Das Ziel geht nur über den Plan: es wird nie neu an die Box geschickt.
        DeviceOverrideRepository zeilen = new DeviceOverrideRepository(jdbc);
        assertThat(zeilen.dueForRenewal(root, Instant.now().plusSeconds(60)))
                .extracting(DeviceOverrideRepository.Renewal::kind).doesNotContain("speicher_ziel");

        assertThat(post(token, Map.of("kind", "speicher_laden", "powerKw", 2, "durationMinutes", 60))
                .getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(zeile(token).get("kind")).isEqualTo("speicher_laden");
        delete(token, "/battery-override");

        // Fremde Anlage: weder setzen noch beenden.
        UUID fremd = root.queryForObject("INSERT INTO site (tenant_id, name) VALUES (?, 'Fremd') RETURNING id",
                UUID.class, UUID.fromString("10000000-0000-0000-0000-000000000001"));
        for (HttpMethod methode : List.of(HttpMethod.POST, HttpMethod.DELETE)) {
            assertThat(rest.exchange(url("/api/v1/sites/" + fremd + "/battery-override"), methode,
                    new HttpEntity<>(ziel(80, um17), bearer(token)),
                    new ParameterizedTypeReference<Map<String, Object>>() {}).getStatusCode())
                    .as(methode.name()).isEqualTo(HttpStatus.NOT_FOUND);
        }

        // Hält eine eigene Regel den Speicher, plant der Optimierer ihn nicht: kein Angebot.
        root.update("INSERT INTO flow_claim (entity_id, command, tenant_id, site_id, flow_id, flow_version, flow_name) "
                + "SELECT id, 'setpoint_kw', tenant_id, site_id, gen_random_uuid(), 1, 'Eigene Regel' "
                + "FROM measurement_point WHERE site_id = ? AND entity_type = 'battery-hybrid'", SITE);
        assertThat(eingriffe(token).get("zielBand")).isNull();
        assertThat(post(token, ziel(80, um17)).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        root.update("DELETE FROM flow_claim WHERE site_id = ?", SITE);

        // Wer die Steuerung anhält oder ruhen lässt, beendet das Ziel.
        assertThat(post(token, ziel(80, um17)).getStatusCode()).isEqualTo(HttpStatus.OK);
        // Die Dev-Anlage hat noch keinen Standort; ohne ihn lässt sich „Steuern“ nicht aufnehmen.
        root.update("INSERT INTO unternehmen (tenant_id, name, zeitzone) SELECT ?, 'Ziel GmbH', 'Europe/Berlin' "
                + "WHERE NOT EXISTS (SELECT 1 FROM unternehmen WHERE tenant_id = ?)", MANDANT, MANDANT);
        root.update("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) "
                + "SELECT ?, ?, id, DATE '2024-01-01' FROM standort WHERE tenant_id = ? LIMIT 1 "
                + "ON CONFLICT DO NOTHING", MANDANT, SITE, MANDANT);
        if (root.queryForObject("SELECT count(*) FROM anlage_standort WHERE site_id = ?", Integer.class, SITE) == 0) {
            UUID standort = root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, "
                    + "zeitzone, zustand) SELECT tenant_id, id, 'Werk Ziel', 'ST-Z', 'Europe/Berlin', 'aktiv' "
                    + "FROM unternehmen WHERE tenant_id = ? LIMIT 1 RETURNING id", UUID.class, MANDANT);
            root.update("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) "
                    + "VALUES (?, ?, ?, DATE '2024-01-01')", MANDANT, SITE, standort);
        }
        ResponseEntity<Map<String, Object>> aufgenommen = rest.exchange(url(BASE + "/funktionen/steuern"),
                HttpMethod.PUT, new HttpEntity<>(Map.of("aktion", "aufnehmen"), bearer(token)),
                new ParameterizedTypeReference<>() {});
        assertThat(aufgenommen.getStatusCode()).as(String.valueOf(aufgenommen.getBody())).isEqualTo(HttpStatus.OK);
        assertThat((List<?>) eingriffe(token).get("interventions"))
                .extracting(row -> map(row).get("kind")).doesNotContain("speicher_ziel");
    }

    /** Gesteuerter Speicher, dessen Box das Ziel beherrscht. */
    private void bereit() {
        imMandanten(() -> registry.bootstrap(SITE));
        imMandanten(() -> {
            UUID box = jdbc.queryForObject(
                    "SELECT device_id FROM asset WHERE site_id = ? AND type = 'battery'", UUID.class, SITE);
            new BatteryControlRepository(jdbc).upsert(box, SITE,
                    BatteryControlRepository.State.of("gesteuert", true, true).orElseThrow());
            faehigkeiten.record(box, Instant.now(), List.of("speicher_ziel"));
            jdbc.update("DELETE FROM device_override WHERE site_id = ?", SITE);
            return box;
        });
    }

    private static Map<String, Object> ziel(int socPct, Instant bis) {
        return Map.of("kind", "speicher_ziel", "socPct", socPct, "endsAt", bis.toString());
    }

    private <T> T imMandanten(java.util.function.Supplier<T> arbeit) {
        TenantContext.set(MANDANT);
        try {
            return arbeit.get();
        } finally {
            TenantContext.clear();
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) {
        return (Map<String, Object>) value;
    }

    private static double num(Object value) {
        return ((Number) value).doubleValue();
    }

    private Map<String, Object> zeile(String token) {
        List<?> rows = (List<?>) eingriffe(token).get("interventions");
        assertThat(rows).hasSize(1);
        return map(rows.get(0));
    }

    private Map<String, Object> eingriffe(String token) {
        return rest.exchange(url(BASE + "/interventions"), HttpMethod.GET, new HttpEntity<>(bearer(token)),
                new ParameterizedTypeReference<Map<String, Object>>() {}).getBody();
    }

    private ResponseEntity<Map<String, Object>> post(String token, Map<String, Object> body) {
        return rest.exchange(url(BASE + "/battery-override"), HttpMethod.POST, new HttpEntity<>(body, bearer(token)),
                new ParameterizedTypeReference<>() {});
    }

    private void delete(String token, String path) {
        assertThat(rest.exchange(url(BASE + path), HttpMethod.DELETE, new HttpEntity<>(bearer(token)),
                new ParameterizedTypeReference<Map<String, Object>>() {}).getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    private String url(String path) {
        return "http://localhost:" + port + path;
    }

    private static HttpHeaders bearer(String token) {
        HttpHeaders h = new HttpHeaders();
        h.setBearerAuth(token);
        h.setContentType(MediaType.APPLICATION_JSON);
        return h;
    }

    private static String token() {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "password");
        form.add("client_id", "voltpilot-api");
        form.add("client_secret", "voltpilot-api-dev-secret");
        form.add("username", "demo");
        form.add("password", "demo");
        form.add("scope", "openid");
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        @SuppressWarnings("unchecked")
        Map<String, Object> body = new TestRestTemplate().postForObject(
                KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot/protocol/openid-connect/token",
                new HttpEntity<>(form, headers), Map.class);
        return (String) body.get("access_token");
    }
}
