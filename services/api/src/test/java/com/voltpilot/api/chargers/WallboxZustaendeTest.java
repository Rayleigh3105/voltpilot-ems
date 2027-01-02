package com.voltpilot.api.chargers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.geraetesuche.KlopftAnSpeicher;
import com.voltpilot.api.ocpp.OcppWiring;
import com.voltpilot.api.repo.DeviceChargerStatusRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.ueberwachung.LadepunktWerteLeser;
import com.voltpilot.api.ueberwachung.WerteKatalog;
import com.voltpilot.api.ueberwachung.WerteLeser;
import com.voltpilot.api.web.SiteChargerController;
import com.voltpilot.api.web.dto.SiteChargingDto;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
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
 * VOE-261, Teil {@code p-api-daten}, gegen echtes Postgres (RLS, Flyway) durch den ECHTEN Herzschlag-Zuhörer:
 * (1) die Lesefläche der Wallboxen trägt anklopfende Kennungen, letzten Kontakt, Boxtausch, {@code note_code}
 * und {@code need_kw}; (2) die Meldung {@code wallbox_meldet_sich_nicht} urteilt je Wallbox; (3) „Ja, übernehmen“
 * behält Komponente, Verdrahtung und Einstellungen und legt keine neue Komponente an.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class WallboxZustaendeTest {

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
    ChargerComponentComposer composer;
    @Autowired
    KlopftAnSpeicher klopftAn;
    @Autowired
    SiteChargerController controller;
    @Autowired
    LadepunktWerteLeser leser;
    @Autowired
    WerteKatalog katalog;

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

    // ------------------------------------------------------------------ (1) die Lesefläche

    @Test
    void lesefleacheTraegtAnklopfendeKennungenKontaktBoxtauschUndGruende() {
        Welt w = welt();
        Instant kontakt = Instant.now().minus(Duration.ofMinutes(30)).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        String ersterBlock = block(kontakt, """
                {"id":"WB-ALT","label":"Garage","connected":true,"ready":false,"last_seen":"%s",
                 "note":"Verdrahtung fehlt: Für die Ladesäule WB-ALT sind Spannung, Phasen und Höchststrom nicht hinterlegt",
                 "note_code":"verdrahtung_fehlt",
                 "connectors":[
                   {"id":1,"status":"Preparing","charging":false,"reason":"kein_ueberschuss",
                    "reason_text":"wartet — kein Überschuss","need_kw":4.14},
                   {"id":2,"status":"Charging","charging":true,"reason":"laedt","need_kw":9.9}]}""".formatted(kontakt),
                "{\"id\":\"WB-NEU\",\"first_seen\":\"" + kontakt.minusSeconds(600) + "\",\"last_seen\":\""
                        + kontakt + "\",\"attempts\":7}");
        herzschlag(w, w.box(), ersterBlock);

        SiteChargingDto sicht = lesen(w);
        assertThat(sicht.chargers()).hasSize(1);
        SiteChargingDto.ChargePointDto wb = sicht.chargers().get(0);
        assertThat(wb.noteCode()).isEqualTo("verdrahtung_fehlt");
        assertThat(wb.rejected()).singleElement().satisfies(k -> {
            assertThat(k.id()).isEqualTo("WB-NEU");
            assertThat(k.attempts()).isEqualTo(7);
            assertThat(k.firstSeen()).isEqualTo(kontakt.minusSeconds(600));
            assertThat(k.lastSeen()).isEqualTo(kontakt);
        });
        assertThat(wb.lastContactAt()).isEqualTo(kontakt);
        assertThat(wb.lastContactDeviceId()).isEqualTo(w.box());
        assertThat(wb.boxSwapAt()).as("die Box ist noch eingebaut").isNull();
        assertThat(wb.connectors().get(0).needKw()).isEqualTo(4.14);
        assertThat(wb.connectors().get(1).needKw()).as("ohne kein_ueberschuss kein Bedarf").isNull();

        // Boxtausch: die alte Box wird ausgebaut, die neue kennt die Wallbox nur als eingetragene, nie gesehene.
        Instant tausch = kontakt.plus(Duration.ofMinutes(10)).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        root.update("UPDATE device SET status = 'ausgebaut', ausgebaut_am = ? WHERE id = ?",
                java.sql.Timestamp.from(tausch), w.box());
        UUID neueBox = box(w, "neu");
        herzschlag(w, neueBox, """
                {"reported_at":"%s","enabled":true,"control_enabled":true,"grid_limit_kw":20,
                 "chargers":[{"id":"WB-ALT","connected":false,"ready":false,"connectors":[]}]}"""
                .formatted(Instant.now()));

        wb = lesen(w).chargers().get(0);
        assertThat(wb.deviceId()).isEqualTo(neueBox);
        assertThat(wb.lastSeen()).as("die neue Box sah sie nie").isNull();
        assertThat(wb.lastContactAt()).as("der Kontakt über alle Boxen").isEqualTo(kontakt);
        assertThat(wb.lastContactDeviceId()).isEqualTo(w.box());
        assertThat(wb.boxSwapAt()).isEqualTo(tausch);
        assertThat(wb.rejected()).as("die neue Box meldete kein rejected: unbekannt, nie leer").isNull();
        assertThat(wb.noteCode()).isNull();
    }

    /**
     * Auftrag „Wallbox nach Marke“: hält eine Wallbox ihre Ladegrenze dauerhaft nicht ein, sagt das Portal das -
     * der Befund der Box kommt bis zur Lesefläche und verschwindet, sobald die Box ihn nicht mehr meldet.
     */
    @Test
    void lesefleacheTraegtDenBefundDerNichtGehaltenenLadegrenze() {
        Welt w = welt();
        String stecker = """
                {"id":"WB","connected":true,"ready":true,"connectors":[
                  {"id":1,"status":"Charging","charging":true,"allocated_kw":4.1,"power_kw":11.0%s}]}""";

        herzschlag(w, w.box(), block(Instant.now(), stecker.formatted(",\"limit_ignored\":true"), null));
        assertThat(lesen(w).chargers().get(0).connectors().get(0).limitIgnored()).isTrue();

        herzschlag(w, w.box(), block(Instant.now(), stecker.formatted(""), null));
        assertThat(lesen(w).chargers().get(0).connectors().get(0).limitIgnored()).isFalse();
    }

    // ------------------------------------------------------------------ (2) die Meldung je Wallbox

    @Test
    void meldungUrteiltJeWallboxUndEineNieGeseheneSchweigtDieAnderenNicht() {
        Welt w = welt();
        Instant lange = Instant.now().minus(Duration.ofHours(5)).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        // Alte Box: WB-ALT meldete sich zuletzt vor fünf Stunden bei ihr.
        herzschlag(w, w.box(), block(Instant.now(), """
                {"id":"WB-ALT","connected":false,"ready":false,"last_seen":"%s","connectors":[]}""".formatted(lange), null));
        TenantContext.set(w.mandant());
        Instant tausch = lange.plus(Duration.ofHours(1));
        root.update("UPDATE device SET status = 'ausgebaut', ausgebaut_am = ? WHERE id = ?",
                java.sql.Timestamp.from(tausch), w.box());
        UUID neueBox = box(w, "neu");

        // Die neue Box trägt WB-ALT ein, sah sie aber nie; daneben steht eine nie gesehene WB-LEER.
        herzschlag(w, neueBox, block(Instant.now(), """
                {"id":"WB-ALT","connected":false,"ready":false,"connectors":[]},
                {"id":"WB-LEER","connected":false,"ready":false,"connectors":[]}""", null));
        WerteLeser.Lesung l = wallboxMeldung(w);
        assertThat(l.bekannt()).as("die nie gesehene WB-LEER schweigt WB-ALT nicht").isTrue();
        assertThat(l.zustandswort()).isEqualTo(LadepunktWerteLeser.NICHT_ERREICHBAR);
        assertThat(l.messzeit()).isEqualTo(lange);
        assertThat(l.text()).contains("WB-ALT").contains("kennt die neue Box noch nicht")
                .contains("Adresse der neuen Box");
        assertThat(l.text()).doesNotContain("WB-LEER");

        // Meldet sich WB-ALT an der neuen Box wieder: erreichbar, WB-LEER bleibt unbekannt.
        herzschlag(w, neueBox, block(Instant.now(), """
                {"id":"WB-ALT","connected":true,"ready":true,"last_seen":"%s","connectors":[]},
                {"id":"WB-LEER","connected":false,"ready":false,"connectors":[]}""".formatted(Instant.now()), null));
        assertThat(wallboxMeldung(w).zustandswort()).isEqualTo(LadepunktWerteLeser.ERREICHBAR);
    }

    @Test
    void nachDerUebernahmeMeldetDieAlteKennungNichtAlsAusgefallen() {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "WB-ALT", "Garage", 11.0, 1, "nur_sonne", null, "haus", w.box(),
                new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 16.0), "t");
        Instant lange = Instant.now().minus(Duration.ofHours(5)).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        herzschlag(w, w.box(), block(Instant.now(), """
                {"id":"WB-ALT","connected":false,"ready":false,"last_seen":"%s","connectors":[]}""".formatted(lange),
                "{\"id\":\"WB-NEU\",\"first_seen\":\"" + lange + "\",\"last_seen\":\"" + Instant.now()
                        + "\",\"attempts\":3}"));
        WerteLeser.Lesung vorher = wallboxMeldung(w);
        assertThat(vorher.zustandswort()).isEqualTo(LadepunktWerteLeser.NICHT_ERREICHBAR);
        assertThat(vorher.text()).contains("klopft mit der Kennung WB-NEU an");

        TenantContext.set(w.mandant());
        service.kennungUebernehmen(w.site(), "WB-ALT", "WB-NEU", "t");
        herzschlag(w, w.box(), block(Instant.now(), """
                {"id":"WB-NEU","connected":true,"ready":true,"last_seen":"%s","connectors":[]}""".formatted(Instant.now()),
                null));

        WerteLeser.Lesung nachher = wallboxMeldung(w);
        assertThat(nachher.zustandswort()).as("die alte Kennung ist gestrichen und zählt nicht mehr")
                .isEqualTo(LadepunktWerteLeser.ERREICHBAR);
    }

    // ------------------------------------------------------------------ (3) „Ja, übernehmen“

    @Test
    void uebernehmenBehaeltKomponenteVerdrahtungUndEinstellungenOhneNeueKomponente() throws Exception {
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "WB-ALT", "Garage", 11.0, 1, "nur_sonne", null, "haus", w.box(),
                new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 16.0), "t");
        herzschlag(w, w.box(), block(Instant.now(), """
                {"id":"WB-ALT","connected":true,"ready":true,"connectors":[{"id":1,"status":"Available","charging":false}]}""",
                null));
        TenantContext.set(w.mandant());
        UUID komponente = chargerStatus.entityIdsOf(w.site(), "WB-ALT").get(0);
        assertThat(komponenten(w)).isOne();

        // Nicht angeklopft: keine Übernahme einer beliebigen Kennung.
        TenantContext.set(w.mandant());
        assertThatThrownBy(() -> service.kennungUebernehmen(w.site(), "WB-ALT", "WB-NEU", "t"))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));

        Instant jetzt = Instant.now().minusSeconds(30).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        herzschlag(w, w.box(), block(Instant.now(), """
                {"id":"WB-ALT","connected":false,"ready":false,"connectors":[]}""",
                "{\"id\":\"WB-NEU\",\"first_seen\":\"" + jetzt.minusSeconds(60) + "\",\"last_seen\":\"" + jetzt
                        + "\",\"attempts\":4}"));
        TenantContext.set(w.mandant());
        assertThatThrownBy(() -> service.kennungUebernehmen(w.site(), "gibt-es-nicht", "WB-NEU", "t"))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));

        service.kennungUebernehmen(w.site(), "WB-ALT", "WB-NEU", "t");

        var neu = configs.allowlist(w.site()).stream().filter(c -> c.chargePointId().equals("WB-NEU")).findFirst()
                .orElseThrow();
        assertThat(neu.label()).isEqualTo("Garage");
        assertThat(neu.ratedKw()).isEqualTo(11.0);
        assertThat(neu.source()).isEqualTo("nur_sonne");
        assertThat(neu.connection()).isEqualTo("haus");
        assertThat(configs.allowlist(w.site())).extracting("chargePointId").containsExactly("WB-NEU");
        assertThat(configs.removedChargePointIds(w.site())).containsExactly("WB-ALT");
        assertThat(wiringIds(w)).as("die Verdrahtung zieht mit der Wallbox um").containsExactly("WB-NEU");

        // Die neue Kennung meldet sich: sie trägt die alte Komponente, es entsteht keine zweite.
        herzschlag(w, w.box(), block(Instant.now(), """
                {"id":"WB-NEU","connected":true,"ready":true,"connectors":[{"id":1,"status":"Available","charging":false}]}""",
                null));
        TenantContext.set(w.mandant());
        assertThat(chargerStatus.entityIdsOf(w.site(), "WB-NEU")).containsExactly(komponente);
        assertThat(komponenten(w)).as("keine neue Gerätekennung").isOne();
        assertThat(lesen(w).chargers()).singleElement().satisfies(wb -> {
            assertThat(wb.chargePointId()).isEqualTo("WB-NEU");
            assertThat(wb.formerIds()).as("die Ladungen liegen unter der alten Kennung").containsExactly("WB-ALT");
        });

        // Wer zurückgenommen wird, ist keine Wallbox mit früheren Kennungen mehr.
        TenantContext.set(w.mandant());
        configs.removeChargePoint(w.site(), "WB-NEU", "t");
        assertThat(root.queryForObject("SELECT cardinality(frueher_kennungen) FROM site_charge_point_allowlist "
                + "WHERE site_id = ? AND charge_point_id = 'WB-NEU'", Integer.class, w.site())).isZero();
        assertThat(root.queryForObject("SELECT uebernimmt_entity_id IS NULL FROM site_charge_point_allowlist "
                + "WHERE site_id = ? AND charge_point_id = 'WB-NEU'", Boolean.class, w.site())).isTrue();

        // Eine schon eingetragene Kennung lässt sich nicht noch einmal übernehmen.
        assertThatThrownBy(() -> service.kennungUebernehmen(w.site(), "WB-NEU", "WB-NEU", "t"))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void uebernehmenSendetNeueKennungAnDieKlopfBoxUndNimmtDieAlteZurueck() {
        // Boxtausch: die alte Box meldete WB-ALT und ist ausgebaut, WB-NEU klopft an der neuen Box an.
        Welt w = welt();
        TenantContext.set(w.mandant());
        service.admit(w.site(), "WB-ALT", "Garage", 11.0, 1, "nur_sonne", null, "haus", w.box(),
                new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 16.0), "t");
        herzschlag(w, w.box(), block(Instant.now(), """
                {"id":"WB-ALT","connected":true,"ready":true,"connectors":[]}""", null));
        root.update("UPDATE device SET status = 'ausgebaut', ausgebaut_am = now() WHERE id = ?", w.box());
        UUID zweite = box(w, "zweite");
        Instant jetzt = Instant.now().minusSeconds(30).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        herzschlag(w, zweite, block(Instant.now(), """
                {"id":"WB-ALT","connected":false,"ready":false,"connectors":[]}""",
                "{\"id\":\"WB-NEU\",\"first_seen\":\"" + jetzt.minusSeconds(60) + "\",\"last_seen\":\"" + jetzt
                        + "\",\"attempts\":4}"));
        org.mockito.Mockito.clearInvocations(publisher);
        TenantContext.set(w.mandant());

        service.kennungUebernehmen(w.site(), "WB-ALT", "WB-NEU", "t");

        var gesendet = org.mockito.Mockito.mockingDetails(publisher).getInvocations().stream()
                .filter(i -> i.getMethod().getName().equals("publish")).toList();
        assertThat(gesendet).as("genau eine Box bekommt das Dokument").hasSize(1);
        Object[] a = gesendet.get(0).getArguments();
        assertThat(a[2]).as("die Box, an der die neue Kennung anklopft").isEqualTo(zweite).isNotEqualTo(w.box());
        @SuppressWarnings("unchecked")
        List<com.voltpilot.api.web.dto.ChargingConfigDto.AllowedChargePointDto> zugelassen =
                (List<com.voltpilot.api.web.dto.ChargingConfigDto.AllowedChargePointDto>) a[8];
        @SuppressWarnings("unchecked")
        List<String> zurueck = (List<String>) a[9];
        assertThat(zugelassen).extracting("chargePointId").containsExactly("WB-NEU");
        assertThat(zurueck).as("die alte Kennung wird der Box zurückgenommen").contains("WB-ALT");
    }

    @Test
    void uebernehmenAnEinerZweitenBoxOhneGemeinsameSteuerungIst422() {
        Welt w = welt();
        UUID zweite = box(w, "zweite");
        TenantContext.set(w.mandant());
        service.admit(w.site(), "WB-ALT", "Garage", 11.0, 1, "nur_sonne", null, "haus", w.box(),
                new OcppWiring.Spec(List.of(1, 2, 3), 230.0, 16.0), "t");
        herzschlag(w, w.box(), block(Instant.now(), """
                {"id":"WB-ALT","connected":true,"ready":true,"connectors":[]}""", null));
        Instant jetzt = Instant.now().minusSeconds(30).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        herzschlag(w, zweite, block(Instant.now(), """
                {"id":"WB-ANDERE","connected":true,"ready":true,"connectors":[]}""",
                "{\"id\":\"WB-NEU\",\"first_seen\":\"" + jetzt.minusSeconds(60) + "\",\"last_seen\":\"" + jetzt
                        + "\",\"attempts\":2}"));
        TenantContext.set(w.mandant());

        assertThatThrownBy(() -> service.kennungUebernehmen(w.site(), "WB-ALT", "WB-NEU", "t"))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(422));
        assertThat(configs.allowlist(w.site())).extracting("chargePointId").containsExactly("WB-ALT");
    }

    @Test
    void uebernehmenEinerFremdenAnlageIst404() {
        Welt w = welt();
        Welt fremd = welt();
        TenantContext.set(fremd.mandant());
        assertThatThrownBy(() -> service.kennungUebernehmen(w.site(), "WB-ALT", "WB-NEU", "t"))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    // ------------------------------------------------------------------ Gerüst

    private Welt welt() {
        int nr = NR.incrementAndGet();
        UUID t = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class,
                "Wallbox-Zustände #" + nr);
        UUID site = root.queryForObject("INSERT INTO site (tenant_id, name) VALUES (?, 'Haus') RETURNING id",
                UUID.class, t);
        UUID box = UUID.randomUUID();
        root.update("INSERT INTO device (id, tenant_id, site_id, external_ref, status) VALUES (?, ?, ?, ?, 'claimed')",
                box, t, site, "edge-wallbox-zustand-" + nr);
        return new Welt(t, site, box);
    }

    private UUID box(Welt w, String name) {
        UUID box = UUID.randomUUID();
        root.update("INSERT INTO device (id, tenant_id, site_id, external_ref, status) VALUES (?, ?, ?, ?, 'claimed')",
                box, w.mandant(), w.site(), "edge-wallbox-" + name + "-" + NR.incrementAndGet());
        return box;
    }

    private WerteLeser.Lesung wallboxMeldung(Welt w) {
        TenantContext.set(w.mandant());
        return leser.lese(katalog.eintrag("ladepunkt.wallbox_meldet_sich_nicht"), WerteLeser.Bezug.anlage(w.site()),
                Instant.now());
    }

    private SiteChargingDto lesen(Welt w) {
        TenantContext.set(w.mandant());
        return controller.chargers(w.site());
    }

    private int komponenten(Welt w) {
        return root.queryForObject("SELECT count(*) FROM measurement_point WHERE site_id = ? AND entity_type = 'ev-charger'",
                Integer.class, w.site());
    }

    private List<String> wiringIds(Welt w) throws Exception {
        List<String> ids = new java.util.ArrayList<>();
        for (var e : new com.fasterxml.jackson.databind.ObjectMapper().readTree(configs.ocppControl(w.site()))
                .path("electrical")) {
            ids.add(e.path("charge_point_id").asText());
        }
        return ids;
    }

    /** Der Block {@code chargers} eines Herzschlags; {@code rejected} nur, wenn die Box das Feld sendet. */
    private static String block(Instant reportedAt, String charger, String rejected) {
        return """
                {"reported_at":"%s","enabled":true,"control_enabled":true,"grid_limit_kw":20,
                 "chargers":[%s]%s}""".formatted(reportedAt, charger,
                rejected == null ? "" : ",\"rejected\":[" + rejected + "]");
    }

    /** Ein Herzschlag der Box durch den ECHTEN Zuhörer (mit echter Komposition und echtem Klopf-Speicher). */
    private void herzschlag(Welt w, UUID box, String chargersBlock) {
        @SuppressWarnings("unchecked")
        ObjectProvider<ChargerComponentComposer> komposition = mock(ObjectProvider.class);
        when(komposition.getIfAvailable()).thenReturn(composer);
        @SuppressWarnings("unchecked")
        ObjectProvider<com.voltpilot.api.command.CommandLogWriter> leerLog = mock(ObjectProvider.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<com.voltpilot.api.fahrzeuge.SiteVehicleRepository> leerFahrzeuge = mock(ObjectProvider.class);
        ChargerStatusListener listener = new ChargerStatusListener("tcp://unused", "", "", devices, chargerStatus,
                komposition, leerLog, leerFahrzeuge);
        listener.setVerdrahtung(service);
        listener.setKlopftAn(klopftAn);
        String payload = """
                {"schema_version":"1.0","tenant_id":"%s","site_id":"%s","device_id":"%s","online":true,
                 "chargers":%s}""".formatted(w.mandant(), w.site(), box, chargersBlock);
        listener.handle("ems/%s/%s/%s/status".formatted(w.mandant(), w.site(), box),
                payload.getBytes(StandardCharsets.UTF_8));
    }
}
