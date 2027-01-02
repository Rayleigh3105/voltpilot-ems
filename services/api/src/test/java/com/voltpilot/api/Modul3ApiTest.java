package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.preisfassung.PreisfassungZustellungLaeufer;
import com.voltpilot.api.repo.EinspeiseverguetungRepository;
import com.voltpilot.api.repo.SiteRepository;
import com.voltpilot.api.repo.SiteSupplyPriceRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.verbraucher.SteuerartPreisVorgabe;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.assertj.core.data.Offset;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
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
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Netzentgelt nach Uhrzeit (§ 14a EnWG, Modul 3) gegen echtes TimescaleDB + Keycloak.
 *
 * <p>Quelle: Auftrag VOE-635. Preis jeder Viertelstunde = heutiger Preis + (Stufe - normale Stufe) x (1 + USt);
 * die Wahl gilt ab einem Tag, Vergangenes bleibt; ohne Wahl bleibt jede Zahl gleich; nicht mit Leistungsmessung;
 * „Günstig“ geht mit festem Preis, wenn Modul 3 gewählt ist. Die Stufen sind die der N-ERGIE Netz GmbH 2027
 * (Par14a-Database, CC BY 4.0), dieselben wie in {@code docs/contracts/netzentgelt-modul3-vectors.json}.
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
class Modul3ApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String TENANT_A = "00000000-0000-0000-0000-000000000001";
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");
    private static final Offset<Double> EPS = Offset.offset(1e-6);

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
    @Qualifier("adminJdbcTemplate")
    JdbcTemplate adminJdbc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    SiteRepository siteRepo;

    @Autowired
    SiteSupplyPriceRepository supplyPriceRepo;

    @Autowired
    EinspeiseverguetungRepository verguetungRepo;

    @Autowired
    SteuerartPreisVorgabe preisVorgabe;

    @Test
    void dieDatenbankRechnetJedenPruefwertWieDerPlaner() throws Exception {
        JsonNode doc = new ObjectMapper().readTree(
                Files.readString(Path.of("../../docs/contracts/netzentgelt-modul3-vectors.json")));
        Map<String, UUID> netze = new HashMap<>();
        for (var netz : doc.get("netze").properties()) {
            UUID id = netzbetreiber("Prüfwerte " + netz.getKey());
            netze.put(netz.getKey(), id);
            for (JsonNode q : netz.getValue().get("quartale")) {
                quartal(id, netz.getValue().get("jahr").asInt(), q.get("quartal").asInt(), q.get("aktiv").asBoolean(),
                        q.get("htCt").asDouble(), q.get("stCt").asDouble(), q.get("ntCt").asDouble(),
                        q.get("htFenster").asText(), q.get("ntFenster").asText());
            }
        }
        for (JsonNode fall : doc.get("faelle")) {
            try (Connection c = superuser();
                    PreparedStatement ps = c.prepareStatement(
                            "SELECT netz_modul3_aufschlag_ct(?, ?::jsonb, ?, ?)")) {
                ps.setObject(1, fall.has("netz") ? netze.get(fall.get("netz").asText()) : null);
                ps.setString(2, fall.has("eigen") ? doc.get("eigen").toString() : null);
                ps.setBigDecimal(3, fall.get("ustPct").decimalValue());
                ps.setTimestamp(4, Timestamp.from(Instant.parse(fall.get("slot").asText())));
                try (ResultSet rs = ps.executeQuery()) {
                    rs.next();
                    assertThat(rs.getDouble(1)).as(fall.get("fall").asText())
                            .isCloseTo(fall.get("aufschlagCtKwh").asDouble(), EPS);
                }
            }
        }
    }

    @Test
    void dieWahlGiltAbIhremTagUndBewertetJedeViertelstundeNachIhrerStufe() {
        String demo = token("demo", "demo");
        LocalDate heute = LocalDate.now(BERLIN);
        LocalDate davor = heute.minusDays(6);
        LocalDate danach = heute.minusDays(5);
        String site = createSite(demo, "Modul 3 Festpreis", "32");
        UUID netz = nergie("Modul3 Netz Erlöse", davor.getYear(), heute.getYear());
        exec("UPDATE site SET netzbetreiber_id = '" + netz + "' WHERE id = '" + site + "'");
        // Je Tag 1 kWh Bezug um 17:00 (teuer), 12:00 (günstig) und 09:00 (normal).
        for (LocalDate d : List.of(davor, danach)) {
            for (int stunde : new int[] {9, 12, 17}) {
                bezug(site, d, stunde);
            }
        }
        // Ohne Wahl: drei Viertelstunden zu 32 ct.
        assertThat(stromkosten(demo, site, davor)).isCloseTo(0.96, EPS);
        assertThat(stromkosten(demo, site, danach)).isCloseTo(0.96, EPS);

        // Auftrag VOE-636: vor dem Speichern zeigt das Blatt die Preise des gewählten Netzbetreibers.
        Map<String, Object> vorschau = rest.exchange(url("/api/v1/netzbetreiber/" + netz + "/netzentgelt-modul3"),
                HttpMethod.GET, new HttpEntity<>(bearer(demo)),
                new ParameterizedTypeReference<Map<String, Object>>() {}).getBody();
        assertThat((List<?>) vorschau.get("quartale")).hasSize(4);
        assertThat(vorschau).containsEntry("vorlaeufig", true);

        ResponseEntity<Map<String, Object>> gesetzt = setzen(demo, site, true, null, danach.toString());
        assertThat(gesetzt.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(gesetzt.getBody()).containsEntry("gewaehlt", true).containsEntry("netzbetreiber",
                "Modul3 Netz Erlöse");

        // Vergangenes bleibt; ab dem Tag: 38,4141 + 28,0373 + 32 ct.
        assertThat(stromkosten(demo, site, davor)).isCloseTo(0.96, EPS);
        assertThat(stromkosten(demo, site, danach)).isCloseTo(0.984514, EPS);
        // Auftrag VOE-636: die Zeile in den Erlösen; 6,4141 - 3,9627 ct sind hier Mehrkosten.
        assertThat(erloese(demo, site, davor).get("netzentgeltModul3Eur")).isNull();
        assertThat(((Number) erloese(demo, site, danach).get("netzentgeltModul3Eur")).doubleValue())
                .isCloseTo(-0.024514, EPS);

        // Ein Wechsel des Netzbetreibers rechnet die Tage davor nicht um.
        exec("UPDATE site SET netzbetreiber_id = '" + netzbetreiber("Modul3 ohne Preise") + "' WHERE id = '"
                + site + "'");
        assertThat(stromkosten(demo, site, danach)).isCloseTo(0.984514, EPS);
    }

    /** Auftrag VOE-635: die Stufe kommt auch auf einen Tarif ohne hinterlegten Preis. */
    @Test
    void ohneHinterlegtenPreisKommtDieStufeDazu() {
        String demo = token("demo", "demo");
        LocalDate heute = LocalDate.now(BERLIN);
        LocalDate tag = heute.minusDays(5);
        String site = createSite(demo, "Modul 3 ohne Preis", null);
        UUID netz = nergie("Modul3 Netz ohne Preis", tag.getYear(), heute.getYear());
        exec("UPDATE site SET netzbetreiber_id = '" + netz + "' WHERE id = '" + site + "'");
        for (int stunde : new int[] {9, 12, 17}) {
            bezug(site, tag, stunde);
        }
        assertThat(setzen(demo, site, true, null, tag.toString()).getStatusCode()).isEqualTo(HttpStatus.OK);

        // Je (10 ct Börse + 15,686 ct Standardbestandteile) x 1,19 = 30,56634 ct, dazu -3,9627 und +6,4141 ct.
        assertThat(stromkosten(demo, site, tag)).isCloseTo(0.9415042, EPS);
    }

    /** Auftrag VOE-635: die Wahl gehört zur Anlage ihres Kundenbereichs; ein anderer sieht und ändert sie nicht. */
    @Test
    void einFremderKundenbereichSiehtUndAendertDieWahlNicht() {
        String demo = token("demo", "demo");
        String fremd = token("demo2", "demo2");
        String site = createSite(demo, "Modul 3 fremd", "32");
        assertThat(setzen(demo, site, true, EIGEN, null).getStatusCode()).isEqualTo(HttpStatus.OK);

        ResponseEntity<Map<String, Object>> gelesenFremd = rest.exchange(
                url("/api/v1/sites/" + site + "/netzentgelt-modul3"), HttpMethod.GET, new HttpEntity<>(bearer(fremd)),
                new ParameterizedTypeReference<>() {});
        assertThat(gelesenFremd.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(setzen(fremd, site, false, null, "beginn").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", true);
        assertThat(setzen(demo, site, false, null, "beginn").getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", false);
    }

    @Test
    void einKuenftigerTagStelltDerLaeuferZuUndLeistungsmessungBeendetDieWahl() {
        String demo = token("demo", "demo");
        LocalDate heute = LocalDate.now(BERLIN);
        String site = createSite(demo, "Modul 3 Voraus", "32");
        UUID netz = nergie("Modul3 Netz Voraus", heute.getYear());
        exec("UPDATE site SET netzbetreiber_id = '" + netz + "' WHERE id = '" + site + "'");

        Map<String, Object> eigen = Map.of("htCt", 10, "stCt", 6, "ntCt", 2, "htFenster", "16:00-20:00",
                "ntFenster", "22:00-05:00", "quartale", List.of(1, 2, 3, 4));
        assertThat(setzen(demo, site, true, eigen, heute.plusDays(3).toString()).getBody())
                .containsEntry("gewaehlt", false);
        PreisfassungZustellungLaeufer laeufer =
                new PreisfassungZustellungLaeufer(adminJdbc, jdbc, siteRepo, supplyPriceRepo, verguetungRepo);
        laeufer.lauf();
        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", false);

        // Der Tag kommt.
        exec("UPDATE anlage_preisfassung SET gueltig_ab = '" + heute + "' WHERE site_id = '" + site
                + "' AND gueltig_ab = '" + heute.plusDays(3) + "' AND aufgehoben_am IS NULL");
        laeufer.lauf();
        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", true);

        exec("UPDATE site SET leistungspreis_eur_kw = 120 WHERE id = '" + site + "'");
        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", false).containsEntry("moeglich", false);
        assertThat(setzen(demo, site, true, null, null).getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
    }

    @Test
    @SuppressWarnings("unchecked")
    void eineKuenftigeLeistungsmessungBeendetDieWahlAbIhremTag() {
        String demo = token("demo", "demo");
        LocalDate heute = LocalDate.now(BERLIN);
        Map<String, Object> eigen = Map.of("htCt", 10, "stCt", 6, "ntCt", 2, "htFenster", "16:00-20:00",
                "ntFenster", "22:00-05:00", "quartale", List.of(1, 2, 3, 4));

        // RLM-Netzanschluss erst in fünf Tagen: heute gilt die Wahl noch, ab dann nicht mehr.
        String anschluss = createSite(demo, "Modul 3 RLM später", "32");
        // Vor dem Standort angelegt: danach verlangt das Anlegen eine Zuordnung.
        String geplant = createSite(demo, "Modul 3 geplant", "32");
        assertThat(setzen(demo, anschluss, true, eigen, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        rlmAnschlussAb(anschluss, heute.plusDays(5));
        Map<String, Object> stand = gelesen(demo, anschluss);
        assertThat(stand).containsEntry("gewaehlt", true).containsEntry("moeglich", false);
        assertThat((List<Map<String, Object>>) stand.get("geplant"))
                .containsExactly(Map.of("gueltigAb", heute.plusDays(5).toString(), "gewaehlt", false));
        assertThat(setzen(demo, anschluss, true, eigen, null).getStatusCode())
                .isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);

        // Eine erst geplante Wahl endet, sobald die Anlage einen Leistungspreis bekommt.
        assertThat(setzen(demo, geplant, true, eigen, heute.plusDays(3).toString()).getStatusCode())
                .isEqualTo(HttpStatus.OK);
        assertThat((List<Object>) gelesen(demo, geplant).get("geplant")).hasSize(1);
        exec("UPDATE site SET leistungspreis_eur_kw = 120 WHERE id = '" + geplant + "'");
        assertThat((List<Object>) gelesen(demo, geplant).get("geplant")).isEmpty();
        // Auftrag VOE-636: der am Netzanschluss eingetragene Netzbetreiber wird vorgeschlagen.
        UUID bekannt = netzbetreiber("Modul3 Netz Anschluss");
        exec("UPDATE netzanschluss SET netzbetreiber = ' modul3 netz anschluss ' WHERE kennzeichen = 'NA-M3-1'");
        exec("UPDATE anlage_netzanschluss SET gueltig_ab = current_date WHERE site_id = '" + anschluss + "'");
        assertThat(gelesen(demo, anschluss)).containsEntry("vorschlagNetzbetreiberId", bekannt.toString());
        // Die anderen Fälle legen Anlagen ohne Standort an.
        exec("DELETE FROM anlage_netzanschluss WHERE site_id = '" + anschluss + "'");
        exec("DELETE FROM netzanschluss_kennzeichen WHERE kennzeichen = 'NA-M3-1'");
        exec("DELETE FROM netzanschluss WHERE kennzeichen = 'NA-M3-1'");
        exec("DELETE FROM anlage_standort WHERE site_id = '" + anschluss + "'");
        exec("DELETE FROM standort WHERE kurzzeichen = 'ST-M3'");
        exec("DELETE FROM unternehmen WHERE name = 'Modul3 GmbH'");
    }

    /** Auftrag VOE-635: die Wahl gilt ab ihrem Tag - auch eine rückdatierte Abwahl wirkt auf alles danach. */
    @Test
    @SuppressWarnings("unchecked")
    void eineRueckdatierteAbwahlGiltAuchFuerSpaetereFassungen() {
        String demo = token("demo", "demo");
        LocalDate heute = LocalDate.now(BERLIN);
        String site = createSite(demo, "Modul 3 Abwahl", "32");
        assertThat(setzen(demo, site, true, EIGEN, heute.minusDays(4).toString()).getStatusCode())
                .isEqualTo(HttpStatus.OK);

        // Von Anfang an war die Anlage ohne Modul 3 - genau das bestätigt die Abwahl.
        assertThat(setzen(demo, site, false, null, "beginn").getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", false);
        assertThat(mitWahl(site)).isZero();
        new PreisfassungZustellungLaeufer(adminJdbc, jdbc, siteRepo, supplyPriceRepo, verguetungRepo).lauf();
        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", false);
    }

    /** Auftrag VOE-635: nicht mit Leistungsmessung - ein Wechsel des Netzbetreibers hebt das geplante Ende nicht auf. */
    @Test
    @SuppressWarnings("unchecked")
    void einWechselDesNetzbetreibersBehaeltDieGeplanteAbwahl() {
        String demo = token("demo", "demo");
        LocalDate heute = LocalDate.now(BERLIN);
        String site = createSite(demo, "Modul 3 Wechsel", "32");
        UUID alt = nergie("Modul3 Netz Alt", heute.getYear());
        UUID neu = nergie("Modul3 Netz Neu", heute.getYear());
        exec("UPDATE site SET netzbetreiber_id = '" + alt + "' WHERE id = '" + site + "'");
        assertThat(setzen(demo, site, true, null, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        // Wie das Ende zu einer künftig beginnenden Leistungsmessung.
        assertThat(setzen(demo, site, false, null, heute.plusDays(5).toString()).getStatusCode())
                .isEqualTo(HttpStatus.OK);

        exec("UPDATE site SET netzbetreiber_id = '" + neu + "' WHERE id = '" + site + "'");

        assertThat((List<Map<String, Object>>) gelesen(demo, site).get("geplant"))
                .containsExactly(Map.of("gueltigAb", heute.plusDays(5).toString(), "gewaehlt", false));
        assertThat(zahl("SELECT count(*) FROM anlage_preiszeitraum WHERE site_id = '" + site
                + "' AND modul3 AND von <= now() AND bis > now() AND modul3_netzbetreiber_id = '" + neu + "'"))
                .isEqualTo(1);
    }

    @Test
    void unstimmigeAngabenVomPreisblattWerdenAbgelehnt() {
        String demo = token("demo", "demo");
        String site = createSite(demo, "Modul 3 Handeingabe", "32");

        Map<String, Object> verkehrt = Map.of("htCt", 2, "stCt", 6, "ntCt", 10, "htFenster", "16:00-20:00",
                "ntFenster", "22:00-05:00", "quartale", List.of(1));
        assertThat(setzen(demo, site, true, verkehrt, null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        for (String leer : new String[] {"", "   "}) {
            Map<String, Object> ohneFenster = Map.of("htCt", 10, "stCt", 6, "ntCt", 2, "htFenster", leer,
                    "ntFenster", leer, "quartale", List.of(1));
            assertThat(setzen(demo, site, true, ohneFenster, null).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        }
        // Ein einzelnes Fenster aus Leerzeichen ist ein leeres: die Werte danach bleiben rechenbar.
        Map<String, Object> nurTeuer = Map.of("htCt", 10, "stCt", 6, "ntCt", 2, "htFenster", "16:00-20:00",
                "ntFenster", "   ", "quartale", List.of(1, 2, 3, 4));
        String rechenbar = createSite(demo, "Modul 3 ein Fenster", "32");
        assertThat(setzen(demo, rechenbar, true, nurTeuer, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(zahl("SELECT count(*) FROM anlage_preiszeitraum WHERE site_id = '" + rechenbar
                + "' AND modul3 AND modul3_eigen->>'ntFenster' = ''")).isPositive();
        // Ohne Netzbetreiber und ohne eigene Preise gibt es nichts zu rechnen.
        assertThat(setzen(demo, site, true, null, null).getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", false);
    }

    @Test
    void guenstigBekommtBeiFestemPreisEineGrenzeZwischenGuenstigerUndNormalerStufe() {
        String demo = token("demo", "demo");
        LocalDate heute = LocalDate.now(BERLIN);
        String site = createSite(demo, "Modul 3 Günstig", "32");
        assertThat(grenze(site)).isNull();
        // Auftrag VOE-636: das Portal nennt dann keine Preisgrenze mehr.
        assertThat(gelesen(demo, site)).containsEntry("guenstigNachNetz", false);

        UUID netz = nergie("Modul3 Netz Günstig", heute.getYear(), heute.plusDays(7).getYear());
        exec("UPDATE site SET netzbetreiber_id = '" + netz + "' WHERE id = '" + site + "'");
        assertThat(setzen(demo, site, true, null, null).getStatusCode()).isEqualTo(HttpStatus.OK);

        // 32 - 3,9627 / 2 = 30,02: darunter liegt nur die günstige Stufe (28,04 ct).
        assertThat(grenze(site)).isEqualByComparingTo("30.02");
        assertThat(gelesen(demo, site)).containsEntry("guenstigNachNetz", true);
        // Auch nach der Abwahl folgt „Günstig" den günstigen Zeiten, wie im Planer.
        assertThat(setzen(demo, site, false, null, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(gelesen(demo, site)).containsEntry("gewaehlt", false).containsEntry("guenstigNachNetz", true);

        // Ohne günstigere Stufe bleibt „Günstig" wählbar.
        Map<String, Object> ohneGuenstige = new java.util.HashMap<>(EIGEN);
        ohneGuenstige.put("ntCt", 6);
        assertThat(setzen(demo, site, true, ohneGuenstige, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(grenze(site)).isEqualByComparingTo("32.00");
    }

    // ------------------------------------------------------------------ helpers

    private static final Map<String, Object> EIGEN = Map.of("htCt", 10, "stCt", 6, "ntCt", 2, "htFenster",
            "16:00-20:00", "ntFenster", "22:00-05:00", "quartale", List.of(1, 2, 3, 4));

    private static long mitWahl(String site) {
        return zahl("SELECT count(*) FROM anlage_preiszeitraum WHERE site_id = '" + site + "' AND modul3");
    }

    private static long zahl(String sql) {
        try (Connection c = superuser(); Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
            rs.next();
            return rs.getLong(1);
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException(sql, e);
        }
    }

    private BigDecimal grenze(String site) {
        try {
            TenantContext.set(UUID.fromString(TENANT_A));
            return preisVorgabe.fuerAnlage(UUID.fromString(site), Instant.now());
        } finally {
            TenantContext.clear();
        }
    }

    private static void rlmAnschlussAb(String site, LocalDate ab) {
        UUID standort = UUID.randomUUID();
        UUID anschluss = UUID.randomUUID();
        exec("INSERT INTO unternehmen (tenant_id, name) SELECT '" + TENANT_A + "', 'Modul3 GmbH' WHERE NOT EXISTS"
                + " (SELECT 1 FROM unternehmen WHERE tenant_id = '" + TENANT_A + "')");
        exec("INSERT INTO standort (id, tenant_id, unternehmen_id, name, kurzzeichen, zeitzone, zustand) SELECT '"
                + standort + "', '" + TENANT_A + "', id, 'Werk Modul3', 'ST-M3', 'Europe/Berlin', 'aktiv'"
                + " FROM unternehmen WHERE tenant_id = '" + TENANT_A + "' LIMIT 1");
        exec("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) VALUES ('" + TENANT_A
                + "', '" + site + "', '" + standort + "', current_date)");
        exec("INSERT INTO netzanschluss (id, tenant_id, standort_id, kennzeichen, name, messung) VALUES ('"
                + anschluss + "', '" + TENANT_A + "', '" + standort + "', 'NA-M3-1', 'Modul3', 'RLM')");
        exec("INSERT INTO anlage_netzanschluss (tenant_id, site_id, netzanschluss_id, gueltig_ab) VALUES ('"
                + TENANT_A + "', '" + site + "', '" + anschluss + "', '" + ab + "')");
    }

    private static UUID netzbetreiber(String name) {
        UUID id = UUID.randomUUID();
        exec("INSERT INTO netz_betreiber (id, name, created_by) VALUES ('" + id + "', '" + name + "', 'test')");
        return id;
    }

    private static UUID nergie(String name, int... jahre) {
        UUID id = netzbetreiber(name);
        for (int jahr : java.util.Arrays.stream(jahre).distinct().toArray()) {
            for (int q = 1; q <= 4; q++) {
                quartal(id, jahr, q, true, 10.78, 5.39, 2.06, "17:00-21:00", "00:00-06:00|11:00-15:00|23:00-24:00");
            }
        }
        return id;
    }

    private static void quartal(UUID netz, int jahr, int quartal, boolean aktiv, double ht, double st, double nt,
            String htFenster, String ntFenster) {
        exec("INSERT INTO netz_modul3 (netz_betreiber_id, jahr, quartal, aktiv, ht_ct, st_ct, nt_ct, ht_fenster,"
                + " nt_fenster, status, stand) VALUES ('" + netz + "', " + jahr + ", " + quartal + ", " + aktiv
                + ", " + ht + ", " + st + ", " + nt + ", '" + htFenster + "', '" + ntFenster
                + "', 'vorlaeufig', '2026-12-29')");
    }

    private static void bezug(String site, LocalDate tag, int stunde) {
        String ts = tag.atTime(stunde, 0).atZone(BERLIN).toInstant().toString();
        exec("INSERT INTO day_ahead_prices (ts, bidding_zone, resolution, price_eur_mwh, currency, source)"
                + " VALUES ('" + ts + "', 'CH', 'PT15M', 100.0, 'EUR', 'test') ON CONFLICT DO NOTHING");
        exec("INSERT INTO telemetry_rollup_15m (bucket, tenant_id, site_id, pv_kwh, load_kwh, grid_import_kwh,"
                + " grid_export_kwh, battery_charge_kwh, battery_discharge_kwh, n_samples) VALUES ('" + ts
                + "', '" + TENANT_A + "', '" + site + "', 0.0, 1.0, 1.0, 0.0, 0.0, 0.0, 90)");
    }

    private Map<String, Object> erloese(String token, String site, LocalDate tag) {
        return rest.exchange(url("/api/v1/sites/" + site + "/earnings?range=day&at=" + tag),
                HttpMethod.GET, new HttpEntity<>(bearer(token)),
                new ParameterizedTypeReference<Map<String, Object>>() {}).getBody();
    }

    private double stromkosten(String token, String site, LocalDate tag) {
        return ((Number) erloese(token, site, tag).get("stromkostenEur")).doubleValue();
    }

    private ResponseEntity<Map<String, Object>> setzen(String token, String site, boolean gewaehlt,
            Map<String, Object> eigen, String gueltigAb) {
        Map<String, Object> body = new HashMap<>();
        body.put("gewaehlt", gewaehlt);
        body.put("eigen", eigen);
        body.put("gueltigAb", gueltigAb);
        return rest.exchange(url("/api/v1/sites/" + site + "/netzentgelt-modul3"), HttpMethod.PUT,
                new HttpEntity<>(body, bearer(token)), new ParameterizedTypeReference<>() {});
    }

    private Map<String, Object> gelesen(String token, String site) {
        return rest.exchange(url("/api/v1/sites/" + site + "/netzentgelt-modul3"), HttpMethod.GET,
                new HttpEntity<>(bearer(token)), new ParameterizedTypeReference<Map<String, Object>>() {}).getBody();
    }

    private String createSite(String token, String name, String festCt) {
        Map<String, Object> payload = new HashMap<>(Map.of("name", name, "biddingZone", "CH",
                "plantKind", "eigenverbrauch", "tarifArt", festCt == null ? "ohne" : "fest"));
        if (festCt != null) {
            payload.put("tarifParamCtKwh", new BigDecimal(festCt));
        }
        ResponseEntity<Map<String, Object>> created = rest.exchange(url("/api/v1/sites"), HttpMethod.POST,
                new HttpEntity<>(payload, bearer(token)), new ParameterizedTypeReference<>() {});
        assertThat(created.getStatusCode()).as(String.valueOf(created.getBody())).isEqualTo(HttpStatus.CREATED);
        return (String) created.getBody().get("id");
    }

    private static Connection superuser() throws java.sql.SQLException {
        return DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private static void exec(String sql) {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute(sql);
        } catch (Exception e) {
            throw new IllegalStateException("seed failed: " + sql, e);
        }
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
