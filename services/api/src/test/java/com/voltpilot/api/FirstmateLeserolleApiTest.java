package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.config.FirstmateLeseFilter;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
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
 * Die Firstmate-Leserolle ({@code firstmate-lesen}, Client {@code voltpilot-firstmate},
 * {@link FirstmateLeseFilter}) gegen echtes Keycloak und echte Datenbank:
 *
 * <ol>
 *   <li>Das Servicekonto bekommt per Client Credentials ein Token und LIEST damit den
 *       Admin-Baum und - über {@code X-Tenant-Id} wie der Portal-Admin - die Kundenrouten
 *       jedes Mandanten.</li>
 *   <li>Jede Methode außer GET ist 403 ({@code firstmate_nur_lesen}), auch auf offenen
 *       Routen und auf Routen, die es nicht gibt - die Rolle kann keine Benutzer-,
 *       Mandanten-, Release-, Box- oder Fernwartungs-Mutation erreichen.</li>
 *   <li>Die Geheimnis-Routen sind 403: die Dienst-Bäume über ihre Rollen in
 *       {@code SecurityConfig}, die GET-Routen aus
 *       {@link FirstmateLeseFilter#GEHEIMNIS_ROUTEN} über den Filter selbst
 *       ({@code firstmate_geheimnis_route}).</li>
 *   <li>Ein Kunden-Token bleibt unberührt: {@code X-Tenant-Id} weitet seinen Zaun
 *       weiterhin nicht ({@code PortalApiTest} prüft das vollständig).</li>
 * </ol>
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
class FirstmateLeserolleApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";

    /** Die dev-seeded Mandanten A und B mit je einer Anlage (wie in {@code PortalApiTest}). */
    private static final String TENANT_A = "00000000-0000-0000-0000-000000000001";
    private static final String TENANT_B = "10000000-0000-0000-0000-000000000001";
    private static final String BERLIN_SITE = "00000000-0000-0000-0000-000000000002";

    private static final ObjectMapper JSON = new ObjectMapper();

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

    // ---- 1. Erlaubte Lesewege ------------------------------------------------

    @Test
    void liestAdminBaumUndJedenMandantenWieDerPortalAdmin() throws Exception {
        String fm = firstmateToken();

        // Admin-Baum: Geräteliste, Edge-Update-Stand, Fernwartungs-Übersicht,
        // Fenster und Protokoll antworten der Leserolle wie dem Portal-Admin.
        for (String pfad : List.of("/api/v1/admin/geraeteliste", "/api/v1/admin/edge-updates",
                "/api/v1/admin/fernwartung", "/api/v1/admin/fernwartung/fenster",
                "/api/v1/admin/fernwartung/protokoll", "/api/v1/admin/tenants")) {
            assertThat(get(pfad, fm, null).getStatusCode()).as("GET " + pfad).isEqualTo(HttpStatus.OK);
        }

        // Kundenrouten über den Mandanten-Umschalter: Mandant A samt Telemetrie ...
        ResponseEntity<String> sitesA = get("/api/v1/sites", fm, TENANT_A);
        assertThat(sitesA.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(sitesA.getBody()).contains("Demo Site Berlin").doesNotContain("Nordwind Hamburg");
        assertThat(get("/api/v1/sites/" + BERLIN_SITE + "/telemetry", fm, TENANT_A).getStatusCode())
                .isEqualTo(HttpStatus.OK);
        assertThat(get("/api/v1/sites/" + BERLIN_SITE + "/history?range=day", fm, TENANT_A).getStatusCode())
                .isEqualTo(HttpStatus.OK);

        // ... und genauso Mandant B: dieselbe Sicht über alle Mandanten, je einer pro Anfrage.
        ResponseEntity<String> sitesB = get("/api/v1/sites", fm, TENANT_B);
        assertThat(sitesB.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(sitesB.getBody()).contains("Nordwind Hamburg").doesNotContain("Demo Site Berlin");

        // Ohne gewählten Mandanten bleibt RLS zu: die Liste ist leer, kein Fehler.
        ResponseEntity<String> ohne = get("/api/v1/sites", fm, null);
        assertThat(ohne.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(JSON.readTree(ohne.getBody()).path("eintraege").size()).isZero();
    }

    // ---- 2. Jede Mutation ist 403 -------------------------------------------

    @Test
    void jedeMethodeAusserGetIst403() throws Exception {
        String fm = firstmateToken();

        // Benutzer-, Mandanten-, Release-, Box- und Fernwartungs-Mutationen (Hard-Exclusion 3):
        record Schreibweg(HttpMethod methode, String pfad) { }
        List<Schreibweg> schreibwege = List.of(
                new Schreibweg(HttpMethod.POST, "/api/v1/admin/tenants"),
                new Schreibweg(HttpMethod.POST, "/api/v1/admin/tenants/" + TENANT_A + "/users"),
                new Schreibweg(HttpMethod.POST,
                        "/api/v1/admin/tenants/" + TENANT_A + "/users/egal/reset-password"),
                new Schreibweg(HttpMethod.DELETE, "/api/v1/admin/tenants/" + TENANT_A + "/users/egal"),
                new Schreibweg(HttpMethod.POST, "/api/v1/admin/edge-releases"),
                new Schreibweg(HttpMethod.POST, "/api/v1/admin/provisioned-devices"),
                new Schreibweg(HttpMethod.POST, "/api/v1/admin/geraete/edge-zay5sdd/fern-neustart"),
                new Schreibweg(HttpMethod.PUT, "/api/v1/admin/fernwartung/boxen/edge-zay5sdd/schluessel"),
                new Schreibweg(HttpMethod.POST, "/api/v1/admin/fernwartung/techniker"),
                new Schreibweg(HttpMethod.POST, "/api/v1/admin/fernwartung/fenster"),
                new Schreibweg(HttpMethod.POST, "/api/v1/sites"),
                new Schreibweg(HttpMethod.PUT, "/api/v1/benutzer/egal/zugriff"),
                // Auch offene Routen und Routen, die es nicht gibt: der Filter weist VOR dem Routing ab.
                new Schreibweg(HttpMethod.POST, "/api/v1/registration"),
                new Schreibweg(HttpMethod.POST, "/api/v1/gibt-es-nicht"));
        for (Schreibweg w : schreibwege) {
            ResponseEntity<String> res = exchange(w.methode(), w.pfad(), fm, TENANT_A, Map.of());
            assertThat(res.getStatusCode()).as(w.methode() + " " + w.pfad()).isEqualTo(HttpStatus.FORBIDDEN);
            assertThat(code(res)).as(w.methode() + " " + w.pfad())
                    .isEqualTo(FirstmateLeseFilter.NUR_LESEN_CODE);
        }
    }

    // ---- 3. Geheimnis-Routen bleiben zu --------------------------------------

    @Test
    void geheimnisRoutenSind403() {
        String fm = firstmateToken();

        // Die Dienst-Bäume verlangen in SecurityConfig ihre eigenen Rollen - die
        // Lesesicht der Plattform genügt dort nicht (Schlüsselausgabe der
        // Fernwartung, Einmal-Codes und Einlösungen der Werkstatt).
        for (String pfad : List.of("/api/v1/fernwartung/soll", "/api/v1/werkstatt-dienst/freigabe",
                "/api/v1/werkstatt-dienst/einloesungen/edge-zay5sdd")) {
            assertThat(get(pfad, fm, null).getStatusCode()).as("GET " + pfad).isEqualTo(HttpStatus.FORBIDDEN);
        }

        // Die Geheimnis-Routen des Filters selbst.
        for (String pfad : GEHEIMNIS_PROBEN) {
            ResponseEntity<String> res = get(pfad, fm, TENANT_A);
            assertThat(res.getStatusCode()).as("GET " + pfad).isEqualTo(HttpStatus.FORBIDDEN);
            assertThat(code(res)).as("GET " + pfad).isEqualTo(FirstmateLeseFilter.GEHEIMNIS_CODE);
        }
    }

    /**
     * Je gesperrtem Präfix aus {@link FirstmateLeseFilter#GEHEIMNIS_ROUTEN} eine konkrete Route.
     * {@link #jedesGesperrtePraefixHatEineProbe()} hält Liste und Proben aneinander.
     */
    private static final List<String> GEHEIMNIS_PROBEN = List.of(
            // Age-verschluesselte Box-Passwoerter in den Abnahmen des Werkstatt-Registers.
            "/api/v1/admin/werkstatt/boxen",
            "/api/v1/admin/werkstatt/boxen/edge-zay5sdd",
            // Gesamtabzug: Webhook-Geheimnis und Push-Abo-Schluessel im ZIP, schreibt beim Abruf.
            "/api/v1/unternehmen/abzug",
            // Eigene Zustellwege: Push-Endpunkte/Webhook-URLs mit eingebetteten Geheimnissen.
            "/api/v1/zustellwege/push",
            "/api/v1/zustellwege/webhook",
            // GET mit Schreibwirkung (Token aus der E-Mail).
            "/api/v1/zustellwege/bestaetigen?token=egal",
            "/api/v1/meldungen/externe-empfaenger/bestaetigen?token=egal");

    @Test
    void jedesGesperrtePraefixHatEineProbe() {
        for (String praefix : FirstmateLeseFilter.GEHEIMNIS_ROUTEN) {
            assertThat(GEHEIMNIS_PROBEN).as("Probe für " + praefix)
                    .anyMatch(p -> p.startsWith(praefix));
        }
    }

    // ---- 4. Das Token trägt nur die eine Rolle -------------------------------

    @Test
    void dasServicekontoTraegtNurDieLeserolle() throws Exception {
        String fm = firstmateToken();
        JsonNode nutzlast = JSON.readTree(java.util.Base64.getUrlDecoder().decode(fm.split("\\.")[1]));
        List<String> rollen = new java.util.ArrayList<>();
        nutzlast.at("/realm_access/roles").forEach(r -> rollen.add(r.asText()));
        assertThat(rollen).contains(FirstmateLeseFilter.ROLLE)
                .doesNotContain("platform-admin", "edge-release-publisher", "tunnel-dienst", "werkstatt-dienst");
        assertThat(nutzlast.hasNonNull("tenant_id")).as("kein tenant_id-Claim").isFalse();
    }

    // ---- Helfer ---------------------------------------------------------------

    private ResponseEntity<String> get(String pfad, String token, String tenant) {
        return exchange(HttpMethod.GET, pfad, token, tenant, null);
    }

    private ResponseEntity<String> exchange(HttpMethod methode, String pfad, String token, String tenant,
            Object body) {
        HttpHeaders h = new HttpHeaders();
        h.setBearerAuth(token);
        if (tenant != null) {
            h.set("X-Tenant-Id", tenant);
        }
        if (body != null) {
            h.setContentType(MediaType.APPLICATION_JSON);
        }
        return rest.exchange("http://localhost:" + port + pfad, methode, new HttpEntity<>(body, h), String.class);
    }

    private static String code(ResponseEntity<String> res) {
        try {
            return JSON.readTree(res.getBody()).path("code").asText();
        } catch (Exception e) {
            throw new AssertionError("keine JSON-Antwort: " + res.getBody(), e);
        }
    }

    private String firstmateToken() {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "client_credentials");
        form.add("client_id", "voltpilot-firstmate");
        form.add("client_secret", "voltpilot-firstmate-dev-secret");
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        TestRestTemplate keycloak = new TestRestTemplate();
        keycloak.getRestTemplate().setRequestFactory(new JdkClientHttpRequestFactory());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = keycloak.postForObject(
                KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot/protocol/openid-connect/token",
                new HttpEntity<>(form, headers), Map.class);
        assertThat(body).containsKey("access_token");
        return (String) body.get("access_token");
    }
}
