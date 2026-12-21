package com.voltpilot.api.uems;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.config.KeycloakRealmRoleConverter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * UEMS AP-19 IP-21 (NW-2): die Wiedervorlage {@code GET /api/v1/energiemanagement/wiedervorlage} über die echte HTTP-,
 * Rechte- und RLS-Kette mit der App-Rolle — R12 des Konzepts: am 12.02.2029 acht fällige Zeilen (vier Bezugsbasen, der
 * Revisions-Anstoß des Leistungsvergleichs, die energetische Bewertung, Energiepolitik und Anwendungsbereich), am
 * längsten fällig zuerst, und eine Vorschau-Zeile (M-2029-0001 in 16 Tagen); Audit, Feststellung, BB-0001 („geprüft,
 * bleibt“), D-0003, D-0004 und M-2029-0002 liegen außerhalb der Vorschau. Der Tag ist gestellt (keine Uhr). Dazu der
 * Kalender-Abzug mit denselben Zeilen und dem Stand-Vermerk, auch für „Einsicht“.
 *
 * <p>Konzept Wiedervorlage w1 (Vertrag 1.1): der Jahresplan, die Zählung nach Dringlichkeit, je Zeile Herleitung,
 * Gegenstand und Zuständig (am Objekt oder laut Aufgabe), die offenen Korrekturen eines Berichts als ein Eintrag und
 * „Zuletzt erledigt“. Vertrag 1.2: die Zählerablesungen je Gebäude und Fälligkeitstag.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class EnergiemanagementWiedervorlageApiTest {
    private static final String BASIS = "/api/v1/energiemanagement";
    private static final String WIEDERVORLAGE = BASIS + "/wiedervorlage";
    private static final String ZULETZT = WIEDERVORLAGE + "/zuletzt";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Map<String, String> NAMEN = Map.of("IK", "Ines Kaltenbach", "JW", "Jonas Wendlinger",
            "PH", "Peter Hollerbach", "CB", "Claudia Berger", "RF", "Robert Falk");
    private static final String VERMERK = "Stand vom 12.02.2029 aus VoltPilot; maßgeblich ist die Wiedervorlage im Portal.";
    private static final String BEGRUENDUNG = "In der Besprechung am selben Tag entschieden.";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", () -> "voltpilot_app");
        r.add("spring.datasource.password", () -> "ip21_test_pw");
        r.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        r.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        r.add("spring.flyway.placeholders.appDbPassword", () -> "ip21_test_pw");
        r.add("voltpilot.security.oidc.enabled", () -> "true");
        r.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> "http://127.0.0.1:9/realms/voltpilot");
        r.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri", () -> "http://127.0.0.1:9/certs");
        r.add("voltpilot.uems.kennzahlen.enabled", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired EnergiemanagementWiedervorlageService wiedervorlage;
    @Autowired EnergiemanagementDokumentService dokumente;
    @Autowired InternesAuditService audits;
    @Autowired FeststellungService feststellungen;
    @Autowired KennzahlService kennzahlen;
    @Autowired AblesungService ablesungen;
    static JdbcTemplate root;
    static Map<String, JsonNode> kopien;
    UUID tenant, unternehmen, s1, s2, g2, bz1;
    Map<String, String> person = new LinkedHashMap<>();

    @BeforeAll
    static void start() throws Exception {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        kopien = new HashMap<>();
        for (JsonNode c : JSON.readTree(Path.of("../../docs/contracts/v2/energiemanagement-vectors.json").toFile())
                .path("cases")) {
            if (c.path("operation").asText().equals("pruefsumme") && c.path("name").asText().contains("Fassung 1")) {
                kopien.put(c.path("name").asText().substring(3, 9), c);
            }
        }
    }

    @BeforeEach
    void welt() {
        tenant = root.queryForObject("INSERT INTO tenant(name) VALUES ('Ahrenberg IP-21') RETURNING id", UUID.class);
        unternehmen = root.queryForObject("INSERT INTO unternehmen(tenant_id,name,zeitzone) VALUES (?,"
                + "'Kunststoffwerk Ahrenberg GmbH','Europe/Berlin') RETURNING id", UUID.class, tenant);
        s1 = standort("ST-1", "Werk Ahrenberg");
        s2 = standort("ST-2", "Werk Lindach");
        benutzer("IK", "energiemanager", null);
        benutzer("JW", "kundenadministrator", null);
        benutzer("PH", "bearbeiter", s2);
        benutzer("CB", "leser", s1);
        benutzer("RF", "einsicht", null);
        g2 = root.queryForObject("INSERT INTO ort (tenant_id, art, name, kurzzeichen, zustand) VALUES (?, 'gebaeude', "
                + "'Halle 2', 'G-2', 'aktiv') RETURNING id", UUID.class, tenant);
        root.update("INSERT INTO ort_zuordnung (tenant_id, ort_id, eltern_standort_id, gueltig_ab) VALUES (?, ?, ?, "
                + "'2020-01-01')", tenant, g2, s1);
        UUID ms = root.queryForObject("INSERT INTO messstelle (tenant_id, kennzeichen, name, art, medium, groesse, "
                + "richtung, einheit, wertart) VALUES (?, 'MS-20', 'Spritzguss', 'gemessen', 'Strom', 'Wirkenergie', "
                + "'Bezug', 'kWh', 'Zählerstand') RETURNING id", UUID.class, tenant);
        root.update("INSERT INTO messstelle_ort (tenant_id, messstelle_id, ort_id, standort_id, gueltig_ab) "
                + "VALUES (?, ?, ?, NULL, '2020-01-01')", tenant, ms, g2);
        bz1 = root.queryForObject("INSERT INTO bezugsgroesse (tenant_id, kennzeichen, name, wertart, einheit, "
                + "periode_art, geltung_art, ort_id) VALUES (?, 'BZ-1', 'Produktionsmenge', 'periodenwert', 'kg', "
                + "'monat', 'gebaeude', ?) RETURNING id", UUID.class, tenant, g2);
    }

    @AfterEach
    void uhrZurueck() {
        for (var dienst : List.<java.util.function.Consumer<Clock>>of(wiedervorlage::uhrStellen, dokumente::uhrStellen,
                audits::uhrStellen, feststellungen::uhrStellen, kennzahlen::uhrStellen, ablesungen::uhrStellen)) {
            dienst.accept(Clock.systemUTC());
        }
    }

    // ------------------------------------------------------------------ R12

    @Test
    void r12AchtFaelligEineVorschauAmLaengstenFaelligZuerstUndDerKalenderAbzugMitStandVermerk() throws Exception {
        r12Welt();
        abruf("2029-02-12T07:00:00Z");
        JsonNode w = ruf(WIEDERVORLAGE, "IK", 200);

        assertThat(w.path("stichtag").asText()).startsWith("2029-02-12T08:00");
        assertThat(w.path("vorschau_tage").asInt()).isEqualTo(30);
        assertThat(w.path("verantwortung").asText()).startsWith("Inhalte und Entscheidungen Ihres Energiemanagements");

        // WV3: am längsten fällig zuerst, bei gleichem Tag nach Kennzeichen (BB-0004 vor BR-2027-0001, beide 24.11.2028).
        assertThat(texte(w.path("faellig"), "kennzeichen")).containsExactly("BB-0002", "BB-0005", "BB-0003",
                "BR-2028-0001", "BB-0004", "BR-2027-0001", "D-0001", "D-0002");
        assertThat(texte(w.path("faellig"), "tage")).containsExactly("457", "450", "344", "315", "80", "80", "64", "64");
        assertThat(texte(w.path("faellig"), "faellig_am")).containsExactly("2027-11-13", "2027-11-20", "2028-03-05",
                "2028-04-03", "2028-11-24", "2028-11-24", "2028-12-10", "2028-12-10");
        assertThat(texte(w.path("faellig"), "art")).containsExactly("bezugsbasis_ueberpruefung",
                "bezugsbasis_ueberpruefung", "bezugsbasis_ueberpruefung", "bericht_anstoss", "bezugsbasis_ueberpruefung",
                "bewertung_ueberpruefung", "dokument_ueberpruefung", "dokument_ueberpruefung");
        assertThat(w.at("/faellig/0/satz").asText()).isEqualTo("seit 457 Tagen fällig");
        assertThat(w.at("/faellig/0/titel").asText())
                .isEqualTo("Bezugsbasis BB-0002, Fassung 2 — Überprüfung (Freigabe 13.11.2026 + 12 Monate)");
        assertThat(w.at("/faellig/3/titel").asText())
                .isEqualTo("Leistungsvergleich Kunststoffwerk Ahrenberg GmbH Dezember 2027 — Revision angestoßen (K-2028-0001)");
        assertThat(w.at("/faellig/6/titel").asText()).isEqualTo("Energiepolitik — Überprüfung");
        // Der Sprung: die Bezugsbasis mit ihrer Kennzahl, das Dokument mit seiner ID; Berichte haben ihr Kennzeichen.
        assertThat(w.at("/faellig/0/id").isNull()).isFalse();
        assertThat(w.at("/faellig/0/kennzahl_id").isNull()).isFalse();
        assertThat(w.at("/faellig/6/id").isNull()).isFalse();
        assertThat(w.at("/faellig/5/id").isNull()).isTrue();

        // Vorschau (30 Tage): M-2029-0001 aus ihrem Register — der Übersichts-Leser nennt sie (noch) nicht.
        assertThat(texte(w.path("vorschau"), "kennzeichen")).containsExactly("M-2029-0001");
        assertThat(w.at("/vorschau/0/satz").asText()).isEqualTo("fällig in 16 Tagen");
        assertThat(w.at("/vorschau/0/faellig_am").asText()).isEqualTo("2029-02-28");
        assertThat(w.at("/vorschau/0/verantwortlich").asText()).isEqualTo("Jonas Wendlinger");
        assertThat(w.path("anzahl_faellig").asInt()).isEqualTo(8);
        assertThat(w.path("anzahl_vorschau").asInt()).isEqualTo(1);
        // Außerhalb: das nächste Audit (22.01.2030), BB-0001 („geprüft, bleibt“ 25.11.2028), D-0003, D-0004, die
        // Frist der Feststellung (22.04.2029), M-2029-0002 (30.06.2029).
        assertThat(texte(w.path("nicht_in_liste"), null)).containsExactly("AU-2029-0001", "BB-0001", "D-0003",
                "D-0004", "F-2029-0001", "M-2029-0002");
        // R12 hat noch keine freigegebene Managementbewertung — kein Tag für die nächste (Folge IP-24).
        assertThat(w.path("naechste_managementbewertung").isNull()).isTrue();

        // Vertrag 1.1: der Jahresplan bis 12.02.2030 trägt die sechs Fristen nach dem Fenster; gezählt nach Dringlichkeit.
        assertThat(texte(w.path("spaeter"), "kennzeichen")).containsExactly("F-2029-0001", "D-0003", "M-2029-0002",
                "D-0004", "BB-0001", "AU-2029-0001");
        assertThat(w.path("anzahl_ueberfaellig").asInt()).isEqualTo(8);
        assertThat(w.path("anzahl_naechste").asInt()).isEqualTo(1);
        assertThat(w.path("anzahl_spaeter").asInt()).isEqualTo(6);

        // WV4, E10: der Kalender-Abzug: dieselben Zeilen (fällig, Vorschau, Jahresplan) als ganztägige Termine, jeder
        // mit dem Stand-Vermerk.
        MockHttpServletResponse ics = roh(WIEDERVORLAGE + "?format=ics", "IK");
        assertThat(ics.getStatus()).isEqualTo(200);
        assertThat(ics.getContentType()).startsWith("text/calendar");
        assertThat(ics.getHeader("Content-Disposition")).contains("wiedervorlage-2029-02-12.ics");
        String text = ics.getContentAsString(StandardCharsets.UTF_8);
        String entfaltet = text.replace("\r\n ", "");
        assertThat(text).startsWith("BEGIN:VCALENDAR\r\n").endsWith("END:VCALENDAR\r\n");
        assertThat(entfaltet.split("BEGIN:VEVENT", -1)).hasSize(16);
        assertThat(entfaltet).contains("X-WR-CALDESC:" + VERMERK.replace(";", "\\;"));
        assertThat(entfaltet.split(java.util.regex.Pattern.quote("DESCRIPTION:" + VERMERK.replace(";", "\\;")), -1))
                .hasSize(16);
        assertThat(entfaltet).contains("DTSTART;VALUE=DATE:20271113\r\n", "DTSTART;VALUE=DATE:20290228\r\n",
                "DTSTART;VALUE=DATE:20300122\r\n",
                "SUMMARY:BB-0002: Bezugsbasis BB-0002\\, Fassung 2 — Überprüfung (Freigabe 13.11.2026 + 12 Monate)",
                "SUMMARY:M-2029-0001: Aufgabe „Bezugsbasen pflegen und freigeben“ festlegen");
        for (String zeile : text.split("\r\n")) {
            assertThat(zeile.getBytes(StandardCharsets.UTF_8).length).as(zeile).isLessThanOrEqualTo(75);
        }

        // R6, Z4: „Einsicht“ sieht dieselbe Liste und lädt den Kalender-Abzug — nichts wird verschickt.
        JsonNode einsicht = ruf(WIEDERVORLAGE, "RF", 200);
        assertThat(texte(einsicht.path("faellig"), "kennzeichen")).isEqualTo(texte(w.path("faellig"), "kennzeichen"));
        assertThat(roh(WIEDERVORLAGE + "?format=ics", "RF").getStatus()).isEqualTo(200);
        assertThat(ruf(WIEDERVORLAGE + "?format=pdf", "IK", 400).path("code").asText()).isNotBlank();
    }

    /** Ohne Frist keine Zeile: ein Unternehmen ohne Energiemanagement bekommt eine leere Wiedervorlage (R15). */
    @Test
    void ohneFristLeerUndOhneZahlenDieNichtDaSind() throws Exception {
        abruf("2029-02-12T07:00:00Z");
        JsonNode w = ruf(WIEDERVORLAGE, "IK", 200);
        assertThat(w.path("faellig").size()).isZero();
        assertThat(w.path("vorschau").size()).isZero();
        assertThat(w.path("anzahl_faellig").asInt()).isZero();
        assertThat(w.path("nicht_in_liste").size()).isZero();
        assertThat(w.path("naechste_managementbewertung").isNull()).isTrue();
        String ics = roh(WIEDERVORLAGE + "?format=ics", "IK").getContentAsString(StandardCharsets.UTF_8);
        assertThat(ics).doesNotContain("BEGIN:VEVENT").contains("X-WR-CALDESC:Stand vom 12.02.2029");
    }

    // ------------------------------------------------------------------ Konzept Wiedervorlage w1

    /**
     * Herleitung und Gegenstand je Zeile, Zuständig am Objekt oder laut Aufgabe (mit „ich“ je Aufrufer), die offenen
     * Korrekturen eines Berichts als EIN Eintrag ab der ersten, und „Zuletzt erledigt“ mit „geprüft, bleibt“.
     */
    @Test
    void w1HerleitungZustaendigEinEintragJeBerichtUndZuletztErledigt() throws Exception {
        r12Welt();
        // Aufgaben im Energiemanagement: Dokumente pflegt Ines Kaltenbach, Bezugsbasen Jonas Wendlinger.
        heute("2029-01-05T10:00:00Z");
        aufgabe("dokumente", "IK");
        aufgabe("bezugsbasen", "JW");
        // Eine zweite Korrektur am Leistungsvergleich: der Bericht bleibt EIN Eintrag, ab der ersten.
        UUID stand = root.queryForObject("SELECT s.id FROM bericht_stand s JOIN bericht b ON b.id = s.bericht_id "
                + "WHERE b.kennung = 'BR-2028-0001' AND b.tenant_id = ?", UUID.class, tenant);
        root.update("INSERT INTO bericht_revision_anstoss (tenant_id, stand_id, art, anlass_kennung, anlass_fassung, "
                + "anlass_status, erkannt_am) VALUES (?, ?, 'korrektur_freigegeben', 'K-2028-0002', 1, 'freigegeben', ?)",
                tenant, stand, Timestamp.from(Instant.parse("2028-05-10T08:00:00Z")));
        // D-0003 am 15.01.2029 „geprüft, bleibt“: die Frist beginnt neu (15.01.2030), der Eintrag ist erledigt.
        heute("2029-01-15T10:00:00Z");
        String d3 = root.queryForObject("SELECT id::text FROM energiemanagement_dokument WHERE kennzeichen = 'D-0003' "
                + "AND tenant_id = ?", String.class, tenant);
        ruf("POST", BASIS + "/dokumente/" + d3 + "/geprueft", "IK", Map.of("entschieden_von", person.get("RF"), "am",
                "2029-01-15", "begruendung", "Rechtskataster durchgesehen; keine neue Pflicht für das Werk."), 200);

        abruf("2029-02-12T07:00:00Z");
        JsonNode w = ruf(WIEDERVORLAGE, "IK", 200);
        assertThat(texte(w.path("faellig"), "kennzeichen")).containsExactly("BB-0002", "BB-0005", "BB-0003",
                "BR-2028-0001", "BB-0004", "BR-2027-0001", "D-0001", "D-0002");
        assertThat(w.path("anzahl_ueberfaellig").asInt()).isEqualTo(8);

        // Ein Gegenstand, ein Eintrag: zwei offene Korrekturen, die Frist ab der ersten (03.04.2028).
        JsonNode bericht = zeile(w.path("faellig"), "BR-2028-0001");
        assertThat(bericht.path("titel").asText()).isEqualTo("Leistungsvergleich Kunststoffwerk Ahrenberg GmbH "
                + "Dezember 2027 — Revision angestoßen (2 Korrekturen, zuerst K-2028-0001)");
        assertThat(bericht.path("faellig_am").asText()).isEqualTo("2028-04-03");
        assertThat(bericht.path("herleitung").path("basis").asText()).isEqualTo("erkannt");
        assertThat(bericht.path("herleitung").path("anzahl").asInt()).isEqualTo(2);
        assertThat(bericht.path("herleitung").path("kennung").asText()).isEqualTo("K-2028-0001");
        assertThat(bericht.path("bezug").asText()).isEqualTo("Leistungsvergleich Kunststoffwerk Ahrenberg GmbH Dezember 2027");
        assertThat(bericht.path("aufgabe").asText()).isEqualTo("energiemanagement_leiten");
        assertThat(bericht.path("zustaendig").isNull()).as("niemand leitet das Energiemanagement").isTrue();

        // Dokument: „geprüft, bleibt“ der Fassung 1 am 10.12.2027 + 12 Monate; zuständig laut Aufgabe.
        JsonNode d1 = zeile(w.path("faellig"), "D-0001");
        assertThat(d1.path("herleitung").path("basis").asText()).isEqualTo("geprueft_bleibt");
        assertThat(d1.path("herleitung").path("am").asText()).isEqualTo("2027-12-10");
        assertThat(d1.path("herleitung").path("fassung").asInt()).isEqualTo(1);
        assertThat(d1.path("herleitung").path("monate").asInt()).isEqualTo(12);
        assertThat(d1.path("zustaendig").path("name").asText()).isEqualTo("Ines Kaltenbach");
        assertThat(d1.path("zustaendig").path("herkunft").asText()).isEqualTo("aufgabe");
        assertThat(d1.path("aufgabe").asText()).isEqualTo("dokumente");
        assertThat(d1.path("zustaendig").path("ich").asBoolean()).isTrue();

        // Bezugsbasis: Freigabe der Fassung 2 am 13.11.2026; der Gegenstand ist die Kennzahl.
        JsonNode bb2 = zeile(w.path("faellig"), "BB-0002");
        assertThat(bb2.path("herleitung").path("basis").asText()).isEqualTo("freigabe");
        assertThat(bb2.path("herleitung").path("am").asText()).isEqualTo("2026-11-13");
        assertThat(bb2.path("herleitung").path("fassung").asInt()).isEqualTo(2);
        assertThat(bb2.path("bezug").asText()).isEqualTo("Stromeinsatz Montage je Stück");

        // Energetische Bewertung: Stand Nr. 1 vom 24.11.2027; die Aufgabe hat niemand, also ist niemand zuständig.
        JsonNode bw = zeile(w.path("faellig"), "BR-2027-0001");
        assertThat(bw.path("herleitung").path("basis").asText()).isEqualTo("freigabe");
        assertThat(bw.path("herleitung").path("am").asText()).isEqualTo("2027-11-24");
        assertThat(bw.path("zustaendig").isNull()).isTrue();

        // Im Jahresplan: die Feststellung (Person am Objekt, mit Konto) und das nächste Audit; D-0003 neu ab 15.01.2029.
        JsonNode fs = zeile(w.path("spaeter"), "F-2029-0001");
        assertThat(fs.path("herleitung").path("basis").asText()).isEqualTo("festgestellt");
        assertThat(fs.path("herleitung").path("am").asText()).isEqualTo("2029-01-22");
        assertThat(fs.path("herleitung").path("quelle_art").asText()).isEqualTo("internes_audit");
        assertThat(fs.path("bezug").asText()).startsWith("Wer die Bezugsbasen pflegt");
        assertThat(fs.path("zustaendig").path("name").asText()).isEqualTo("Jonas Wendlinger");
        assertThat(fs.path("zustaendig").path("herkunft").asText()).isEqualTo("objekt");
        assertThat(fs.path("zustaendig").path("ich").asBoolean()).isFalse();
        JsonNode au = zeile(w.path("spaeter"), "AU-2029-0001");
        assertThat(au.path("herleitung").path("basis").asText()).isEqualTo("durchgefuehrt");
        assertThat(au.path("herleitung").path("am").asText()).isEqualTo("2029-01-22");
        assertThat(au.path("herleitung").path("monate").asInt()).isEqualTo(12);
        JsonNode d3zeile = zeile(w.path("spaeter"), "D-0003");
        assertThat(d3zeile.path("faellig_am").asText()).isEqualTo("2030-01-15");
        assertThat(d3zeile.path("herleitung").path("basis").asText()).isEqualTo("geprueft_bleibt");

        // „ich“ hängt am Aufrufer: für Jonas Wendlinger ist die Feststellung seine, das Dokument nicht.
        JsonNode jw = ruf(WIEDERVORLAGE, "JW", 200);
        assertThat(zeile(jw.path("spaeter"), "F-2029-0001").path("zustaendig").path("ich").asBoolean()).isTrue();
        assertThat(zeile(jw.path("faellig"), "D-0001").path("zustaendig").path("ich").asBoolean()).isFalse();
        assertThat(w.path("aufgaben_lesbar").asBoolean()).isTrue();

        // Wer die Aufgaben nicht unternehmensweit liest, erfährt keine Person laut Aufgabe; der Leser sagt das, statt
        // „niemand zuständig“ zu behaupten. Die Person am Objekt bleibt.
        JsonNode cb = ruf(WIEDERVORLAGE, "CB", 200);
        assertThat(cb.path("aufgaben_lesbar").asBoolean()).isFalse();
        assertThat(texte(cb.path("faellig"), "kennzeichen")).as(cb.toString()).contains("BB-0002");
        for (JsonNode z : cb.path("faellig")) {
            assertThat(z.path("zustaendig").path("herkunft").asText()).as(z.path("kennzeichen").asText())
                    .isNotEqualTo("aufgabe");
        }
        assertThat(zeile(cb.path("faellig"), "BB-0002").path("zustaendig").path("herkunft").asText()).isEqualTo("objekt");

        // Zuletzt erledigt: die letzten 90 Tage bis zum Abruf, die jüngste zuerst; „geprüft, bleibt“ steht dabei.
        JsonNode z = ruf(ZULETZT, "IK", 200);
        assertThat(z.path("tage").asInt()).isEqualTo(90);
        assertThat(z.path("stichtag").asText()).startsWith("2029-02-12T08:00");
        List<String> arten = texte(z.path("eintraege"), "art");
        assertThat(arten).contains("dokument_geprueft_bleibt", "bezugsbasis_geprueft_bleibt");
        assertThat(z.path("eintraege").size()).isLessThanOrEqualTo(5);
        List<String> tage = texte(z.path("eintraege"), "am");
        assertThat(tage).isSortedAccordingTo(java.util.Comparator.reverseOrder());
        assertThat(tage).allSatisfy(t -> assertThat(t).isBetween("2028-11-14", "2029-02-12"));
        JsonNode dok = zeile(z.path("eintraege"), "D-0003");
        assertThat(dok.path("art").asText()).isEqualTo("dokument_geprueft_bleibt");
        assertThat(dok.path("am").asText()).isEqualTo("2029-01-15");
        assertThat(dok.path("nr").asInt()).isEqualTo(1);
        assertThat(dok.path("entschieden_von").asText()).isEqualTo("Robert Falk");
        assertThat(dok.path("eingetragen_von").asText()).isEqualTo("Ines Kaltenbach");
        JsonNode bb1 = zeile(z.path("eintraege"), "BB-0001");
        assertThat(bb1.path("art").asText()).isEqualTo("bezugsbasis_geprueft_bleibt");
        assertThat(bb1.path("am").asText()).isEqualTo("2028-11-25");
        assertThat(bb1.path("titel").asText()).isEqualTo("Bezugsbasis BB-0001 (KZ-0004 Stromeinsatz Spritzguss je kg)");
        assertThat(bb1.path("eingetragen_von").asText()).isEqualTo("Ines Kaltenbach");
        // Dasselbe Recht wie die Wiedervorlage: auch „Einsicht“ liest es.
        assertThat(ruf(ZULETZT, "RF", 200).path("eintraege").size()).isEqualTo(z.path("eintraege").size());
    }

    /**
     * Konzept Wiedervorlage w1, Entscheid 7 (Vertrag 1.2): Zählerablesungen. Die Frist ist die des Registers (letzte
     * Ablesung + zwei Kalendermonate, ohne Ablesung der Beginn der Quelle); eine Zeile je Gebäude (ohne Gebäude der
     * Standort) und Fälligkeitstag; nur aktive Messstellen; Ablesungen nach dem Abruf-Tag zählen nicht; jeder liest nur
     * die Messstellen, die er sehen darf.
     */
    @Test
    void zaehlerablesungJeGebaeudeUndTagMitDerFristDesRegisters() throws Exception {
        // Halle 2 (ST-1): MS-20 und MS-24 am 01.10.2026 abgelesen, MS-25 am 20.10.2026 (und am 15.12.2026, nach dem
        // Abruf); MS-26 wird archiviert, MS-27 angehalten. Werk Lindach (ST-2): MS-30 hängt am Standort selbst und
        // wird seit dem 15.11.2026 abgelesen, aber noch nie.
        Map<String, UUID> ms = new LinkedHashMap<>();
        ms.put("MS-20", root.queryForObject("SELECT id FROM messstelle WHERE kennzeichen = 'MS-20' AND tenant_id = ?",
                UUID.class, tenant));
        ms.put("MS-24", messstelle("MS-24", "Druckluft", g2, null));
        ms.put("MS-25", messstelle("MS-25", "Kühlung", g2, null));
        ms.put("MS-26", messstelle("MS-26", "Altbau", g2, null));
        ms.put("MS-27", messstelle("MS-27", "Lüftung", g2, null));
        ms.put("MS-30", messstelle("MS-30", "Lager", null, s2));
        ablesungen.uhrStellen(Clock.fixed(Instant.parse("2027-01-10T09:00:00Z"), ZoneOffset.UTC));
        ablesen("MS-20", "2026-09-01T00:00:00+02:00", "1.000");
        ablesen("MS-20", "2026-10-01T00:00:00+02:00", "1.120,5");
        ablesen("MS-24", "2026-10-01T09:30:00+02:00", "88");
        ablesen("MS-25", "2026-10-20T08:00:00+02:00", "4.711");
        ablesen("MS-25", "2026-12-15T08:00:00+01:00", "4.800");
        ablesen("MS-26", "2026-10-01T10:00:00+02:00", "17");
        ablesen("MS-27", "2026-10-01T10:00:00+02:00", "23");
        root.update("UPDATE messstelle SET archiviert_am = '2026-11-01T10:00:00Z' WHERE id = ?", ms.get("MS-26"));
        root.update("UPDATE messstelle SET angehalten_ab = '2026-11-01T10:00:00Z' WHERE id = ?", ms.get("MS-27"));
        root.update("INSERT INTO messstelle_quelle (tenant_id, messstelle_id, groesse, richtung, kanal, kanal_wertart, "
                + "herleitung, rolle, gueltig_ab, rueckwirkend, eingetragen_am, actor_sub, actor_name, actor_rolle, "
                + "actor_art, art) VALUES (?, ?, 'Wirkenergie', 'Bezug', 'ablesung:Wirkenergie', 'counter', 'differenzen', "
                + "'fuehrend', '2026-11-15T00:00:00+01:00', false, '2026-11-15T09:00:00Z', 'IK', 'Ines Kaltenbach', "
                + "'energiemanager', 'kunde', 'ablesung')", tenant, ms.get("MS-30"));

        abruf("2026-12-10T08:00:00Z");
        JsonNode w = ruf(WIEDERVORLAGE, "IK", 200);
        // Am längsten fällig zuerst: MS-30 seit dem Beginn der Quelle, dann die Runde in Halle 2 (01.12.2026 00:00 und
        // 09:30 sind derselbe Tag); MS-25 ist am 20.12.2026 fällig, die Ablesung vom 15.12.2026 kommt nach dem Abruf.
        assertThat(texte(w.path("faellig"), "kennzeichen")).containsExactly("ST-2", "G-2");
        assertThat(texte(w.path("faellig"), "faellig_am")).containsExactly("2026-11-15", "2026-12-01");
        assertThat(texte(w.path("faellig"), "art")).containsOnly("zaehlerablesung");
        assertThat(texte(w.path("vorschau"), "titel")).containsExactly("Zählerablesung Halle 2 (MS-25 Kühlung)");
        assertThat(w.at("/vorschau/0/faellig_am").asText()).isEqualTo("2026-12-20");
        assertThat(w.path("anzahl_ueberfaellig").asInt()).isEqualTo(2);
        assertThat(w.path("anzahl_naechste").asInt()).isEqualTo(1);
        assertThat(w.path("spaeter").size()).isZero();

        JsonNode runde = w.at("/faellig/1");
        assertThat(runde.path("titel").asText()).isEqualTo("Zählerablesung Halle 2 (2 Zähler)");
        assertThat(runde.path("satz").asText()).isEqualTo("seit 9 Tagen fällig");
        assertThat(runde.path("bezug").asText()).isEqualTo("Halle 2");
        assertThat(runde.path("id").asText()).as("mehrere Zähler: der Ort").isEqualTo(g2.toString());
        assertThat(runde.path("herleitung").path("basis").asText()).isEqualTo("abgelesen");
        assertThat(runde.path("herleitung").path("am").asText()).isEqualTo("2026-10-01");
        assertThat(runde.path("herleitung").path("monate").asInt()).isEqualTo(2);
        assertThat(runde.path("herleitung").path("anzahl").asInt()).isEqualTo(2);
        assertThat(runde.path("herleitung").path("kennung").isNull()).isTrue();
        assertThat(runde.path("aufgabe").asText()).isEqualTo("bewertung_messplanung");
        assertThat(runde.path("verantwortlich").isNull()).isTrue();
        assertThat(runde.path("zustaendig").isNull()).as("niemand hat die Messplanung").isTrue();

        JsonNode lager = w.at("/faellig/0");
        assertThat(lager.path("titel").asText()).isEqualTo("Zählerablesung Werk Lindach (MS-30 Lager)");
        assertThat(lager.path("id").asText()).as("ein Zähler: die Messstelle").isEqualTo(ms.get("MS-30").toString());
        assertThat(lager.path("bezug").asText()).isEqualTo("Werk Lindach");
        assertThat(lager.path("herleitung").path("basis").asText()).isEqualTo("ablesebeginn");
        assertThat(lager.path("herleitung").path("am").asText()).isEqualTo("2026-11-15");
        assertThat(lager.path("herleitung").path("monate").isNull()).isTrue();
        assertThat(lager.path("herleitung").path("kennung").asText()).isEqualTo("MS-30");
        assertThat(lager.path("herleitung").path("anzahl").asInt()).isEqualTo(1);
        JsonNode kuehlung = w.at("/vorschau/0");
        assertThat(kuehlung.path("kennzeichen").asText()).isEqualTo("G-2");
        assertThat(kuehlung.path("id").asText()).isEqualTo(ms.get("MS-25").toString());
        assertThat(kuehlung.path("herleitung").path("am").asText()).isEqualTo("2026-10-20");
        assertThat(kuehlung.path("herleitung").path("kennung").asText()).isEqualTo("MS-25");

        // Der Kalender-Abzug trägt die Runde wie jede andere Zeile.
        String ics = roh(WIEDERVORLAGE + "?format=ics", "IK").getContentAsString(StandardCharsets.UTF_8)
                .replace("\r\n ", "");
        assertThat(ics).contains("UID:zaehlerablesung-G-2-20261201@wiedervorlage.voltpilot",
                "SUMMARY:G-2: Zählerablesung Halle 2 (2 Zähler)");

        // Leserecht je Messstelle wie im Register: Claudia Berger liest Werk Ahrenberg, Peter Hollerbach Werk Lindach;
        // „Einsicht“ liest alles.
        JsonNode cb = ruf(WIEDERVORLAGE, "CB", 200);
        assertThat(texte(cb.path("faellig"), "kennzeichen")).containsExactly("G-2");
        assertThat(texte(cb.path("vorschau"), "kennzeichen")).containsExactly("G-2");
        JsonNode ph = ruf(WIEDERVORLAGE, "PH", 200);
        assertThat(texte(ph.path("faellig"), "kennzeichen")).containsExactly("ST-2");
        assertThat(ph.path("vorschau").size()).isZero();
        JsonNode rf = ruf(WIEDERVORLAGE, "RF", 200);
        assertThat(texte(rf.path("faellig"), "titel")).isEqualTo(texte(w.path("faellig"), "titel"));

        // Ist die Aufgabe vergeben, ist ihre Person zuständig; eine Ablesung beendet die Frist der Runde nicht für
        // den Zähler, der noch fehlt.
        person.put("RF", personAnlegen("Robert Falk", "Geschäftsführer", "RF", "RF"));
        person.put("IK", personAnlegen("Ines Kaltenbach", "Energiemanagement", "IK", "IK"));
        ruf("POST", BASIS + "/aufgaben", "IK", Map.of("aufgabe", "unternehmensleitung", "person_id", person.get("RF"),
                "gilt_ab", "2026-10-01", "begruendung", "Geschäftsführer laut Handelsregister"), 201);
        ruf("POST", BASIS + "/aufgaben", "IK", Map.of("aufgabe", "bewertung_messplanung", "person_id", person.get("IK"),
                "gilt_ab", "2026-12-01", "entschieden_von", person.get("RF"), "begruendung",
                "Festgelegt in der Leitungsrunde."), 201);
        ablesen("MS-24", "2026-12-08T07:00:00+01:00", "95");
        JsonNode danach = ruf(WIEDERVORLAGE, "IK", 200);
        JsonNode rest = zeile(danach.path("faellig"), "G-2");
        assertThat(rest.path("titel").asText()).isEqualTo("Zählerablesung Halle 2 (MS-20 Spritzguss)");
        assertThat(rest.path("id").asText()).isEqualTo(ms.get("MS-20").toString());
        assertThat(rest.path("zustaendig").path("name").asText()).isEqualTo("Ines Kaltenbach");
        assertThat(rest.path("zustaendig").path("herkunft").asText()).isEqualTo("aufgabe");
        assertThat(texte(danach.path("spaeter"), "faellig_am")).containsExactly("2027-02-08");
    }

    private UUID messstelle(String kennzeichen, String name, UUID ort, UUID standort) {
        UUID id = root.queryForObject("INSERT INTO messstelle (tenant_id, kennzeichen, name, art, medium, groesse, "
                + "richtung, einheit, wertart) VALUES (?, ?, ?, 'gemessen', 'Strom', 'Wirkenergie', 'Bezug', 'kWh', "
                + "'Zählerstand') RETURNING id", UUID.class, tenant, kennzeichen, name);
        root.update("INSERT INTO messstelle_ort (tenant_id, messstelle_id, ort_id, standort_id, gueltig_ab) "
                + "VALUES (?, ?, ?, ?, '2020-01-01')", tenant, id, ort, standort);
        return id;
    }

    private void ablesen(String kennzeichen, String zeitpunkt, String stand) throws Exception {
        ruf("POST", "/api/v1/messstellen/" + kennzeichen + "/ablesungen", "IK",
                Map.of("zeitpunkt", zeitpunkt, "stand", stand), 200);
    }

    private void aufgabe(String aufgabe, String wer) throws Exception {
        ruf("POST", BASIS + "/aufgaben", "IK", Map.of("aufgabe", aufgabe, "person_id", person.get(wer), "gilt_ab",
                "2029-01-05", "entschieden_von", person.get("RF"), "begruendung", "Festgelegt in der Leitungsrunde."), 201);
    }

    private static JsonNode zeile(JsonNode liste, String kennzeichen) {
        for (JsonNode z : liste) {
            if (kennzeichen.equals(z.path("kennzeichen").asText())) return z;
        }
        throw new AssertionError("keine Zeile " + kennzeichen + " in " + liste);
    }

    // ------------------------------------------------------------------ Welt R12

    private void r12Welt() throws Exception {
        heute("2026-10-01T10:00:00Z");
        person.put("RF", personAnlegen("Robert Falk", "Geschäftsführer", "RF", "RF"));
        person.put("IK", personAnlegen("Ines Kaltenbach", "Energiemanagement", "IK", "IK"));
        person.put("JW", personAnlegen("Jonas Wendlinger", "IT-Leitung", "JW", "JW"));
        person.put("CB", personAnlegen("Claudia Berger", "Controlling", "CB", "CB"));
        ruf("POST", BASIS + "/aufgaben", "IK", Map.of("aufgabe", "unternehmensleitung", "person_id", person.get("RF"),
                "gilt_ab", "2026-10-01", "begruendung", "Geschäftsführer laut Handelsregister"), 201);

        // DK5: D-0001/D-0002 freigegeben am 15.12.2026, „geprüft, bleibt“ am 10.12.2027 → fällig am 10.12.2028.
        heute("2026-12-15T10:00:00Z");
        String d1 = dokument("energiepolitik", "Energiepolitik");
        fassung(d1, Map.of("form", "wortlaut", "wortlaut", kopien.get("D-0001").at("/eingang/kopie/wortlaut").asText()));
        freigeben(d1, "RF");
        String d2 = dokument("anwendungsbereich", "Anwendungsbereich");
        fassung(d2, Map.of("form", "wortlaut", "wortlaut", kopien.get("D-0002").at("/eingang/kopie/wortlaut").asText(),
                "anwendungsbereich", Map.of("standort_ids", List.of(s1.toString(), s2.toString()),
                        "traeger", List.of("Strom", "Gas"), "ausschluesse", List.of())));
        freigeben(d2, "RF");
        heute("2027-12-10T10:00:00Z");
        for (String d : List.of(d1, d2)) {
            ruf("POST", BASIS + "/dokumente/" + d + "/geprueft", "IK", Map.of("entschieden_von", person.get("RF"), "am",
                    "2027-12-10", "begruendung", "Mit der Jahresplanung 2028 durchgesehen; gilt unverändert."), 200);
        }
        // D-0003 (fällig 01.06.2029) und D-0004 (fällig 10.11.2029) liegen nach der Vorschau.
        heute("2028-06-01T10:00:00Z");
        String d3 = dokument("rechtliche_anforderungen", "Rechtliche Anforderungen");
        fassung(d3, Map.of("form", "wortlaut", "wortlaut", "Rechtskataster: Stand 01.06.2028, geprüft im Rechtsdienst."));
        freigeben(d3, "IK");
        heute("2028-11-10T10:00:00Z");
        String d4 = dokument("betrieb", "Betrieb und Instandhaltung Spritzguss");
        fassung(d4, Map.of("form", "wortlaut", "wortlaut", "Kriterien für Betrieb und Instandhaltung der Spritzgussanlagen."));
        freigeben(d4, "IK");

        // AP-17 F5: fünf Bezugsbasen — Freigabe + 12 Monate, BB-0001 nach „geprüft, bleibt“ am 25.11.2028.
        String[][] kz = {{"KZ-0004", "Stromeinsatz Spritzguss je kg"}, {"KZ-0001", "Stromeinsatz Montage je Stück"},
            {"KZ-0005", "Netzbezug je m²"}, {"KZ-0006", "Gasbezug Verwaltung je Gradtag"},
            {"KZ-0002", "Stromeinsatz Montage Lindach"}};
        Map<String, UUID> basis = new LinkedHashMap<>();
        Map<String, UUID> kennzahl = new LinkedHashMap<>();
        for (String[] k : kz) {
            UUID id = kennzahlAnlegen(k[0], k[1]);
            JsonNode b = ruf("POST", "/api/v1/kennzahlen/" + id + "/bezugsbasen", "IK", null, 201);
            basis.put(b.path("kennzeichen").asText(), UUID.fromString(b.path("id").asText()));
            kennzahl.put(b.path("kennzeichen").asText(), id);
        }
        bezugsbasisFassung(basis.get("BB-0001"), 1, "2026-11-01", null, "2027-11-25T10:00:00Z");
        bezugsbasisFassung(basis.get("BB-0002"), 1, "2026-11-01", "2026-11-30", "2026-11-02T10:00:00Z");
        bezugsbasisFassung(basis.get("BB-0002"), 2, "2026-12-01", null, "2026-11-13T10:00:00Z");
        bezugsbasisFassung(basis.get("BB-0003"), 1, "2026-11-01", "2027-02-28", "2026-11-02T10:00:00Z");
        bezugsbasisFassung(basis.get("BB-0003"), 2, "2027-03-01", null, "2027-03-05T10:00:00Z");
        bezugsbasisFassung(basis.get("BB-0004"), 1, "2027-11-01", null, "2027-11-24T10:00:00Z");
        bezugsbasisFassung(basis.get("BB-0005"), 1, "2026-11-01", null, "2026-11-20T10:00:00Z");
        kennzahlen.uhrStellen(Clock.fixed(Instant.parse("2028-11-25T10:00:00Z"), ZoneOffset.UTC));
        ruf("POST", "/api/v1/kennzahlen/" + kennzahl.get("BB-0001") + "/bezugsbasen/" + basis.get("BB-0001") + "/bleibt",
                "IK", Map.of("begruendung", "Jahresdurchsicht: Produktmix unverändert, die Basis gilt weiter."), 200);

        // AP-16 S5: die energetische Bewertung, Stand Nr. 1 freigegeben am 24.11.2027 → fällig am 24.11.2028.
        UUID bw = bericht("BR-2027-0001", "energetische_bewertung", "datengrundlage", "2027-10", null);
        stand(bw, "2027-11-24T10:00:00Z");
        // AP-12 E7: ein Leistungsvergleich mit offenem Revisions-Anstoß seit 03.04.2028 (Kaskade nach K-2028-0001).
        UUID vb = bericht("BR-2028-0001", "leistungsvergleich", "monat", "2027-12", kennzahl.get("BB-0001"));
        UUID vbStand = stand(vb, "2028-01-20T10:00:00Z");
        root.update("INSERT INTO bericht_revision_anstoss (tenant_id, stand_id, art, anlass_kennung, anlass_fassung, "
                + "anlass_status, erkannt_am) VALUES (?, ?, 'korrektur_freigegeben', 'K-2028-0001', 1, 'freigegeben', ?)",
                tenant, vbStand, Timestamp.from(Instant.parse("2028-04-03T08:00:00Z")));

        // IA4: AU-2029-0001 durchgeführt am 22.01.2029 → nächstes am 22.01.2030; FS1: F-2029-0001 bis 22.04.2029.
        audits.uhrStellen(Clock.fixed(Instant.parse("2029-01-10T09:00:00Z"), ZoneOffset.UTC));
        Map<String, Object> a = new LinkedHashMap<>();
        a.put("titel", "Internes Audit 2029: Bezugsbasen, Energieziele, Maßnahmen und Grundlagen");
        a.put("termin", "2029-01-22");
        a.put("auditor_ids", List.of(person.get("CB")));
        a.put("unabhaengigkeit", "Claudia Berger (Controlling) gehört nicht zum Energieteam und prüft keine eigene Arbeit.");
        a.put("was", "Bezugsbasen, Energieziel, Maßnahmen und Grundlagen");
        a.put("woran", "Energiepolitik D-0001 Fassung 1, Aufgaben im Energiemanagement");
        a.put("verantwortlich", "IK");
        String au = ruf("POST", BASIS + "/audits", "IK", a, 201).at("/audit/id").asText();
        audits.uhrStellen(Clock.fixed(Instant.parse("2029-01-22T15:00:00Z"), ZoneOffset.UTC));
        ruf("POST", BASIS + "/audits/" + au + "/durchgefuehrt", "IK", Map.of("am", "2029-01-22"), 200);
        feststellungen.uhrStellen(Clock.fixed(Instant.parse("2029-01-23T10:00:00Z"), ZoneOffset.UTC));
        Map<String, Object> f = new LinkedHashMap<>();
        f.put("quelle", Map.of("art", "internes_audit", "audit_id", au));
        f.put("wortlaut", "Wer die Bezugsbasen pflegt und freigibt und wer vertritt, ist nicht festgelegt.");
        f.put("vorgabe", Map.of("wortlaut", "„Wir legen fest, wer im Energiemanagement wofür zuständig ist.“"));
        f.put("festgestellt_von", person.get("CB"));
        f.put("festgestellt_am", "2029-01-22");
        f.put("verantwortlich", "JW");
        String fs = ruf("POST", BASIS + "/feststellungen", "IK", f, 201).at("/feststellung/kennzeichen").asText();

        // AP-18 F2: M-2029-0001 (Termin 28.02.2029, Vorschau) und M-2029-0002 (Termin 30.06.2029, außerhalb).
        kennzahlen.uhrStellen(Clock.fixed(Instant.parse("2029-02-01T10:00:00Z"), ZoneOffset.UTC));
        massnahme("Aufgabe „Bezugsbasen pflegen und freigeben“ festlegen und über die zweite Prüfung entscheiden", "JW",
                "2029-02-28", "nichtkonformitaet", fs);
        massnahme("Hinweis aus dem internen Audit: Bekanntmachung der Energiepolitik im Werk Lindach wiederholen", "IK",
                "2029-06-30", "audit", "AU-2029-0001");
    }

    private String personAnlegen(String name, String funktion, String kuerzel, String konto) throws Exception {
        Map<String, Object> b = new LinkedHashMap<>(Map.of("name", name, "funktion", funktion, "kuerzel", kuerzel,
                "seit", "2026-10-01"));
        if (konto != null) b.put("konto_sub", konto);
        JsonNode p = ruf("POST", BASIS + "/personen", "IK", b, 201);
        return p.has("verlauf") ? p.at("/person/id").asText() : p.path("id").asText();
    }

    private String dokument(String art, String titel) throws Exception {
        return ruf("POST", BASIS + "/dokumente", "IK", Map.of("art", art, "titel", titel, "bezug",
                Map.of("art", "unternehmen")), 201).path("id").asText();
    }

    private void fassung(String dokument, Map<String, Object> fassung) throws Exception {
        ruf("POST", BASIS + "/dokumente/" + dokument + "/fassungen", "IK", fassung, 201);
    }

    private void freigeben(String dokument, String von) throws Exception {
        ruf("POST", BASIS + "/dokumente/" + dokument + "/fassungen/1/freigeben", "IK", Map.of("entschieden_von",
                person.get(von), "begruendung", BEGRUENDUNG), 200);
    }

    private void massnahme(String titel, String verantwortlich, String termin, String herkunft, String kennung)
            throws Exception {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("titel", titel);
        m.put("verantwortlich", verantwortlich);
        m.put("termin", termin);
        m.put("herkunft", herkunft);
        m.put("herkunft_kennung", kennung);
        m.put("erwartete_wirkung_wortlaut", "Zuständigkeit festgelegt; jede Freigabe nennt die zuständige Person.");
        ruf("POST", "/api/v1/massnahmen", "IK", m, 201);
    }

    private UUID kennzahlAnlegen(String kennzeichen, String name) throws Exception {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("kennzeichen", kennzeichen);
        m.put("name", name);
        m.put("rechenform", "quotient");
        m.put("geltung_art", "gebaeude");
        m.put("geltung_id", g2.toString());
        m.put("verantwortlich_name", "Ines Kaltenbach");
        m.put("eingaenge", List.of(Map.of("rolle", "zaehler", "art", "messstelle", "kennzeichen", "MS-20"),
                Map.of("rolle", "nenner", "art", "bezugsgroesse", "kennzeichen", "BZ-1")));
        return UUID.fromString(ruf("POST", "/api/v1/kennzahlen", "IK", m, 201).path("id").asText());
    }

    /** Eine freigegebene Fassung, direkt geschrieben (Muster IP-8/IP-10) — mit dem Tag ihrer Freigabe. */
    private void bezugsbasisFassung(UUID basis, int nummer, String giltAb, String giltBis, String freigegeben) {
        Timestamp am = Timestamp.from(Instant.parse(freigegeben));
        UUID f = root.queryForObject("INSERT INTO bezugsbasis_fassung (tenant_id, bezugsbasis_id, fassung, "
                + "referenzperiode, methode, datenlage, gilt_ab, gilt_bis, beendet_am, beendet_grund, toleranz_prozent, "
                + "anpassungsgruende, begruendung, basiswert, actor_sub, actor_name, actor_rolle, actor_art, "
                + "freigabe_status, freigabe_sub, freigabe_name, freigabe_rolle, freigabe_art, freigabe_am, "
                + "freigegeben_am) VALUES (?, ?, ?, '2026-10/2026-10', 'verhaeltnis', 'vorlaeufig', ?, ?, ?, ?, 2.0, "
                + "?::text[], 'Freigabe im Wiedervorlage-Test.', 0.2837, 'IK', 'Ines Kaltenbach', 'energiemanager', "
                + "'kunde', 'freigegeben', 'IK', 'Ines Kaltenbach', 'energiemanager', 'kunde', ?, ?) "
                + "RETURNING id", UUID.class, tenant, basis, nummer, Date.valueOf(giltAb),
                giltBis == null ? null : Date.valueOf(giltBis), giltBis == null ? null : am,
                giltBis == null ? null : "Die nächste Fassung ersetzt diese.",
                nummer > 1 ? "{referenzperiode_vervollstaendigt}" : "{}", am, am);
        root.update("INSERT INTO bezugsbasis_variable (tenant_id, fassung_id, position, bezugsgroesse_id, "
                + "bezugsgroesse_fassung) VALUES (?, ?, 1, ?, 1)", tenant, f, bz1);
    }

    /** Ein Bericht, wie ihn das Anlegen schreibt — am Unternehmen (Muster {@code UemsStrukturAenderungTest}). */
    private UUID bericht(String kennung, String vorlage, String zeitraumArt, String schluessel, UUID kennzahl) {
        return root.queryForObject("INSERT INTO bericht (tenant_id, kennung, vorlage, vorlage_fassung, geltung_art, "
                + "unternehmen_id, zeitraum_art, zeitraum_schluessel, zeitzone, angelegt_von_name, kennzahl_id) "
                + "VALUES (?, ?, ?, 1, 'unternehmen', ?, ?, ?, 'Europe/Berlin', 'Ines Kaltenbach', ?) RETURNING id",
                UUID.class, tenant, kennung, vorlage, unternehmen, zeitraumArt, schluessel, kennzahl);
    }

    /** Stand Nr. 1, freigegeben am {@code am} (Muster {@code UemsBelegschutzApiTest}). */
    private UUID stand(UUID bericht, String am) {
        String abzug = "{\"bericht\":\"" + bericht + "\",\"nr\":1}";
        Timestamp t = Timestamp.from(Instant.parse(am));
        return root.queryForObject("INSERT INTO bericht_stand (tenant_id, bericht_id, nr, abzug, pruefsumme, datenstand, "
                + "freigegeben_am, freigeber_sub, freigeber_name, freigeber_rolle, darstellung, regelwerk, "
                + "vorlage_fassung) VALUES (?, ?, 1, ?, ?, ?, ?, 'IK', 'Ines Kaltenbach', 'energiemanager', "
                + "'{}'::jsonb, '{}'::jsonb, 1) RETURNING id", UUID.class, tenant, bericht, abzug,
                BerichtRegeln.pruefsumme(abzug), t, t);
    }

    // ------------------------------------------------------------------ Lesen

    private static List<String> texte(JsonNode liste, String feld) {
        List<String> aus = new ArrayList<>();
        liste.forEach(n -> aus.add(feld == null ? n.asText() : n.path(feld).asText()));
        return aus;
    }

    private void heute(String jetzt) {
        dokumente.uhrStellen(Clock.fixed(Instant.parse(jetzt), ZoneOffset.UTC));
    }

    /** Der Abruf: alle Uhren, an denen eine Quelle „heute“ misst, auf denselben Augenblick. */
    private void abruf(String jetzt) {
        Clock uhr = Clock.fixed(Instant.parse(jetzt), ZoneOffset.UTC);
        wiedervorlage.uhrStellen(uhr);
        dokumente.uhrStellen(uhr);
        audits.uhrStellen(uhr);
        feststellungen.uhrStellen(uhr);
        kennzahlen.uhrStellen(uhr);
    }

    private Authentication token(String sub) {
        Jwt jwt = Jwt.withTokenValue("test").header("alg", "none").subject(sub).issuedAt(Instant.now())
                .expiresAt(Instant.now().plusSeconds(3600)).claim("tenant_id", tenant.toString())
                .claim("realm_access", Map.of("roles", List.of())).claim("name", NAMEN.get(sub))
                .claim("preferred_username", NAMEN.get(sub)).build();
        return new KeycloakRealmRoleConverter().convert(jwt);
    }

    private JsonNode ruf(String path, String sub, int status) throws Exception {
        return ruf("GET", path, sub, null, status);
    }

    private MockHttpServletResponse roh(String path, String sub) throws Exception {
        return mvc.perform(request(HttpMethod.GET, path).with(authentication(token(sub)))).andReturn().getResponse();
    }

    private JsonNode ruf(String method, String path, String sub, Object body, int status) throws Exception {
        var b = request(HttpMethod.valueOf(method), path).with(authentication(token(sub)));
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(body));
        var r = mvc.perform(b).andReturn().getResponse();
        assertThat(r.getStatus()).as(method + " " + path + " " + r.getContentAsString(StandardCharsets.UTF_8))
                .isEqualTo(status);
        return JSON.readTree(r.getContentAsString(StandardCharsets.UTF_8));
    }

    /**
     * Ein Standort, der seit dem 01.01.2020 besteht, wie die Orte und Messstellen dieser Welt. Ohne {@code created_at}
     * begänne er am Tag des Testlaufs (sein Bestehen beginnt mit dem Anlegen, {@code StandortLesemodell.baum}); eine
     * Messstelle, die nur an ihm hängt, stünde dann an jedem gestellten Tag davor an keinem Ort, und das Ergebnis hinge
     * vom Kalender ab.
     */
    private UUID standort(String k, String name) {
        return root.queryForObject("INSERT INTO standort(tenant_id,unternehmen_id,name,kurzzeichen,zeitzone,zustand,"
                + "created_at) VALUES (?,?,?,?,'Europe/Berlin','aktiv','2020-01-01T00:00:00+01:00') RETURNING id",
                UUID.class, tenant, unternehmen, name, k);
    }

    private void benutzer(String sub, String rolle, UUID standort) {
        root.update("INSERT INTO benutzer(tenant_id,sub,konto,anzeigename,zustand) VALUES (?,?,'benutzer',?,'aktiv')",
                tenant, sub, NAMEN.get(sub));
        root.update("INSERT INTO zugriff(tenant_id,benutzer_sub,rolle,standort_id,gueltig_ab,zeitzone) "
                + "VALUES (?,?,?,?,'2024-01-01','Europe/Berlin')", tenant, sub, rolle, standort);
    }
}
