package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.flows.FlowCompilerHttp;
import com.voltpilot.api.simulation.SimulationHttp;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Portal v3 M3 - the Modus-Profile shelf end to end against real Keycloak +
 * TimescaleDB (fake simulation + fake flowc transports, the
 * FlowPeakShavingApiTest seams; the activation flag is ON so a real activation
 * can be proven and then undone by a profile toggle).
 *
 * <p>The proof matrix (M3-profile.md acceptance):
 * <ul>
 *   <li>a plant with no {@code site_profile_state} rows behaves exactly like
 *       before: every card reads {@code state: null} and only the DERIVED
 *       activation shows;</li>
 *   <li>a CONTRACT-NEAR profile (Marktoptimierung) without market access still
 *       flips - but its gated node stays closed, no starter is seeded and the
 *       card names the missing prerequisite: NOTHING trades (OPEN(O1));</li>
 *   <li>with market access the SAME toggle opens the gated node, and a customer
 *       can then activate the market flow;</li>
 *   <li>switching it OFF deactivates that flow, disables the node type again and
 *       persists {@code aus} - which SUPPRESSES the still-derived mode;</li>
 *   <li>Gewerbe without a Leistungspreis flips and reports the honest reason;</li>
 *   <li>a customer still gets 403 on the admin governance PUT, a foreign site is
 *       404 through RLS, and there is no "angefragt" state anywhere.</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
class SiteProfileApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String TENANT_A = "00000000-0000-0000-0000-000000000001";
    private static final String BERLIN_SITE = "00000000-0000-0000-0000-000000000002";
    private static final String MARKET = "vp.strategy.market";
    private static final String PEAKSHAVING = "vp.strategy.peakshaving";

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

        // The rig-only activation flag ON: a profile toggle-off must be able to
        // deactivate a REALLY active flow, not just a draft.
        registry.add("voltpilot.flows.activation.enabled", () -> "true");

        String realm = KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot";
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> realm);
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> realm + "/protocol/openid-connect/certs");
    }

    /** In-memory stand-in for the Python simulation service. */
    static class FakeSimulationService implements SimulationHttp {

        final ConcurrentHashMap<String, String> statusBodies = new ConcurrentHashMap<>();
        final AtomicInteger counter = new AtomicInteger();
        private final ObjectMapper json = new ObjectMapper();

        @Override
        public Response post(URI uri, String jsonBody) throws IOException {
            json.readTree(jsonBody);
            String id = String.format("%032d", counter.incrementAndGet());
            statusBodies.put(id, "{\"status\":\"done\",\"progress\":1.0,\"result\":{"
                    + "\"headline\":{\"gesamtVorteilNettoEur\":180.0},"
                    + "\"annahmen\":{\"preisjahr\":\"2025\"}}}");
            return new Response(202, "{\"simulationId\":\"" + id + "\"}");
        }

        @Override
        public Response get(URI uri) {
            String path = uri.getPath();
            String body = statusBodies.get(path.substring(path.lastIndexOf('/') + 1));
            return body != null ? new Response(200, body)
                    : new Response(404, "{\"message\":\"Simulation nicht gefunden.\"}");
        }
    }

    @TestConfiguration
    static class Fakes {

        @Bean
        FakeSimulationService simulationHttp() {
            return new FakeSimulationService();
        }

        /** Fake flowc transport (the JVM has no Node runtime) - contract fixture. */
        @Bean
        FlowCompilerHttp flowCompilerHttp() throws IOException {
            String artifact = Files.readString(Path.of("..", "..", "docs", "contracts", "v2",
                    "examples", "flow-artifact.valid.artifact.json"));
            return (uri, body) -> new FlowCompilerHttp.Response(200, artifact);
        }
    }

    @LocalServerPort
    int port;

    @Autowired
    TestRestTemplate rest;

    @Test
    void customerTogglesProfilesWhichOpenTheirOwnGatedNodesAndSeedTheirStarterFlow() {
        String admin = token("admin", "admin");
        String demo = token("demo", "demo");

        // VoltPilot bootstraps the site's v2 entities (a customer cannot) so the
        // starter flows have a battery-hybrid to claim.
        exchange("/api/v1/admin/sites/" + BERLIN_SITE + "/v2-entities/bootstrap", HttpMethod.POST,
                admin, TENANT_A, Map.of());

        // -- 1. A plant with NO stored intent: every card is `state: null` -------
        JsonNode shelf = customer(profilesPath(), HttpMethod.GET, demo, null).getBody();
        // Eigenverbrauch is no longer a shelf profile (report vp-nacht-bezug-e7
        // §3.3) - it is base behaviour, not a selectable card.
        // Seit Steuerung Stufe 0 "Entwirrung" fuehrt das REGAL genau die
        // BETRIEBSMODELLE. Die Basis- und Regel-Anwendungen sind ausgeblendet,
        // aber NICHT geloescht: ihre Zustaende reisen in "weitere" weiter, weil
        // das Cockpit-Tor "Eigene Auswertung" und das Willens-Overlay der
        // M0-Projektion sie lesen. Der RESERVIERTE Eintrag ("berichte") steht
        // in keiner der beiden Listen: ein Schalter, der nichts bewirken kann,
        // waere eine Zusage, die niemand einloest.
        //
        // ⚠ "lastmanagement" ist seit dem Verbrauchsmanagement v1 KEIN
        // Betriebsmodell mehr, sondern SCHUTZ (Captain: "Das Lastmanagement ist
        // Schutz, nicht Betriebsweise, und immer an."). Es steht deshalb in
        // "weitere" statt im Regal - seinen Platz nimmt der Ladepark-Rahmen als
        // Kopf des Ladepunkt-Abschnitts ein.
        assertThat(ids(shelf)).containsExactly("marktvermarktung", "lastspitzenkappung",
                "atypische-netznutzung");
        // UEMS EZ-6: „Netz und Vermarktung“ steht ebenfalls in "weitere" - ohne Schalter, ohne Reiter, und
        // ohne Anlagensteuerung nie abgeleitet aktiv.
        assertThat(weitereIds(shelf)).containsExactly("monitoring", "speicher-fahrplan",
                "ueberschuss", "verbraucher", "lastmanagement", "netz-und-vermarktung", "eigene-auswertung");
        assertThat(card(shelf, "netz-und-vermarktung").path("derivedActive").asBoolean()).isFalse();
        assertThat(shelf.toString()).doesNotContain("berichte");
        // Und der Phantom-Verweis auf eine Seite, die es nicht gibt, ist weg.
        assertThat(shelf.toString()).doesNotContain("Komponenten & Regeln");
        // Sie wird NIE abgeleitet (wie `ueberschuss`) und steht in keinem
        // Preset auf "an" - der Kunde schaltet sie selbst ein.
        assertThat(card(shelf, "eigene-auswertung").path("derivedActive").asBoolean()).isFalse();
        assertThat(card(shelf, "eigene-auswertung").path("active").asBoolean()).isFalse();
        assertThat(card(shelf, "eigene-auswertung").path("state").isNull()).isTrue();
        // Monitoring laeuft immer - jede Anlage wird beobachtet; der
        // Voraussetzungs-Chip sagt, ob schon Werte ankommen.
        assertThat(card(shelf, "monitoring").path("derivedActive").asBoolean()).isTrue();
        assertThat(card(shelf, "monitoring").path("active").asBoolean()).isTrue();
        // Der Speicher-Fahrplan folgt dem Speicher (der Bootstrap oben hat eine
        // battery-hybrid Entitaet komponiert).
        assertThat(card(shelf, "speicher-fahrplan").path("derivedActive").asBoolean()).isTrue();
        // Eine Regel-Anwendung wird NIE erfunden: ohne Verbraucher-Regel bleibt
        // sie aus, und "ueberschuss" wird ueberhaupt nie abgeleitet.
        assertThat(card(shelf, "verbraucher").path("derivedActive").asBoolean()).isFalse();
        assertThat(card(shelf, "ueberschuss").path("derivedActive").asBoolean()).isFalse();
        for (String feld : List.of("profiles", "weitere")) {
            for (JsonNode card : shelf.path(feld)) {
                assertThat(card.path("state").isNull())
                        .as("no row => derived default, the pre-M3 behaviour").isTrue();
            }
        }
        // The shelf is honest about prerequisites even before anything is toggled.
        assertThat(card(shelf, "marktvermarktung").path("requirements").get(0).path("met")
                .asBoolean()).as("Berlin has neither a dynamic tariff nor DV").isFalse();
        assertThat(card(shelf, "lastspitzenkappung").path("requirements").get(0).path("met")
                .asBoolean()).as("no Leistungspreis configured").isFalse();
        // There is no "angefragt" anywhere in the API.
        assertThat(shelf.toString().toLowerCase()).doesNotContain("angefragt");

        // -- 2. Nothing is toggled yet: no gated node is open, no flow exists ----
        assertThat(gatedEnabled(demo, MARKET)).isFalse();
        assertThat(gatedEnabled(demo, PEAKSHAVING)).isFalse();
        assertThat(flows(demo)).as("no flow before any toggle").isEmpty();

        // -- 3. Marktoptimierung WITHOUT market access: flips, but nothing trades
        JsonNode blocked = toggle(demo, "marktvermarktung", "an");
        JsonNode marktCard = card(blocked, "marktvermarktung");
        assertThat(marktCard.path("state").asText()).isEqualTo("an");
        assertThat(marktCard.path("active").asBoolean()).isTrue();
        assertThat(marktCard.path("blockedReason").asText())
                .as("the honest, specific reason - never a request prompt")
                .contains("Marktzugang");
        assertThat(marktCard.path("gatedNodesEnabled").asBoolean()).isFalse();
        assertThat(gatedEnabled(demo, MARKET))
                .as("OPEN(O1): a bare toggle must not open uncontracted market trading")
                .isFalse();

        // -- 4. Real market access on the site -> the SAME toggle opens the node -
        giveMarketAccess(demo);
        JsonNode opened = toggle(demo, "marktvermarktung", "an");
        assertThat(card(opened, "marktvermarktung").path("blockedReason").isNull()).isTrue();
        assertThat(card(opened, "marktvermarktung").path("gatedNodesEnabled").asBoolean()).isTrue();
        assertThat(gatedEnabled(demo, MARKET)).isTrue();

        // The customer can now build + activate a market flow (the gate is OPEN,
        // not faked: the server wrote the per-site enablement).
        String flowId = seedMarketFlow(demo);
        String base = "/api/v1/sites/" + BERLIN_SITE + "/flows/" + flowId;
        JsonNode validation = customer(base + "/versions/1/validate", HttpMethod.POST, demo,
                Map.of()).getBody();
        assertThat(validation.path("valid").asBoolean()).as("%s", validation).isTrue();
        String simId = customer(base + "/versions/1/simulate", HttpMethod.POST, demo, Map.of())
                .getBody().path("simulationId").asText();
        assertThat(customer(base + "/versions/1/simulation/" + simId, HttpMethod.GET, demo, null)
                .getBody().path("status").asText()).isEqualTo("done");
        assertThat(customer(base + "/versions/1/activate", HttpMethod.POST, demo, Map.of())
                .getBody().path("activated").asBoolean())
                .as("a customer-opened gated node really activates").isTrue();

        // -- 5. Switching it OFF stops the flow and closes the node again --------
        JsonNode off = toggle(demo, "marktvermarktung", "aus");
        JsonNode offCard = card(off, "marktvermarktung");
        assertThat(offCard.path("state").asText()).isEqualTo("aus");
        assertThat(offCard.path("derivedActive").asBoolean())
                .as("the DV master data still derives the mode").isTrue();
        assertThat(offCard.path("active").asBoolean())
                .as("`aus` suppresses it - a re-derived signal must not re-enable it").isFalse();
        assertThat(gatedEnabled(demo, MARKET)).isFalse();
        assertThat(lifecycleOf(demo, flowId))
                .as("the profile's flow was deactivated").isEqualTo("retired");

        // -- 6. Gewerbe without a Leistungspreis: honest, no fake success --------
        JsonNode gewerbe = card(toggle(demo, "lastspitzenkappung", "an"), "lastspitzenkappung");
        assertThat(gewerbe.path("state").asText()).isEqualTo("an");
        assertThat(gewerbe.path("blockedReason").asText()).contains("Leistungspreis");
        assertThat(gatedEnabled(demo, PEAKSHAVING))
                .as("the part that CAN run runs; the peak-shaving config gate still refuses later")
                .isTrue();
        assertThat(gatedEnabled(demo, MARKET))
                .as("exactly the toggled profile's node types - nothing else").isFalse();

        // -- 7. The customer still cannot write governance directly -------------
        assertThat(customer("/api/v1/admin/sites/" + BERLIN_SITE + "/flow-node-governance",
                HttpMethod.PUT, demo,
                Map.of("enablements", List.of(Map.of("nodeType", MARKET, "enabled", true))))
                .getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        toggle(demo, "lastspitzenkappung", "aus");
        assertThat(gatedEnabled(demo, PEAKSHAVING)).isFalse();
    }

    @Test
    void profileShelfIsTenantScopedAndValidated() {
        String demo = token("demo", "demo");
        String demo2 = token("demo2", "demo2");

        // RLS: tenant B cannot see (or write) tenant A's site => 404, never 403.
        assertThat(customer(profilesPath(), HttpMethod.GET, demo2, null).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(customer(profilesPath(), HttpMethod.PUT, demo2,
                Map.of("profile", "marktvermarktung", "state", "an")).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);

        // Unknown profile / unknown state are honest 400s with German copy.
        ResponseEntity<JsonNode> unknown = customer(profilesPath(), HttpMethod.PUT, demo,
                Map.of("profile", "vollmond", "state", "an"));
        assertThat(unknown.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(unknown.getBody().path("message").asText()).contains("Unbekanntes Profil");
        ResponseEntity<JsonNode> badState = customer(profilesPath(), HttpMethod.PUT, demo,
                Map.of("profile", "marktvermarktung", "state", "angefragt"));
        assertThat(badState.getStatusCode()).as("there is no third state").isEqualTo(
                HttpStatus.BAD_REQUEST);

        // Eine BASIS-Anwendung hat keinen Schalter - der Versuch ist ein
        // ehrlicher 400, kein stiller Erfolg.
        ResponseEntity<JsonNode> basis = customer(profilesPath(), HttpMethod.PUT, demo,
                Map.of("profile", "monitoring", "state", "aus"));
        assertThat(basis.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(basis.getBody().path("message").asText()).contains("immer an");

        // Eine RESERVIERTE Anwendung wird gar nicht angeboten und ist von einer
        // unbekannten nicht zu unterscheiden - es gibt sie noch nicht.
        ResponseEntity<JsonNode> reserviert = customer(profilesPath(), HttpMethod.PUT, demo,
                Map.of("profile", "berichte", "state", "an"));
        assertThat(reserviert.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(reserviert.getBody().path("message").asText()).contains("Unbekanntes Profil");

        // An admin reaches the same shelf through the X-Tenant-Id switcher.
        assertThat(exchange(profilesPath(), HttpMethod.GET, token("admin", "admin"), TENANT_A, null)
                .getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    /**
     * Anwendungs-Programm Stufe 2: das PRESET der Anlage.
     *
     * <p>Die Zusagen, die hier hängen: es ist NULL auf jeder Bestandsanlage, es
     * wird über eine SCHMALE Route geschrieben, ein unbekanntes Wort ist eine
     * benannte Ablehnung statt eines stillen Rückfalls — und vor allem: <b>es
     * schaltet keine einzige Anwendung</b> (Captain-Entscheid E3), damit ein
     * späteres „Profil ändern" nie die Schalter des Kunden überschreibt.
     */
    @Test
    void theApplicationPresetIsStoredWithoutTouchingASingleSwitch() {
        String demo = token("demo", "demo");
        String pfad = "/api/v1/sites/" + BERLIN_SITE + "/anwendungs-preset";

        // 1) Der Zustand JEDER Bestandsanlage: kein Profil.
        assertThat(site(demo).path("profil").isNull()).as("Bestand ist NULL").isTrue();

        // Der Zustand des Regals VOR der Wahl - er darf sich nicht ändern.
        Map<String, String> vorher = states(customer(profilesPath(), HttpMethod.GET, demo, null)
                .getBody());

        // 2) Das Preset wird gespeichert und auf der Anlage zurückgemeldet.
        ResponseEntity<JsonNode> gesetzt = customer(pfad, HttpMethod.PUT, demo,
                Map.of("profil", "gewerbe"));
        assertThat(gesetzt.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(gesetzt.getBody().path("profil").asText()).isEqualTo("gewerbe");
        assertThat(site(demo).path("profil").asText()).isEqualTo("gewerbe");

        // 3) ... und es hat KEINEN Schalter angefasst.
        assertThat(states(customer(profilesPath(), HttpMethod.GET, demo, null).getBody()))
                .as("das Profil schaltet nichts").isEqualTo(vorher);

        // 4) Umschalten und wieder löschen sind derselbe Weg.
        assertThat(customer(pfad, HttpMethod.PUT, demo, Map.of("profil", "privat")).getBody()
                .path("profil").asText()).isEqualTo("privat");
        Map<String, Object> leer = new HashMap<>();
        leer.put("profil", null);
        assertThat(customer(pfad, HttpMethod.PUT, demo, leer).getBody().path("profil").isNull())
                .as("null löscht es wieder").isTrue();

        // 5) Ein unbekanntes Wort wird BENANNT abgelehnt, nie still auf eines
        //    der zwei zurückgefallen - das behauptete eine Wahl, die niemand traf.
        ResponseEntity<JsonNode> quatsch = customer(pfad, HttpMethod.PUT, demo,
                Map.of("profil", "betreiber"));
        assertThat(quatsch.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(quatsch.getBody().path("message").asText()).contains("Unbekanntes Profil");
        assertThat(site(demo).path("profil").isNull()).as("nichts geschrieben").isTrue();

        // 6) RLS ist der Zaun - eine fremde Anlage ist 404, nie 403.
        assertThat(customer(pfad, HttpMethod.PUT, token("demo2", "demo2"),
                Map.of("profil", "privat")).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        // 7) Ein Admin erreicht dieselbe Route über den Mandanten-Umschalter.
        assertThat(exchange(pfad, HttpMethod.PUT, token("admin", "admin"), TENANT_A,
                Map.of("profil", "gewerbe")).getStatusCode()).isEqualTo(HttpStatus.OK);
        customer(pfad, HttpMethod.PUT, demo, leer);
    }

    /**
     * vp-anlage-konzept-n1 D1 (Scheibe S3): „Inbetriebnahme" - die eigene, schmale Route wie
     * {@code anwendungs-preset}. Ein Monat wird zu seinem ersten Tag (der Tag ist unbekannt); ein
     * voller Tag bleibt wortgleich (Review 1 zu PR #2067, Punkt 2 - die EEG-Stichtage 30.07.2022
     * und 25.02.2025 liegen mitten im Monat, ein auf den 1. gerundeter Tag hätte eine Inbetrieb-
     * nahme GENAU am Stichtag falsch in die Zeit davor zurückgerechnet). {@code null} löscht die
     * Angabe wieder, kein unbekanntes Wort fällt still auf irgendetwas zurück.
     */
    @Test
    void theCommissioningMonthBecomesItsFirstDayAFullDayStaysExactAndCanBeCleared() {
        String demo = token("demo", "demo");
        String pfad = "/api/v1/sites/" + BERLIN_SITE + "/inbetriebnahme";

        // 1) Der Zustand JEDER Bestandsanlage: keine Angabe.
        assertThat(site(demo).path("inbetriebnahme").isNull()).as("Bestand ist NULL").isTrue();

        // 2) Ein Monat wird zu seinem ersten Tag gespeichert.
        ResponseEntity<JsonNode> gesetzt = customer(pfad, HttpMethod.PUT, demo,
                Map.of("inbetriebnahme", "2020-11"));
        assertThat(gesetzt.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(gesetzt.getBody().path("inbetriebnahme").asText()).isEqualTo("2020-11-01");
        assertThat(site(demo).path("inbetriebnahme").asText()).isEqualTo("2020-11-01");

        // 2b) Ein voller Tag GENAU an einem EEG-Stichtag bleibt wortgleich, nicht auf den 1.
        // gerundet - sonst zählte die Anlage als "davor" (niedrigerer/kein Satz).
        ResponseEntity<JsonNode> stichtag = customer(pfad, HttpMethod.PUT, demo,
                Map.of("inbetriebnahme", "2025-02-25"));
        assertThat(stichtag.getBody().path("inbetriebnahme").asText()).isEqualTo("2025-02-25");
        assertThat(site(demo).path("inbetriebnahme").asText()).isEqualTo("2025-02-25");

        // 3) null löscht die Angabe wieder.
        Map<String, Object> leer = new HashMap<>();
        leer.put("inbetriebnahme", null);
        assertThat(customer(pfad, HttpMethod.PUT, demo, leer).getBody()
                .path("inbetriebnahme").isNull()).as("null löscht es wieder").isTrue();

        // 4) Unlesbares ist ein benannter 400, nie ein stilles Zurückfallen.
        ResponseEntity<JsonNode> quatsch = customer(pfad, HttpMethod.PUT, demo,
                Map.of("inbetriebnahme", "nicht-ein-monat"));
        assertThat(quatsch.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(quatsch.getBody().path("message").asText()).contains("Monat");
        assertThat(site(demo).path("inbetriebnahme").isNull()).as("nichts geschrieben").isTrue();

        // 5) RLS ist der Zaun - eine fremde Anlage ist 404, nie 403.
        assertThat(customer(pfad, HttpMethod.PUT, token("demo2", "demo2"),
                Map.of("inbetriebnahme", "2020-11")).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        // 6) Ein Admin erreicht dieselbe Route über den Mandanten-Umschalter.
        assertThat(exchange(pfad, HttpMethod.PUT, token("admin", "admin"), TENANT_A,
                Map.of("inbetriebnahme", "2020-11")).getStatusCode()).isEqualTo(HttpStatus.OK);
        customer(pfad, HttpMethod.PUT, demo, leer);
    }

    /**
     * **Steuerung Stufe 5 · die Exklusivität gehört dem SERVER.**
     *
     * Das Portal zeigt sie (Radio statt Schalter), erzwingen kann es sie nicht:
     * ein direkter Aufruf muss dasselbe Ergebnis haben wie ein Klick. Der Test
     * geht deshalb ausschließlich über die Route.
     */
    @Test
    void exactlyOneOperatingModelRunsAndTheServerEndsTheOldOneCleanly() {
        String admin = token("admin", "admin");
        String demo = token("demo", "demo");
        exchange("/api/v1/admin/sites/" + BERLIN_SITE + "/v2-entities/bootstrap", HttpMethod.POST,
                admin, TENANT_A, Map.of());
        giveMarketAccess(demo);

        // -- 1. Der Katalog trägt die Gruppe auf dem Draht ----------------------
        JsonNode shelf = customer(profilesPath(), HttpMethod.GET, demo, null).getBody();
        assertThat(card(shelf, "marktvermarktung").path("exklusivGruppe").asText())
                .isEqualTo("speicher");
        assertThat(card(shelf, "lastspitzenkappung").path("exklusivGruppe").asText())
                .isEqualTo("speicher");
        // ⚠ Das Ladepark-Lastmanagement ist SCHUTZ - es steht seit dem
        // Verbrauchsmanagement v1 gar nicht mehr im Regal und trägt keine Gruppe.
        assertThat(ids(shelf)).doesNotContain("lastmanagement");
        assertThat(card(shelf, "lastmanagement").path("exklusivGruppe").isNull()).isTrue();
        // Ohne gespeicherten Willen gibt es kein „seit" - nie ein erfundenes Datum.
        assertThat(card(shelf, "marktvermarktung").path("seit").isNull()).isTrue();

        // -- 2. Das erste Modell an: es läuft, und es sagt seit wann ------------
        JsonNode ein = toggle(demo, "marktvermarktung", "an");
        assertThat(card(ein, "marktvermarktung").path("state").asText()).isEqualTo("an");
        String seitMarkt = card(ein, "marktvermarktung").path("seit").asText();
        assertThat(seitMarkt).as("`seit` kommt aus site_profile_state.updated_at").isNotBlank();
        assertThat(gatedEnabled(demo, MARKET)).isTrue();
        // Ein WIRKLICH laufender Flow - nur an ihm lässt sich zeigen, dass der
        // Wechsel ihn geordnet beendet (ein Entwurf lief nie).
        String marktFlow = seedMarketFlow(demo);
        String base = "/api/v1/sites/" + BERLIN_SITE + "/flows/" + marktFlow;
        customer(base + "/versions/1/validate", HttpMethod.POST, demo, Map.of());
        String simId = customer(base + "/versions/1/simulate", HttpMethod.POST, demo, Map.of())
                .getBody().path("simulationId").asText();
        customer(base + "/versions/1/simulation/" + simId, HttpMethod.GET, demo, null);
        assertThat(customer(base + "/versions/1/activate", HttpMethod.POST, demo, Map.of())
                .getBody().path("activated").asBoolean()).isTrue();
        assertThat(lifecycleOf(demo, marktFlow)).isEqualTo("active");

        // -- 3. ⚠ Ein zweites Modell LÖST DAS ERSTE AB - in EINEM Aufruf -------
        JsonNode gewechselt = toggle(demo, "lastspitzenkappung", "an");
        assertThat(card(gewechselt, "lastspitzenkappung").path("state").asText()).isEqualTo("an");
        // Das alte Modell ist SAUBER beendet: gespeichertes `aus` (nicht bloß
        // „kein Eintrag" - ein abgeleitetes Signal dürfte es sonst wiederbeleben),
        // sein gated Knoten wieder zu, sein Flow stillgelegt.
        assertThat(card(gewechselt, "marktvermarktung").path("state").asText()).isEqualTo("aus");
        assertThat(card(gewechselt, "marktvermarktung").path("active").asBoolean())
                .as("`aus` unterdrückt auch die Ableitung aus den Stammdaten").isFalse();
        assertThat(gatedEnabled(demo, MARKET)).isFalse();
        assertThat(lifecycleOf(demo, marktFlow)).isEqualTo("retired");
        assertThat(gatedEnabled(demo, PEAKSHAVING)).isTrue();
        // Und das neue Modell trägt seinen EIGENEN Startzeitpunkt.
        assertThat(card(gewechselt, "lastspitzenkappung").path("seit").isNull()).isFalse();

        // -- 4. Der Ladepark hat gar keinen Schalter mehr ----------------------
        // ⚠ Er ist SCHUTZ und laeuft immer (Captain, Verbrauchsmanagement v1);
        // ein Schaltversuch ist deshalb ein benannter 400, kein stiller Erfolg.
        ResponseEntity<JsonNode> verweigert = customer(profilesPath(), HttpMethod.PUT, demo,
                Map.of("profile", "lastmanagement", "state", "aus"));
        assertThat(verweigert.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        JsonNode zurueck = toggle(demo, "marktvermarktung", "an");
        assertThat(card(zurueck, "lastmanagement").path("state").isNull())
                .as("ein Modell-Wechsel legt dem Ladepark keine Absicht an").isTrue();
        assertThat(card(zurueck, "lastspitzenkappung").path("state").asText()).isEqualTo("aus");

        // -- 5. `seit` springt NUR bei einem echten Wechsel ---------------------
        // ⚠ `updated_at` wird nur bei einem WIRKLICHEN Zustandswechsel neu
        // gesetzt (`IS DISTINCT FROM` im Upsert) - sonst wäre „läuft seit …"
        // nach einem Doppelklick oder einem Assistenten-Durchlauf gelogen.
        String seitVorher = card(zurueck, "marktvermarktung").path("seit").asText();
        JsonNode nochmal = toggle(demo, "marktvermarktung", "an");
        assertThat(card(nochmal, "marktvermarktung").path("seit").asText())
                .as("idempotentes Schreiben verschiebt den Startzeitpunkt nicht")
                .isEqualTo(seitVorher);

        // -- 6. Der Weg ZURÜCK in den Grundmodus ------------------------------
        JsonNode aus = toggle(demo, "marktvermarktung", "aus");
        assertThat(card(aus, "marktvermarktung").path("state").asText()).isEqualTo("aus");
        assertThat(card(aus, "marktvermarktung").path("seit").isNull())
                .as("was nicht laeuft, traegt keinen Startzeitpunkt").isTrue();
        for (JsonNode c : aus.path("profiles")) {
            assertThat(c.path("active").asBoolean())
                    .as("Grundmodus: kein Betriebsmodell läuft (%s)", c.path("id").asText())
                    .isFalse();
        }
    }

    /**
     * **ALTBESTAND:** eine Anlage, die ihre Wahl nie getroffen hat, wird
     * GEFRAGT — ihr wird nichts abgeschaltet. Der Server räumt erst auf, wenn
     * der Kunde wählt.
     *
     * <p>Der Zustand entsteht hier so, wie er im Feld entsteht: ZWEI Modelle
     * derselben Gruppe sind aus den STAMMDATEN abgeleitet aktiv (Direkt-
     * vermarktung + hinterlegter Leistungspreis), ohne dass je ein Schalter
     * gedrückt wurde. Genau das bringt eine Bestandsanlage aus der Zeit vor
     * dieser Stufe mit.
     */
    @Test
    void aLegacyPlantWithTwoActiveModelsIsLeftUntouchedUntilTheCustomerChooses() {
        String admin = token("admin", "admin");
        String demo = token("demo", "demo");
        // ⚠ Eine EIGENE Anlage: die Demo-Anlage teilt sich diese Klasse mit den
        // anderen Tests, und ein dort gespeichertes `aus` unterdrückt genau die
        // Ableitung, um die es hier geht. Der Altbestand entsteht so, wie er im
        // Feld entsteht - aus STAMMDATEN, ohne dass je ein Schalter fiel.
        String siteId = customer("/api/v1/sites", HttpMethod.POST, demo, Map.of(
                "name", "Altbestand", "biddingZone", "DE-LU",
                "plantKind", "direktvermarktung", "tarifArt", "dynamisch",
                "tarifParamCtKwh", 18.0)).getBody().path("id").asText();
        String pfad = "/api/v1/sites/" + siteId + "/profiles";
        assertThat(exchange("/api/v1/admin/sites/" + siteId + "/optimizer-config",
                HttpMethod.PUT, admin, TENANT_A, Map.of("leistungspreisEurKw", 120.0))
                .getStatusCode()).isEqualTo(HttpStatus.OK);

        JsonNode altbestand = customer(pfad, HttpMethod.GET, demo, null).getBody();
        assertThat(card(altbestand, "marktvermarktung").path("active").asBoolean()).isTrue();
        assertThat(card(altbestand, "lastspitzenkappung").path("active").asBoolean()).isTrue();
        // Beide OHNE gespeicherten Willen: die Anlage hat nie gewählt.
        assertThat(card(altbestand, "marktvermarktung").path("state").isNull()).isTrue();
        assertThat(card(altbestand, "lastspitzenkappung").path("state").isNull()).isTrue();

        // ⚠ Das LESEN räumt NICHTS auf - es gibt keinen stillen Reparaturlauf.
        // Was der Kunde nie entschieden hat, entscheidet der Server nicht für ihn.
        JsonNode nochmal = customer(pfad, HttpMethod.GET, demo, null).getBody();
        assertThat(card(nochmal, "marktvermarktung").path("active").asBoolean()).isTrue();
        assertThat(card(nochmal, "lastspitzenkappung").path("active").asBoolean()).isTrue();

        // Erst die KUNDENWAHL setzt die Exklusivität durch - und zwar mit einem
        // gespeicherten `aus` auf dem abgeleiteten Geschwister: ohne das würde
        // das Signal aus den Stammdaten es beim nächsten Lesen wiederbeleben.
        JsonNode gewaehlt = customer(pfad, HttpMethod.PUT, demo,
                Map.of("profile", "marktvermarktung", "state", "an")).getBody();
        assertThat(card(gewaehlt, "marktvermarktung").path("state").asText()).isEqualTo("an");
        assertThat(card(gewaehlt, "lastspitzenkappung").path("state").asText()).isEqualTo("aus");
        assertThat(card(gewaehlt, "lastspitzenkappung").path("active").asBoolean()).isFalse();

        customer("/api/v1/sites/" + siteId, HttpMethod.DELETE, demo, null);
    }

    /**
     * Steuerung Stufe 9 „Datenbereinigung": die gespeicherten ABSICHTEN der
     * Anwendungen ohne Schalter verschwinden - und GENAU die.
     *
     * <p>Geprüft wird die Migration {@code V20260847000000} in ISOLATION (das
     * {@code backfillLinksSingleDeviceSites…}-Muster in {@code PortalApiTest}):
     * die Anweisung läuft beim Container-Start längst, also wird sie hier über
     * eine Superuser-Verbindung (RLS umgehend) ein zweites Mal gegen frisch
     * gesäte Zeilen gefahren. Das beweist zugleich ihre IDEMPOTENZ.
     *
     * <p>Die Erwartung ist der ganze Punkt der Stufe: die Klassen {@code basis}
     * und {@code regel} verschwinden, die vier BETRIEBSMODELLE ({@code
     * geschaeft}) und die {@code cockpit}-Anwendung „Eigene Auswertung" bleiben.
     * Letztere hatte bis Stufe 8 eine ECHTE Wirkung - ihre Zeile zu löschen
     * vernichtete eine Entscheidung, die der Kunde wirklich getroffen hat.
     */
    @Test
    void theIntentOnlyProfileStatesAreDroppedAndTheOperatingModelsSurvive() {
        String siteId = "aaaaaaa9-0000-0000-0000-000000000009";
        exec("INSERT INTO site (id, tenant_id, name, bidding_zone) VALUES ('"
                + siteId + "', '" + TENANT_A + "', 'Stufe 9', 'DE-LU')");
        try {
            // Je eine Zeile aus JEDER Klasse - die zwei, die gehen, und die
            // zwei, die bleiben müssen.
            exec("INSERT INTO site_profile_state (site_id, tenant_id, profile, state) VALUES "
                    + "('" + siteId + "', '" + TENANT_A + "', 'monitoring', 'aus'), "
                    + "('" + siteId + "', '" + TENANT_A + "', 'speicher-fahrplan', 'aus'), "
                    + "('" + siteId + "', '" + TENANT_A + "', 'ueberschuss', 'an'), "
                    + "('" + siteId + "', '" + TENANT_A + "', 'verbraucher', 'aus'), "
                    + "('" + siteId + "', '" + TENANT_A + "', 'eigene-auswertung', 'an'), "
                    + "('" + siteId + "', '" + TENANT_A + "', 'marktvermarktung', 'an'), "
                    + "('" + siteId + "', '" + TENANT_A + "', 'lastspitzenkappung', 'aus')");
            assertThat(queryLong("SELECT count(*) FROM site_profile_state WHERE site_id = '"
                    + siteId + "'")).isEqualTo(7);

            // Die Anweisung der Migration, wörtlich.
            String migration = "DELETE FROM site_profile_state WHERE profile IN "
                    + "('monitoring', 'speicher-fahrplan', 'ueberschuss', 'verbraucher')";
            exec(migration);

            assertThat(queryLong("SELECT count(*) FROM site_profile_state WHERE site_id = '"
                    + siteId + "' AND profile IN ('monitoring', 'speicher-fahrplan',"
                    + " 'ueberschuss', 'verbraucher')")).isZero();
            assertThat(queryLong("SELECT count(*) FROM site_profile_state WHERE site_id = '"
                    + siteId + "' AND profile = 'eigene-auswertung' AND state = 'an'"))
                    .isEqualTo(1);
            assertThat(queryLong("SELECT count(*) FROM site_profile_state WHERE site_id = '"
                    + siteId + "' AND profile IN ('marktvermarktung', 'lastspitzenkappung')"))
                    .isEqualTo(2);

            // Idempotent: ein zweiter Lauf ändert nichts mehr.
            exec(migration);
            assertThat(queryLong("SELECT count(*) FROM site_profile_state WHERE site_id = '"
                    + siteId + "'")).isEqualTo(3);
        } finally {
            exec("DELETE FROM site_profile_state WHERE site_id = '" + siteId + "'");
            exec("DELETE FROM site WHERE id = '" + siteId + "'");
        }
    }

    // ---- helpers -------------------------------------------------------------

    /** Anweisung als Postgres-SUPERUSER (umgeht RLS) - für den Migrations-Beweis. */
    private static void exec(String sql) {
        try (Connection c = DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                Statement st = c.createStatement()) {
            st.execute(sql);
        } catch (Exception e) {
            throw new IllegalStateException("seed failed: " + sql, e);
        }
    }

    /** Skalare Zählung als Superuser (sieht die Zeilen aller Mandanten). */
    private static long queryLong(String sql) {
        try (Connection c = DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                Statement st = c.createStatement();
                java.sql.ResultSet rs = st.executeQuery(sql)) {
            rs.next();
            return rs.getLong(1);
        } catch (Exception e) {
            throw new IllegalStateException("query failed: " + sql, e);
        }
    }

    private static String profilesPath() {
        return "/api/v1/sites/" + BERLIN_SITE + "/profiles";
    }

    /** Die Demo-Anlage, wie der Kunde sie sieht. */
    private JsonNode site(String token) {
        for (JsonNode candidate : customer("/api/v1/sites", HttpMethod.GET, token, null)
                .getBody().get("eintraege")) {
            if (BERLIN_SITE.equals(candidate.path("id").asText())) {
                return candidate;
            }
        }
        throw new AssertionError("die Demo-Anlage fehlt");
    }

    /** Anwendung -> gespeicherter Wille (`an`/`aus`/`-`) - der Regal-Zustand. */
    private static Map<String, String> states(JsonNode shelf) {
        Map<String, String> out = new java.util.LinkedHashMap<>();
        for (JsonNode card : shelf.path("profiles")) {
            out.put(card.path("id").asText(),
                    card.path("state").isNull() ? "-" : card.path("state").asText());
        }
        return out;
    }

    private JsonNode toggle(String token, String profile, String state) {
        ResponseEntity<JsonNode> response = customer(profilesPath(), HttpMethod.PUT, token,
                Map.of("profile", profile, "state", state));
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    /** Die Ids des REGALS (seit Steuerung Stufe 0: die Betriebsmodelle). */
    private static List<String> ids(JsonNode shelf) {
        return java.util.stream.StreamSupport
                .stream(shelf.path("profiles").spliterator(), false)
                .map(n -> n.path("id").asText()).toList();
    }

    /** Die Ids der Karten NEBEN dem Regal (Basis- und Regel-Anwendungen). */
    private static List<String> weitereIds(JsonNode shelf) {
        return java.util.stream.StreamSupport
                .stream(shelf.path("weitere").spliterator(), false)
                .map(n -> n.path("id").asText()).toList();
    }

    /**
     * Eine Karte - egal ob im Regal oder daneben. Stufe 0 blendet aus, sie
     * löscht nicht: jeder Zustand wird weiter beantwortet.
     */
    private static JsonNode card(JsonNode shelf, String id) {
        for (String feld : List.of("profiles", "weitere")) {
            for (JsonNode node : shelf.path(feld)) {
                if (id.equals(node.path("id").asText())) {
                    return node;
                }
            }
        }
        throw new AssertionError("no profile card " + id);
    }

    private boolean gatedEnabled(String token, String nodeType) {
        JsonNode governance = customer("/api/v1/sites/" + BERLIN_SITE + "/flow-node-governance",
                HttpMethod.GET, token, null).getBody();
        for (JsonNode node : governance.path("gatedNodes")) {
            if (nodeType.equals(node.path("type").asText())) {
                return node.path("enabled").asBoolean();
            }
        }
        return false;
    }

    private JsonNode flows(String token) {
        return customer("/api/v1/sites/" + BERLIN_SITE + "/flows", HttpMethod.GET, token, null)
                .getBody();
    }

    private String lifecycleOf(String token, String flowId) {
        for (JsonNode flow : flows(token)) {
            if (flowId.equals(flow.path("flowId").asText())) {
                return flow.path("latestLifecycle").asText();
            }
        }
        throw new AssertionError("flow gone: " + flowId);
    }

    /**
     * The market prerequisite is REAL master data, entered on the Vergütung form
     * - a profile toggle never writes it (M3-profile.md). The site PUT is full
     * representation, so the current values are carried through.
     */
    private void giveMarketAccess(String token) {
        JsonNode all = customer("/api/v1/sites", HttpMethod.GET, token, null).getBody().get("eintraege");
        JsonNode site = null;
        for (JsonNode candidate : all) {
            if (BERLIN_SITE.equals(candidate.path("id").asText())) {
                site = candidate;
            }
        }
        assertThat(site).as("the demo site").isNotNull();
        Map<String, Object> body = new HashMap<>();
        body.put("name", site.path("name").asText());
        body.put("biddingZone", site.path("biddingZone").asText());
        body.put("latitude", site.path("latitude").asDouble());
        body.put("longitude", site.path("longitude").asDouble());
        body.put("plantKind", "direktvermarktung");
        body.put("tarifArt", "dynamisch");
        body.put("tarifParamCtKwh", 18.0);
        assertThat(customer("/api/v1/sites/" + BERLIN_SITE, HttpMethod.PUT, token, body)
                .getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    /**
     * The seeded starter flow of the market profile - the toggle already ran
     * auto-start, so this only resolves the flow the customer now edits.
     */
    private String seedMarketFlow(String token) {
        JsonNode created = customer(profilesPath(), HttpMethod.PUT, token,
                Map.of("profile", "marktvermarktung", "state", "an")).getBody();
        assertThat(created).isNotNull();
        // The Eigenverbrauch starter already exists, so auto-start reports
        // `already_has_flow` - the customer builds the market flow explicitly.
        String flowId = customer("/api/v1/sites/" + BERLIN_SITE + "/flows", HttpMethod.POST, token,
                Map.of("name", "Marktoptimierung")).getBody().path("flowId").asText();
        // Reuse the auto-start template shape via the admin-free path: the
        // starter document of the arbitrage profile lives in FlowTemplates, so
        // build the same delegated chain here.
        JsonNode entities = customer("/api/v1/sites/" + BERLIN_SITE + "/entities", HttpMethod.GET,
                token, null).getBody();
        String battery = null;
        for (JsonNode entity : entities.path("entities")) {
            if ("battery-hybrid".equals(entity.path("entityType").asText())) {
                battery = entity.path("id").asText();
            }
        }
        assertThat(battery).as("bootstrapped battery-hybrid").isNotNull();
        customer("/api/v1/sites/" + BERLIN_SITE + "/flows/" + flowId + "/versions/1",
                HttpMethod.PUT, token,
                Map.of("name", "Marktoptimierung", "document", marketDocument(battery)));
        return flowId;
    }

    /**
     * The market pilot chain (price + PV + SoC -> market -> control) with its
     * derived delegated claim - the shape the flow catalog requires.
     */
    private static Map<String, Object> marketDocument(String battery) {
        Map<String, Object> price = node("price1", "vp.price.dayahead", Map.of());
        Map<String, Object> pv = node("pv1", "vp.forecast.pv", Map.of());
        Map<String, Object> soc = node("soc1", "vp.entity.read",
                Map.of("entity_id", battery, "channel", "soc_pct"));
        Map<String, Object> strategy = new HashMap<>(node("strat1", MARKET,
                Map.of("entity_id", battery, "speicherschonung", "ausgewogen")));
        strategy.put("claims", List.of(Map.of("entity_id", battery, "commands",
                List.of("setpoint_kw"), "delegated", true)));
        Map<String, Object> control = node("ctl1", "vp.entity.control",
                Map.of("entity_id", battery, "command", "setpoint_kw", "ttl_s", 180));
        Map<String, Object> doc = new HashMap<>();
        doc.put("schema_version", "1.0");
        doc.put("name", "Marktoptimierung");
        doc.put("runtime", "edge");
        doc.put("nodes", List.of(price, pv, soc, strategy, control));
        doc.put("edges", List.of(
                edge("e1", "price1", "prices", "strat1", "price_in"),
                edge("e2", "pv1", "forecast", "strat1", "pv_forecast"),
                edge("e3", "soc1", "value", "strat1", "soc"),
                edge("e4", "strat1", "wunsch", "ctl1", "plan")));
        doc.put("triggers", List.of(Map.of("id", "t1", "kind", "slot-boundary")));
        return doc;
    }

    private static Map<String, Object> node(String id, String type, Map<String, Object> params) {
        return Map.of("id", id, "type", type, "type_version", "1.0.0", "parameters", params);
    }

    private static Map<String, Object> edge(String id, String fromNode, String fromPort,
            String toNode, String toPort) {
        return Map.of("id", id, "from", Map.of("node", fromNode, "port", fromPort), "to",
                Map.of("node", toNode, "port", toPort));
    }

    private ResponseEntity<JsonNode> customer(String path, HttpMethod method, String token,
            Object body) {
        return exchange(path, method, token, null, body);
    }

    private ResponseEntity<JsonNode> exchange(String path, HttpMethod method, String token,
            String tenantHeader, Object body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        headers.setContentType(MediaType.APPLICATION_JSON);
        if (tenantHeader != null) {
            headers.add("X-Tenant-Id", tenantHeader);
        }
        HttpEntity<?> entity = body != null ? new HttpEntity<>(body, headers)
                : new HttpEntity<>(headers);
        return rest.exchange("http://localhost:" + port + path, method, entity,
                new ParameterizedTypeReference<JsonNode>() {
                });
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
        Map<String, Object> body = new TestRestTemplate().postForObject(
                KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot/protocol/openid-connect/token",
                new HttpEntity<>(form, headers), Map.class);
        assertThat(body).as("token response").containsKey("access_token");
        return (String) body.get("access_token");
    }
}
