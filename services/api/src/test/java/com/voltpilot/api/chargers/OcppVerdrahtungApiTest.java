package com.voltpilot.api.chargers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.ocpp.OcppWiring;
import com.voltpilot.api.repo.DeviceChargerStatusRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Audit VOE-258 S1 (Dirolf): die Verdrahtung einer Wallbox hing an ihrer Kennung. Wer die Säule zurücknahm und
 * unter neuer Kennung eintrug (go-e V4: nur Ampere), bekam 860 Einrichtungsversuche und nie eine Grenze.
 *
 * <p>Gegen echtes Postgres: (1) die Rücknahme räumt die Verdrahtung ab, (2) dieselbe Wallbox (Hersteller und
 * Seriennummer) unter neuer Kennung bekommt sie über den echten Herzschlag-Weg zurück, (3) die Antwort des
 * Assistenten wird aus der Nennleistung vorbelegt, und die Nennleistung bleibt die Decke.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class OcppVerdrahtungApiTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";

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
    ChargingConfigService service;
    @Autowired
    ChargingConfigRepository configs;
    @Autowired
    DeviceChargerStatusRepository chargerStatus;
    @Autowired
    DeviceRepository devices;

    @Autowired
    org.springframework.transaction.PlatformTransactionManager transactions;

    @MockitoBean
    ChargingConfigPublisher publisher;

    private static JdbcTemplate root;
    private static final AtomicInteger NR = new AtomicInteger();

    private record Welt(UUID mandant, UUID site, UUID box) {}

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @BeforeEach
    void zustellungGelingt() {
        when(publisher.publish(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(Instant.class))).thenReturn(true);
    }

    @AfterEach
    void aufraeumen() {
        TenantContext.clear();
    }

    /** Das Dirolf-Bild: Wallbox "goe-300808" mit 16/16/16 A, dreiphasig, 230 V, von der Box gemeldet. */
    @Test
    void ruecknahmeRaeumtDieVerdrahtungAbUndPhasengrenzenBleiben() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "goe-300808", null, 11.0, 1, null, null, null, w.box(), null, "t");
        service.admit(w.site(), "zweite", null, 11.0, 1, null, null, null, w.box(), null, "t");
        service.setWiring(w.site(), "goe-300808", new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 16.0), "t");
        service.setWiring(w.site(), "zweite", new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 16.0), "t");
        assertThat(wiringIds(w)).containsExactlyInAnyOrder("goe-300808", "zweite");
        assertThat(control(w).path("phase_limits_a")).as("die Antwort des Kunden schreibt keine Phasengrenzen").isEmpty();
        phasengrenzenDesElektrikers(w, 20);

        service.remove(w.site(), "goe-300808", "t");
        assertThat(wiringIds(w)).as("nur die zurückgenommene Kennung verliert ihre Verdrahtung")
                .containsExactly("zweite");

        service.remove(w.site(), "zweite", "t");
        JsonNode doc = control(w);
        assertThat(wiringIds(w)).isEmpty();
        assertThat(doc.path("phase_limits_a")).as("der Stromkreis gehört dem Elektriker, nicht der Säule")
                .hasSize(3);
        assertThat(doc.path("revision").asLong()).isGreaterThan(2);
    }

    @Test
    void ruecknahmeEinerSaeuleOhneVerdrahtungLaesstDasDokumentStehen() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "ohne", null, 11.0, 1, null, null, null, w.box(), null, "t");
        long vorher = control(w).path("revision").asLong();
        service.remove(w.site(), "ohne", "t");
        assertThat(control(w).path("revision").asLong()).isEqualTo(vorher);
    }

    @Test
    void dieselbeWallboxUnterNeuerKennungBekommtDieVerdrahtungUeberDenHerzschlag() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "goe-300808", null, 11.0, 1, null, null, null, w.box(), null, "t");
        service.setWiring(w.site(), "goe-300808", new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 16.0), "t");
        herzschlag(w, "goe-300808", "go-e", "300808");

        service.remove(w.site(), "goe-300808", "t");
        service.admit(w.site(), "wallbox", null, 11.0, 1, null, null, null, w.box(), null, "t");
        assertThat(wiringIds(w)).as("vor der ersten Meldung weiß niemand, welche Wallbox es ist").isEmpty();

        herzschlag(w, "wallbox", "go-e", "300808");
        assertThat(wiringIds(w)).containsExactly("wallbox");
        JsonNode e = control(w).path("electrical").get(0);
        assertThat(e.path("max_current_a").asDouble()).isEqualTo(16.0);
        assertThat(e.path("voltage_v").asDouble()).isEqualTo(230.0);
        assertThat(e.path("phases")).hasSize(3);
        assertThat(control(w).path("phase_limits_a")).isEmpty();

        // Ein Merker gilt einmal: entfernt der Kunde die Verdrahtung von Hand, kommt sie nicht wieder.
        assertThat(configs.verdrahtungsMerker(w.site())).isEmpty();
    }

    /** Zeilen einer entfernten Kennung aus der Zeit vor dieser Regel dürfen keine neue Verdrahtung mehr sperren. */
    @Test
    void zeilenEntfernterSaeulenGehenBeiJederNeuenVerdrahtungMit() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "goe-300808", null, 11.0, 1, null, null, null, w.box(), null, "t");
        service.remove(w.site(), "goe-300808", "t");
        String stale = """
                {"revision":4,"authorization":{"mode":"free","allowed_tags":[]},"phase_limits_a":[16,16,16],
                 "electrical":[{"charge_point_id":"goe-300808","connector_id":1,"voltage_v":230,"phases":[1,2,3],"max_current_a":16}],
                 "limits":[]}""";
        dokumentSetzen(w, stale);

        service.admit(w.site(), "wallbox", null, 11.0, 1, null, null, null, w.box(), new OcppWiring.Spec(null, null, null), "t");
        assertThat(wiringIds(w)).as("nur die lebende Säule behält ihre Zeilen").containsExactly("wallbox");
        assertThat(control(w).path("phase_limits_a")).as("die Grenzen des Elektrikers bleiben").hasSize(3);
    }

    /** Wer nur den Strom ändert, schaltet die Phasenumschaltung der Wallbox nicht aus. */
    @Test
    void neueVerdrahtungBehaeltDiePhasenumschaltung() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "wb", null, 11.0, 1, null, null, null, w.box(), null, "t");
        String doc = """
                {"revision":1,"authorization":{"mode":"free","allowed_tags":[]},"phase_limits_a":[16,16,16],
                 "electrical":[{"charge_point_id":"wb","connector_id":1,"voltage_v":230,"phases":[1,2,3],"max_current_a":16,"phase_switching":true}],
                 "limits":[]}""";
        dokumentSetzen(w, doc);

        service.setWiring(w.site(), "wb", new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 10.0), "t");
        JsonNode e = control(w).path("electrical").get(0);
        assertThat(e.path("max_current_a").asDouble()).isEqualTo(10.0);
        assertThat(e.path("phase_switching").asBoolean()).isTrue();

        service.setWiring(w.site(), "wb", new OcppWiring.Spec(List.of(1), 230.0, 10.0), "t");
        assertThat(control(w).path("electrical").get(0).path("phase_switching").asBoolean())
                .as("einphasig gibt es keine Umschaltung").isFalse();
    }

    /** Das Formular unter Technik (PUT ocpp/control) lässt Zeilen entfernter Säulen nicht in das Dokument der Box. */
    @Test
    void expertenFormularNimmtZeilenEntfernterSaeulenNichtMit() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "goe-300808", null, 11.0, 1, null, null, null, w.box(), null, "t");
        service.remove(w.site(), "goe-300808", "t");
        service.admit(w.site(), "wallbox", null, 11.0, 1, null, null, null, w.box(), null, "t");
        var controller = new com.voltpilot.api.web.SiteOcppControlController(
                mock(com.voltpilot.api.zugriff.Geltungsbereich.class), configs, service, chargerStatus,
                new com.voltpilot.api.ocpp.OcppControlValidator(), MAPPER);
        JsonNode input = MAPPER.readTree("""
                {"revision":%d,"authorization":{"mode":"free","allowed_tags":[]},"phase_limits_a":[16,16,16],
                 "electrical":[
                  {"charge_point_id":"goe-300808","connector_id":1,"voltage_v":230,"phases":[1,2,3],"max_current_a":16},
                  {"charge_point_id":"wallbox","connector_id":1,"voltage_v":230,"phases":[1,2,3],"max_current_a":16}],
                 "limits":[]}""".formatted(control(w).path("revision").asLong()));
        new org.springframework.transaction.support.TransactionTemplate(transactions).executeWithoutResult(s ->
                controller.save(w.site(), input, new org.springframework.security.authentication.TestingAuthenticationToken("e", "x")));
        assertThat(wiringIds(w)).containsExactly("wallbox");
        assertThat(control(w).path("phase_limits_a")).hasSize(3);
    }

    @Test
    void eineAndereSeriennummerBekommtNichts() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "goe-300808", null, 11.0, 1, null, null, null, w.box(), null, "t");
        service.setWiring(w.site(), "goe-300808", new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 16.0), "t");
        herzschlag(w, "goe-300808", "go-e", "300808");
        service.remove(w.site(), "goe-300808", "t");
        service.admit(w.site(), "fremde", null, 11.0, 1, null, null, null, w.box(), null, "t");

        herzschlag(w, "fremde", "go-e", "999999");
        herzschlag(w, "fremde", "andere-marke", "300808");
        herzschlag(w, "fremde", "go-e", null);
        assertThat(wiringIds(w)).isEmpty();
        assertThat(configs.verdrahtungsMerker(w.site())).as("der Merker wartet auf seine Wallbox").hasSize(1);
    }

    @Test
    void assistentVorbelegtAusDerNennleistungUndDieNennleistungBleibtDieDecke() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "wb", null, 11.0, 1, null, null, null, w.box(), new OcppWiring.Spec(null, null, null), "t");
        JsonNode e = control(w).path("electrical").get(0);
        assertThat(e.path("phases")).hasSize(3);
        assertThat(e.path("voltage_v").asDouble()).isEqualTo(230.0);
        assertThat(e.path("max_current_a").asDouble()).as("11 kW / (230 V x 3), auf 0,1 A abgerundet")
                .isEqualTo(15.9);
        assertThat(control(w).path("phase_limits_a")).isEmpty();

        assertThatThrownBy(() -> service.setWiring(w.site(), "wb", new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 32.0), "t"))
                .isInstanceOfSatisfying(ResponseStatusException.class, ex -> {
                    assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                    assertThat(ex.getReason()).contains("Nennleistung");
                });
        assertThat(control(w).path("electrical").get(0).path("max_current_a").asDouble()).isEqualTo(15.9);

        // Einphasig ergäbe die Nennleistung 47,8 A; der Vorschlag hält bei 32 A.
        service.setWiring(w.site(), "wb", new OcppWiring.Spec(List.of(2), null, null), "t");
        assertThat(control(w).path("electrical").get(0).path("max_current_a").asDouble()).isEqualTo(32.0);
        assertThat(control(w).path("electrical").get(0).path("phases").get(0).asInt()).isEqualTo(2);
    }

    @Test
    void ohneNennleistungKeinVorschlag() {
        Welt w = welt();
        TenantContext.set(w.mandant());
        assertThatThrownBy(() -> service.admit(w.site(), "wb", null, null, 1, null, null, null, w.box(),
                new OcppWiring.Spec(null, null, null), "t"))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        ex -> assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    // ------------------------------------------------------------------ Gerüst

    private Welt welt() {
        int nr = NR.incrementAndGet();
        UUID t = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class, "Verdrahtung #" + nr);
        UUID site = root.queryForObject("INSERT INTO site (tenant_id, name) VALUES (?, 'Dachanlage') RETURNING id",
                UUID.class, t);
        UUID box = UUID.randomUUID();
        root.update("INSERT INTO device (id, tenant_id, site_id, external_ref, status) VALUES (?, ?, ?, ?, 'claimed')",
                box, t, site, "edge-verdrahtung-" + nr);
        return new Welt(t, site, box);
    }

    /** Schreibt ein Dokument wie vor dieser Regel (mit dem, was die Anlage gerade hält, als Vorgänger). */
    private void dokumentSetzen(Welt w, String json) throws Exception {
        JsonNode jetzt = control(w);
        long revision = jetzt.path("revision").asLong();
        com.fasterxml.jackson.databind.node.ObjectNode doc = (com.fasterxml.jackson.databind.node.ObjectNode) MAPPER.readTree(json);
        doc.put("revision", revision + 1);
        assertThat(configs.saveOcppControl(w.mandant(), w.site(), doc.toString(), revision, "t")).isTrue();
    }

    /** Der Stromkreis, wie ihn der Elektriker unter Technik einträgt (PUT …/ocpp/control). */
    private void phasengrenzenDesElektrikers(Welt w, int ampere) throws Exception {
        com.fasterxml.jackson.databind.node.ObjectNode doc = (com.fasterxml.jackson.databind.node.ObjectNode) control(w);
        long revision = doc.path("revision").asLong();
        com.fasterxml.jackson.databind.node.ArrayNode limits = doc.putArray("phase_limits_a");
        for (int i = 0; i < 3; i++) {
            limits.add(ampere);
        }
        doc.put("revision", revision + 1);
        assertThat(configs.saveOcppControl(w.mandant(), w.site(), doc.toString(), revision, "elektriker")).isTrue();
    }

    private JsonNode control(Welt w) throws Exception {
        return MAPPER.readTree(configs.ocppControl(w.site()));
    }

    private List<String> wiringIds(Welt w) throws Exception {
        String raw = configs.ocppControl(w.site());
        if (raw == null) {
            return List.of();
        }
        List<String> ids = new java.util.ArrayList<>();
        for (JsonNode e : MAPPER.readTree(raw).path("electrical")) {
            ids.add(e.path("charge_point_id").asText());
        }
        return ids;
    }

    /** Ein Herzschlag der Box durch den ECHTEN Zuhörer, mit der Seriennummer, die die Säule im BootNotification nennt. */
    private void herzschlag(Welt w, String id, String vendor, String serial) {
        @SuppressWarnings("unchecked")
        ObjectProvider<ChargerComponentComposer> leer = mock(ObjectProvider.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<com.voltpilot.api.command.CommandLogWriter> leerLog = mock(ObjectProvider.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<com.voltpilot.api.fahrzeuge.SiteVehicleRepository> leerFahrzeuge = mock(ObjectProvider.class);
        ChargerStatusListener listener = new ChargerStatusListener("tcp://unused", "", "", devices, chargerStatus,
                leer, leerLog, leerFahrzeuge);
        listener.setVerdrahtung(service);
        String payload = """
                {"schema_version":"1.0","tenant_id":"%s","site_id":"%s","device_id":"%s","online":true,
                 "chargers":{"reported_at":"%s","enabled":true,"control_enabled":true,"grid_limit_kw":20,
                   "chargers":[{"id":"%s","connected":true,"ready":false,"vendor":"%s",%s
                     "connectors":[{"id":1,"status":"Available","charging":false}]}]}}"""
                .formatted(w.mandant(), w.site(), w.box(), Instant.now(), id, vendor,
                        serial == null ? "" : "\"serial\":\"" + serial + "\",");
        listener.handle("ems/%s/%s/%s/status".formatted(w.mandant(), w.site(), w.box()),
                payload.getBytes(StandardCharsets.UTF_8));
        // Der Zuhörer räumt den Mandanten ab, wie nach jeder Nachricht; die Anfrage danach bringt ihren eigenen mit.
        TenantContext.set(w.mandant());
    }
}
