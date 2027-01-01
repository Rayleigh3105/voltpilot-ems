package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.admin.KeycloakAdminClient;
import com.voltpilot.api.config.KeycloakRealmRoleConverter;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.versand.BestaetigungsToken;
import com.voltpilot.api.zugriff.ZugriffKontextLader;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der Vertrag von {@code GET /api/v1/meldungen/regeln/{id}/externe-empfaenger} (Alerting Scheibe 6, Entscheid 11B)
 * über HTTP: die Liste der freien externen Empfänger einer Überwachung.
 *
 * <ul>
 *   <li><b>Mit Recht {@code ueberwachung.verwalten}</b> (Kundenadministrator): 200 mit den Empfängern der Regel.</li>
 *   <li><b>Kein Existenz-Leck:</b> eine unbekannte Regel, die Regel eines anderen Kundenbereichs und eine Regel hinter
 *       dem Standort-Zaun ({@code site_scope} auf {@code ueberwachung}) antworten mit demselben 404.</li>
 *   <li><b>Sichtbar, aber ohne Recht</b> (Leserin am Standort der Regel): 403 {@code recht_fehlt}.</li>
 *   <li><b>Die Plattform im Mandantensprung</b> (Zugang {@code umschalter}): 200 wie der Kundenadministrator —
 *       {@code RechtPruefung.aufrufer()} ist dort sein Recht (Auftrag vom 29.10.2026), nicht mehr leer (403).</li>
 *   <li><b>Die Links aus den Mails</b> an einen externen Empfänger (Bestätigen, Abbestellen) wirken ohne Anmeldung;
 *       nur diese zwei GETs sind offen.</li>
 * </ul>
 *
 * <p>Die Route gab es vor UEMS AP-03 IP-4 nicht, und ihr Dienst spricht sein Urteil über den Aufrufer selbst
 * ({@code RechtPruefung.aufrufer()}). Der Bestandsvergleich in {@code ZugriffZaunApiTest} nimmt sie darum aus und
 * verweist mit {@link #PROBE} auf diese Klasse: dort trifft die Probe die Regel {@link #REGEL} des Demo-Kundenbereichs.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
public class ExterneEmpfaengerApiTest {

    /** Die Regel der Probe - hier im eigenen Kundenbereich, in {@code ZugriffZaunApiTest} im Demo-Kundenbereich. */
    public static final UUID REGEL = UUID.fromString("0a1e0000-0000-4000-8000-00000000e301");
    /** Der Aufruf, den {@code ZugriffZaunApiTest} als Probe dieser Route nennt (wörtlich, er sucht ihn hier). */
    public static final String PROBE =
            "/api/v1/meldungen/regeln/0a1e0000-0000-4000-8000-00000000e301/externe-empfaenger";
    /** Dieselbe Regel auf der zweiten Leseroute dieses Dienstes; wörtlich, auch sie sucht der Zaun-Test hier. */
    public static final String PROBE_INSTALLATEURE =
            "/api/v1/meldungen/regeln/0a1e0000-0000-4000-8000-00000000e301/installateure";

    /** Die beiden Links aus den Mails an einen externen Empfänger (ohne Anmeldung). */
    private static final String BESTAETIGEN = "/api/v1/meldungen/externe-empfaenger/bestaetigen";
    private static final String ABBESTELLEN = "/api/v1/meldungen/externe-empfaenger/abbestellen";

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final ObjectMapper JSON = new ObjectMapper();

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("voltpilot.admin-datasource.url", POSTGRES::getJdbcUrl);
        registry.add("voltpilot.admin-datasource.username", () -> "voltpilot_admin");
        registry.add("voltpilot.admin-datasource.password", () -> "voltpilot_admin_test_pw");
        registry.add("spring.flyway.placeholders.adminDbUser", () -> "voltpilot_admin");
        registry.add("spring.flyway.placeholders.adminDbPassword", () -> "voltpilot_admin_test_pw");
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

    @Autowired MockMvc mvc;
    @Autowired ExterneEmpfaengerService externeEmpfaenger;
    @MockitoBean KeycloakAdminClient keycloak;

    // Die Welt entsteht einmal: REGEL ist eine feste Kennung (die Probe des Zauns).
    private static JdbcTemplate root;
    private static UUID tenant;
    private static UUID werk;
    private static UUID fremdeRegel;
    private static UUID regelAnderswo;

    @BeforeEach
    void welt() {
        if (root != null) {
            return;
        }
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        tenant = root.queryForObject("INSERT INTO tenant (name) VALUES ('Kunststoffwerk Ahrenberg') RETURNING id",
                UUID.class);
        UUID unternehmen = root.queryForObject("INSERT INTO unternehmen (tenant_id, name) VALUES (?, 'Ahrenberg') "
                + "RETURNING id", UUID.class, tenant);
        UUID st1 = standort(tenant, unternehmen, "Werk Ahrenberg", "ST-1");
        UUID st2 = standort(tenant, unternehmen, "Lager Ostheim", "ST-2");
        werk = st1;
        regel(REGEL, tenant, st1, "Netzbezug Halle 1");
        regelAnderswo = regel(UUID.randomUUID(), tenant, st2, "Netzbezug Lager");
        root.update("INSERT INTO ueberwachung_externer_empfaenger (tenant_id, ueberwachung_id, email, "
                + "abbestellen_token, hinzugefuegt_von) VALUES (?, ?, 'hausmeister@example.test', ?, 'jw')", tenant,
                REGEL, UUID.randomUUID().toString());
        person("jw", "kundenadministrator", null);
        person("berger", "leser", st1);
        person("ost", "leser", st2);

        UUID andererKunde = root.queryForObject("INSERT INTO tenant (name) VALUES ('Nordwind') RETURNING id",
                UUID.class);
        UUID nordwind = root.queryForObject("INSERT INTO unternehmen (tenant_id, name) VALUES (?, 'Nordwind') "
                + "RETURNING id", UUID.class, andererKunde);
        fremdeRegel = regel(UUID.randomUUID(), andererKunde, standort(andererKunde, nordwind, "Hafen", "ST-1"),
                "Netzbezug Hafen");
    }

    @Test
    void derKundenadministratorSiehtDieExternenEmpfaengerDerRegel() throws Exception {
        MvcResult a = ruf(get(PROBE), konto("jw"));

        assertThat(a.getResponse().getStatus()).as(koerper(a)).isEqualTo(200);
        JsonNode liste = JSON.readTree(koerper(a));
        assertThat(liste).hasSize(1);
        assertThat(liste.get(0).path("email").asText()).isEqualTo("hausmeister@example.test");
        assertThat(liste.get(0).path("bestaetigt").asBoolean()).isFalse();
    }

    @Test
    void derKundenadministratorDarfDieWaehlbarenInstallateureLesen() throws Exception {
        MvcResult a = ruf(get(PROBE_INSTALLATEURE), konto("jw"));

        assertThat(a.getResponse().getStatus()).as(koerper(a)).isEqualTo(200);
        assertThat(JSON.readTree(koerper(a)).isArray()).isTrue();
    }

    @Test
    void unbekanntFremdUndUmzaeuntAntwortenGleich404() throws Exception {
        MvcResult unbekannt = ruf(get(pfad(UUID.randomUUID())), konto("jw"));
        assertThat(unbekannt.getResponse().getStatus()).isEqualTo(404);

        Map<String, MvcResult> faelle = Map.of(
                "Regel eines anderen Kundenbereichs", ruf(get(pfad(fremdeRegel)), konto("jw")),
                "Regel am Standort, den die Leserin nicht hat", ruf(get(pfad(regelAnderswo)), konto("berger")),
                "Regel der Probe für die Leserin an ST-2", ruf(get(PROBE), konto("ost")));
        for (Map.Entry<String, MvcResult> f : faelle.entrySet()) {
            assertThat(f.getValue().getResponse().getStatus()).as(f.getKey()).isEqualTo(404);
            assertThat(koerper(f.getValue())).as(f.getKey() + ": derselbe Körper wie unbekannt")
                    .isEqualTo(koerper(unbekannt));
        }
    }

    @Test
    void sichtbarAberOhneRechtVerwaltenIst403() throws Exception {
        MvcResult a = ruf(get(PROBE), konto("berger"));

        assertThat(a.getResponse().getStatus()).as(koerper(a)).isEqualTo(403);
        JsonNode k = JSON.readTree(koerper(a));
        assertThat(k.path("code").asText()).isEqualTo("recht_fehlt");
        assertThat(k.path("recht").asText()).isEqualTo("ueberwachung.verwalten");
    }

    @Test
    void imMandantensprungSiehtDiePlattformSieWieDerKundenadministrator() throws Exception {
        MvcResult a = ruf(get(PROBE).header("X-Tenant-Id", tenant.toString()),
                auth("betrieb-voss", null, "platform-admin"));

        assertThat(a.getResponse().getStatus()).as(koerper(a)).isEqualTo(200);
        assertThat(JSON.readTree(koerper(a)).get(0).path("email").asText()).isEqualTo("hausmeister@example.test");
    }

    /**
     * Der Mandantensprung (Auftrag vom 29.10.2026): die Plattform-Administration legt eine Überwachung an wie der
     * Kundenadministrator — über {@code X-Kundenbereich} ohne Unterstützung. Bis dahin war
     * {@code RechtPruefung.aufrufer()} dort leer, und {@code POST /api/v1/meldungen/regeln} sagte 403, während die
     * Oberfläche den Knopf zeigte. Die Regel steht unter der Kennung der Plattform-Person.
     */
    @Test
    void imMandantensprungLegtDiePlattformEineUeberwachungAn() throws Exception {
        UUID st1 = root.queryForObject("SELECT id FROM standort WHERE tenant_id = ? AND kurzzeichen = 'ST-1'",
                UUID.class, tenant);
        UUID anlage = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) "
                + "VALUES (?, 'Halle Sprung', 'DE-LU') RETURNING id", UUID.class, tenant);
        root.update("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) "
                + "VALUES (?, ?, ?, '2026-01-01')", tenant, anlage, st1);
        String anfrage = JSON.writeValueAsString(Map.of("wertart", "box.erreichbar",
                "bezug", Map.of("anlage", anlage.toString()),
                "bedingung", Map.of("art", "zustand", "ziel", List.of("nicht_erreichbar")),
                "schwere", "warnung", "name", "Box im Sprung"));

        MvcResult a = ruf(post("/api/v1/meldungen/regeln")
                .header(ZugriffKontextLader.KUNDENBEREICH_HEADER, tenant.toString())
                .contentType(MediaType.APPLICATION_JSON).content(anfrage), auth("betrieb-voss", null, "platform-admin"));

        assertThat(a.getResponse().getStatus()).as(koerper(a)).isEqualTo(201);
        UUID id = UUID.fromString(JSON.readTree(koerper(a)).path("id").asText());
        assertThat(root.queryForObject("SELECT angelegt_von FROM ueberwachung WHERE id = ?", String.class, id))
                .isEqualTo("betrieb-voss");
    }

    /**
     * Ein externer Empfänger hat kein Portal-Konto: der Link aus der Bestätigungs-Mail und der Abbestellen-Link aus
     * jeder Meldungs-Mail wirken ohne Anmeldung. Ohne die Freigabe in {@code SecurityConfig} antworten beide mit 401,
     * der Empfänger bleibt unbestätigt und bekommt nie eine Meldung. Die Tokens kommen aus den Mails selbst, so wie
     * der Empfänger sie erhält.
     */
    @Test
    void derExterneEmpfaengerBestaetigtUndBestelltAbMitDenLinksAusSeinenMailsOhneAnmeldung() throws Exception {
        UUID regel = regel(UUID.randomUUID(), tenant, werk, "Netzbezug Halle 2");
        String adresse = "service@elektro-kaiser.example";
        MvcResult eingetragen = ruf(post(pfad(regel)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + adresse + "\"}"), konto("jw"));
        assertThat(eingetragen.getResponse().getStatus()).as(koerper(eingetragen)).isEqualTo(201);

        String bestaetigen = linkToken(mail(adresse, "externe_empfaenger_bestaetigung"),
                "/#/ueberwachungen/externe-empfaenger/bestaetigen?token=");
        MvcResult bestaetigt = anonym(get(BESTAETIGEN).param("token", bestaetigen));
        assertThat(bestaetigt.getResponse().getStatus()).as(koerper(bestaetigt)).isEqualTo(200);
        assertThat(empfaengerGilt(adresse, "bestaetigt_am IS NOT NULL AND aktiv")).isTrue();
        assertThat(anonym(get(BESTAETIGEN).param("token", bestaetigen)).getResponse().getStatus())
                .as("der Bestätigungslink gilt nur einmal").isEqualTo(410);

        meldungAusloesen(regel);
        String abbestellen = linkToken(mail(adresse, "ausgeloest"),
                "/#/ueberwachungen/externe-empfaenger/abbestellen?token=");
        MvcResult abbestellt = anonym(get(ABBESTELLEN).param("token", abbestellen));
        assertThat(abbestellt.getResponse().getStatus()).as(koerper(abbestellt)).isEqualTo(200);
        assertThat(empfaengerGilt(adresse, "NOT aktiv AND abbestellt_am IS NOT NULL")).isTrue();
        assertThat(anonym(get(ABBESTELLEN).param("token", abbestellen)).getResponse().getStatus())
                .as("ein zweiter Klick auf Abbestellen ist kein Fehler").isEqualTo(200);

        meldungAusloesen(regel);
        assertThat(root.queryForObject("SELECT count(*) FROM benachrichtigung WHERE ziel = ? AND anlass = 'ausgeloest'",
                Integer.class, adresse)).as("nach dem Abbestellen keine weitere Mail").isEqualTo(1);
    }

    @Test
    void einAbgelaufenerOderUnbekannterBestaetigungslinkIst410UndBestaetigtNichts() throws Exception {
        UUID regel = regel(UUID.randomUUID(), tenant, werk, "Netzbezug Halle 3");
        String abgelaufen = BestaetigungsToken.erzeugen();
        root.update("INSERT INTO ueberwachung_externer_empfaenger (tenant_id, ueberwachung_id, email, "
                + "bestaetigung_token, bestaetigung_ablauf, bestaetigung_versandt_am, abbestellen_token, "
                + "hinzugefuegt_von) VALUES (?, ?, 'pforte@kunststoffwerk.example', ?, now() - interval '1 minute', "
                + "now() - interval '2 days 1 minute', ?, 'jw')", tenant, regel, abgelaufen,
                BestaetigungsToken.erzeugen());

        assertThat(anonym(get(BESTAETIGEN).param("token", abgelaufen)).getResponse().getStatus()).isEqualTo(410);
        assertThat(empfaengerGilt("pforte@kunststoffwerk.example", "bestaetigt_am IS NULL")).isTrue();
        assertThat(anonym(get(BESTAETIGEN).param("token", BestaetigungsToken.erzeugen())).getResponse().getStatus())
                .isEqualTo(410);
    }

    /** Freigegeben sind nur die zwei GETs der Mail-Links; die Verwaltung der Empfänger bleibt hinter der Anmeldung. */
    @Test
    void ohneAnmeldungBleibtDieVerwaltungDerEmpfaengerZu() throws Exception {
        assertThat(anonym(get(PROBE)).getResponse().getStatus()).isEqualTo(401);
        assertThat(anonym(post(PROBE).contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"fremd@example.test\"}")).getResponse().getStatus()).isEqualTo(401);
        assertThat(anonym(post(BESTAETIGEN).param("token", "egal")).getResponse().getStatus()).isEqualTo(401);
    }

    /** Was die Überwachung bei einer Auslösung tut: die Mail an jeden bestätigten, aktiven externen Empfänger. */
    private void meldungAusloesen(UUID regel) {
        TenantContext.set(tenant);
        try {
            externeEmpfaenger.benachrichtigen(regel, UUID.randomUUID(), "Netzbezug Halle 2", Instant.now());
        } finally {
            TenantContext.clear();
        }
    }

    private static String mail(String adresse, String anlass) {
        return root.queryForObject("SELECT inhalt FROM benachrichtigung WHERE ziel = ? AND anlass = ?", String.class,
                adresse, anlass);
    }

    private static String linkToken(String mail, String link) {
        int start = mail.indexOf(link);
        assertThat(start).as("Link " + link + " in der Mail:\n" + mail).isNotNegative();
        return mail.substring(start + link.length()).split("\\s", 2)[0];
    }

    private static boolean empfaengerGilt(String adresse, String bedingung) {
        return Boolean.TRUE.equals(root.queryForObject("SELECT EXISTS (SELECT 1 FROM ueberwachung_externer_empfaenger "
                + "WHERE email = ? AND " + bedingung + ")", Boolean.class, adresse));
    }

    private MvcResult anonym(MockHttpServletRequestBuilder anfrage) throws Exception {
        return mvc.perform(anfrage).andReturn();
    }

    private static UUID standort(UUID kunde, UUID unternehmen, String name, String kurzzeichen) {
        return root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, zeitzone, "
                + "zustand) VALUES (?, ?, ?, ?, 'Europe/Berlin', 'aktiv') RETURNING id", UUID.class, kunde,
                unternehmen, name, kurzzeichen);
    }

    private static UUID regel(UUID id, UUID kunde, UUID standort, String name) {
        UUID anlage = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, ?, 'DE-LU') "
                + "RETURNING id", UUID.class, kunde, name);
        root.update("""
                INSERT INTO ueberwachung (id, tenant_id, standort_id, name, wertart, bezug, bedingung, schwere,
                       empfaenger, herkunft, aktiv, angelegt_von)
                VALUES (?, ?, ?, ?, 'anlage.netz.leistung', ?::jsonb, '{"art":"ueber","schwelle":120}'::jsonb,
                       'warnung', '[]'::jsonb, 'eigen', true, 'jw')
                """, id, kunde, standort, name, "{\"anlage\":\"" + anlage + "\"}");
        return id;
    }

    private static void person(String wer, String rolle, UUID ort) {
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) VALUES (?, ?, 'benutzer', ?, "
                + "'aktiv')", tenant, wer, wer);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, ?, ?, ?, '2024-01-01T00:00:00Z', 'Europe/Berlin')", tenant, wer, rolle, ort);
    }

    private static String pfad(UUID regel) {
        return "/api/v1/meldungen/regeln/" + regel + "/externe-empfaenger";
    }

    private static String koerper(MvcResult a) throws Exception {
        return a.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private MvcResult ruf(MockHttpServletRequestBuilder anfrage, Authentication auth) throws Exception {
        return mvc.perform(anfrage.with(authentication(auth))).andReturn();
    }

    private Authentication konto(String wer) {
        return auth(wer, tenant, null);
    }

    private static Authentication auth(String wer, UUID kunde, String realmRolle) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", wer);
        claims.put("preferred_username", wer);
        claims.put("realm_access", Map.of("roles", realmRolle == null ? List.of() : List.of(realmRolle)));
        if (kunde != null) {
            claims.put("tenant_id", kunde.toString());
        }
        return new KeycloakRealmRoleConverter().convert(new Jwt("token", Instant.now(), Instant.now().plusSeconds(3600),
                Map.of("alg", "none"), claims));
    }
}
