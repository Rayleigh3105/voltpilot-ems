package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.consumers.ConsumerRuntimeStatusListener;
import com.voltpilot.api.entities.EntityRegistryPublisher;
import com.voltpilot.api.tenant.TenantContext;
import java.util.UUID;
import com.voltpilot.api.repo.ConsumerRuntimeStatusRepository;
import com.voltpilot.api.repo.DeviceRepository;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * End-to-end test of the steuerbare-Verbraucher surface (Increment 1) against a
 * REAL TimescaleDB + Keycloak: consumer CRUD, the capability intersection (§16),
 * optimistic versioning, the DELETE-while-connected guard, policy draft
 * versioning + validation, and RLS isolation (tenant A cannot read/write tenant
 * B). Auto-skips without Docker. The BERLIN dev-seed site (tenant A) has a
 * battery asset, so {@code consumer-options.hasStorage} is true there.
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
class ConsumerApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String BERLIN_SITE = "00000000-0000-0000-0000-000000000002";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @Container
    static final TestKeycloak KEYCLOAK = new TestKeycloak();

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
    DeviceRepository deviceRepository;

    @Autowired
    ConsumerRuntimeStatusRepository runtimeStatusRepository;

    @Autowired
    com.voltpilot.api.consumers.ConsumerRequirementLedgerWriter ledgerWriter;

    @Autowired
    com.voltpilot.api.rules.RuleEventWriter ruleEventWriter;

    @Autowired
    com.voltpilot.api.command.CommandLogWriter commandLogWriter;

    @Autowired
    com.voltpilot.api.repo.ConsumerRequirementStateRepository requirementStateRepository;


    @Autowired
    org.springframework.jdbc.core.JdbcTemplate jdbc;

    /**
     * Records every registry push so the test can assert the cycle-guard
     * limits actually ride it (D-9). Without this bean the provider is empty
     * and composePush's payload is discarded unchecked.
     */
    @TestConfiguration
    static class RecordingPublisherConfig {
        static final List<byte[]> PUSHES = new CopyOnWriteArrayList<>();

        @Bean
        EntityRegistryPublisher entityRegistryPublisher() {
            EntityRegistryPublisher pub = Mockito.mock(EntityRegistryPublisher.class);
            Mockito.when(pub.publishRegistry(Mockito.any(), Mockito.any(), Mockito.any(),
                    Mockito.any())).thenAnswer(inv -> {
                        PUSHES.add(inv.getArgument(3));
                        return true;
                    });
            return pub;
        }
    }

    @Test
    void optionsAreCapabilityAndContextFiltered() {
        Map<String, Object> options = getMap("/api/v1/sites/" + BERLIN_SITE + "/consumer-options",
                token("demo", "demo"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> types = (List<Map<String, Object>>) options.get("types");
        assertThat(types).extracting(t -> t.get("type"))
                .contains("wallbox", "heating-rod", "pump", "generic-load")
                .doesNotContain("battery-hybrid", "grid-meter", "house-load");
        // generic-load has no setpoint_kw -> only on_off (never stepped/continuous).
        Map<String, Object> generic = types.stream()
                .filter(t -> "generic-load".equals(t.get("type"))).findFirst().orElseThrow();
        @SuppressWarnings("unchecked")
        List<String> genericKinds = (List<String>) generic.get("controlKinds");
        assertThat(genericKinds).containsExactly("on_off");
        Map<String, Object> wallbox = types.stream()
                .filter(t -> "wallbox".equals(t.get("type"))).findFirst().orElseThrow();
        @SuppressWarnings("unchecked")
        List<String> wallboxKinds = (List<String>) wallbox.get("controlKinds");
        assertThat(wallboxKinds).contains("continuous");
        assertThat((List<?>) options.get("signals")).isNotEmpty();
        assertThat((List<?>) options.get("intents")).hasSize(4);
        assertThat(options.get("hasStorage")).isEqualTo(Boolean.TRUE);
    }

    @Test
    void draftConsumerNeverClaimsALiveState() {
        String tok = token("demo", "demo");
        Map<String, Object> c = create(tok, Map.of(
                "type", "heating-rod", "name", "Heizstab Keller",
                "ratedPowerKw", 3.0, "controlKind", "on_off"));
        assertThat(c.get("connection")).isEqualTo("disconnected");
        assertThat(c.get("controlActivation")).isEqualTo("not_activated");
        assertThat(c.get("typeLabel")).isEqualTo("Heizstab");
        assertThat(c.get("version")).isEqualTo(1);
        assertThat(c.get("hasDraftPolicy")).isEqualTo(Boolean.FALSE);
        // An unconnected draft is deletable (returns the site to its prior state).
        String id = (String) c.get("id");
        assertThat(delete(tok, id).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    @Test
    void aCustomerValueCannotWidenTheHardwareCapability() {
        // generic-load cannot do continuous (no setpoint_kw) -> 422, never silently allowed.
        ResponseEntity<Map<String, Object>> res = post(token("demo", "demo"),
                "/api/v1/sites/" + BERLIN_SITE + "/consumers",
                Map.of("type", "generic-load", "ratedPowerKw", 2.0, "controlKind", "continuous"));
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat((String) res.getBody().get("message")).contains("Regelart");
    }

    @Test
    void connectedConsumerIsGuardedAgainstDeletion() {
        String tok = token("demo", "demo");
        Map<String, Object> c = create(tok, Map.of(
                "type", "wallbox", "name", "Wallbox verbunden", "ratedPowerKw", 11.0,
                "controlKind", "continuous", "edgeSourceId", "edge-src-conn-1"));
        assertThat(c.get("connection")).isEqualTo("connected");
        ResponseEntity<Map<String, Object>> del = delete(tok, (String) c.get("id"));
        assertThat(del.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat((String) del.getBody().get("message")).contains("verbunden");
    }

    @Test
    void patchIsOptimisticOverVersion() {
        String tok = token("demo", "demo");
        Map<String, Object> c = create(tok, Map.of(
                "type", "pump", "name", "Stallpumpe", "ratedPowerKw", 2.2, "controlKind", "on_off"));
        String id = (String) c.get("id");
        // A stale expectedVersion is refused.
        assertThat(patch(tok, id, Map.of("name", "Neu", "expectedVersion", 99)).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        // The current version succeeds and bumps.
        ResponseEntity<Map<String, Object>> ok = patch(tok, id,
                Map.of("name", "Stallpumpe Hof", "expectedVersion", 1));
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(ok.getBody().get("version")).isEqualTo(2);
        assertThat(ok.getBody().get("name")).isEqualTo("Stallpumpe Hof");
    }

    @Test
    void policyDraftsValidateAndVersion() {
        String tok = token("demo", "demo");
        Map<String, Object> c = create(tok, Map.of(
                "type", "heating-rod", "name", "Heizstab Regel", "ratedPowerKw", 3.0,
                "controlKind", "on_off"));
        String id = (String) c.get("id");
        String base = "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id + "/policy";

        // No policy yet -> 204.
        assertThat(rest.exchange(url(base), HttpMethod.GET, new HttpEntity<>(bearer(tok)),
                String.class).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

        // A valid heater policy stores draft v1; the entity_id is stamped from the path.
        Map<String, Object> req = Map.of("document", heaterPolicy("ignored-entity"));
        ResponseEntity<Map<String, Object>> v1 = put(tok, base, req);
        assertThat(v1.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(v1.getBody().get("version")).isEqualTo(1);
        assertThat(v1.getBody().get("lifecycle")).isEqualTo("draft");
        assertThat((String) v1.getBody().get("contentHash")).startsWith("sha256:");
        @SuppressWarnings("unchecked")
        Map<String, Object> stored = (Map<String, Object>) v1.getBody().get("document");
        assertThat(stored.get("entity_id")).isEqualTo(id);

        // Saving again creates a NEW draft version.
        ResponseEntity<Map<String, Object>> v2 = put(tok, base, req);
        assertThat(v2.getBody().get("version")).isEqualTo(2);

        // GET returns the latest, and the consumer now advertises a draft policy.
        Map<String, Object> latest = getMap(base, tok);
        assertThat(latest.get("version")).isEqualTo(2);
        assertThat(getMap("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id, tok)
                .get("hasDraftPolicy")).isEqualTo(Boolean.TRUE);
    }

    @Test
    void anInvalidPolicyIsRejectedWithAGermanMessage() {
        String tok = token("demo", "demo");
        Map<String, Object> c = create(tok, Map.of(
                "type", "heating-rod", "ratedPowerKw", 3.0, "controlKind", "on_off"));
        String base = "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + c.get("id") + "/policy";
        // must_run + grid_energy_policy=forbid is invalid (§10, E2).
        Map<String, Object> bad = Map.of("document", Map.of(
                "schema_version", "1.0", "entity_id", "x",
                "requirements", List.of(Map.of(
                        "id", "r", "kind", "fixed_window", "enforcement", "must_run",
                        "grid_energy_policy", "forbid",
                        "recurrence", Map.of("days", "daily", "from", "13:00", "to", "14:00"),
                        "target", Map.of("kind", "on_off", "value", true)))));
        ResponseEntity<Map<String, Object>> res = put(tok, base, bad);
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat((String) res.getBody().get("message")).isNotBlank();
    }

    @Test
    void consumersAreTenantScoped() {
        String tokA = token("demo", "demo");
        Map<String, Object> mine = create(tokA, Map.of(
                "type", "wallbox", "name", "Nur meine", "ratedPowerKw", 11.0,
                "controlKind", "continuous"));
        String id = (String) mine.get("id");

        String tokB = token("demo2", "demo2");
        // Tenant B cannot even see tenant A's site (RLS => 404 on every route).
        assertThat(rest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/consumers"), HttpMethod.GET,
                new HttpEntity<>(bearer(tokB)), String.class).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(rest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id),
                HttpMethod.GET, new HttpEntity<>(bearer(tokB)), String.class).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        ResponseEntity<Map<String, Object>> spoof = post(tokB,
                "/api/v1/sites/" + BERLIN_SITE + "/consumers",
                Map.of("type", "wallbox", "ratedPowerKw", 11.0));
        assertThat(spoof.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        // Tenant A still sees its own consumer.
        assertThat(getMap("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id, tokA).get("name"))
                .isEqualTo("Nur meine");
    }

    @Test
    void consumerScheduleServesTheNewestRunTenantScopedWithHonestEmptyState() throws Exception {
        String tokA = token("demo", "demo");
        // 1. Honest empty state: no stored run -> a well-formed empty document,
        // never a 404 and never fabricated slots (the normal production state
        // while VOLTPILOT_V2_PLAN_SITES is empty).
        Map<String, Object> empty = getMap(
                "/api/v1/sites/" + BERLIN_SITE + "/consumer-schedule", tokA);
        assertThat(empty.get("planId")).isNull();
        assertThat(empty.get("generatedAt")).isNull();
        assertThat((List<?>) empty.get("entities")).isEmpty();

        // 2. A consumer entity (its label feeds the response) + two runs seeded
        // as the optimizer's trusted backend role (superuser, tenant stamped -
        // the weather-collector pattern the shadow writer uses).
        Map<String, Object> c = create(tokA, Map.of(
                "type", "pump", "name", "Stallpumpe", "ratedPowerKw", 2.2,
                "controlKind", "on_off"));
        String entityId = (String) c.get("id");
        String tenantA = "00000000-0000-0000-0000-000000000001";
        java.util.UUID oldPlan = java.util.UUID.randomUUID();
        java.util.UUID newPlan = java.util.UUID.randomUUID();
        java.time.Instant oldRun = java.time.Instant.parse("2026-08-10T11:45:00Z");
        java.time.Instant newRun = java.time.Instant.parse("2026-08-10T12:00:00Z");
        java.time.Instant slot0 = java.time.Instant.parse("2026-08-10T12:00:00Z");
        java.time.Instant slot1 = java.time.Instant.parse("2026-08-10T12:15:00Z");
        try (java.sql.Connection conn = java.sql.DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                java.sql.Statement st = conn.createStatement()) {
            for (Object[] run : new Object[][] {
                    {oldPlan, oldRun}, {newPlan, newRun}}) {
                st.executeUpdate("INSERT INTO site_plan_run (plan_id, tenant_id, site_id, "
                        + "generated_at, horizon_slots, slot_minutes) VALUES ('" + run[0]
                        + "', '" + tenantA + "', '" + BERLIN_SITE + "', '" + run[1]
                        + "', 96, 15)");
            }
            // The superseded run says OFF; the newest run says ON - the
            // endpoint must serve ONLY the newest.
            st.executeUpdate("INSERT INTO entity_plan_slot (time, tenant_id, site_id, "
                    + "plan_id, generated_at, entity_id, command, target_value, reason_code, "
                    + "requirement_id) VALUES ('" + slot0 + "', '" + tenantA + "', '"
                    + BERLIN_SITE + "', '" + oldPlan + "', '" + oldRun + "', '" + entityId
                    + "', 'on_off', 0, NULL, NULL)");
            st.executeUpdate("INSERT INTO entity_plan_slot (time, tenant_id, site_id, "
                    + "plan_id, generated_at, entity_id, command, target_value, reason_code, "
                    + "requirement_id) VALUES ('" + slot0 + "', '" + tenantA + "', '"
                    + BERLIN_SITE + "', '" + newPlan + "', '" + newRun + "', '" + entityId
                    + "', 'on_off', 1, 'fixed_window', 'pump-daily'), ('" + slot1 + "', '"
                    + tenantA + "', '" + BERLIN_SITE + "', '" + newPlan + "', '" + newRun
                    + "', '" + entityId + "', 'on_off', 1, 'optimizer_selected_low_cost', "
                    + "'pump-daily')");
        }

        // 3. The newest run, whole - label joined, slots ordered, reasons machine-readable.
        Map<String, Object> schedule = getMap(
                "/api/v1/sites/" + BERLIN_SITE + "/consumer-schedule", tokA);
        assertThat(schedule.get("planId")).isEqualTo(newPlan.toString());
        assertThat(schedule.get("slotMinutes")).isEqualTo(15);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> entities = (List<Map<String, Object>>) schedule.get("entities");
        assertThat(entities).hasSize(1);
        assertThat(entities.get(0).get("entityId")).isEqualTo(entityId);
        assertThat(entities.get(0).get("name")).isEqualTo("Stallpumpe");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> slots = (List<Map<String, Object>>) entities.get(0).get("slots");
        assertThat(slots).hasSize(2);
        assertThat(slots.get(0).get("command")).isEqualTo("on_off");
        assertThat(slots.get(0).get("reasonCode")).isEqualTo("fixed_window");
        assertThat(slots.get(1).get("reasonCode")).isEqualTo("optimizer_selected_low_cost");
        assertThat(slots.get(1).get("requirementId")).isEqualTo("pump-daily");

        // 4. RLS: tenant B gets 404 on the same route, never data.
        assertThat(rest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/consumer-schedule"),
                HttpMethod.GET, new HttpEntity<>(bearer(token("demo2", "demo2"))),
                String.class).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void consumersHeartbeatIsIngestedTenantScopedAndCycleLimitsRideTheRegistryPush() {
        String tok = token("demo", "demo");
        String device = "00000000-0000-0000-0000-000000000003"; // BERLIN seed inverter
        Map<String, Object> c = create(tok, Map.of(
                "type", "heating-rod", "name", "Heizstab Statusbad",
                "ratedPowerKw", 3.0, "controlKind", "on_off",
                "minOnSeconds", 120, "minOffSeconds", 180, "maxStartsPerDay", 8));
        String id = (String) c.get("id");
        try {
            // The CRUD echoes the cycle-guard bounds ...
            assertThat(c.get("minOnSeconds")).isEqualTo(120);
            assertThat(c.get("minOffSeconds")).isEqualTo(180);
            assertThat(c.get("maxStartsPerDay")).isEqualTo(8);
            // ... and they ride the registry push as guards.limits (D-9), so
            // the edge's temporal cycle guard learns them.
            assertThat(RecordingPublisherConfig.PUSHES).isNotEmpty();
            String push = new String(RecordingPublisherConfig.PUSHES
                    .get(RecordingPublisherConfig.PUSHES.size() - 1), StandardCharsets.UTF_8);
            assertThat(push).contains(id)
                    .contains("\"min_on_seconds\":120")
                    .contains("\"min_off_seconds\":180")
                    .contains("\"max_starts_per_day\":8");
            // vp-schalten-3s, Captain-Entscheid C: ein Heizstab ist eine einfache Last - die Cloud erklärt, dass
            // ein Handeingriff die Mindestzeiten überspringt (HandeingriffSchutzzeiten).
            assertThat(limitsIm(push, id).path("manual_skips_min_times").asBoolean(false)).isTrue();

            // Honest empty state before any heartbeat: empty list, 204 single.
            ResponseEntity<List<Map<String, Object>>> empty = rest.exchange(
                    url("/api/v1/sites/" + BERLIN_SITE + "/consumer-status"), HttpMethod.GET,
                    new HttpEntity<>(bearer(tok)), new ParameterizedTypeReference<>() {});
            assertThat(empty.getBody()).isEmpty();
            assertThat(rest.exchange(
                    url("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id + "/status"),
                    HttpMethod.GET, new HttpEntity<>(bearer(tok)), String.class)
                    .getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

            // A heartbeat consumers block arrives (the pure listener parse +
            // the MQTT transport are proven elsewhere; here the REAL repos +
            // RLS carry it): known entity kept, a foreign id and an unknown
            // state word discarded.
            ConsumerRuntimeStatusListener listener = new ConsumerRuntimeStatusListener(
                    "tcp://localhost:1883", "", "", deviceRepository, runtimeStatusRepository,
                    ledgerWriter, ruleEventWriter, commandLogWriter);
            String topic = "ems/00000000-0000-0000-0000-000000000001/" + BERLIN_SITE + "/"
                    + device + "/status";
            String hb = "{\"tenant_id\":\"00000000-0000-0000-0000-000000000001\","
                    + "\"site_id\":\"" + BERLIN_SITE + "\",\"device_id\":\"" + device + "\","
                    + "\"ts\":\"2026-08-10T12:00:00Z\",\"consumers\":{"
                    + "\"" + id + "\":{\"state\":\"waiting\",\"reason_code\":\"guard_min_off\","
                    + "\"reason_until\":\"2026-08-10T12:03:00Z\","
                    + "\"requirement_progress\":{\"runtime_seconds_today\":600,\"starts_today\":2}},"
                    + "\"99999999-0000-0000-0000-000000000009\":{\"state\":\"waiting\"}}}";
            listener.handle(topic, hb.getBytes(StandardCharsets.UTF_8));

            ResponseEntity<List<Map<String, Object>>> list = rest.exchange(
                    url("/api/v1/sites/" + BERLIN_SITE + "/consumer-status"), HttpMethod.GET,
                    new HttpEntity<>(bearer(tok)), new ParameterizedTypeReference<>() {});
            assertThat(list.getBody()).hasSize(1);
            Map<String, Object> st = list.getBody().get(0);
            assertThat(st.get("entityId")).isEqualTo(id);
            assertThat(st.get("state")).isEqualTo("waiting");
            assertThat(st.get("reasonCode")).isEqualTo("guard_min_off");
            // vp-schalten-3s: wann die Mindestpause endet - das Portal sagt damit, ab wann geschaltet wird.
            assertThat(st.get("reasonUntil")).isEqualTo("2026-08-10T12:03:00Z");
            assertThat(st.get("confirmed")).isNull(); // tri-state: no evidence
            assertThat(st.get("runtimeSecondsToday")).isEqualTo(600);
            assertThat(st.get("startsToday")).isEqualTo(2);

            // Wholesale replace: the next heartbeat's truth wins outright.
            String hb2 = hb.replace("\"state\":\"waiting\",\"reason_code\":\"guard_min_off\","
                    + "\"reason_until\":\"2026-08-10T12:03:00Z\",",
                    "\"state\":\"running_optimized\",\"actual_kw\":2.9,\"confirmed\":true,");
            listener.handle(topic, hb2.getBytes(StandardCharsets.UTF_8));
            Map<String, Object> st2 = getMap(
                    "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id + "/status", tok);
            assertThat(st2.get("state")).isEqualTo("running_optimized");
            assertThat(st2.get("reasonCode")).isNull();
            assertThat(st2).doesNotContainKey("reasonUntil");
            assertThat(st2.get("actualKw")).isEqualTo(2.9);
            assertThat(st2.get("confirmed")).isEqualTo(Boolean.TRUE);

            // RLS: tenant B gets 404 on the same routes, never data.
            assertThat(rest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/consumer-status"),
                    HttpMethod.GET, new HttpEntity<>(bearer(token("demo2", "demo2"))),
                    String.class).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        } finally {
            delete(tok, id);
        }
    }

    /** guards.limits einer Entität aus einem Registry-Push. */
    private static com.fasterxml.jackson.databind.JsonNode limitsIm(String push, String entityId) {
        try {
            for (com.fasterxml.jackson.databind.JsonNode e : new com.fasterxml.jackson.databind.ObjectMapper()
                    .readTree(push).path("entities")) {
                if (entityId.equals(e.path("entity_id").asText())) {
                    return e.path("guards").path("limits");
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        throw new AssertionError("Entität " + entityId + " fehlt im Push");
    }

    /**
     * vp-schalten-3s, Captain-Entscheid C - die andere Seite: an einem Gerät mit Motor oder Verdichter (Pumpe,
     * Wärmepumpe) halten die Mindestzeiten auch einen Handeingriff; der Push trägt keine Erklärung.
     */
    @Test
    void anEinerPumpeHaltenDieMindestzeitenAuchVonHand() {
        String tok = token("demo", "demo");
        Map<String, Object> c = create(tok, Map.of(
                "type", "pump", "name", "Zirkulationspumpe", "ratedPowerKw", 0.4, "controlKind", "on_off",
                "minOnSeconds", 300, "minOffSeconds", 300));
        String id = (String) c.get("id");
        try {
            String push = new String(RecordingPublisherConfig.PUSHES
                    .get(RecordingPublisherConfig.PUSHES.size() - 1), StandardCharsets.UTF_8);
            com.fasterxml.jackson.databind.JsonNode limits = limitsIm(push, id);
            assertThat(limits.path("min_on_seconds").asInt()).isEqualTo(300);
            assertThat(limits.has("manual_skips_min_times")).isFalse();
        } finally {
            delete(tok, id);
        }
    }

    @Test
    void theDeadlineDutyRidesTheRegistryPushAndPauseDropsIt() {
        // Verbrauchssteuerung Inkrement 6 (D-20): the ACTIVE policy's
        // required_by_deadline duty rides the registry push as the additive
        // flex_requirements block - resolved power + command included - and a
        // PAUSED consumer drops out (the edge fallback must never self-start a
        // paused device). Real DB: proves the compose SQL + the lifecycle
        // re-push wiring.
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        Map<String, Object> c = create(tok, Map.of(
                "type", "generic-load", "name", "Stallpumpe Fallback",
                "ratedPowerKw", 2.2, "controlKind", "on_off"));
        String id = (String) c.get("id");
        String base = "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id;
        try {
            patch(tok, id, Map.of("enabled", true));
            put(tok, base + "/policy", Map.of("document", Map.of(
                    "schema_version", "1.0", "entity_id", id, "timezone", "Europe/Berlin",
                    "requirements", List.of(Map.of(
                            "id", "pump-daily-hour", "kind", "flexible_task",
                            "enforcement", "required_by_deadline",
                            "recurrence", Map.of("days", "daily", "from", "00:00", "to", "24:00"),
                            "demand", Map.of("runtime_minutes", 60, "contiguous", true),
                            "target", Map.of("kind", "on_off", "value", true))))));
            // A DRAFT policy never reaches the push (only ACTIVE composes).
            patch(tok, id, Map.of("minOffSeconds", 45));
            assertThat(lastPush()).contains(id).doesNotContain("flex_requirements");

            // Activation is flag-gated in this context; make the policy ACTIVE
            // the ledger-test way, then re-push via another profile touch.
            TenantContext.set(tenantA);
            try {
                jdbc.update("UPDATE consumer_policy SET lifecycle='active' WHERE entity_id = ?",
                        UUID.fromString(id));
            } finally {
                TenantContext.clear();
            }
            patch(tok, id, Map.of("minOffSeconds", 60));
            assertThat(lastPush()).contains("\"flex_requirements\"")
                    .contains("\"id\":\"pump-daily-hour\"")
                    .contains("\"days\":\"daily\"")
                    .contains("\"from\":\"00:00\"")
                    .contains("\"to\":\"24:00\"")
                    .contains("\"runtime_minutes\":60")
                    .contains("\"power_kw\":2.2")
                    .contains("\"command\":\"on_off\"")
                    .contains("\"timezone\":\"Europe/Berlin\"");

            // PAUSE re-pushes on its own (Inkrement 6) and the paused
            // consumer's duty drops out of the compose (enabled=false).
            assertThat(post(tok, base + "/pause", Map.of()).getStatusCode())
                    .isEqualTo(HttpStatus.OK);
            assertThat(lastPush()).contains(id).doesNotContain("flex_requirements");
        } finally {
            delete(tok, id);
        }
    }

    /**
     * Ein I/O-Modul (Ebyte M31) ist EIN Gerät, seine Relais-Ausgänge schalten je
     * einen eigenen Verbraucher: die Bindung an Modul + Ausgang wird geprüft
     * (fremdes Gerät 422, doppelt vergebener Ausgang 409, beides zugleich 400),
     * der Verbraucher gilt als verbunden mit der Relais-Bestätigungsstufe, das
     * Angebot nennt das Modul samt belegtem Ausgang, und der Registry-Push
     * trägt den zusammengesetzten Kanal-Treiber OHNE eigene Verbindung.
     * Das Modul selbst ist nie ein Verbraucher-Typ.
     */
    @Test
    void aConsumerIsBoundToOneOutputOfAnIoModuleAndRidesThePushAsAChannelDriver() {
        String tok = token("demo", "demo");
        UUID module = UUID.randomUUID();
        jdbcAsSuperuser("INSERT INTO measurement_point (id, tenant_id, site_id, role, label, "
                + "entity_type, communication, connection_json, capabilities, guard_config) VALUES ('"
                + module + "', '00000000-0000-0000-0000-000000000001', '" + BERLIN_SITE
                + "', 'consumer', 'I/O-Modul Technikraum', 'io-module', 'ebyte_modbus_tcp', "
                + "'{\"ip\":\"192.168.3.50\",\"port\":502,\"unit_id\":1}', "
                + "'{\"measure\":[]}', '{\"failsafe\":{\"behavior\":\"measure-only\"}}')");
        String rodId = null;
        try {
            Map<String, Object> rod = create(tok, Map.of(
                    "type", "heating-rod", "name", "Heizstab an DO3", "ratedPowerKw", 3.0,
                    "controlKind", "on_off", "ioEntityId", module.toString(), "ioChannel", 3));
            rodId = (String) rod.get("id");
            assertThat(rod.get("connection")).isEqualTo("connected");
            assertThat(rod.get("confirmationChannel")).isEqualTo("relay_state");
            assertThat(rod.get("ioEntityId")).isEqualTo(module.toString());
            assertThat(rod.get("ioChannel")).isEqualTo(3);

            // The push composes the channel driver - and the consumer carries no
            // transport of its own.
            String push = lastPush();
            assertThat(push).contains("\"io_entity_id\":\"" + module + "\"")
                    .contains("\"communication\":\"ebyte_modbus_tcp\"")
                    .contains("\"channel\":3");

            // One output switches at most ONE load.
            ResponseEntity<Map<String, Object>> twice = post(tok,
                    "/api/v1/sites/" + BERLIN_SITE + "/consumers", Map.of(
                            "type", "pump", "ratedPowerKw", 1.0, "controlKind", "on_off",
                            "ioEntityId", module.toString(), "ioChannel", 3));
            assertThat(twice.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
            assertThat((String) twice.getBody().get("message")).contains("Ausgang 3");

            // Only an I/O module of THIS site is a valid target.
            ResponseEntity<Map<String, Object>> foreign = post(tok,
                    "/api/v1/sites/" + BERLIN_SITE + "/consumers", Map.of(
                            "type", "pump", "ratedPowerKw", 1.0, "controlKind", "on_off",
                            "ioEntityId", rodId, "ioChannel", 4));
            assertThat(foreign.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);

            // One switching path per consumer, never two.
            ResponseEntity<Map<String, Object>> both = post(tok,
                    "/api/v1/sites/" + BERLIN_SITE + "/consumers", Map.of(
                            "type", "pump", "ratedPowerKw", 1.0, "controlKind", "on_off",
                            "ioEntityId", module.toString(), "ioChannel", 4,
                            "edgeSourceId", "edge-src-io-both"));
            assertThat(both.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

            // The options name the module and its taken output; the module is
            // never offered as a consumer type itself.
            Map<String, Object> options = getMap(
                    "/api/v1/sites/" + BERLIN_SITE + "/consumer-options", tok);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> modules = (List<Map<String, Object>>) options.get("ioModules");
            Map<String, Object> m = modules.stream()
                    .filter(x -> module.toString().equals(x.get("entityId"))).findFirst().orElseThrow();
            assertThat(m.get("label")).isEqualTo("I/O-Modul Technikraum");
            assertThat(m.get("outputs")).as("never a guessed output count").isNull();
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> used = (List<Map<String, Object>>) m.get("used");
            assertThat(used).singleElement().satisfies(u -> {
                assertThat(u.get("channel")).isEqualTo(3);
                assertThat(u.get("consumerName")).isEqualTo("Heizstab an DO3");
            });
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> types = (List<Map<String, Object>>) options.get("types");
            assertThat(types).extracting(t -> t.get("type")).doesNotContain("io-module");

            // Once the box reports the stack (di_k/do_k telemetry), the options
            // know the output count and the state route shows every channel with
            // the consumer that switches it.
            StringBuilder rows = new StringBuilder();
            for (int k = 1; k <= 8; k++) {
                if (rows.length() > 0) {
                    rows.append(", ");
                }
                rows.append("(now(), now(), '00000000-0000-0000-0000-000000000001', '")
                        .append(BERLIN_SITE).append("', '00000000-0000-0000-0000-000000000003', '")
                        .append(module).append("', 'do_").append(k).append("', ")
                        .append(k == 3 ? 1 : 0).append("), (now(), now(), ")
                        .append("'00000000-0000-0000-0000-000000000001', '").append(BERLIN_SITE)
                        .append("', '00000000-0000-0000-0000-000000000003', '").append(module)
                        .append("', 'di_").append(k).append("', ").append(k == 1 ? 1 : 0).append(")");
            }
            jdbcAsSuperuser("INSERT INTO telemetry_v2 (time, received_at, tenant_id, site_id, "
                    + "device_id, entity_id, channel, value) VALUES " + rows);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> reported = (List<Map<String, Object>>) getMap(
                    "/api/v1/sites/" + BERLIN_SITE + "/consumer-options", tok).get("ioModules");
            assertThat(reported.stream().filter(x -> module.toString().equals(x.get("entityId")))
                    .findFirst().orElseThrow().get("outputs")).isEqualTo(8);
            Map<String, Object> zustand = getMap("/api/v1/sites/" + BERLIN_SITE + "/io-modules/"
                    + module + "/zustand", tok);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> ins = (List<Map<String, Object>>) zustand.get("inputs");
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> outs = (List<Map<String, Object>>) zustand.get("outputs");
            assertThat(ins).hasSize(8);
            assertThat(ins.get(0).get("on")).isEqualTo(Boolean.TRUE);
            assertThat(ins.get(1).get("on")).isEqualTo(Boolean.FALSE);
            assertThat(outs).hasSize(8);
            assertThat(outs.get(2).get("on")).isEqualTo(Boolean.TRUE);
            assertThat(outs.get(2).get("consumerName")).isEqualTo("Heizstab an DO3");
            assertThat(outs.get(0).get("consumerId")).isNull();
            assertThat(zustand.get("receivedAt")).isNotNull();
            // An output binding IS a connection: the manual override is accepted
            // (not 409 "noch nicht verbunden") and recorded.
            ResponseEntity<Map<String, Object>> manual = post(tok, "/api/v1/sites/" + BERLIN_SITE
                    + "/consumers/" + rodId + "/override",
                    Map.of("action", "start", "durationMinutes", 30));
            assertThat(manual.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(manual.getBody().get("applied")).isEqualTo(Boolean.TRUE);
            assertThat(rest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + rodId
                    + "/override"), HttpMethod.DELETE, new HttpEntity<>(bearer(tok)), String.class)
                    .getStatusCode().is2xxSuccessful()).isTrue();

            // A foreign entity is not an I/O module: 404, never an empty module.
            assertThat(rest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/io-modules/" + rodId
                    + "/zustand"), HttpMethod.GET, new HttpEntity<>(bearer(tok)), String.class)
                    .getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

            // A channel consumer has no device of its own - deleting it frees
            // the output (the box switches it off when it leaves the registry).
            assertThat(delete(tok, rodId).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
            rodId = null;
            Map<String, Object> free = create(tok, Map.of(
                    "type", "pump", "name", "Pumpe an DO3", "ratedPowerKw", 1.0,
                    "controlKind", "on_off", "ioEntityId", module.toString(), "ioChannel", 3));
            assertThat(delete(tok, (String) free.get("id")).getStatusCode())
                    .isEqualTo(HttpStatus.NO_CONTENT);
        } finally {
            if (rodId != null) {
                delete(tok, rodId);
            }
            jdbcAsSuperuser("DELETE FROM telemetry_v2 WHERE entity_id = '" + module + "'");
            jdbcAsSuperuser("DELETE FROM consumer_profile WHERE io_entity_id = '" + module + "'");
            jdbcAsSuperuser("DELETE FROM measurement_point WHERE id = '" + module + "'");
        }
    }

    private String lastPush() {
        assertThat(RecordingPublisherConfig.PUSHES).isNotEmpty();
        return new String(RecordingPublisherConfig.PUSHES
                .get(RecordingPublisherConfig.PUSHES.size() - 1), StandardCharsets.UTF_8);
    }

    @Test
    void fulfilmentLedgerIsDerivedFromConfirmedTelemetryAndReadPerConsumer() {
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        String device = "00000000-0000-0000-0000-000000000003"; // BERLIN seed inverter
        Map<String, Object> c = create(tok, Map.of(
                "type", "heating-rod", "name", "Heizstab Ledger", "ratedPowerKw", 3.0,
                "controlKind", "on_off"));
        String id = (String) c.get("id");
        try {
            dailyHourTask(tok, tenantA, id, "relay_state");

            // Honest empty state before any evidence.
            @SuppressWarnings("unchecked")
            Map<String, Object> before = getMap("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id
                    + "/fulfillment", tok);
            assertThat((List<?>) before.get("tasks")).isEmpty();

            // A heartbeat with 90 min of CONFIRMED relay runtime -> fulfilled by
            // runtime, energy ASSUMED (Nennleistung × Zeit = 3.0 kW × 1.5 h).
            ConsumerRuntimeStatusListener listener = new ConsumerRuntimeStatusListener(
                    "tcp://localhost:1883", "", "", deviceRepository, runtimeStatusRepository,
                    ledgerWriter, ruleEventWriter, commandLogWriter);
            String topic = "ems/" + tenantA + "/" + BERLIN_SITE + "/" + device + "/status";
            String hb = "{\"tenant_id\":\"" + tenantA + "\",\"site_id\":\"" + BERLIN_SITE + "\","
                    + "\"device_id\":\"" + device + "\",\"ts\":\"2026-08-10T12:00:00Z\","
                    + "\"consumers\":{\"" + id + "\":{\"state\":\"running_optimized\","
                    + "\"confirmed\":true,\"requirement_progress\":"
                    + "{\"runtime_seconds_today\":5400,\"starts_today\":1}}}}";
            listener.handle(topic, hb.getBytes(StandardCharsets.UTF_8));

            Map<String, Object> t = onlyTask(tok, id);
            assertThat(t.get("requirementId")).isEqualTo("rod-daily-hour");
            assertThat(t.get("state")).isEqualTo("fulfilled");
            assertThat(t.get("energyConfirmation")).isEqualTo("assumed");
            assertThat(t.get("actualRuntimeSeconds")).isEqualTo(5400);
            assertThat(((Number) t.get("actualEnergyKwh")).doubleValue()).isEqualTo(4.5);
            assertThat(t.get("atRisk")).isEqualTo(Boolean.FALSE);

            // RLS: the foreign tenant sees 404, never the fulfilment.
            assertThat(rest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id
                            + "/fulfillment"), HttpMethod.GET,
                    new HttpEntity<>(bearer(token("demo2", "demo2"))), String.class)
                    .getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        } finally {
            removeLedgerConsumer(tok, tenantA, id);
        }
    }

    /**
     * Intent: a heartbeat whose energy is unknown is stored as unknown, never as 0, and costs no
     * other consumer of the site its row (bug: the NULL violated the column's NOT NULL, and the
     * failure dropped every consumer after it). Both everyday ways to an unknown energy come first
     * in the heartbeat: a metering rod whose task only counts runtime (nobody reads its power),
     * and a relay rod that has not run yet today.
     */
    @Test
    void unknownEnergyIsStoredAsUnknownAndKeepsTheOtherConsumersOfTheSite() {
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        String device = "00000000-0000-0000-0000-000000000003"; // BERLIN seed inverter
        List<String> ids = new ArrayList<>();
        try {
            for (String name : List.of("Heizstab misst", "Heizstab wartet", "Heizstab fertig")) {
                ids.add((String) create(tok, Map.of("type", "heating-rod", "name", name,
                        "ratedPowerKw", 3.0, "controlKind", "on_off")).get("id"));
            }
            String metering = ids.get(0);
            String waiting = ids.get(1);
            String done = ids.get(2);
            dailyHourTask(tok, tenantA, metering, "power_kw");
            dailyHourTask(tok, tenantA, waiting, "relay_state");
            dailyHourTask(tok, tenantA, done, "relay_state");

            String hb = "{\"tenant_id\":\"" + tenantA + "\",\"site_id\":\"" + BERLIN_SITE + "\","
                    + "\"device_id\":\"" + device + "\",\"ts\":\"2026-08-10T12:00:00Z\","
                    + "\"consumers\":{"
                    + "\"" + metering + "\":{\"state\":\"running_optimized\",\"actual_kw\":2.9,"
                    + "\"confirmed\":true,\"requirement_progress\":"
                    + "{\"runtime_seconds_today\":1800,\"starts_today\":1}},"
                    + "\"" + waiting + "\":{\"state\":\"waiting\",\"confirmed\":true,"
                    + "\"requirement_progress\":{\"runtime_seconds_today\":0,\"starts_today\":0}},"
                    + "\"" + done + "\":{\"state\":\"fulfilled\",\"confirmed\":true,"
                    + "\"requirement_progress\":{\"runtime_seconds_today\":5400,\"starts_today\":1}}}}";
            new ConsumerRuntimeStatusListener("tcp://localhost:1883", "", "", deviceRepository,
                    runtimeStatusRepository, ledgerWriter, ruleEventWriter, commandLogWriter)
                    .handle("ems/" + tenantA + "/" + BERLIN_SITE + "/" + device + "/status",
                            hb.getBytes(StandardCharsets.UTF_8));

            Map<String, Object> m = onlyTask(tok, metering);
            assertThat(m.get("actualRuntimeSeconds")).isEqualTo(1800);
            assertThat(m.get("actualEnergyKwh")).isNull();
            assertThat(m.get("energyConfirmation")).isNull();

            Map<String, Object> w = onlyTask(tok, waiting);
            assertThat(w.get("actualRuntimeSeconds")).isEqualTo(0);
            assertThat(w.get("actualEnergyKwh")).isNull();
            assertThat(w.get("energyConfirmation")).isNull();

            // 3.0 kW x 1.5 h: the consumer after them keeps its fulfilment and its energy.
            Map<String, Object> d = onlyTask(tok, done);
            assertThat(d.get("state")).isEqualTo("fulfilled");
            assertThat(((Number) d.get("actualEnergyKwh")).doubleValue()).isEqualTo(4.5);
        } finally {
            for (String id : ids) {
                removeLedgerConsumer(tok, tenantA, id);
            }
        }
    }

    /**
     * Enables the consumer with a DAILY flexible 60-min task, makes the policy ACTIVE and sets the
     * confirmation channel directly (activation is flag-gated; the ledger only needs an active
     * policy).
     */
    private void dailyHourTask(String tok, UUID tenant, String id, String confirmationChannel) {
        patch(tok, id, Map.of("enabled", true));
        put(tok, "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id + "/policy", Map.of(
                "document", Map.of("schema_version", "1.0", "entity_id", id,
                        "timezone", "Europe/Berlin", "requirements", List.of(Map.of(
                                "id", "rod-daily-hour", "kind", "flexible_task",
                                "enforcement", "required_by_deadline",
                                "recurrence", Map.of("days", "daily", "from", "00:00",
                                        "to", "24:00"),
                                "demand", Map.of("runtime_minutes", 60, "contiguous", true),
                                "target", Map.of("kind", "on_off", "value", true))))));
        TenantContext.set(tenant);
        try {
            jdbc.update("UPDATE consumer_policy SET lifecycle='active' WHERE entity_id = ?",
                    UUID.fromString(id));
            jdbc.update("UPDATE consumer_profile SET confirmation_channel = ? WHERE entity_id = ?",
                    confirmationChannel, UUID.fromString(id));
        } finally {
            TenantContext.clear();
        }
    }

    /** The one ledger task of a consumer, as the portal reads it. */
    private Map<String, Object> onlyTask(String tok, String id) {
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> tasks = (List<Map<String, Object>>) getMap("/api/v1/sites/"
                + BERLIN_SITE + "/consumers/" + id + "/fulfillment", tok).get("tasks");
        assertThat(tasks).hasSize(1);
        return tasks.get(0);
    }

    private void removeLedgerConsumer(String tok, UUID tenant, String id) {
        patch(tok, id, Map.of("enabled", false));
        TenantContext.set(tenant);
        try {
            jdbc.update("DELETE FROM consumer_requirement_state WHERE entity_id = ?",
                    UUID.fromString(id));
            jdbc.update("UPDATE consumer_policy SET lifecycle='retired' WHERE entity_id = ?",
                    UUID.fromString(id));
        } finally {
            TenantContext.clear();
        }
        delete(tok, id);
    }

    @Test
    void manualOverrideIsTtlBoundAuditedAndRlsFenced() {
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        UUID device = UUID.fromString("00000000-0000-0000-0000-000000000003");
        Map<String, Object> c = create(tok, Map.of(
                "type", "wallbox", "name", "Wallbox Eingriff", "ratedPowerKw", 11.0,
                "controlKind", "on_off"));
        String id = (String) c.get("id");
        String base = "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id + "/override";
        try {
            // Not connected yet -> 409.
            assertThat(post(tok, base, Map.of("action", "start", "durationMinutes", 30))
                    .getStatusCode()).isEqualTo(HttpStatus.CONFLICT);

            // Connect it (set the entity's gateway device directly).
            TenantContext.set(tenantA);
            try {
                jdbc.update("UPDATE measurement_point SET device_id = ? WHERE id = ?", device,
                        UUID.fromString(id));
            } finally {
                TenantContext.clear();
            }

            // Endzeit/Dauer PFLICHT: a start without either is 400.
            assertThat(post(tok, base, Map.of("action", "start")).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);

            // Start with a duration -> recorded, TTL-bound; with the control flag
            // OFF (this context) it is NOT pushed but honestly reported.
            ResponseEntity<Map<String, Object>> start = post(tok, base,
                    Map.of("action", "start", "durationMinutes", 30));
            assertThat(start.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(start.getBody().get("applied")).isEqualTo(Boolean.TRUE);
            assertThat(start.getBody().get("pushed")).isEqualTo(Boolean.FALSE);
            assertThat(start.getBody().get("kind")).isEqualTo("start");
            assertThat(start.getBody().get("endsAt")).isNotNull();

            // The active override is listed.
            ResponseEntity<List<Map<String, Object>>> list = rest.exchange(
                    url("/api/v1/sites/" + BERLIN_SITE + "/consumer-overrides"), HttpMethod.GET,
                    new HttpEntity<>(bearer(tok)), new ParameterizedTypeReference<>() {});
            assertThat(list.getBody()).hasSize(1);
            assertThat(list.getBody().get(0).get("entityId")).isEqualTo(id);

            // "Automatik fortsetzen" clears it.
            ResponseEntity<Map<String, Object>> resume = rest.exchange(url(base),
                    HttpMethod.DELETE, new HttpEntity<>(bearer(tok)),
                    new ParameterizedTypeReference<>() {});
            assertThat(resume.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(resume.getBody().get("kind")).isEqualTo("resume");
            ResponseEntity<List<Map<String, Object>>> gone = rest.exchange(
                    url("/api/v1/sites/" + BERLIN_SITE + "/consumer-overrides"), HttpMethod.GET,
                    new HttpEntity<>(bearer(tok)), new ParameterizedTypeReference<>() {});
            assertThat(gone.getBody()).isEmpty();

            // Audited: override_started + override_cleared exist.
            TenantContext.set(tenantA);
            try {
                Integer events = jdbc.queryForObject(
                        "SELECT count(*) FROM consumer_audit_event WHERE entity_id = ? "
                                + "AND event_type IN ('override_started','override_cleared')",
                        Integer.class, UUID.fromString(id));
                assertThat(events).isEqualTo(2);
            } finally {
                TenantContext.clear();
            }

            // RLS: the foreign tenant sees 404 on the override route.
            assertThat(rest.exchange(url(base), HttpMethod.POST,
                    new HttpEntity<>(Map.of("action", "start", "durationMinutes", 30),
                            bearer(token("demo2", "demo2"))), String.class)
                    .getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        } finally {
            TenantContext.set(tenantA);
            try {
                jdbc.update("DELETE FROM consumer_override WHERE entity_id = ?",
                        UUID.fromString(id));
                jdbc.update("UPDATE measurement_point SET device_id = NULL WHERE id = ?",
                        UUID.fromString(id));
            } finally {
                TenantContext.clear();
            }
            delete(tok, id);
        }
    }

    // --- helpers -------------------------------------------------------------

    private Map<String, Object> heaterPolicy(String entityId) {
        return Map.of(
                "schema_version", "1.0", "entity_id", entityId, "timezone", "Europe/Berlin",
                "requirements", List.of(
                        Map.of("id", "heater-noon", "kind", "fixed_window", "enforcement", "must_run",
                                "recurrence", Map.of("days", "daily", "from", "13:00", "to", "14:00"),
                                "target", Map.of("kind", "on_off", "value", true)),
                        Map.of("id", "heater-cheap", "kind", "reactive", "enforcement", "must_run",
                                "condition", Map.of("signal", "market.spot_price_ct_kwh",
                                        "operator", "lt", "value", 5),
                                "target", Map.of("kind", "on_off", "value", true))));
    }

    @Test
    void policyLifecycleRoutesAreHonestlyFlagGatedAndRlsFenced() {
        String tok = token("demo", "demo");
        Map<String, Object> c = create(tok, Map.of(
                "type", "heating-rod", "name", "Heizstab Lifecycle", "ratedPowerKw", 3.0,
                "controlKind", "on_off", "edgeSourceId", "edge-src-lifecycle-1"));
        String id = (String) c.get("id");
        String base = "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id;
        put(tok, base + "/policy", Map.of("document", heaterPolicy("ignored")));

        // This context runs with BOTH Inkrement-4 flags at their default OFF:
        // the options surface says so, and activation refuses HONESTLY (200
        // with activated:false) - the portal keeps "Steuerung noch nicht
        // aktiviert" (§16/§19).
        assertThat(getMap("/api/v1/sites/" + BERLIN_SITE + "/consumer-options", tok)
                .get("policyActivationEnabled")).isEqualTo(Boolean.FALSE);
        ResponseEntity<Map<String, Object>> activate = post(tok, base + "/policy/activate",
                Map.of());
        assertThat(activate.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(activate.getBody().get("activated")).isEqualTo(Boolean.FALSE);
        assertThat(activate.getBody().get("reason")).isEqualTo("activation_disabled");
        assertThat(getMap(base + "/policy", tok).get("lifecycle")).isEqualTo("draft");

        // The STOP paths work regardless of the flags (§16): pause flips the
        // Gesamtschalter off (no broker in this context -> published false)...
        ResponseEntity<Map<String, Object>> pause = post(tok, base + "/pause", Map.of());
        assertThat(pause.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(getMap(base, tok).get("enabled")).isEqualTo(Boolean.FALSE);
        // ...and deactivate answers the honest 409 while nothing is active.
        assertThat(post(tok, base + "/policy/deactivate", Map.of()).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        // resume is a START path and stays flag-gated.
        ResponseEntity<Map<String, Object>> resume = post(tok, base + "/resume", Map.of());
        assertThat(resume.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(resume.getBody().get("activated")).isEqualTo(Boolean.FALSE);

        // RLS: the foreign tenant sees 404 on every lifecycle route.
        String other = token("demo2", "demo2");
        for (String route : new String[] {"/policy/activate", "/policy/deactivate", "/pause",
                "/resume"}) {
            assertThat(post(other, base + route, Map.of()).getStatusCode())
                    .as(route).isEqualTo(HttpStatus.NOT_FOUND);
        }
    }

    /**
     * Das REGEL-PROTOKOLL Ende zu Ende (Einheitsmodell Stufe 5b): aus den
     * Wechseln des Herzschlags wird ein Verlauf, der Zähler steht je Regel, und
     * die Ehrlichkeitsregeln halten gegen die ECHTE Datenbank - die erste
     * Beobachtung erzeugt nichts, ein wiederholter Zustand erzeugt nichts, und
     * ein fremder Mandant sieht 404.
     */
    @Test
    void ruleEventsRecordOnlyTheChangesAndAreTenantScoped() {
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        String device = "00000000-0000-0000-0000-000000000003"; // BERLIN seed inverter
        Map<String, Object> c = create(tok, Map.of(
                "type", "heating-rod", "name", "Heizstab Protokoll", "ratedPowerKw", 3.0,
                "controlKind", "on_off"));
        String id = (String) c.get("id");
        String route = "/api/v1/sites/" + BERLIN_SITE + "/rule-events";
        ConsumerRuntimeStatusListener listener = new ConsumerRuntimeStatusListener(
                "tcp://localhost:1883", "", "", deviceRepository, runtimeStatusRepository,
                ledgerWriter, ruleEventWriter, commandLogWriter);
        String topic = "ems/" + tenantA + "/" + BERLIN_SITE + "/" + device + "/status";
        // Das Protokoll gehört der ANLAGE, und diese Klasse teilt sich eine -
        // jeder Herzschlag einer Nachbar-Prüfung schreibt hier mit. Wer
        // handgerechnete Erwartungen hat, RÄUMT den Verlauf vorher ab (die
        // Haus-Disziplin der Preis-Slots), sonst prüft er die Nachbarn mit.
        clearRuleProtocol(tenantA);
        try {
            patch(tok, id, Map.of("enabled", true));
            // Eine AKTIVE Verbraucher-Regel: sie ist die V-5-Zuordnung, über die
            // jedes Ereignis dieser Komponente seine Regel findet.
            put(tok, "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id + "/policy", Map.of(
                    "document", Map.of("schema_version", "1.0", "entity_id", id,
                            "timezone", "Europe/Berlin", "requirements", List.of(Map.of(
                                    "id", "rod-window", "kind", "flexible_task",
                                    "enforcement", "required_by_deadline",
                                    "recurrence", Map.of("days", "daily", "from", "00:00",
                                            "to", "24:00"),
                                    "demand", Map.of("runtime_minutes", 60, "contiguous", true),
                                    "target", Map.of("kind", "on_off", "value", true))))));
            TenantContext.set(tenantA);
            try {
                jdbc.update("UPDATE consumer_policy SET lifecycle='active' WHERE entity_id = ?",
                        UUID.fromString(id));
            } finally {
                TenantContext.clear();
            }

            // Vor dem ersten Herzschlag: wohlgeformt LEER, kein erfundener Zähler.
            Map<String, Object> leer = getMap(route, tok);
            assertThat((List<?>) leer.get("events")).isEmpty();
            assertThat((List<?>) leer.get("rules")).isEmpty();
            assertThat(leer.get("accuracySeconds")).isEqualTo(15);

            // 1. Herzschlag: die ERSTE Beobachtung ist kein Ereignis - aber der
            // Aufzeichnungs-Beginn wird gesetzt (sonst wäre eine 0 gelogen).
            listener.handle(topic, heartbeat(tenantA, device, id, "waiting",
                    "\"reason_code\":\"guard_min_off\"").getBytes(StandardCharsets.UTF_8));
            Map<String, Object> nachErst = getMap(route, tok);
            assertThat((List<?>) nachErst.get("events")).isEmpty();
            assertThat(nachErst.get("recordingSince")).isNotNull();

            // 2. Herzschlag: derselbe Zustand, nur ein anderer GRUND - kein Wechsel.
            listener.handle(topic, heartbeat(tenantA, device, id, "waiting",
                    "\"reason_code\":\"price_below_threshold\"").getBytes(StandardCharsets.UTF_8));
            assertThat((List<?>) getMap(route, tok).get("events")).isEmpty();

            // 3. Herzschlag: der Lauf beginnt - DAS ist ein Schaltvorgang.
            listener.handle(topic, heartbeat(tenantA, device, id, "running_optimized",
                    "\"actual_kw\":3.0").getBytes(StandardCharsets.UTF_8));
            // 4. Herzschlag: und endet wieder.
            listener.handle(topic, heartbeat(tenantA, device, id, "fulfilled", null)
                    .getBytes(StandardCharsets.UTF_8));

            Map<String, Object> voll = getMap(route, tok);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> events = (List<Map<String, Object>>) voll.get("events");
            assertThat(events).hasSize(2);
            // Neueste zuerst.
            assertThat(events.get(0).get("kind")).isEqualTo("gestoppt");
            assertThat(events.get(1).get("kind")).isEqualTo("gestartet");
            assertThat(events.get(1).get("state")).isEqualTo("running_optimized");
            assertThat(events.get(1).get("previousState")).isEqualTo("waiting");
            assertThat(((Number) events.get(1).get("actualKw")).doubleValue()).isEqualTo(3.0);
            // Die Zuordnung ist der Schnappschuss der aktiven Verbraucher-Regel.
            assertThat(events.get(1).get("ruleKind")).isEqualTo("rezept");
            assertThat(events.get(1).get("ruleRef")).isEqualTo(id);

            @SuppressWarnings("unchecked")
            List<Map<String, Object>> rules = (List<Map<String, Object>>) voll.get("rules");
            assertThat(rules).hasSize(1);
            assertThat(rules.get(0).get("ruleRef")).isEqualTo(id);
            assertThat(rules.get(0).get("lastSwitchedAt")).isNotNull();
            // Der Speicher hat HEUTE zu zeichnen begonnen, also wird der
            // Tageszähler NICHT behauptet - die Fläche sagt „seit HH:MM".
            assertThat(rules.get(0).get("switchedToday")).isNull();
            assertThat(voll.get("countsToday")).isEqualTo(Boolean.FALSE);

            // Ein Speicher, der den Tag ganz gesehen hat, DARF zählen: den
            // Beginn künstlich auf gestern setzen und erneut lesen.
            TenantContext.set(tenantA);
            try {
                jdbc.update("UPDATE rule_event_recording SET started_at = now() - interval '2 days' "
                        + "WHERE site_id = ?", UUID.fromString(BERLIN_SITE));
            } finally {
                TenantContext.clear();
            }
            Map<String, Object> spaeter = getMap(route, tok);
            assertThat(spaeter.get("countsToday")).isEqualTo(Boolean.TRUE);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> gezaehlt =
                    (List<Map<String, Object>>) spaeter.get("rules");
            assertThat(gezaehlt.get(0).get("switchedToday")).isEqualTo(1);

            // RLS: der fremde Mandant sieht 404, nie den Verlauf.
            assertThat(rest.exchange(url(route), HttpMethod.GET,
                    new HttpEntity<>(bearer(token("demo2", "demo2"))), String.class)
                    .getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        } finally {
            patch(tok, id, Map.of("enabled", false));
            clearRuleProtocol(tenantA);
            TenantContext.set(tenantA);
            try {
                jdbc.update("DELETE FROM consumer_runtime_status WHERE entity_id = ?",
                        UUID.fromString(id));
                jdbc.update("DELETE FROM consumer_requirement_state WHERE entity_id = ?",
                        UUID.fromString(id));
                jdbc.update("UPDATE consumer_policy SET lifecycle='retired' WHERE entity_id = ?",
                        UUID.fromString(id));
            } finally {
                TenantContext.clear();
            }
            delete(tok, id);
        }
    }

    /** Den Verlauf der geteilten Anlage abräumen (siehe die Notiz oben). */
    private void clearRuleProtocol(UUID tenant) {
        TenantContext.set(tenant);
        try {
            jdbc.update("DELETE FROM rule_event WHERE site_id = ?", UUID.fromString(BERLIN_SITE));
            jdbc.update("DELETE FROM rule_event_recording WHERE site_id = ?",
                    UUID.fromString(BERLIN_SITE));
        } finally {
            TenantContext.clear();
        }
    }

    /** Ein Herzschlag mit genau EINER Verbraucher-Komponente. */
    private static String heartbeat(UUID tenant, String device, String entityId, String state,
            String extra) {
        return "{\"tenant_id\":\"" + tenant + "\",\"site_id\":\"" + BERLIN_SITE + "\","
                + "\"device_id\":\"" + device + "\","
                + "\"consumers\":{\"" + entityId + "\":{\"state\":\"" + state + "\""
                + (extra == null ? "" : "," + extra) + "}}}";
    }

    /**
     * Steuerung Stufe 4 „Handeingriffe" (Konzept `vp-steuerung-konzept-b3` §3.2
     * + §3.7 B2/B5/B6, Captain-Entscheid S1 = A) - die CLOUD-Reise gegen echte
     * DB + Keycloak. Die EDGE-Hälfte (Pause → Failsafe, Batterie-Tor) ist der
     * in-process Simulator-Beweis {@code agent.TestAutomationPause…}.
     *
     * <ol>
     *   <li>ohne Dauer gibt es KEINEN Eingriff - und keine Zeile;</li>
     *   <li>„Ladestand halten" wird notiert, ist über den EINEN Lesepfad
     *       sichtbar und trägt sein Ende;</li>
     *   <li>„Speicher jetzt laden" ERSETZT ihn (höchstens einer je Komponente),
     *       und ein negativer Sollwert ist eine benannte Ablehnung;</li>
     *   <li>„Automatik pausieren" ist eine EIGENE Zeile ohne Komponente und
     *       reist als {@code automation_paused_until} im Registry-Push;</li>
     *   <li>jede Rücknahme wirkt sofort, und die Papier-Spur steht im Audit;</li>
     *   <li>eine fremde Anlage ist 404, nie 403.</li>
     * </ol>
     */
    @org.junit.jupiter.api.Test
    void handeingriffeAmSpeicherUndAnDerAnlageSindDauerpflichtigUndZurueckzunehmen() {
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        String base = "/api/v1/sites/" + BERLIN_SITE;
        try {
            // (1) Eine Dauer ist PFLICHT - ohne sie entsteht nichts.
            ResponseEntity<Map<String, Object>> ohne = post(tok, base + "/battery-override",
                    Map.of("kind", "speicher_halten"));
            assertThat(ohne.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(String.valueOf(ohne.getBody().get("message")))
                    .contains("läuft nie unbegrenzt");
            assertThat(interventions(tok).get("interventions")).asList().isEmpty();

            // (2) „Ladestand halten" - notiert, sichtbar, mit Ende.
            ResponseEntity<Map<String, Object>> halten = post(tok, base + "/battery-override",
                    Map.of("kind", "speicher_halten", "durationMinutes", 120));
            assertThat(halten.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(halten.getBody().get("applied")).isEqualTo(Boolean.TRUE);
            assertThat(halten.getBody().get("kind")).isEqualTo("speicher_halten");
            assertThat(halten.getBody().get("endsAt")).isNotNull();
            // S1 = A: „halten" IST setpoint 0 - kein neues Kommando.
            assertThat(Double.parseDouble(String.valueOf(halten.getBody()
                    .get("effectivePowerKw")))).isEqualTo(0.0);

            Map<String, Object> nach = interventions(tok);
            assertThat(nach.get("automationPaused")).isEqualTo(Boolean.FALSE);
            List<?> rows = (List<?>) nach.get("interventions");
            assertThat(rows).hasSize(1);
            @SuppressWarnings("unchecked")
            Map<String, Object> row = (Map<String, Object>) rows.get(0);
            assertThat(row.get("kind")).isEqualTo("speicher_halten");
            assertThat(row.get("entityId")).isNotNull();
            assertThat(row.get("endsAt")).isNotNull();

            // (3) „Speicher jetzt laden" ERSETZT ihn - höchstens einer je
            // Komponente (das partielle Unique der Migration).
            ResponseEntity<Map<String, Object>> laden = post(tok, base + "/battery-override",
                    Map.of("kind", "speicher_laden", "durationMinutes", 60, "setpointKw", 3.0));
            assertThat(laden.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(laden.getBody().get("kind")).isEqualTo("speicher_laden");
            assertThat(((List<?>) interventions(tok).get("interventions"))).hasSize(1);

            // Ein NEGATIVER Sollwert wird BENANNT abgelehnt, nie geklemmt.
            ResponseEntity<Map<String, Object>> minus = post(tok, base + "/battery-override",
                    Map.of("kind", "speicher_laden", "durationMinutes", 60, "setpointKw", -3.0));
            assertThat(minus.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(String.valueOf(minus.getBody().get("message")))
                    .contains("Ladestand halten");
            // Und ein unbekanntes Wort ebenso.
            assertThat(post(tok, base + "/battery-override",
                    Map.of("kind", "entladen", "durationMinutes", 60)).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);

            // (4) Die ANLAGEN-Pause ist eine eigene Zeile OHNE Komponente ...
            ResponseEntity<Map<String, Object>> pause = post(tok, base + "/automation-pause",
                    Map.of("kind", "pause", "durationMinutes", 240));
            assertThat(pause.getStatusCode()).isEqualTo(HttpStatus.OK);
            Map<String, Object> mitPause = interventions(tok);
            assertThat(mitPause.get("automationPaused")).isEqualTo(Boolean.TRUE);
            assertThat(mitPause.get("pausedUntil")).isNotNull();
            // ... sie steht NEBEN dem Speicher-Eingriff, nicht statt seiner.
            assertThat((List<?>) mitPause.get("interventions")).hasSize(1);

            // ... und der Registry-Push trägt sie WIRKLICH - bewiesen an den
            // retained BYTES in ProvisioningClaimTest (echtes EMQX), weil das
            // die Frage ist, auf die es ankommt: kommt die Sperre am Gerät an.

            // (5) Beide Rücknahmen wirken sofort.
            assertThat(rest.exchange(url(base + "/automation-pause"), HttpMethod.DELETE,
                    new HttpEntity<>(bearer(tok)),
                    new ParameterizedTypeReference<Map<String, Object>>() {})
                    .getBody().get("kind")).isEqualTo("resume");
            assertThat(interventions(tok).get("automationPaused")).isEqualTo(Boolean.FALSE);

            assertThat(rest.exchange(url(base + "/battery-override"), HttpMethod.DELETE,
                    new HttpEntity<>(bearer(tok)),
                    new ParameterizedTypeReference<Map<String, Object>>() {})
                    .getBody().get("kind")).isEqualTo("resume");
            assertThat((List<?>) interventions(tok).get("interventions")).isEmpty();

            // Die Papier-Spur steht im Audit - der Verlauf ist nachlesbar.
            TenantContext.set(tenantA);
            try {
                List<String> events = jdbc.queryForList(
                        "SELECT event_type FROM consumer_audit_event WHERE site_id = ? "
                                + "AND event_type LIKE '%override%' OR event_type LIKE 'automation%'",
                        String.class, UUID.fromString(BERLIN_SITE));
                assertThat(events).contains("device_override_started", "device_override_cleared",
                        "automation_paused", "automation_resumed");
            } finally {
                TenantContext.clear();
            }
        } finally {
            // Die Anlage wird geteilt - jeden Eingriff zurückgeben.
            rest.exchange(url(base + "/automation-pause"), HttpMethod.DELETE,
                    new HttpEntity<>(bearer(tok)),
                    new ParameterizedTypeReference<Map<String, Object>>() {});
            rest.exchange(url(base + "/battery-override"), HttpMethod.DELETE,
                    new HttpEntity<>(bearer(tok)),
                    new ParameterizedTypeReference<Map<String, Object>>() {});
        }
    }

    /**
     * UEMS AP-01 IP-4 (R0): die Ruhe bis zum Start ist kein Handeingriff. Die Jetzt-Zone zeigt sie
     * nicht (byte-gleich, bis die Steuerungsseite sie selbst zeigt), und keiner der Handwege
     * verkürzt oder hebt sie auf - „Automatik pausieren" und „fortsetzen" antworten 409 und lassen
     * die Zeile stehen.
     */
    @org.junit.jupiter.api.Test
    void dieRuheBisZumStartIstKeinHandeingriffUndKeinHandwegHebtSieAuf() {
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        UUID site = UUID.fromString(BERLIN_SITE);
        String base = "/api/v1/sites/" + BERLIN_SITE;
        com.voltpilot.api.repo.DeviceOverrideRepository overrides =
                new com.voltpilot.api.repo.DeviceOverrideRepository(jdbc);
        TenantContext.set(tenantA);
        try {
            assertThat(overrides.putRuhe(site, "test")).isTrue();
        } finally {
            TenantContext.clear();
        }
        try {
            long spurVorher = automationAudit(tenantA, site);
            Map<String, Object> jetzt = interventions(tok);
            assertThat(jetzt.get("automationPaused")).isEqualTo(Boolean.FALSE);
            assertThat(jetzt.get("pausedUntil")).isNull();
            assertThat((List<?>) jetzt.get("interventions")).isEmpty();

            ResponseEntity<Map<String, Object>> pause = post(tok, base + "/automation-pause",
                    Map.of("kind", "pause", "durationMinutes", 60));
            assertThat(pause.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
            assertThat(String.valueOf(pause.getBody().get("message"))).contains("in Ruhe");

            ResponseEntity<Map<String, Object>> fortsetzen = rest.exchange(url(base + "/automation-pause"),
                    HttpMethod.DELETE, new HttpEntity<>(bearer(tok)),
                    new ParameterizedTypeReference<Map<String, Object>>() {});
            assertThat(fortsetzen.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);

            TenantContext.set(tenantA);
            try {
                com.voltpilot.api.repo.DeviceOverrideRepository.Row ruhe =
                        overrides.activePause(site).orElseThrow();
                assertThat(ruhe.ausFunktion()).isTrue();
                assertThat(ruhe.endsAt()).isNull();
            } finally {
                TenantContext.clear();
            }
            assertThat(automationAudit(tenantA, site))
                    .as("eine abgelehnte Handlung schreibt keine Papierspur").isEqualTo(spurVorher);
        } finally {
            TenantContext.set(tenantA);
            try {
                overrides.clearRuhe(site);
            } finally {
                TenantContext.clear();
            }
        }
    }

    @org.junit.jupiter.api.Test
    void handeingriffeSindMandantenGefenced() {
        // demo2 gehört Tenant B - Berlin ist für ihn schlicht nicht auffindbar.
        String fremd = token("demo2", "demo2");
        String base = "/api/v1/sites/" + BERLIN_SITE;
        assertThat(rest.exchange(url(base + "/interventions"), HttpMethod.GET,
                new HttpEntity<>(bearer(fremd)),
                new ParameterizedTypeReference<Map<String, Object>>() {}).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(post(fremd, base + "/battery-override",
                Map.of("kind", "speicher_halten", "durationMinutes", 60)).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(post(fremd, base + "/automation-pause",
                Map.of("kind", "pause", "durationMinutes", 60)).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    /**
     * STEUERUNG STUFE 6: das Gedächtnis der Vorschläge - „Später" (1 Tag) und
     * „Ablehnen" (7 Tage).
     *
     * <p>Die drei Aussagen, die hier zählen: die FRIST gehört dem Server (ein
     * mitgeschickter Wunsch ändert nichts), eine ABGELAUFENE Haltung kommt gar
     * nicht erst an, und der Mandanten-Zaun ist derselbe wie überall auf
     * {@code /sites/**} - eine fremde Anlage ist 404, nie 403.
     */
    @Test
    void suggestionStatesAreServerTimedTenantScopedAndExpireOnTheirOwn() {
        String token = token("demo", "demo");
        String base = "/api/v1/sites/" + BERLIN_SITE;
        try {
            // Frisch: nichts ist stumm.
            assertThat(states(token)).isEmpty();

            // „Später" - der Server rechnet die Frist. Ein mitgeschickter
            // Wunsch existiert im Vertrag gar nicht; wir prüfen die WIRKUNG.
            ResponseEntity<Map<String, Object>> res = put(token,
                    base + "/suggestion-states/ueberschuss:c1", Map.of("state", "spaeter"));
            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(res.getBody()).containsEntry("state", "spaeter");
            Instant spaeterBis = Instant.parse((String) res.getBody().get("mutedUntil"));
            assertThat(spaeterBis).isBetween(Instant.now().plus(Duration.ofHours(23)),
                    Instant.now().plus(Duration.ofHours(25)));

            // „Ablehnen" liegt DEUTLICH weiter - das ist der Unterschied, den
            // die Karte dem Kunden vorher nennt.
            ResponseEntity<Map<String, Object>> ab = put(token,
                    base + "/suggestion-states/guenstig:c2", Map.of("state", "abgelehnt"));
            assertThat(ab.getStatusCode()).isEqualTo(HttpStatus.OK);
            Instant abBis = Instant.parse((String) ab.getBody().get("mutedUntil"));
            assertThat(abBis).isAfter(spaeterBis.plus(Duration.ofDays(5)));

            assertThat(states(token))
                    .containsExactly("guenstig:c2", "ueberschuss:c1");

            // Ein unbekanntes Wort und ein krummer Schlüssel werden BENANNT
            // abgelehnt - und schreiben nichts.
            assertThat(put(token, base + "/suggestion-states/ueberschuss:c9",
                    Map.of("state", "nie_wieder")).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(put(token, base + "/suggestion-states/GROSS",
                    Map.of("state", "spaeter")).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(states(token)).containsExactly("guenstig:c2", "ueberschuss:c1");

            // Eine ABGELAUFENE Haltung ist keine Aussage mehr: sie wird nicht
            // ausgeliefert (und beim nächsten Schreiben weggeräumt).
            jdbcAsSuperuser("UPDATE site_suggestion_state SET muted_until = now() - interval "
                    + "'1 hour' WHERE suggestion_key = 'ueberschuss:c1'");
            assertThat(states(token)).containsExactly("guenstig:c2");
            put(token, base + "/suggestion-states/guenstig:c3", Map.of("state", "spaeter"));
            assertThat(countStates()).isEqualTo(2);

            // „Nur messen" (Steuerung neu, E2) hat KEINE Frist: es gilt, bis der
            // Kunde es zurücknimmt - auch über das Aufräumen hinweg.
            ResponseEntity<Map<String, Object>> nm = put(token,
                    base + "/suggestion-states/steuerung-nur-messen:c4",
                    Map.of("state", "nur_messen"));
            assertThat(nm.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(nm.getBody()).containsEntry("mutedUntil", null);
            put(token, base + "/suggestion-states/guenstig:c5", Map.of("state", "spaeter"));
            assertThat(states(token)).contains("steuerung-nur-messen:c4");
            assertThat(rest.exchange(url(base + "/suggestion-states/steuerung-nur-messen:c4"),
                    HttpMethod.DELETE, new HttpEntity<>(bearer(token)), String.class)
                    .getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
            assertThat(states(token)).doesNotContain("steuerung-nur-messen:c4");
            jdbcAsSuperuser("DELETE FROM site_suggestion_state WHERE suggestion_key = 'guenstig:c5'");

            // Der Mandanten-Zaun: 404 in BEIDE Richtungen, nie 403.
            String fremd = token("demo2", "demo2");
            assertThat(rest.exchange(url(base + "/suggestion-states"), HttpMethod.GET,
                    new HttpEntity<>(bearer(fremd)),
                    new ParameterizedTypeReference<Map<String, Object>>() {}).getStatusCode())
                    .isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(put(fremd, base + "/suggestion-states/ueberschuss:c1",
                    Map.of("state", "abgelehnt")).getStatusCode())
                    .isEqualTo(HttpStatus.NOT_FOUND);
            // ... und die fremde Anfrage hat nichts geschrieben.
            assertThat(countStates()).isEqualTo(2);
        } finally {
            jdbcAsSuperuser("DELETE FROM site_suggestion_state");
        }
    }

    /**
     * STEUERUNG NEU (E6): die Szene einer Anlage. Mit ausgeschalteter
     * Verbrauchersteuerung (Vorgabe dieses Tests) pausiert keine Szene - sie
     * könnte die Geräte danach nicht fortsetzen. Beenden ohne Szene ist kein
     * Fehler, und der Mandanten-Zaun ist 404.
     */
    @Test
    void sceneRefusesHonestlyWithoutControlAndIsTenantScoped() {
        String token = token("demo", "demo");
        String base = "/api/v1/sites/" + BERLIN_SITE;
        try {
            assertThat(getMap(base + "/scene", token).get("scene")).isNull();
            ResponseEntity<Map<String, Object>> an = rest.exchange(url(base + "/scene"),
                    HttpMethod.PUT, new HttpEntity<>(Map.of("key", "urlaub",
                            "entityIds", List.of(UUID.randomUUID().toString())), bearer(token)),
                    new ParameterizedTypeReference<>() {});
            assertThat(an.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
            assertThat((String) an.getBody().get("message")).contains("nicht aktiviert");
            ResponseEntity<Map<String, Object>> falsch = rest.exchange(url(base + "/scene"),
                    HttpMethod.PUT, new HttpEntity<>(Map.of("key", "party",
                            "entityIds", List.of(UUID.randomUUID().toString())), bearer(token)),
                    new ParameterizedTypeReference<>() {});
            assertThat(falsch.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            ResponseEntity<Map<String, Object>> aus = rest.exchange(url(base + "/scene"),
                    HttpMethod.DELETE, new HttpEntity<>(bearer(token)),
                    new ParameterizedTypeReference<>() {});
            assertThat(aus.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(aus.getBody().get("scene")).isNull();

            String fremd = token("demo2", "demo2");
            assertThat(rest.exchange(url(base + "/scene"), HttpMethod.GET,
                    new HttpEntity<>(bearer(fremd)), String.class).getStatusCode())
                    .isEqualTo(HttpStatus.NOT_FOUND);
        } finally {
            jdbcAsSuperuser("DELETE FROM site_scene");
        }
    }

    /** Die Schlüssel der geltenden Haltungen, sortiert. */
    private List<String> states(String token) {
        Map<String, Object> body = getMap(
                "/api/v1/sites/" + BERLIN_SITE + "/suggestion-states", token);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rows = (List<Map<String, Object>>) body.get("states");
        return rows.stream().map(r -> (String) r.get("key")).sorted().toList();
    }

    private int countStates() {
        try (java.sql.Connection conn = java.sql.DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                java.sql.Statement st = conn.createStatement();
                java.sql.ResultSet rs = st.executeQuery(
                        "SELECT count(*) FROM site_suggestion_state")) {
            rs.next();
            return rs.getInt(1);
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * ⚠ Als SUPERUSER, weil die Tabelle FORCE RLS trägt: ohne gesetzten
     * {@code app.tenant_id} wäre ein DELETE über den App-Pfad ein STILLES
     * No-op (die dokumentierte Falle).
     */
    private void jdbcAsSuperuser(String sql) {
        try (java.sql.Connection conn = java.sql.DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                java.sql.Statement st = conn.createStatement()) {
            st.execute(sql);
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private long automationAudit(UUID tenant, UUID site) {
        TenantContext.set(tenant);
        try {
            return jdbc.queryForObject("SELECT count(*) FROM consumer_audit_event WHERE site_id = ? "
                    + "AND event_type LIKE 'automation%'", Long.class, site);
        } finally {
            TenantContext.clear();
        }
    }

    private Map<String, Object> interventions(String token) {
        ResponseEntity<Map<String, Object>> res = rest.exchange(
                url("/api/v1/sites/" + BERLIN_SITE + "/interventions"), HttpMethod.GET,
                new HttpEntity<>(bearer(token)), new ParameterizedTypeReference<>() {});
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.OK);
        return res.getBody();
    }

    private Map<String, Object> create(String token, Map<String, Object> body) {
        ResponseEntity<Map<String, Object>> res = post(token,
                "/api/v1/sites/" + BERLIN_SITE + "/consumers", body);
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return res.getBody();
    }

    private ResponseEntity<Map<String, Object>> post(String token, String path,
            Map<String, Object> body) {
        return rest.exchange(url(path), HttpMethod.POST, new HttpEntity<>(body, bearer(token)),
                new ParameterizedTypeReference<>() {});
    }

    /**
     * The D3 capability chain of the Shelly driver (Bestätigungshierarchie
     * §9.4): a bound edge source that PROVABLY measures power (its reported
     * reading carries load_kw - a metering Shelly 1PM / go-e) yields the
     * power_kw confirmation channel (ledger Stufe 2, energy integrated); a
     * driver-backed source WITHOUT proven measurement (a bare Shelly relay)
     * yields relay_state (Stufe 3, runtime confirmed, energy "angenommen");
     * an unbound draft keeps NULL (never a claimed fulfilment). The
     * consumer-options list carries the honest measuresPower hint per source.
     */
    @org.junit.jupiter.api.Test
    void consumerCreationDerivesTheConfirmationChannelFromTheReportedSource() {
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        String device = "00000000-0000-0000-0000-000000000003"; // BERLIN seed inverter
        TenantContext.set(tenantA);
        try {
            jdbc.update("INSERT INTO device_source_status (device_id, source_id, tenant_id, "
                    + "site_id, kind, role, label, brand, load_kw, health, reported_at) VALUES "
                    + "(?::uuid, 'src-sh-pm', ?, ?::uuid, 'source', 'consumer', 'Heizstab PM', "
                    + "'shelly', 2.0, 'ok', now()) ON CONFLICT (device_id, source_id) DO UPDATE "
                    + "SET load_kw = EXCLUDED.load_kw", device, tenantA, BERLIN_SITE);
            jdbc.update("INSERT INTO device_source_status (device_id, source_id, tenant_id, "
                    + "site_id, kind, role, label, brand, load_kw, health, reported_at) VALUES "
                    + "(?::uuid, 'src-sh-bare', ?, ?::uuid, 'source', 'consumer', 'Heizstab ohne "
                    + "Messung', 'shelly', NULL, 'ok', now()) ON CONFLICT (device_id, source_id) "
                    + "DO UPDATE SET load_kw = EXCLUDED.load_kw", device, tenantA, BERLIN_SITE);
        } finally {
            TenantContext.clear();
        }
        String metered = null;
        String bare = null;
        String draft = null;
        try {
            // The assistant sees WHAT each device can do before anything binds.
            Map<String, Object> options = getMap(
                    "/api/v1/sites/" + BERLIN_SITE + "/consumer-options", tok);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> reported =
                    (List<Map<String, Object>>) options.get("reportedSources");
            Map<String, Object> pm = reported.stream()
                    .filter(r -> "src-sh-pm".equals(r.get("sourceId"))).findFirst().orElseThrow();
            Map<String, Object> noMeter = reported.stream()
                    .filter(r -> "src-sh-bare".equals(r.get("sourceId"))).findFirst().orElseThrow();
            assertThat(pm.get("measuresPower")).isEqualTo(Boolean.TRUE);
            assertThat(noMeter.get("measuresPower")).isEqualTo(Boolean.FALSE);

            Map<String, Object> c1 = create(tok, Map.of("type", "heating-rod",
                    "name", "Rod misst", "ratedPowerKw", 3.0, "controlKind", "on_off",
                    "edgeSourceId", "src-sh-pm"));
            metered = (String) c1.get("id");
            assertThat(c1.get("confirmationChannel")).isEqualTo("power_kw");

            Map<String, Object> c2 = create(tok, Map.of("type", "heating-rod",
                    "name", "Rod ohne Messung", "ratedPowerKw", 3.0, "controlKind", "on_off",
                    "edgeSourceId", "src-sh-bare"));
            bare = (String) c2.get("id");
            assertThat(c2.get("confirmationChannel")).isEqualTo("relay_state");

            Map<String, Object> c3 = create(tok, Map.of("type", "heating-rod",
                    "name", "Rod Entwurf", "ratedPowerKw", 3.0, "controlKind", "on_off"));
            draft = (String) c3.get("id");
            assertThat(c3.get("confirmationChannel")).isNull();
        } finally {
            // Unbind (a connected consumer refuses DELETE by design), then clean.
            TenantContext.set(tenantA);
            try {
                jdbc.update("UPDATE measurement_point SET edge_source_id = NULL "
                        + "WHERE site_id = ?::uuid AND edge_source_id IN "
                        + "('src-sh-pm', 'src-sh-bare')", BERLIN_SITE);
                jdbc.update("DELETE FROM device_source_status WHERE device_id = ?::uuid AND "
                        + "source_id IN ('src-sh-pm', 'src-sh-bare')", device);
            } finally {
                TenantContext.clear();
            }
            for (String id : new String[] {metered, bare, draft}) {
                if (id != null) {
                    delete(tok, id);
                }
            }
        }
    }

    /**
     * Der SG-Ready-Typ (Paket P8, Konzept §3.1/§3.4, Captain-Entscheid E9): er
     * ist ANLEGBAR OHNE Nennleistung, sein Nachweis ist die eigene D3-Stufe
     * {@code freigabe} - auch an einem MESSENDEN Gerät, weil ein
     * potentialfreier Kontakt nichts über den Strom der Wärmepumpe sagt -, und
     * ein Frist-Ziel wird für ihn abgelehnt, statt eine Zusage zu werden, die
     * die Anlage nicht halten kann.
     */
    @org.junit.jupiter.api.Test
    void sgReadyLaeuftOhneNennleistungWeistNurDieFreigabeNachUndKenntKeinZiel() {
        String tok = token("demo", "demo");
        UUID tenantA = UUID.fromString("00000000-0000-0000-0000-000000000001");
        String device = "00000000-0000-0000-0000-000000000003"; // BERLIN seed inverter
        TenantContext.set(tenantA);
        try {
            jdbc.update("INSERT INTO device_source_status (device_id, source_id, tenant_id, "
                    + "site_id, kind, role, label, brand, load_kw, health, reported_at) VALUES "
                    + "(?::uuid, 'src-wp-relay', ?, ?::uuid, 'source', 'consumer', "
                    + "'SG-Ready-Relais', 'shelly', 0.4, 'ok', now()) "
                    + "ON CONFLICT (device_id, source_id) DO UPDATE SET load_kw = EXCLUDED.load_kw",
                    device, tenantA, BERLIN_SITE);
        } finally {
            TenantContext.clear();
        }
        String wp = null;
        try {
            // Der Typ steht im Katalog und sagt SELBST, dass er ohne Nennleistung
            // auskommt - das Portal muss den Typ dafür nicht kennen.
            Map<String, Object> options = getMap(
                    "/api/v1/sites/" + BERLIN_SITE + "/consumer-options", tok);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> types = (List<Map<String, Object>>) options.get("types");
            Map<String, Object> sg = types.stream()
                    .filter(t -> "heat-pump-sgready".equals(t.get("type"))).findFirst()
                    .orElseThrow();
            assertThat(sg.get("label")).isEqualTo("Wärmepumpe (SG-Ready)");
            assertThat(sg.get("ratedPowerRequired")).isEqualTo(Boolean.FALSE);
            assertThat(sg.get("controlKinds")).isEqualTo(List.of("on_off"));
            Map<String, Object> rod = types.stream()
                    .filter(t -> "heating-rod".equals(t.get("type"))).findFirst().orElseThrow();
            assertThat(rod.get("ratedPowerRequired")).isEqualTo(Boolean.TRUE);

            // OHNE Nennleistung angelegt - und an einem Gerät, das sehr wohl
            // Leistung meldet: der Nachweis bleibt trotzdem `freigabe`.
            Map<String, Object> c = create(tok, Map.of("type", "heat-pump-sgready",
                    "name", "Wärmepumpe", "controlKind", "on_off",
                    "edgeSourceId", "src-wp-relay"));
            wp = (String) c.get("id");
            assertThat(c.get("ratedPowerKw")).isNull();
            assertThat(c.get("confirmationChannel")).isEqualTo("freigabe");

            // Der Kontrast, damit die Regel nicht vakuum ist: JEDER andere Typ
            // verlangt die Nennleistung weiterhin.
            ResponseEntity<Map<String, Object>> ohne = post(tok,
                    "/api/v1/sites/" + BERLIN_SITE + "/consumers",
                    Map.of("type", "heating-rod", "name", "Rod", "controlKind", "on_off"));
            assertThat(ohne.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

            // ⚠ Ohne Nennleistung gibt es auch keine LEISTUNGSFORM - Stufen und
            // Bereiche beschreiben eine Leistung, die dieser Verbraucher nicht
            // hat, und würden sonst still ungeprüft gespeichert.
            ResponseEntity<Map<String, Object>> form = post(tok,
                    "/api/v1/sites/" + BERLIN_SITE + "/consumers",
                    Map.of("type", "heat-pump-sgready", "name", "WP mit Stufen",
                            "controlKind", "on_off", "minPowerKw", 1.5));
            assertThat(form.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(String.valueOf(form.getBody().get("message")))
                    .contains("Ohne Nennleistung");

            // Ein Frist-Ziel wird ABGELEHNT - mit dem Satz, der den Weg nennt.
            ResponseEntity<Map<String, Object>> frist = put(tok,
                    "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + wp + "/policy",
                    Map.of("document", Map.of("schema_version", "1.0", "entity_id", wp,
                            "requirements", List.of(Map.of(
                                    "id", "bis-sechs", "kind", "flexible_task",
                                    "enforcement", "required_by_deadline",
                                    "recurrence", Map.of("days", "daily", "from", "22:00",
                                            "to", "06:00"),
                                    "demand", Map.of("runtime_minutes", 120),
                                    "target", Map.of("kind", "on_off", "value", true))))));
            assertThat(frist.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(String.valueOf(frist.getBody().get("message"))).contains("kein Ziel");

            // Die eigene Vorlage geht dagegen durch.
            ResponseEntity<Map<String, Object>> ok = put(tok,
                    "/api/v1/sites/" + BERLIN_SITE + "/consumers/" + wp + "/policy",
                    Map.of("document", Map.of("schema_version", "1.0", "entity_id", wp,
                            "requirements", List.of(Map.of(
                                    "id", "freigabe_ueberschuss", "kind", "reactive",
                                    "enforcement", "opportunistic",
                                    "condition", Map.of("signal", "site.pv_surplus_kw",
                                            "operator", "gt", "value", 2,
                                            "reset_value", 1.5, "max_age_s", 120),
                                    "target", Map.of("kind", "on_off", "value", true))))));
            assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        } finally {
            TenantContext.set(tenantA);
            try {
                jdbc.update("UPDATE measurement_point SET edge_source_id = NULL "
                        + "WHERE site_id = ?::uuid AND edge_source_id = 'src-wp-relay'",
                        BERLIN_SITE);
                jdbc.update("DELETE FROM device_source_status WHERE device_id = ?::uuid AND "
                        + "source_id = 'src-wp-relay'", device);
            } finally {
                TenantContext.clear();
            }
            if (wp != null) {
                delete(tok, wp);
            }
        }
    }

    private ResponseEntity<Map<String, Object>> put(String token, String path,
            Map<String, Object> body) {
        return rest.exchange(url(path), HttpMethod.PUT, new HttpEntity<>(body, bearer(token)),
                new ParameterizedTypeReference<>() {});
    }

    private ResponseEntity<Map<String, Object>> patch(String token, String id,
            Map<String, Object> body) {
        // The default TestRestTemplate uses HttpURLConnection, which refuses PATCH;
        // the JDK HttpClient-based factory supports it (AdminApiTest precedent).
        TestRestTemplate patchRest = new TestRestTemplate();
        patchRest.getRestTemplate().setRequestFactory(new JdkClientHttpRequestFactory());
        return patchRest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id),
                HttpMethod.PATCH, new HttpEntity<>(body, bearer(token)),
                new ParameterizedTypeReference<>() {});
    }

    private ResponseEntity<Map<String, Object>> delete(String token, String id) {
        return rest.exchange(url("/api/v1/sites/" + BERLIN_SITE + "/consumers/" + id),
                HttpMethod.DELETE, new HttpEntity<>(bearer(token)),
                new ParameterizedTypeReference<>() {});
    }

    private Map<String, Object> getMap(String path, String token) {
        ResponseEntity<Map<String, Object>> res = rest.exchange(url(path), HttpMethod.GET,
                new HttpEntity<>(bearer(token)), new ParameterizedTypeReference<>() {});
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.OK);
        return res.getBody();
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

    private String token(String username, String password) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "password");
        form.add("client_id", "voltpilot-api");
        form.add("client_secret", "voltpilot-api-dev-secret");
        form.add("username", username);
        form.add("password", password);
        form.add("scope", "openid");
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        @SuppressWarnings("unchecked")
        Map<String, Object> body = new TestRestTemplate().postForObject(
                KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot/protocol/openid-connect/token",
                new HttpEntity<>(form, headers), Map.class);
        assertThat(body).as("token response").containsKey("access_token");
        return (String) body.get("access_token");
    }
}
