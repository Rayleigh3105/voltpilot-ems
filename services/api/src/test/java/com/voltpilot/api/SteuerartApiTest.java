package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.chargers.ChargerComponentComposer;
import com.voltpilot.api.flows.FlowDeploymentPublisher;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.verbraucher.SteuerartSatz;
import com.voltpilot.api.verbraucher.SteuerartService;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der SCHREIBPFAD der Steuerart gegen echtes TimescaleDB + Keycloak (Konzept
 * {@code vp-verbrauchsmgmt-konzept-v1} §3/§4.4, Paket P2).
 *
 * <p>Die REGELN liegen rein ({@code SteuerartSatzTest},
 * {@code SteuerartRundlaufTest}); hier faehrt die REISE:
 *
 * <ol>
 *   <li>ein Heizstab bekommt eine Steuerart, die es vorher nicht gab - das
 *       Profil entsteht dabei, die Policy wird eine neue AKTIVE Fassung, und
 *       die Zone liest sie sofort zurueck;</li>
 *   <li>eine zweite Wahl loest die erste ab (neue Fassung, die alte
 *       stillgelegt) - der Kunde stellt um, nichts geht verloren;</li>
 *   <li>„Sofort" NIMMT die Policy zurueck, statt eine leere zu schreiben;</li>
 *   <li>eine GESPERRTE Wahl wird mit GENAU ihrem Grund abgelehnt, und es wird
 *       dabei NICHTS geschrieben;</li>
 *   <li>eine OCPP-Saeule sagt ehrlich, dass ihr Weg noch nicht hier liegt -
 *       auf der Route UND in ihren Optionen;</li>
 *   <li>der Mandanten-Zaun: fremde Anlage 404.</li>
 * </ol>
 *
 * <p><b>⚠ Die Aktivierungs-Flags stehen hier AN und der Compiler-Transport ist
 * gefaked</b> (das {@code FlowPeakShavingApiTest}-Muster): eine JVM hat kein
 * Node, und der Broker ist in einem Testlauf nicht erreichbar. Genau deshalb
 * beweist dieser Test den WEG - dass die Steuerart durch dieselbe
 * Aktivierungs-Maschinerie geht wie eine Regel aus dem Baukasten -, nicht die
 * Maschinerie selbst (die hat ihre eigenen Beweise).
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        classes = {ApiApplication.class, SteuerartApiTest.Fakes.class})
@ActiveProfiles("local")
class SteuerartApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String TENANT_A = "00000000-0000-0000-0000-000000000001";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @Container
    static final TestKeycloak KEYCLOAK =
            new TestKeycloak();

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
        // Die Steuerart geht durch den ECHTEN Aktivierungspfad - also stehen
        // seine zwei Tore hier an, wie auf einer scharfgeschalteten Anlage.
        registry.add("voltpilot.consumer-control.enabled", () -> "true");
        registry.add("voltpilot.consumer-control.policy-compiler-enabled", () -> "true");

        String realm = KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot";
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> realm);
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> realm + "/protocol/openid-connect/certs");
    }

    /**
     * Die zwei Stand-ins, ohne die eine reaktive Steuerart in einem Testlauf
     * nicht aktivierbar waere: der flowc-Transport (kein Node in der JVM) und
     * der Verteil-Weg (kein Broker). Beide geben genau das zurueck, was der
     * echte Weg zurueckgibt - der Rest der Kette ist unveraendert echt.
     */
    @TestConfiguration
    static class Fakes {

        @Bean
        com.voltpilot.api.flows.FlowCompilerHttp flowCompilerHttp() throws Exception {
            String artifact = java.nio.file.Files.readString(java.nio.file.Path.of("..", "..",
                    "docs", "contracts", "v2", "examples", "flow-artifact.valid.artifact.json"));
            return (uri, body) -> new com.voltpilot.api.flows.FlowCompilerHttp.Response(200,
                    artifact);
        }

        @Bean
        FlowDeploymentPublisher flowDeploymentPublisher() {
            return new FlowDeploymentPublisher("tcp://localhost:1", "", "") {
                @Override
                public synchronized boolean publishDeployment(UUID tenantId, UUID siteId,
                        UUID deviceId, byte[] payload) {
                    return true;
                }
            };
        }
    }

    @LocalServerPort
    int port;

    @Autowired
    TestRestTemplate rest;

    @Autowired
    ChargerComponentComposer composer;

    @Autowired
    com.voltpilot.api.uems.BoxFaehigkeiten faehigkeiten;

    private final ObjectMapper json = new ObjectMapper();

    @Test
    void derKundeSetztDieSteuerartUndDieZoneLiestSieZurueck() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart P2");
        try {
            // Eine Anlage MIT Erzeugung und dynamischem Tarif - sonst waeren
            // „Überschuss" und „Günstige Stunden" zu Recht gesperrt.
            erzeugerAnlegen(site);
            tarifDynamisch(customer, site);
            // ⚠ Ein Geraet ist PFLICHT, sobald eine Steuerart ein Edge-Artefakt
            // erzeugt (die Ueberschuss-Quelle tut das): ohne eindeutiges
            // Gateway kann der Aktivierungspfad nichts verteilen und antwortet
            // - zu Recht - mit 503 statt eine Zusage zu speichern, die kein
            // Geraet ausfuehrt.
            claim(customer, site, "p2-steuerart-01");
            UUID heizstab = createConsumer(customer, site, "heating-rod", "Heizstab Keller", 3.0);

            // --- 1 · die erste Steuerart -------------------------------------
            JsonNode gesetzt = put(pfad(site, heizstab), customer, Map.of(
                    "quelle", "feste_zeiten",
                    "fenster", Map.of("tage", "daily", "von", "22:00", "bis", "06:00")));
            assertThat(gesetzt.path("aktiv").asBoolean()).as("aktiviert: %s", gesetzt).isTrue();
            assertThat(gesetzt.path("steuerart").path("quelle").asText())
                    .isEqualTo("feste_zeiten");

            JsonNode zeile = eintrag(getJson(zone(site), customer), "Heizstab Keller");
            assertThat(zeile.path("steuerart").path("quelle").asText()).isEqualTo("feste_zeiten");
            assertThat(zeile.path("steuerart").path("herkunft").asText()).isEqualTo("policy");
            assertThat(zeile.path("steuerart").path("fenster").path("von").asText())
                    .isEqualTo("22:00");
            // Das Profil ist dabei ENTSTANDEN - vorher gab es keines.
            assertThat(zeile.path("aktiv").asBoolean()).isTrue();
            assertThat(policyFassungen(site, heizstab)).isEqualTo(1);

            // --- 2 · umstellen ------------------------------------------------
            // Der Kern-Fall des Browser-Beweises: von einer Zeitregel auf
            // „Überschuss ab 2,5 kW" - eine NEUE Fassung, die alte stillgelegt.
            JsonNode um = put(pfad(site, heizstab), customer, Map.of(
                    "quelle", "ueberschuss", "schwelleKw", 2.5, "mindestlaufzeitMinuten", 15));
            assertThat(um.path("aktiv").asBoolean()).as("umgestellt: %s", um).isTrue();
            JsonNode nachher = eintrag(getJson(zone(site), customer), "Heizstab Keller");
            assertThat(nachher.path("steuerart").path("quelle").asText()).isEqualTo("ueberschuss");
            assertThat(nachher.path("steuerart").path("schwelleKw").asDouble()).isEqualTo(2.5);
            assertThat(policyFassungen(site, heizstab)).as("append-only: die alte Fassung bleibt")
                    .isEqualTo(2);
            assertThat(aktiveFassungen(site, heizstab)).as("es gilt immer genau EINE").isEqualTo(1);
            // Die Folgefrage „Mindestlaufzeit" wohnt im PROFIL, nicht im Dokument.
            assertThat(minOnSeconds(site, heizstab)).isEqualTo(900);

            // --- 3 · „Sofort" nimmt zurueck -----------------------------------
            JsonNode sofort = put(pfad(site, heizstab), customer, Map.of("quelle", "sofort"));
            assertThat(sofort.path("steuerart").path("quelle").asText()).isEqualTo("sofort");
            assertThat(aktiveFassungen(site, heizstab))
                    .as("„Sofort\" schreibt keine leere Policy - es nimmt die aktive zurueck")
                    .isZero();
            assertThat(policyFassungen(site, heizstab)).as("nichts geloescht").isEqualTo(2);
            assertThat(eintrag(getJson(zone(site), customer), "Heizstab Keller")
                    .path("steuerart").path("quelle").asText()).isEqualTo("sofort");
        } finally {
            deleteSite(site);
        }
    }

    // VOE-620: eine direkt gelesene Wallbox ist ein Ladepunkt; ohne Freigabe nimmt der Server keine Steuerart an.
    @Test
    void eineDirektGeleseneWallboxOhneFreigabeIstLadepunktUndNimmtKeineSteuerart() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Wallbox nur gemessen");
        try {
            for (String[] fall : new String[][] {
                    {"KEBA", "modbus_profil", "certified:keba:kecontact-p30-c-series"},
                    {"go-e", "goe_http_api", "builtin:go-e:goe_http_api"}}) {
                UUID wallbox = UUID.randomUUID();
                exec("INSERT INTO measurement_point (id, tenant_id, site_id, role, label, entity_type, control, "
                        + "communication, template_ref, template_version, capabilities) VALUES ('" + wallbox + "', '" + TENANT_A + "', '"
                        + site + "', 'consumer', '" + fall[0] + "', 'wallbox', true, '" + fall[1] + "', '" + fall[2]
                        + "', 1, '{\"measure\":[{\"channel\":\"power_kw\"}]}'::jsonb)");

                JsonNode zeile = eintrag(getJson(zone(site), customer), fall[0]);
                assertThat(zeile.path("ladepunkt").asBoolean()).as(fall[0]).isTrue();
                assertThat(zeile.path("optionen").path("schreibbar").asBoolean()).as(fall[0]).isFalse();

                ResponseEntity<String> res = rest.exchange(url(pfad(site, wallbox)), HttpMethod.PUT,
                        new HttpEntity<>(Map.of("quelle", "sofort"), bearer(customer)), String.class);
                assertThat(res.getStatusCode()).as(res.getBody()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
                assertThat(nachricht(res))
                        .startsWith("Steuern ist für dieses Modell noch nicht freigegeben.");
            }
        } finally {
            deleteSite(site);
        }
    }

    @Test
    void dieSteuerartZaehltSichSelbstNichtAlsRegel() throws Exception {
        // ⚠ Eine Steuerart mit LOKALEM Signal erzeugt einen generierten
        // Verbraucher-Flow, der die Komponente beansprucht. Er IST die
        // Steuerart, keine Regel daneben - zählte die Zeile ihn mit, behauptete
        // jede frisch gesetzte Überschuss-Steuerart „1 Regel" über sich selbst
        // (im Browser aufgefallen, nicht im Unit-Test).
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart Regelzahl");
        try {
            erzeugerAnlegen(site);
            claim(customer, site, "p2-regelzahl-01");
            UUID heizstab = createConsumer(customer, site, "heating-rod", "Heizstab", 3.0);
            JsonNode gesetzt = put(pfad(site, heizstab), customer,
                    Map.of("quelle", "ueberschuss", "schwelleKw", 2.5));
            assertThat(gesetzt.path("aktiv").asBoolean()).as("aktiviert: %s", gesetzt).isTrue();

            JsonNode zeile = eintrag(getJson(zone(site), customer), "Heizstab");
            assertThat(zeile.path("steuerart").path("quelle").asText()).isEqualTo("ueberschuss");
            assertThat(zeile.path("regeln").asInt())
                    .as("die Steuerart ist keine Regel daneben").isZero();
        } finally {
            deleteSite(site);
        }
    }

    @Test
    void eineGesperrteWahlWirdMitIhremGrundAbgelehntUndSchreibtNichts() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart Sperren");
        try {
            UUID last = createConsumer(customer, site, "generic-load", "Schaltlast", 2.0);

            // Ohne hinterlegten Tarif ist „Günstige Stunden" gesperrt - und der
            // Satz nennt den WEG, statt einen Vertrag zu behaupten.
            ResponseEntity<String> preis = putRaw(pfad(site, last), customer,
                    Map.of("quelle", "guenstig", "preisgrenzeCtKwh", 9));
            assertThat(preis.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(nachricht(preis)).contains("Stromtarif ist noch nicht hinterlegt");

            // Ohne PV ist „Überschuss" gesperrt.
            ResponseEntity<String> pv = putRaw(pfad(site, last), customer,
                    Map.of("quelle", "ueberschuss"));
            assertThat(pv.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(nachricht(pv)).contains("keine PV");

            // Eine Quelle, die dieser Typ gar nicht kennt.
            ResponseEntity<String> fremd = putRaw(pfad(site, last), customer,
                    Map.of("quelle", "nachts_wenn_der_mond"));
            assertThat(fremd.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

            // Und ein Ziel, das dieser Typ nicht kennt.
            ResponseEntity<String> ziel = putRaw(pfad(site, last), customer, Map.of(
                    "quelle", "feste_zeiten",
                    "fenster", Map.of("tage", "daily", "von", "13:00", "bis", "15:00"),
                    "ziel", "bis_uhrzeit"));
            assertThat(ziel.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

            assertThat(policyFassungen(site, last))
                    .as("keine abgelehnte Wahl hinterlaesst eine Fassung").isZero();
        } finally {
            deleteSite(site);
        }
    }

    /**
     * Auftrag VOE-635: „Günstig“ geht mit festem Preis nur, wenn das Netzentgelt nach Uhrzeit gewählt ist - ohne
     * Wahl ändert sich nichts, auch bei einem festen Tarif ohne hinterlegten Preis.
     */
    @Test
    void guenstigGehtBeiFestemPreisErstMitNetzentgeltNachUhrzeit() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart Festpreis");
        try {
            claim(customer, site, "m3-steuerart-01");
            UUID last = createConsumer(customer, site, "generic-load", "Schaltlast", 2.0);
            // Börsenpreise der letzten Tage: aus ihnen entstünde eine Grenze, die dieser Vertrag nicht kennt.
            exec("INSERT INTO day_ahead_prices (ts, bidding_zone, resolution, price_eur_mwh, currency, source) "
                    + "SELECT date_trunc('hour', now()) - (h || ' hours')::interval, s.bidding_zone, 'PT60M', "
                    + "40 + h, 'EUR', 'test' FROM generate_series(1, 48) h, site s WHERE s.id = '" + site + "' "
                    + "ON CONFLICT DO NOTHING");
            festpreis(customer, site, null);
            Map<String, Object> guenstig = Map.of("quelle", "guenstig", "preisgrenzeCtKwh", 30);

            ResponseEntity<String> ohne = putRaw(pfad(site, last), customer, guenstig);
            assertThat(ohne.getStatusCode()).as("%s", ohne.getBody()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(nachricht(ohne)).contains("keine stündlichen Preise");

            festpreis(customer, site, 32);
            ResponseEntity<String> wahl = rest.exchange(url("/api/v1/sites/" + site + "/netzentgelt-modul3"),
                    HttpMethod.PUT, new HttpEntity<>(Map.of("gewaehlt", true, "eigen", Map.of("htCt", 10, "stCt", 6,
                            "ntCt", 2, "htFenster", "16:00-20:00", "ntFenster", "22:00-05:00", "quartale",
                            java.util.List.of(1, 2, 3, 4))), bearer(customer)), String.class);
            assertThat(wahl.getStatusCode()).as("%s", wahl.getBody()).isEqualTo(HttpStatus.OK);

            JsonNode gesetzt = put(pfad(site, last), customer, guenstig);
            assertThat(gesetzt.path("aktiv").asBoolean()).as("%s", gesetzt).isTrue();
            assertThat(gesetzt.path("steuerart").path("quelle").asText()).isEqualTo("guenstig");
        } finally {
            deleteSite(site);
        }
    }

    /**
     * P5: die Steuerart einer OCPP-Säule wird geschrieben - über ZWEI Wege,
     * EINEN Schreibpfad. Die QUELLE landet in der Quellen-Bahn der Box
     * (`charge_points[].source`), das ZIEL in der Policy.
     */
    @Test
    void dieSteuerartEinerOcppSaeuleFaehrtDieBahnDerBoxUndIhrZielDiePolicy() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart OCPP");
        try {
            erzeugerAnlegen(site); // ohne PV waere „Ueberschuss" gesperrt
            UUID device = claim(customer, site, "edge-steuerart-ocpp");
            UUID saeule = ocppKomponente(site, "Stellplatz 1");
            bindeSaeule(site, device, saeule, "SAEULE-P5");
            // Sie muss EINGETRAGEN sein - auf eine Kennung, die die Anlage
            // nicht führt, lässt sich keine Bahn schreiben.
            postRaw("/api/v1/sites/" + site + "/charging-config/charge-points", customer,
                    Map.of("chargePointId", "SAEULE-P5"));

            // (1) Überschuss -> die Bahn, und KEINE Policy: die Bahn allein IST
            // die Steuerart, sie zusätzlich als Regel zu schreiben wäre
            // dieselbe Aussage zweimal.
            ResponseEntity<String> res = putRaw(pfad(site, saeule), customer, Map.of(
                    "quelle", "ueberschuss", "ueberschussModus", "mindestleistung",
                    "mindestleistungKw", 4.2));
            assertThat(res.getStatusCode()).as("%s", res.getBody()).isEqualTo(HttpStatus.OK);
            JsonNode cfg = getJson("/api/v1/sites/" + site + "/charging-config", customer);
            JsonNode cp = cfg.path("chargePoints").get(0);
            assertThat(cp.path("source").asText()).isEqualTo("sonne_zuerst");
            assertThat(cp.path("minKw").asDouble()).isEqualTo(4.2);
            assertThat(policyFassungen(site, saeule))
                    .as("die Bahn traegt die Quelle - kein Dokument daneben").isZero();

            // Und die Zeile liest genau das zurück - mit der Herkunft „saeule",
            // also dem Chip „abweichend" (der Anlagen-Standard ist „schnell").
            JsonNode zeile = eintrag(getJson(zone(site), customer), "Stellplatz 1");
            assertThat(zeile.path("steuerart").path("quelle").asText()).isEqualTo("ueberschuss");
            assertThat(zeile.path("steuerart").path("herkunft").asText()).isEqualTo("saeule");
            assertThat(zeile.path("steuerart").path("ueberschussModus").asText())
                    .isEqualTo("mindestleistung");
            assertThat(zeile.path("optionen").path("schreibbar").asBoolean()).isTrue();

            // (2) Günstige Stunden -> die Preisgrenze wandert in die Policy,
            // deren Fenster der PLAN ausführt (er befreit die Säule im
            // günstigen Slot aus der Bahn und deckelt sie im teuren auf 0).
            // Die Bahn selbst wird „nur_sonne", NICHT „schnell": sie gilt nur
            // ohne frischen Plan, und dort hiesse „schnell" Netzstrom zu jedem
            // Preis - der Fehler aus vp-wallbox-modi-konzept §3.4.
            tarifDynamisch(customer, site);
            ResponseEntity<String> guenstig = putRaw(pfad(site, saeule), customer,
                    Map.of("quelle", "guenstig", "preisgrenzeCtKwh", 12));
            assertThat(guenstig.getStatusCode()).as("%s", guenstig.getBody())
                    .isEqualTo(HttpStatus.OK);
            cfg = getJson("/api/v1/sites/" + site + "/charging-config", customer);
            assertThat(cfg.path("chargePoints").get(0).path("source").asText())
                    .isEqualTo("nur_sonne");
            assertThat(cfg.path("chargePoints").get(0).path("storageRelease").asBoolean())
                    .as("Günstig gibt keinen Speicher frei").isFalse();
            assertThat(policyFassungen(site, saeule)).isPositive();
            // Die Bahn allein wäre „Nur Sonne" - gelesen wird aber die Policy:
            // die Zeile sagt weiter „Günstig" mit ihrer Grenze.
            zeile = eintrag(getJson(zone(site), customer), "Stellplatz 1");
            assertThat(zeile.path("steuerart").path("quelle").asText()).isEqualTo("guenstig");
            assertThat(zeile.path("steuerart").path("preisgrenzeCtKwh").asDouble())
                    .isEqualTo(12.0);
        } finally {
            deleteSite(site);
        }
    }

    /**
     * Audit W-02: „Günstig" und „Ziel bis Uhrzeit" an einer OCPP-Säule kommen nur an, wenn die
     * API ein Profil anlegt, das der Optimierer planen und die Box ausführen kann - Regelart
     * {@code continuous} (nie der Rückfall {@code on_off}) und die Nennleistung aus dem
     * Ladesäulen-Dokument. Profil und gespeicherte Policy sind wörtlich die aus
     * {@code docs/contracts/v2/ladepunkt-profil-vectors.json}, aus denen die Optimierer-Tests
     * rechnen. Dazu der Nachzug für eine Säule, deren Nennleistung erst später eingetragen wird.
     */
    @Test
    void einZielAnDerOcppSaeuleWirdEineGrenzeMitNennleistung() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart OCPP-Ziel");
        try {
            erzeugerAnlegen(site);
            tarifDynamisch(customer, site);
            UUID device = claim(customer, site, "edge-steuerart-ziel");
            JsonNode vektoren = json.readTree(java.nio.file.Path.of("..", "..", "docs", "contracts",
                    "v2", "ladepunkt-profil-vectors.json").toFile());
            JsonNode fall = null;
            for (JsonNode f : vektoren.path("faelle")) {
                if ("guenstig-mit-ziel".equals(f.path("name").asText())) {
                    fall = f;
                }
            }
            assertThat(fall).isNotNull();

            // (1) Die Nennleistung steht im Ladesäulen-Dokument, BEVOR der Kunde wählt:
            // das Profil entsteht gleich mit ihr.
            UUID garage = ocppKomponente(site, "Garage");
            bindeSaeule(site, device, garage, "WALLBOX-GARAGE");
            assertThat(postRaw("/api/v1/sites/" + site + "/charging-config/charge-points", customer,
                    Map.of("chargePointId", "WALLBOX-GARAGE", "ratedKw", 11)).getStatusCode())
                    .isEqualTo(HttpStatus.OK);
            ResponseEntity<String> res = putRaw(pfad(site, garage), customer,
                    json.convertValue(fall.path("wunsch"), Map.class));
            assertThat(res.getStatusCode()).as("%s", res.getBody()).isEqualTo(HttpStatus.OK);
            assertThat(einWert("SELECT control_kind FROM consumer_profile WHERE entity_id = '"
                    + garage + "'")).isEqualTo(fall.path("profil").path("control_kind").asText());
            assertThat(einWert("SELECT confirmation_channel FROM consumer_profile WHERE entity_id = '"
                    + garage + "'")).isEqualTo(fall.path("profil").path("confirmation_channel").asText());
            assertThat(new java.math.BigDecimal(einWert("SELECT rated_power_kw FROM consumer_profile "
                    + "WHERE entity_id = '" + garage + "'")))
                    .isEqualByComparingTo(fall.path("profil").path("rated_power_kw").decimalValue());
            JsonNode dokument = json.readTree(einWert("SELECT document::text FROM consumer_policy "
                    + "WHERE entity_id = '" + garage + "' AND lifecycle = 'active'"));
            com.fasterxml.jackson.databind.node.ObjectNode erwartet =
                    (com.fasterxml.jackson.databind.node.ObjectNode) fall.path("dokument").deepCopy();
            erwartet.put("entity_id", garage.toString());
            // Gleich bis auf die Zahl-Form: die Nennleistung kommt als NUMERIC(10,3) zurück.
            java.util.Comparator<JsonNode> zahlGleich = (a, b) -> a.isNumber() && b.isNumber()
                    ? Double.compare(a.asDouble(), b.asDouble()) : (a.equals(b) ? 0 : 1);
            assertThat(dokument.equals(zahlGleich, erwartet))
                    .as("gespeicherte Policy%n%s", dokument).isTrue();

            // (2) Ohne Nennleistung wählt der Kunde trotzdem - das Profil bleibt ehrlich
            // ohne, nie mit einer 0. Trägt jemand sie beim Anbinden nach, geht sie sofort
            // ins Profil.
            UUID hof = ocppKomponente(site, "Hof");
            bindeSaeule(site, device, hof, "WALLBOX-HOF");
            postRaw("/api/v1/sites/" + site + "/charging-config/charge-points", customer,
                    Map.of("chargePointId", "WALLBOX-HOF"));
            assertThat(putRaw(pfad(site, hof), customer,
                    Map.of("quelle", "guenstig", "preisgrenzeCtKwh", 28)).getStatusCode())
                    .isEqualTo(HttpStatus.OK);
            assertThat(einWert("SELECT control_kind FROM consumer_profile WHERE entity_id = '" + hof
                    + "'")).isEqualTo("continuous");
            assertThat(einWert("SELECT coalesce(rated_power_kw::text, 'null') FROM consumer_profile "
                    + "WHERE entity_id = '" + hof + "'")).isEqualTo("null");
            int vorher = zahl("SELECT version FROM consumer_profile WHERE entity_id = '" + hof + "'");
            postRaw("/api/v1/sites/" + site + "/charging-config/charge-points", customer,
                    Map.of("chargePointId", "WALLBOX-HOF", "ratedKw", 7.4));
            assertThat(new java.math.BigDecimal(einWert("SELECT rated_power_kw FROM consumer_profile "
                    + "WHERE entity_id = '" + hof + "'"))).isEqualByComparingTo("7.4");
            assertThat(zahl("SELECT version FROM consumer_profile WHERE entity_id = '" + hof + "'"))
                    .isEqualTo(vorher + 1);

            // (3) Ein Profil ohne Nennleistung, dessen Säule sie im Dokument trägt (ein Profil
            // von vor dieser Änderung): der nächste Spiegel-Lauf der Box zieht sie nach - und
            // ein zweiter Lauf ändert nichts mehr.
            exec("UPDATE consumer_profile SET rated_power_kw = NULL WHERE entity_id = '" + hof + "'");
            vorher = zahl("SELECT version FROM consumer_profile WHERE entity_id = '" + hof + "'");
            spiegelLauf(site, device);
            assertThat(new java.math.BigDecimal(einWert("SELECT rated_power_kw FROM consumer_profile "
                    + "WHERE entity_id = '" + hof + "'"))).isEqualByComparingTo("7.4");
            assertThat(zahl("SELECT version FROM consumer_profile WHERE entity_id = '" + hof + "'"))
                    .isEqualTo(vorher + 1);
            spiegelLauf(site, device);
            assertThat(zahl("SELECT version FROM consumer_profile WHERE entity_id = '" + hof + "'"))
                    .isEqualTo(vorher + 1);
            assertThat(new java.math.BigDecimal(einWert("SELECT rated_power_kw FROM consumer_profile "
                    + "WHERE entity_id = '" + garage + "'"))).isEqualByComparingTo("11");
        } finally {
            deleteSite(site);
        }
    }

    /**
     * „Sonne + Speicher" (06.10.2026): ohne Speicher gesperrt MIT Grund, mit
     * Speicher die Bahn {@code nur_sonne} plus Flag - und „zurück auf Nur
     * Sonne" nimmt das Flag wieder weg. Dazu die Reserve je Anlage.
     */
    @Test
    void sonnePlusSpeicherFaehrtNurSonneMitFlagUndBrauchtEinenSpeicher() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Sonne + Speicher");
        try {
            erzeugerAnlegen(site);
            UUID device = claim(customer, site, "edge-sonne-speicher");
            UUID saeule = ocppKomponente(site, "Carport");
            bindeSaeule(site, device, saeule, "WALLBOX-SP");
            postRaw("/api/v1/sites/" + site + "/charging-config/charge-points", customer,
                    Map.of("chargePointId", "WALLBOX-SP"));
            Map<String, Object> speicher = Map.of("quelle", "ueberschuss",
                    "ueberschussModus", "speicher");

            // (1) Ohne Speicher: die Karte ist gesperrt, und der Schreibpfad
            // lehnt mit GENAU ihrem Grund ab.
            JsonNode karte = wahl(eintrag(getJson(zone(site), customer), "Carport")
                    .path("optionen").path("quellen"), "ueberschuss_speicher");
            assertThat(karte.path("gesperrt").asBoolean()).isTrue();
            assertThat(karte.path("grund").asText())
                    .isEqualTo(com.voltpilot.api.verbraucher.SteuerartSatz.GRUND_OHNE_SPEICHER);
            ResponseEntity<String> abgelehnt = putRaw(pfad(site, saeule), customer, speicher);
            assertThat(abgelehnt.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(abgelehnt.getBody()).contains("kein Speicher");

            // (2) Mit Speicher: frei, und die Bahn ist nur_sonne + Flag.
            exec("INSERT INTO asset (tenant_id, site_id, type, capacity_kwh, max_charge_kw, "
                    + "max_discharge_kw) VALUES ('" + TENANT_A + "', '" + site
                    + "', 'battery', 10, 5, 5)");
            ResponseEntity<String> ok = putRaw(pfad(site, saeule), customer, speicher);
            assertThat(ok.getStatusCode()).as("%s", ok.getBody()).isEqualTo(HttpStatus.OK);
            JsonNode cp = getJson("/api/v1/sites/" + site + "/charging-config", customer)
                    .path("chargePoints").get(0);
            assertThat(cp.path("source").asText()).isEqualTo("nur_sonne");
            assertThat(cp.path("storageRelease").asBoolean()).isTrue();
            JsonNode zeile = eintrag(getJson(zone(site), customer), "Carport");
            assertThat(zeile.path("steuerart").path("ueberschussModus").asText())
                    .isEqualTo("speicher");
            assertThat(wahl(zeile.path("optionen").path("quellen"), "ueberschuss_speicher")
                    .path("gesperrt").asBoolean()).isFalse();

            // (3) Zurück auf „Nur Sonne": dasselbe Bahn-Wort, das Flag ist weg.
            putRaw(pfad(site, saeule), customer,
                    Map.of("quelle", "ueberschuss", "ueberschussModus", "pausieren"));
            cp = getJson("/api/v1/sites/" + site + "/charging-config", customer)
                    .path("chargePoints").get(0);
            assertThat(cp.path("source").asText()).isEqualTo("nur_sonne");
            assertThat(cp.path("storageRelease").asBoolean()).isFalse();

            // (4) Die Reserve je Anlage: setzen, zurücknehmen, Grenze.
            String reserve = "/api/v1/sites/" + site + "/charging-config/storage-release";
            JsonNode cfg = getJson("/api/v1/sites/" + site + "/charging-config", customer);
            assertThat(cfg.path("storageReleaseReserveKwh").isNull()).isTrue();
            assertThat(cfg.path("storageReleaseReserveStandardKwh").asDouble()).isEqualTo(1.0);
            assertThat(putRaw(reserve, customer, Map.of("reserveKwh", 2.5)).getStatusCode())
                    .isEqualTo(HttpStatus.OK);
            assertThat(getJson("/api/v1/sites/" + site + "/charging-config", customer)
                    .path("storageReleaseReserveKwh").asDouble()).isEqualTo(2.5);
            Map<String, Object> zurueck = new HashMap<>();
            zurueck.put("reserveKwh", null);
            assertThat(putRaw(reserve, customer, zurueck).getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(getJson("/api/v1/sites/" + site + "/charging-config", customer)
                    .path("storageReleaseReserveKwh").isNull()).isTrue();
            assertThat(putRaw(reserve, customer, Map.of("reserveKwh", 150)).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        } finally {
            deleteSite(site);
        }
    }

    /**
     * Eine komponierte Säule OHNE eingetragene Kennung nennt den WEG, statt
     * eine Bahn zu behaupten, auf die nichts geschrieben werden kann.
     */
    @Test
    void eineNichtEingetrageneSaeuleNenntDenWegStattEineBahnZuBehaupten() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart OCPP ohne Kennung");
        try {
            UUID saeule = ocppKomponente(site, "Stellplatz X");
            // „Sofort" hat keine Vorbedingung - was hier fehlt, ist wirklich
            // nur die Kennung, auf die eine Bahn geschrieben wuerde.
            ResponseEntity<String> res = putRaw(pfad(site, saeule), customer,
                    Map.of("quelle", "sofort"));
            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
            assertThat(nachricht(res)).isEqualTo(SteuerartService.OCPP_OHNE_KENNUNG);
            assertThat(policyFassungen(site, saeule)).isZero();
        } finally {
            deleteSite(site);
        }
    }

    @Test
    void dieZeileTraegtIhreWaehlbarenSteuerartenUndJedeSperreIhrenGrund() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart Optionen");
        try {
            createConsumer(customer, site, "heating-rod", "Heizstab", 3.0);
            JsonNode zeile = eintrag(getJson(zone(site), customer), "Heizstab");
            JsonNode optionen = zeile.path("optionen");
            assertThat(optionen.path("schreibbar").asBoolean()).isTrue();
            assertThat(ids(optionen.path("quellen")))
                    .containsExactly("ueberschuss", "feste_zeiten", "guenstig", "sofort");
            assertThat(ids(optionen.path("ziele"))).containsExactly("laufzeit_bis");

            // Ohne PV und ohne Tarif sind zwei der drei gesperrt - und JEDE
            // gesperrte Karte traegt ihren Grund (nie eine leere Sperre).
            for (JsonNode q : optionen.path("quellen")) {
                if (q.path("gesperrt").asBoolean()) {
                    assertThat(q.path("grund").asText()).isNotBlank();
                }
            }
            assertThat(wahl(optionen.path("quellen"), "ueberschuss").path("gesperrt").asBoolean())
                    .isTrue();
            assertThat(wahl(optionen.path("quellen"), "feste_zeiten").path("gesperrt").asBoolean())
                    .as("Feste Zeiten braucht weder PV noch Tarif").isFalse();

            // Die Vorgaben der Folgefragen sind BELEGT oder null - nie erfunden.
            JsonNode v = optionen.path("vorgaben");
            assertThat(v.path("schwelleKw").asDouble()).as("Vorgabe = Nennleistung").isEqualTo(3.0);
            assertThat(v.path("zielEnergieKwh").asDouble()).isEqualTo(20.0);
            assertThat(v.path("zielUhrzeit").asText()).isEqualTo("06:00");
            // ⚠ Die Preis-Vorgabe ist BELEGT oder null - nie erfunden. Der
            // Dev-Seed traegt DE-LU-Preise, also gibt es hier eine; sie ist
            // auf 0,5 ct gerundet, damit sie wie eine gewaehlte Zahl aussieht.
            if (!v.path("preisgrenzeCtKwh").isNull()) {
                double ct = v.path("preisgrenzeCtKwh").asDouble();
                assertThat(ct).isGreaterThanOrEqualTo(0);
                assertThat(Math.round(ct * 2) / 2.0).as("auf 0,5 ct gerundet").isEqualTo(ct);
            }
        } finally {
            deleteSite(site);
        }
    }

    /**
     * Eine Edge Light, die {@code verbraucherregeln} nicht meldet (update.backend = light): nur
     * „Solar-Ueberschuss" ist gesperrt - er waere eine reaktive Regel mit lokalem Signal, die diese
     * Box noch nicht ausfuehrt. Zeit, Preis und „Fertig bis" laufen ueber den Fahrplan im Core und
     * bleiben frei. Meldet die Box das Wort, ist auch der Ueberschuss frei - je Box, nie nach der
     * Box-Art allein.
     */
    @Test
    void anEinerEdgeLightOhneVerbraucherregelnIstNurDerUeberschussGesperrt() throws Exception {
        String customer = token("demo", "demo");
        UUID site = createSite(customer, "Steuerart Edge Light");
        try {
            erzeugerAnlegen(site); // ohne PV waere „Ueberschuss" aus einem anderen Grund gesperrt
            UUID device = claim(customer, site, "edge-steuerart-light");
            UUID heizstab = createConsumer(customer, site, "heating-rod", "Heizstab Light", 3.0);
            UUID last = createConsumer(customer, site, "generic-load", "Schaltlast Light", 1.5);
            exec("UPDATE measurement_point SET device_id = '" + device + "' WHERE id IN ('" + heizstab
                    + "', '" + last + "')");
            exec("INSERT INTO device_update_status (device_id, tenant_id, site_id, version, backend, reported_at) "
                    + "SELECT d.id, s.tenant_id, s.id, 'light-2026.11.1', 'light', now() FROM device d "
                    + "JOIN site s ON s.id = d.site_id WHERE d.id = '" + device + "'");

            JsonNode zone = getJson(zone(site), customer);
            for (String name : java.util.List.of("Heizstab Light", "Schaltlast Light")) {
                JsonNode optionen = eintrag(zone, name).path("optionen");
                assertThat(wahl(optionen.path("quellen"), "ueberschuss").path("gesperrt").asBoolean())
                        .as(name).isTrue();
                assertThat(wahl(optionen.path("quellen"), "ueberschuss").path("grund").asText()).as(name)
                        .isEqualTo(SteuerartSatz.GRUND_BOX_OHNE_REGELN);
                for (String id : java.util.List.of("feste_zeiten", "guenstig")) {
                    assertThat(wahl(optionen.path("quellen"), id).path("grund").asText()).as(name + " " + id)
                            .isNotEqualTo(SteuerartSatz.GRUND_BOX_OHNE_REGELN);
                }
            }
            JsonNode zieleHeizstab = eintrag(zone, "Heizstab Light").path("optionen").path("ziele");
            assertThat(wahl(zieleHeizstab, "laufzeit_bis").path("grund").asText())
                    .isNotEqualTo(SteuerartSatz.GRUND_BOX_OHNE_REGELN);
            assertThat(wahl(eintrag(zone, "Heizstab Light").path("optionen").path("quellen"), "feste_zeiten")
                    .path("gesperrt").asBoolean()).isFalse();

            ResponseEntity<String> res = putRaw(pfad(site, last), customer,
                    Map.of("quelle", "ueberschuss", "schwelleKw", 1.5));
            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(nachricht(res)).contains(SteuerartSatz.GRUND_BOX_OHNE_REGELN);
            assertThat(policyFassungen(site, last)).isZero();

            // Nach dem Update meldet die Box die Faehigkeit: der Ueberschuss ist frei.
            TenantContext.set(UUID.fromString(TENANT_A));
            try {
                faehigkeiten.record(device, java.time.Instant.now(),
                        java.util.List.of("data_sources", SteuerartService.FAEHIGKEIT_VERBRAUCHERREGELN));
            } finally {
                TenantContext.clear();
            }
            JsonNode danach = getJson(zone(site), customer);
            for (String name : java.util.List.of("Heizstab Light", "Schaltlast Light")) {
                assertThat(wahl(eintrag(danach, name).path("optionen").path("quellen"), "ueberschuss")
                        .path("gesperrt").asBoolean()).as(name).isFalse();
            }
        } finally {
            deleteSite(site);
        }
    }
    @Test
    void derMandantenZaunGiltAufDerSchreibRoute() throws Exception {
        String customer = token("demo", "demo");
        String anderer = token("demo2", "demo2");
        UUID site = createSite(customer, "Steuerart RLS");
        try {
            UUID last = createConsumer(customer, site, "generic-load", "Schaltlast", 2.0);
            ResponseEntity<String> fremd = putRaw(pfad(site, last), anderer,
                    Map.of("quelle", "feste_zeiten",
                            "fenster", Map.of("tage", "daily", "von", "13:00", "bis", "15:00")));
            assertThat(fremd.getStatusCode()).as("fremde Anlage ist 404, nie 403")
                    .isEqualTo(HttpStatus.NOT_FOUND);

            // Eine Komponente, die es nicht gibt, ebenso.
            ResponseEntity<String> unbekannt = putRaw(pfad(site, UUID.randomUUID()), customer,
                    Map.of("quelle", "sofort"));
            assertThat(unbekannt.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        } finally {
            deleteSite(site);
        }
    }

    // --- Hilfen -------------------------------------------------------------

    private static String zone(UUID site) {
        return "/api/v1/sites/" + site + "/verbraucher";
    }

    private static String pfad(UUID site, UUID entity) {
        return zone(site) + "/" + entity + "/steuerart";
    }

    private static JsonNode eintrag(JsonNode view, String name) {
        for (JsonNode e : view.get("verbraucher")) {
            if (name.equals(e.path("name").asText())) {
                return e;
            }
        }
        throw new AssertionError("kein Verbraucher " + name + " in " + view.get("verbraucher"));
    }

    private static java.util.List<String> ids(JsonNode array) {
        java.util.List<String> out = new java.util.ArrayList<>();
        array.forEach(n -> out.add(n.path("id").asText()));
        return out;
    }

    private static JsonNode wahl(JsonNode array, String id) {
        for (JsonNode n : array) {
            if (id.equals(n.path("id").asText())) {
                return n;
            }
        }
        throw new AssertionError("keine Wahl " + id + " in " + array);
    }

    private String nachricht(ResponseEntity<String> res) throws Exception {
        return json.readTree(res.getBody()).path("message").asText();
    }

    /**
     * Ein Erzeuger per Superuser - {@code hatPv} ist capability-basiert
     * (MIG §4), also braucht die Anlage eine Komponente, die {@code pv_power_kw}
     * misst.
     */
    private void erzeugerAnlegen(UUID site) {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute("INSERT INTO measurement_point (id, tenant_id, site_id, role, label, "
                    + "entity_type, capabilities) VALUES ('" + UUID.randomUUID() + "', '" + TENANT_A
                    + "', '" + site + "', 'pv-generation', 'Dach', 'producer', "
                    + "'{\"measure\":[{\"channel\":\"pv_power_kw\"}]}'::jsonb)");
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private void exec(String sql) {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute(sql);
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Eine komponierte OCPP-Saeule per Superuser (sie entsteht sonst aus einem Herzschlag). */
    private UUID ocppKomponente(UUID site, String label) {
        UUID id = UUID.randomUUID();
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute("INSERT INTO measurement_point (id, tenant_id, site_id, role, label, "
                    + "entity_type, control, capabilities) VALUES ('" + id + "', '" + TENANT_A
                    + "', '" + site + "', 'consumer', '" + label + "', 'ev-charger', true, "
                    + "'{\"measure\":[{\"channel\":\"power_kw\"}],"
                    + "\"actuate\":[{\"command\":\"limit_kw\"}]}'::jsonb)");
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
        return id;
    }

    private void festpreis(String token, UUID site, Integer ct) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", "Steuerart Festpreis");
        body.put("tarifArt", "fest");
        body.put("tarifParamCtKwh", ct);
        ResponseEntity<String> res = rest.exchange(url("/api/v1/sites/" + site), HttpMethod.PUT,
                new HttpEntity<>(body, bearer(token)), String.class);
        assertThat(res.getStatusCode()).as("PUT site -> %s", res.getBody()).isEqualTo(HttpStatus.OK);
    }

    private void tarifDynamisch(String token, UUID site) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", "Steuerart P2");
        body.put("tarifArt", "dynamisch");
        body.put("tarifParamCtKwh", 18);
        ResponseEntity<String> res = rest.exchange(url("/api/v1/sites/" + site), HttpMethod.PUT,
                new HttpEntity<>(body, bearer(token)), String.class);
        assertThat(res.getStatusCode()).as("PUT site -> %s", res.getBody())
                .isEqualTo(HttpStatus.OK);
    }

    private int policyFassungen(UUID site, UUID entity) {
        return zahl("SELECT count(*) FROM consumer_policy WHERE site_id = '" + site
                + "' AND entity_id = '" + entity + "'");
    }

    private int aktiveFassungen(UUID site, UUID entity) {
        return zahl("SELECT count(*) FROM consumer_policy WHERE site_id = '" + site
                + "' AND entity_id = '" + entity + "' AND lifecycle = 'active'");
    }

    private int minOnSeconds(UUID site, UUID entity) {
        return zahl("SELECT coalesce(min_on_seconds, -1) FROM consumer_profile WHERE site_id = '"
                + site + "' AND entity_id = '" + entity + "'");
    }

    /** Der Komponenten-Lauf, den sonst der Herzschlag der Box anstößt (unter ihrem Mandanten). */
    private void spiegelLauf(UUID site, UUID device) {
        TenantContext.set(UUID.fromString(TENANT_A));
        try {
            composer.ensureComposed(site, device);
        } finally {
            TenantContext.clear();
        }
    }

    private String einWert(String sql) {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            var rs = st.executeQuery(sql);
            return rs.next() ? rs.getString(1) : null;
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private int zahl(String sql) {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            var rs = st.executeQuery(sql);
            return rs.next() ? rs.getInt(1) : -1;
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private UUID createConsumer(String token, UUID site, String type, String name, double ratedKw) {
        ResponseEntity<Map<String, Object>> res = rest.exchange(
                url("/api/v1/sites/" + site + "/consumers"), HttpMethod.POST,
                new HttpEntity<>(Map.of("type", type, "name", name, "ratedPowerKw", ratedKw,
                        "controlKind", "on_off", "edgeSourceId", "src-" + name.hashCode()),
                        bearer(token)),
                new ParameterizedTypeReference<>() {});
        assertThat(res.getStatusCode()).as("POST consumers -> %s", res.getBody())
                .isEqualTo(HttpStatus.CREATED);
        return UUID.fromString((String) res.getBody().get("id"));
    }

    private UUID claim(String customerToken, UUID siteId, String ref) {
        ResponseEntity<Map<String, Object>> res = rest.exchange(url("/api/v1/devices/claim"),
                HttpMethod.POST,
                new HttpEntity<>(Map.of("externalRef", TestKennung.box(ref), "siteId", siteId.toString(),
                        "kind", "inverter"), bearer(customerToken)),
                new ParameterizedTypeReference<>() {});
        assertThat(res.getStatusCode()).as("claim -> %s", res.getBody())
                .isIn(HttpStatus.OK, HttpStatus.CREATED);
        return UUID.fromString((String) res.getBody().get("id"));
    }

    private UUID createSite(String customerToken, String name) {
        ResponseEntity<Map<String, Object>> res = rest.exchange(url("/api/v1/sites"),
                HttpMethod.POST, new HttpEntity<>(Map.of("name", name), bearer(customerToken)),
                new ParameterizedTypeReference<>() {});
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return UUID.fromString((String) res.getBody().get("id"));
    }

    private void deleteSite(UUID siteId) {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute("DELETE FROM consumer_audit_event WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM consumer_policy WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM consumer_profile WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM flow_claim WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM flow_definition WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM measurement_point WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM telemetry WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM device WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM site_charging_config WHERE site_id = '" + siteId + "'");
            st.execute("DELETE FROM site WHERE id = '" + siteId + "'");
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private Connection superuser() throws SQLException {
        return java.sql.DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword());
    }

    private JsonNode getJson(String path, String token) throws Exception {
        ResponseEntity<String> res = rest.exchange(url(path), HttpMethod.GET,
                new HttpEntity<>(bearer(token)), String.class);
        assertThat(res.getStatusCode()).as("GET %s -> %s", path, res.getBody())
                .isEqualTo(HttpStatus.OK);
        return json.readTree(res.getBody());
    }

    private JsonNode put(String path, String token, Map<String, Object> body) throws Exception {
        ResponseEntity<String> res = putRaw(path, token, body);
        assertThat(res.getStatusCode()).as("PUT %s -> %s", path, res.getBody())
                .isEqualTo(HttpStatus.OK);
        return json.readTree(res.getBody());
    }

    private ResponseEntity<String> postRaw(String path, String token, Map<String, Object> body) {
        return rest.exchange(url(path), HttpMethod.POST,
                new HttpEntity<>(body, bearer(token)), String.class);
    }

    /**
     * Bindet eine komponierte Saeule an ihre OCPP-Kennung - die Zeile, die
     * sonst der Herzschlag der Box schreibt.
     */
    private void bindeSaeule(UUID site, UUID device, UUID entity, String chargePointId) {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute("INSERT INTO device_charge_point (device_id, charge_point_id, tenant_id, "
                    + "site_id, entity_id, connected, ready, reported_at) VALUES ('" + device
                    + "', '" + chargePointId + "', '" + TENANT_A + "', '" + site + "', '" + entity
                    + "', true, true, now())");
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private ResponseEntity<String> putRaw(String path, String token, Map<String, Object> body) {
        return rest.exchange(url(path), HttpMethod.PUT,
                new HttpEntity<>(body, bearer(token)), String.class);
    }

    private String url(String path) {
        return "http://localhost:" + port + path;
    }

    private HttpHeaders bearer(String token) {
        HttpHeaders h = new HttpHeaders();
        h.setBearerAuth(token);
        return h;
    }

    private String token(String username, String password) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "password");
        form.add("client_id", "voltpilot-api");
        form.add("client_secret", "voltpilot-api-dev-secret");
        form.add("username", username);
        form.add("password", password);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(org.springframework.http.MediaType.APPLICATION_FORM_URLENCODED);
        ResponseEntity<Map<String, Object>> res = rest.exchange(
                KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot/protocol/openid-connect/token",
                HttpMethod.POST, new HttpEntity<>(form, headers),
                new ParameterizedTypeReference<>() {});
        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.OK);
        return (String) res.getBody().get("access_token");
    }
}
