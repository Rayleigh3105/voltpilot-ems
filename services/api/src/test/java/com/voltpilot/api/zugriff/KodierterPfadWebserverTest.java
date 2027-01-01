package com.voltpilot.api.zugriff;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Audit-Fund TENANT-1 (VOE-491): jede Schreibweise eines Pfads bekommt dieselbe Zugriffsprüfung und Schreibsperre.
 * Echter Webserver, weil nur er den Pfad so roh liefert und so dekodiert zuordnet wie in Produktion - MockMvc ruft die
 * Filter ohne Firewall und Container. Das Token ist hier nur ein Name; die Rollen leitet der echte Konverter ab.
 *
 * <p>Zwei Schreibweisen je Fall: ein kodierter Buchstabe ({@code %61pi}, {@code %761}) wird abgewiesen, eine kodierte
 * Ziffer ({@code v%31}) läuft durch und muss dieselbe Antwort bekommen wie die normale - sie belegt, dass die Filter
 * selbst den dekodierten Pfad prüfen. Dazu das kodierte Leerzeichen vor einer Kennung, das Spring wegtrimmt.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
class KodierterPfadWebserverTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final UUID DEMO = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final String SITE = "00000000-0000-0000-0000-000000000002";
    private static final String EINGRIFF = "{\"kind\":\"speicher_halten\",\"durationMinutes\":240}";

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
    }

    @TestConfiguration
    static class Anmeldung {
        /** Das Bearer-Wort ist {@code sub~mandant~realmrolle}; ein leeres Feld fehlt im Token. */
        @Bean
        JwtDecoder jwtDecoder() {
            return token -> {
                String[] teile = token.split("~", -1);
                if (teile.length != 3) {
                    throw new BadJwtException("unbekanntes Test-Token");
                }
                Jwt.Builder jwt = Jwt.withTokenValue(token).header("alg", "none").claim("sub", teile[0])
                        .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(3600))
                        .claim("realm_access", Map.of("roles", teile[2].isEmpty() ? List.of() : List.of(teile[2])));
                if (!teile[1].isEmpty()) {
                    jwt.claim("tenant_id", teile[1]);
                }
                return jwt.build();
            };
        }
    }

    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final String PLATTFORM = "sub-pfad-betrieb~~platform-admin";

    @LocalServerPort
    int port;

    private static JdbcTemplate root;
    /** Anlage an einem zweiten Standort, den die Konten dieser Klasse nicht haben. */
    private static String fremdeAnlage;
    private static String nurLesen;
    private static String entzogen;

    private record Antwort(int status, String body) {}

    /** Erst mit dem laufenden Kontext: vorher ist die Datenbank nicht migriert. */
    @BeforeEach
    void seedEinmal() {
        if (nurLesen == null) {
            seed();
        }
    }

    private static void seed() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        UUID unternehmen = root.queryForList("SELECT id FROM unternehmen WHERE tenant_id = ?", UUID.class, DEMO)
                .stream().findFirst().orElseGet(() -> root.queryForObject("INSERT INTO unternehmen (tenant_id, name) "
                        + "VALUES (?, 'Kunststoffwerk Ahrenberg GmbH') RETURNING id", UUID.class, DEMO));
        UUID werk = standort(DEMO, unternehmen, "Werk Ahrenberg", "ST-P1");
        UUID nord = standort(DEMO, unternehmen, "Werk Ahrenberg Nord", "ST-P2");
        anlageAmStandort(DEMO, SITE, werk);
        fremdeAnlage = anlage(DEMO, "Halle Nord");
        anlageAmStandort(DEMO, fremdeAnlage, nord);

        konto(DEMO, "sub-pfad-leser", "leser", werk, null);
        nurLesen = "sub-pfad-leser~" + DEMO + "~";
        konto(DEMO, "sub-pfad-entzogen", "bedienberechtigt", werk, "2025-01-01T00:00:00Z");
        entzogen = "sub-pfad-entzogen~" + DEMO + "~";
    }

    @Test
    void nurLeseKontoKommtInKeinerSchreibweiseUeberSeinRechtHinaus() throws Exception {
        String eingriff = "/sites/" + SITE + "/battery-override";

        assertThat(get("/api/v1/sites/" + SITE, nurLesen).status()).isEqualTo(200);
        assertThat(get("/api/v%31/sites/" + SITE, nurLesen).status()).isEqualTo(200);
        abgewiesen(get("/api/%761/sites/" + SITE, nurLesen));

        assertThat(get("/api/v1/sites/" + fremdeAnlage, nurLesen).status()).isEqualTo(404);
        assertThat(get("/api/v%31/sites/" + fremdeAnlage, nurLesen).status()).isEqualTo(404);
        abgewiesen(get("/%61pi/v1/sites/" + fremdeAnlage, nurLesen));

        assertThat(post("/api/v1" + eingriff, nurLesen, EINGRIFF).status()).isEqualTo(403);
        assertThat(post("/api/v%31" + eingriff, nurLesen, EINGRIFF).status()).isEqualTo(403);
        abgewiesen(post("/api/%761" + eingriff, nurLesen, EINGRIFF));
        abgewiesen(post("/api/v1/sites/" + SITE + "/battery-%6Fverride", nurLesen, EINGRIFF));
        // Spring trimmt die Kennung vor dem Handler; die Rechteprüfung muss dieselbe lesen.
        assertThat(post("/api/v1/sites/%20" + SITE + "/battery-override", nurLesen, EINGRIFF).status()).isEqualTo(403);
        assertThat(eingriffe(DEMO)).isZero();
    }

    @Test
    void entzogenesKontoBleibtInJederSchreibweiseDraussen() throws Exception {
        String eingriff = "/sites/" + SITE + "/battery-override";

        for (String version : List.of("/api/v1", "/api/v%31")) {
            Antwort lesen = get(version + "/sites/" + SITE, entzogen);
            assertThat(lesen.status()).as(version).isEqualTo(404);
            assertThat(lesen.body()).as(version).contains("zugriff_beendet");
            assertThat(post(version + eingriff, entzogen, EINGRIFF).status()).as(version).isEqualTo(404);
        }
        abgewiesen(get("/api/%761/sites/" + SITE, entzogen));
        abgewiesen(post("/api/%761" + eingriff, entzogen, EINGRIFF));
        assertThat(eingriffe(DEMO)).isZero();
    }

    @Test
    void beendeterKundenbereichBleibtInJederSchreibweiseGesperrt() throws Exception {
        String name = "Beendet " + UUID.randomUUID().toString().substring(0, 8);
        UUID tenant = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class, name);
        UUID unternehmen = root.queryForObject("INSERT INTO unternehmen (tenant_id, name) VALUES (?, 'Ahrenberg') "
                + "RETURNING id", UUID.class, tenant);
        UUID werk = standort(tenant, unternehmen, "Werk Ahrenberg", "ST-E1");
        String anlage = anlage(tenant, "Werk");
        anlageAmStandort(tenant, anlage, werk);
        konto(tenant, "sub-pfad-admin-ende", "kundenadministrator", null, null);
        konto(tenant, "sub-pfad-leser-ende", "leser", werk, null);
        String admin = "sub-pfad-admin-ende~" + tenant + "~";
        String leser = "sub-pfad-leser-ende~" + tenant + "~";
        Antwort beendet = post("/api/v1/admin/tenants/" + tenant + "/beenden", PLATTFORM,
                "{\"auftrag\":\"Kündigung\",\"begruendung\":\"Vertragsende\",\"confirmName\":\"" + name + "\"}");
        assertThat(beendet.status()).as(beendet.body()).isEqualTo(200);

        for (String version : List.of("/api/v1", "/api/v%31")) {
            String eingriff = version + "/sites/" + anlage + "/battery-override";
            assertThat(get(version + "/sites/" + anlage, admin).status()).as(version).isEqualTo(200);
            Antwort lesen = get(version + "/sites/" + anlage, leser);
            assertThat(lesen.status()).as(version).isEqualTo(409);
            assertThat(lesen.body()).as(version).contains("kundenbereich_beendet");
            assertThat(post(eingriff, admin, EINGRIFF).status()).as(version).isEqualTo(409);
            assertThat(post(eingriff, leser, EINGRIFF).status()).as(version).isEqualTo(409);
        }
        abgewiesen(get("/api/%761/sites/" + anlage, leser));
        abgewiesen(post("/api/%761/sites/" + anlage + "/battery-override", admin, EINGRIFF));
        // Auch die Plattform-Routen zum beendeten Kundenbereich halten ihre Sperre in jeder Schreibweise.
        for (String pfad : List.of("/api/v1/admin/tenants/" + tenant + "/personen",
                "/api/v%31/admin/tenants/" + tenant + "/personen",
                "/api/v1/admin/tenants/%20" + tenant + "/personen",
                "/api/v1/admin/sites/%20" + anlage + "/flows")) {
            Antwort gesperrt = post(pfad, PLATTFORM, "{}");
            assertThat(gesperrt.status()).as(pfad).isEqualTo(409);
            assertThat(gesperrt.body()).as(pfad).contains("kundenbereich_beendet");
        }
        assertThat(eingriffe(tenant)).isZero();
    }

    @Test
    void geheimnisRouteBleibtFuerDieLeseRolleInJederSchreibweiseGesperrt() throws Exception {
        String leserolle = "sub-pfad-firstmate~~firstmate-lesen";
        for (String pfad : List.of("/api/v1/zustellwege", "/api/v%31/zustellwege")) {
            Antwort a = get(pfad, leserolle);
            assertThat(a.status()).as(pfad).isEqualTo(403);
            assertThat(a.body()).as(pfad).contains("firstmate_geheimnis_route");
        }
        abgewiesen(get("/api/v1/%7Austellwege", leserolle));
    }

    @Test
    void plattformUmschalterLiestWieBisher() throws Exception {
        for (String pfad : List.of("/api/v1/sites/" + SITE, "/api/v%31/sites/" + SITE)) {
            HttpRequest.Builder anfrage = anfrage(pfad, PLATTFORM).header("X-Tenant-Id", DEMO.toString());
            assertThat(HTTP.send(anfrage.GET().build(), HttpResponse.BodyHandlers.ofString()).statusCode())
                    .as(pfad).isEqualTo(200);
        }
    }

    // ------------------------------------------------------------------ Helfer

    private static void abgewiesen(Antwort a) {
        assertThat(a.status()).as(a.body()).isEqualTo(400);
        assertThat(a.body()).contains("pfad_kodiert");
    }

    private HttpRequest.Builder anfrage(String pfad, String token) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + pfad))
                .header("Authorization", "Bearer " + token);
    }

    private Antwort get(String pfad, String token) throws Exception {
        HttpResponse<String> r = HTTP.send(anfrage(pfad, token).GET().build(), HttpResponse.BodyHandlers.ofString());
        return new Antwort(r.statusCode(), r.body());
    }

    private Antwort post(String pfad, String token, String json) throws Exception {
        HttpResponse<String> r = HTTP.send(anfrage(pfad, token).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json)).build(), HttpResponse.BodyHandlers.ofString());
        return new Antwort(r.statusCode(), r.body());
    }

    private static int eingriffe(UUID tenant) {
        return root.queryForObject("SELECT count(*) FROM device_override WHERE tenant_id = ?", Integer.class, tenant);
    }

    private static UUID standort(UUID tenant, UUID unternehmen, String name, String kurzzeichen) {
        return root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, zeitzone, "
                + "zustand) VALUES (?, ?, ?, ?, 'Europe/Berlin', 'aktiv') RETURNING id", UUID.class,
                tenant, unternehmen, name, kurzzeichen);
    }

    private static String anlage(UUID tenant, String name) {
        return root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, ?, 'DE-LU') "
                + "RETURNING id", UUID.class, tenant, name).toString();
    }

    private static void anlageAmStandort(UUID tenant, String anlage, UUID standort) {
        root.update("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) "
                + "VALUES (?, ?::uuid, ?, '2024-01-01')", tenant, anlage, standort);
    }

    private static void konto(UUID tenant, String sub, String rolle, UUID standort, String beendetAm) {
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                + "VALUES (?, ?, 'benutzer', ?, 'aktiv')", tenant, sub, sub);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, beendet_am, beendet_von, "
                + "zeitzone) VALUES (?, ?, ?, ?, '2024-01-01T00:00:00Z', ?::timestamptz, ?, 'Europe/Berlin')",
                tenant, sub, rolle, standort, beendetAm, beendetAm == null ? null : "sub-pfad-betrieb");
    }
}
