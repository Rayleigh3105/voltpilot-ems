package com.voltpilot.api.uems;

import com.voltpilot.api.modul.ModulStichtag;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.NullNode;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.tenant.TenantContext;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der Vergleich-Leser (UEMS AP-17 IP-19, U1–U6) über {@code GET /api/v1/kennzahlen/{id}/vergleich} gegen eine echte
 * Datenbank — mit den Ahrenberg-Annahmen der Referenzdatei 1.8: KZ-0004 Spritzguss (MS-20 ÷ BZ-1) mit BB-0001
 * Fassung 1 (Verhältnis 0,2837, beendet 31.10.2025) und Fassung 2 (Modell 10 523 kWh + 0,2343 kWh je kg, Streuung
 * ± 0,8 %, Spannweite 254 000–341 000 kg, gilt seit 01.11.2025); KZ-0006 Heizung (MS-21 ÷ BZ-8 Gradtage) mit BB-0004
 * (Gradtage 119 + 3,8 je Kd, Streuung ± 4,6 %). Die Fassungen schreibt der Test direkt als freigegeben (Muster
 * {@code UemsBezugsbasisMigrationTest}) — die Freigabe-Route bringt IP-8. Die Uhr steht auf dem 15.04.2026.
 *
 * <p><b>Zwei Jahre früher als das Konzept:</b> R2 „Dezember 2027“ ist hier Dezember 2025, R11 November 2025 bis
 * Februar 2026, R3 Januar 2026, G3 März 2026 — die ZAHLEN sind die der Referenzfälle. Grund: {@code bezugsgroesse_wert}
 * nimmt nur abgeschlossene Perioden an ({@code bezugsgroesse_wert_abgeschlossen_chk} gegen {@code created_at}, die
 * echte Uhr der Datenbank); die gestellte Uhr (15.04.2026) liegt vor jedem echten Lauf, so hängen
 * {@code periode_nicht_zu_ende} und P4 nur an ihr.
 *
 * <p>MS-21 ist hier eine Strom-Messstelle: die Einheit des Gases ist für R3 ohne Belang, es zählen Zahl und Urteil.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class BezugsbasisVergleichApiTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String PFAD = "/api/v1/kennzahlen";
    private static final Instant HEUTE = Instant.parse("2026-04-15T09:00:00Z");
    /** R3/IP-12b: das Kennzeichen der bezogenen Temperatur an BZ-8 (Abruf 01.02.2026, 03:00 Ortszeit). */
    private static final String BEZOGEN = WetterArchivRegeln.kennzeichen("Open-Meteo-Archiv",
            java.time.OffsetDateTime.parse("2026-02-01T02:00:00Z"));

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
        // Der Stundentakt schreibt selbst Kennzahl-Zeilen — hier schreibt allein der Test.
        registry.add("voltpilot.uems.kennzahlen.enabled", () -> "false");
    }

    @Autowired
    MockMvc mvc;

    @MockitoBean
    KennzahlAufrufer aufrufer;

    @Autowired
    KennzahlService kennzahlen;

    /** Nur beobachtet: wie oft ein Leser den Katalog des Mandanten lädt (Review r3, Aufwand je Kennzahl). */
    @MockitoSpyBean
    KennzahlRepository kennzahlRepo;

    private static JdbcTemplate root;
    private static final AtomicInteger NR = new AtomicInteger();

    private record Welt(UUID mandant, UUID g2, UUID kz4, UUID kz6, UUID ohneBasis) {}

    private record Antwort(int status, JsonNode body, String text) {}

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @BeforeEach
    void aufruferWieHeute() {
        doAnswer(inv -> KorrekturRechte.benutzer(inv.getArgument(0))).when(aufrufer).benutzer(any());
        kennzahlen.uhrStellen(Clock.fixed(HEUTE, ZoneOffset.UTC));
    }

    @AfterEach
    void aufraeumen() {
        TenantContext.clear();
        kennzahlen.uhrStellen(Clock.systemUTC());
    }

    /** R2: Dezember 2025 roh 8,8 % weniger ohne Urteil; bereinigt 69 098 kWh erwartet, 12,9 % mehr — schlechter. */
    @Test
    void r2DezemberRohOhneUrteilBereinigtSchlechter() throws Exception {
        Welt w = welt();
        Antwort a = ruf(w, PFAD + "/" + w.kz4() + "/vergleich?von=2025-12&bis=2025-12");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        assertThat(a.body().at("/bezugsbasis/kennzeichen").asText()).isEqualTo("BB-0001");
        JsonNode dez = a.body().get("monate").get(0);
        assertThat(dez.get("periode").asText()).isEqualTo("2025-12");
        JsonNode roh = dez.get("roh");
        assertThat(zahl(roh.get("gemessen"))).isEqualByComparingTo("78000");
        assertThat(roh.get("delta_prozent").asText()).isEqualTo("-8.8");
        assertThat(roh.get("variable_delta_prozent").asText()).isEqualTo("-21.9");
        assertThat(roh.get("urteil").asText()).isEqualTo("ohne_urteil");
        assertThat(roh.toString()).doesNotContain("besser").doesNotContain("schlechter").doesNotContain("im_rahmen");

        JsonNode b = dez.get("bereinigt");
        assertThat(b.at("/fassung/fassung").asInt()).isEqualTo(2);
        assertThat(b.at("/fassung/methode").asText()).isEqualTo("regression_eine_variable");
        assertThat(b.at("/gemessen/version").asInt()).isEqualTo(1);
        assertThat(b.at("/gemessen/einheit").asText()).isEqualTo("kWh");
        assertThat(b.at("/bedingung/0/kennzeichen").asText()).isEqualTo("BZ-1");
        assertThat(zahl(b.at("/bedingung/0/wert"))).isEqualByComparingTo("250000");
        assertThat(b.at("/bedingung/0/fassung").asInt()).isEqualTo(1);
        assertThat(zahl(b.get("erwartet"))).isEqualByComparingTo("69098");
        assertThat(b.get("delta_prozent").asText()).isEqualTo("12.9");
        assertThat(b.get("band_prozent").asText()).isEqualTo("2.0");
        assertThat(b.get("urteil").asText()).isEqualTo("schlechter");
        assertThat(b.get("grund").isNull()).isTrue();
        assertThat(b.get("kennzeichen").get(0).asText()).isEqualTo("bereinigt um Produktionsmenge Spritzguss (Modell mit "
                + "einer Einflussgröße, Bezugsbasis BB-0001, Fassung 2; Streuung ± 0,8 %)");
        assertThat(dez.get("satz").asText()).isEqualTo("Dezember 2025: 78 000 kWh gemessen, 69 098 kWh erwartet bei "
                + "250 000 kg — 12,9 % mehr als die Bezugsbasis erwarten lässt: schlechter.");
        // S5: noch kein Leistungsvergleichs-Stand.
        assertThat(a.body().get("staende")).isEmpty();
        assertThat(a.body().get("stand_satz").asText()).isEqualTo("ungesichert — noch kein Stand");
    }

    /** R11: November 2025 bis Februar 2026 — Σ ÷ Σ 1,8 % im Rahmen, nicht das Mittel der Monats-Δ (2,2 %). */
    @Test
    void r11ZeitraumSummeDurchSummeNieEinMittel() throws Exception {
        Welt w = welt();
        Antwort a = ruf(w, PFAD + "/" + w.kz4() + "/vergleich?von=2025-11&bis=2026-02");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        JsonNode z = a.body().get("zeitraum");
        assertThat(zahl(z.get("gemessen"))).isEqualByComparingTo("323000");
        assertThat(zahl(z.get("erwartet"))).isEqualByComparingTo("317394.5");
        assertThat(z.get("delta_prozent").asText()).isEqualTo("1.8").isNotEqualTo("2.2");
        assertThat(z.get("urteil").asText()).isEqualTo("im_rahmen");
        assertThat(z.get("monate").asText()).isEqualTo("4 von 4");
        assertThat(z.get("fassung").asInt()).isEqualTo(2);
        assertThat(z.get("satz").asText()).isEqualTo("November 2025 bis Februar 2026: 323 000 kWh gemessen, 317 395 kWh "
                + "erwartet — 1,8 %: im Rahmen der Bezugsbasis (Summe über vier Monate).");
        List<String> urteile = List.of("im_rahmen", "schlechter", "besser", "im_rahmen");
        for (int i = 0; i < 4; i++) {
            assertThat(a.body().at("/monate/" + i + "/bereinigt/urteil").asText()).isEqualTo(urteile.get(i));
        }
    }

    /** G3: März 2026 mit 390 000 kg liegt außerhalb der Spannweite — kein erwarteter Wert, kein Urteil. */
    @Test
    void maerzVariableAusserhalb() throws Exception {
        Welt w = welt();
        JsonNode m = ruf(w, PFAD + "/" + w.kz4() + "/vergleich?von=2026-03&bis=2026-03").body().get("monate").get(0);
        assertThat(m.at("/bereinigt/urteil").asText()).isEqualTo("nicht_anwendbar");
        assertThat(m.at("/bereinigt/grund").asText()).isEqualTo("variable_ausserhalb");
        assertThat(m.at("/bereinigt/erwartet").isNull()).isTrue();
        assertThat(m.get("satz").asText()).isEqualTo("Modell nicht anwendbar: Produktionsmenge Spritzguss im März 2026 "
                + "(390 000 kg) liegt außerhalb der Bezugsbasis (254 000–341 000 kg).");
    }

    /** P4: Oktober 2025 liest Fassung 1 (Verhältnis, vorläufig); der laufende April 2026 ist nicht zu Ende. */
    @Test
    void jederMonatLiestDieFassungSeinesLetztenTags() throws Exception {
        Welt w = welt();
        Antwort a = ruf(w, PFAD + "/" + w.kz4() + "/vergleich?von=2025-10&bis=2026-04");
        assertThat(a.body().at("/monate/0/bereinigt/fassung/fassung").asInt()).isEqualTo(1);
        assertThat(a.body().at("/monate/0/bereinigt/fassung/methode").asText()).isEqualTo("verhaeltnis");
        assertThat(a.body().at("/monate/1/bereinigt/fassung/fassung").asInt()).isEqualTo(2);
        assertThat(a.body().at("/monate/6/bereinigt/grund").asText()).isEqualTo("periode_nicht_zu_ende");
        assertThat(a.body().at("/zeitraum/urteil").asText()).isEqualTo("ohne_urteil");
    }

    /** R3: Gas Januar 2026 — 1 930 bei 480 Kd, 1 943 erwartet, im Rahmen des Bands ± 4,6 % (Streuung über Toleranz). */
    @Test
    void r3GasImRahmenDerStreuung() throws Exception {
        Welt w = welt();
        JsonNode b = ruf(w, PFAD + "/" + w.kz6() + "/vergleich?von=2026-01&bis=2026-01").body()
                .at("/monate/0/bereinigt");
        assertThat(zahl(b.get("erwartet"))).isEqualByComparingTo("1943");
        assertThat(b.get("delta_prozent").asText()).isEqualTo("-0.7");
        assertThat(b.get("band_prozent").asText()).isEqualTo("4.6");
        assertThat(b.get("urteil").asText()).isEqualTo("im_rahmen");
        assertThat(b.get("kennzeichen").toString()).contains("bereinigt um Gradtage (G20/15, Bezugsbasis BB-0002, "
                + "Fassung 1)").contains("Streuung ± 4,6 %");
    }

    // ================================================================================ IP-13: Grenzen und Kennzeichen

    /**
     * G3 (R4): das Modell sagt im März 2026 (390 000 kg, toleriert bis 375 100 kg) nichts — gemessen bleibt, erwartet,
     * Δ, Band und Urteil fehlen. Das Verhältnis extrapoliert nicht: es liefert die Zahl mit dem Kennzeichen „außerhalb
     * der Basis-Spannweite“. KZ-0007 (MS-21 ÷ BZ-1, dieselben Zahlen) trägt dafür ein Verhältnis mit Spannweite.
     */
    @Test
    void g3ModellOhneZahlVerhaeltnisMitKennzeichen() throws Exception {
        Welt w = welt();
        JsonNode modell = ruf(w, PFAD + "/" + w.kz4() + "/vergleich?von=2026-03&bis=2026-03").body()
                .at("/monate/0/bereinigt");
        assertThat(zahl(modell.at("/gemessen/wert"))).isEqualByComparingTo("100000");
        assertThat(zahl(modell.at("/bedingung/0/wert"))).isEqualByComparingTo("390000");
        for (String feld : List.of("erwartet", "delta_prozent", "band_prozent", "richtung")) {
            assertThat(modell.get(feld).isNull()).as(feld).isTrue();
        }
        assertThat(modell.get("urteil").asText()).isEqualTo("nicht_anwendbar");

        TenantContext.set(w.mandant());
        UUID bb = basis(w, w.ohneBasis());
        TenantContext.clear();
        UUID bz1 = root.queryForObject("SELECT id FROM bezugsgroesse WHERE tenant_id = ? AND kennzeichen = 'BZ-1'",
                UUID.class, w.mandant());
        fassung(w.mandant(), bb, 1, bz1, "verhaeltnis", "2024-11/2025-10", "2025-11-01", null, "0.2685", null, null,
                "254000", "341000");
        Antwort a = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2026-03&bis=2026-03");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        String kennzeichen = a.body().at("/bezugsbasis/kennzeichen").asText();
        JsonNode v = a.body().at("/monate/0/bereinigt");
        assertThat(zahl(v.get("erwartet"))).isEqualByComparingTo("104715");
        assertThat(v.get("delta_prozent").asText()).isEqualTo("-4.5");
        assertThat(v.get("urteil").asText()).isEqualTo("besser");
        assertThat(texte(v.get("kennzeichen"))).containsExactly(
                "bereinigt um Produktionsmenge Spritzguss (Bezugsbasis " + kennzeichen + ", Fassung 1)",
                "Produktionsmenge Spritzguss außerhalb der Basis-Spannweite (254 000–341 000 kg)");
        assertThat(a.body().at("/zeitraum/kennzeichen").toString())
                .contains("Produktionsmenge Spritzguss außerhalb der Basis-Spannweite (254 000–341 000 kg)");
    }

    /** G5 (R3): „Temperatur von VoltPilot bezogen“ erbt aus der Bedingung in die Vergleichszeile — einmal, neben der Güte. */
    @Test
    void g5BezogeneTemperaturErbtInDieVergleichszeile() throws Exception {
        Welt w = welt();
        Antwort a = ruf(w, PFAD + "/" + w.kz6() + "/vergleich?von=2026-01&bis=2026-01");
        JsonNode b = a.body().at("/monate/0/bereinigt");
        assertThat(b.get("urteil").asText()).isEqualTo("im_rahmen");
        assertThat(b.at("/bedingung/0/kennzeichen").asText()).isEqualTo("BZ-8");
        assertThat(texte(b.get("kennzeichen"))).containsExactly(
                "bereinigt um Gradtage (G20/15, Bezugsbasis BB-0002, Fassung 1)", "Streuung ± 4,6 %", BEZOGEN);
        assertThat(BEZOGEN).isEqualTo("Temperatur von VoltPilot bezogen (Open-Meteo-Archiv, abgerufen am 01.02.2026 03:00)");
        assertThat(texte(a.body().at("/zeitraum/kennzeichen"))).contains(BEZOGEN, "Streuung ± 4,6 %");
    }

    /**
     * G2 (R4, RU:201): eine bezogene Gradtagzahl an einem Standort ohne Koordinaten hat keinen Wert — {@code variable_fehlt},
     * kein erwartet, und der Satz sagt mit dem Satz des Wetter-Archivs (§5.8), warum. KZ-0007 trägt dafür ein
     * Gradtage-Modell über die Gradtagzahl Lindach.
     */
    @Test
    void g2LindachOhneKoordinatenVariableFehlt() throws Exception {
        Welt w = welt();
        UUID u = root.queryForObject("SELECT unternehmen_id FROM standort WHERE tenant_id = ? LIMIT 1", UUID.class,
                w.mandant());
        UUID st2 = root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, zeitzone, "
                + "zustand) VALUES (?, ?, 'Lindach', 'ST-2', 'Europe/Berlin', 'aktiv') RETURNING id", UUID.class,
                w.mandant(), u);
        UUID bz9 = root.queryForObject("INSERT INTO bezugsgroesse (tenant_id, kennzeichen, name, wertart, einheit, "
                + "periode_art, geltung_art, standort_id, art) VALUES (?, 'BZ-9', 'Gradtagzahl Lindach', 'periodenwert', "
                + "'Kd', 'monat', 'standort', ?, 'gradtagzahl') RETURNING id", UUID.class, w.mandant(), st2);
        root.update("INSERT INTO bezugsgroesse_wetterbezug (tenant_id, bezugsgroesse_id, von, actor_name, actor_art) "
                + "VALUES (?, ?, '2024-11-01', 'Jonas Wendlinger', 'kunde')", w.mandant(), bz9);
        TenantContext.set(w.mandant());
        UUID bb = basis(w, w.ohneBasis());
        TenantContext.clear();
        fassung(w.mandant(), bb, 1, bz9, "gradtage", "2024-11/2025-10", "2025-11-01", null, "4.2465",
                "{\"a\": 119, \"b\": 3.8}", "4.6", null, null);

        JsonNode m = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2026-01&bis=2026-01").body().at("/monate/0");
        JsonNode b = m.get("bereinigt");
        assertThat(b.get("urteil").asText()).isEqualTo("nicht_anwendbar");
        assertThat(b.get("grund").asText()).isEqualTo("variable_fehlt");
        assertThat(b.get("erwartet").isNull()).isTrue();
        assertThat(b.at("/bedingung/0/kennzeichen").asText()).isEqualTo("BZ-9");
        assertThat(b.at("/bedingung/0/wert").isNull()).isTrue();
        assertThat(m.get("satz").asText()).isEqualTo("Januar 2026: nicht bewertbar — Gradtagzahl Lindach hat keinen Wert. "
                + WetterArchivRegeln.koordinatenFehlen("Lindach"));
        assertThat(m.get("satz").asText()).contains("die Koordinaten fehlen");
    }

    /**
     * G2 (Q3-Muster) und G1: ein unvollständiger September 2025 gegen das vorläufige Verhältnis (Fassung 1, 1 von 12) —
     * Zahl mit Richtung, ohne Urteil; die Kennzeichen des Werts („x von y Tagen“, Untergrenze) erben, „vorläufig“ steht an
     * Monat und Zeitraum; der laufende April ist nicht zu Ende.
     */
    @Test
    void g2UnvollstaendigOhneUrteilUndG1VorlaeufigAnMonatUndZeitraum() throws Exception {
        Welt w = welt();
        UUID bz1 = root.queryForObject("SELECT id FROM bezugsgroesse WHERE tenant_id = ? AND kennzeichen = 'BZ-1'",
                UUID.class, w.mandant());
        monat(w, w.kz4(), "MS-20", bz1, "BZ-1", "kg", "2025-09-01", "80000", "300000", "unvollständig", "untergrenze",
                MAPPER.writeValueAsString(List.of("Untergrenze — Menge unvollständig (MS-20)", "28 von 30 Tagen")));
        Antwort a = ruf(w, PFAD + "/" + w.kz4() + "/vergleich?von=2025-09&bis=2025-10");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        String vorlaeufig = "Bezugsbasis vorläufig (1 von 12 Monaten)";

        JsonNode sep = a.body().at("/monate/0");
        JsonNode b = sep.get("bereinigt");
        assertThat(b.at("/gemessen/zustand").asText()).isEqualTo("unvollständig");
        assertThat(zahl(b.get("erwartet"))).isEqualByComparingTo("85110");
        assertThat(b.get("delta_prozent").asText()).isEqualTo("-6.0");
        assertThat(b.get("richtung").asText()).isEqualTo("weniger");
        assertThat(b.get("urteil").asText()).isEqualTo("ohne_urteil");
        assertThat(b.get("grund").isNull()).isTrue();
        assertThat(texte(b.get("kennzeichen"))).containsExactly(
                "bereinigt um Produktionsmenge Spritzguss (Bezugsbasis BB-0001, Fassung 1)", vorlaeufig,
                "Untergrenze — Menge unvollständig (MS-20)", "28 von 30 Tagen", "unvollständig");
        assertThat(sep.get("satz").asText()).isEqualTo("September 2025: 80 000 kWh gemessen, 85 110 kWh erwartet bei "
                + "300 000 kg — 6,0 % weniger; ohne Urteil, die Werte sind unvollständig. Die Bezugsbasis ist vorläufig "
                + "(1 von 12 Monaten).");

        JsonNode okt = a.body().at("/monate/1/bereinigt");
        assertThat(okt.get("urteil").asText()).isEqualTo("im_rahmen");
        assertThat(texte(okt.get("kennzeichen"))).contains(vorlaeufig);

        JsonNode z = a.body().get("zeitraum");
        assertThat(z.get("urteil").asText()).isEqualTo("ohne_urteil");
        assertThat(z.get("richtung").asText()).isEqualTo("weniger");
        assertThat(z.get("monate").asText()).isEqualTo("2 von 2");
        assertThat(texte(z.get("kennzeichen"))).contains(vorlaeufig, "28 von 30 Tagen", "unvollständig");
        assertThat(z.get("satz").asText()).isEqualTo("September 2025 bis Oktober 2025: 168 000 kWh gemessen, 173 057 kWh "
                + "erwartet — 2,9 % weniger; ohne Urteil, die Werte sind unvollständig. Die Bezugsbasis ist vorläufig "
                + "(1 von 12 Monaten).");

        JsonNode april = ruf(w, PFAD + "/" + w.kz4() + "/vergleich?von=2026-04&bis=2026-04").body().at("/monate/0");
        assertThat(april.at("/bereinigt/grund").asText()).isEqualTo("periode_nicht_zu_ende");
        assertThat(april.at("/bereinigt/erwartet").isNull()).isTrue();
        assertThat(april.get("satz").asText()).isEqualTo("April 2026: nicht bewertbar — der Monat ist noch nicht zu Ende.");
    }

    private static List<String> texte(JsonNode liste) {
        List<String> aus = new java.util.ArrayList<>();
        liste.forEach(n -> aus.add(n.asText()));
        return aus;
    }

    /** R10: ohne Bezugsbasis trägt jeder Monat {@code basis_fehlt}, der Leer-Satz steht am Kopf. */
    @Test
    void ohneBasisBasisFehlt() throws Exception {
        Welt w = welt();
        Antwort a = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2025-12&bis=2025-12");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        assertThat(a.body().get("bezugsbasis").isNull()).isTrue();
        assertThat(a.body().at("/monate/0/bereinigt/grund").asText()).isEqualTo("basis_fehlt");
        assertThat(a.body().at("/monate/0/roh/urteil").asText()).isEqualTo("ohne_urteil");
        assertThat(a.body().get("satz").asText()).startsWith("Noch keine Bezugsbasis.");
    }

    /** Zaun: fremder Kundenbereich, unbekannte Kennzahl und fremde Basis sind 404; eine falsche Anfrage 400. */
    @Test
    void zaunUndAnfrage() throws Exception {
        Welt w = welt();
        Welt fremd = welt();
        assertThat(ruf(fremd, PFAD + "/" + w.kz4() + "/vergleich").status()).isEqualTo(404);
        assertThat(ruf(w, PFAD + "/" + UUID.randomUUID() + "/vergleich").status()).isEqualTo(404);
        assertThat(ruf(w, PFAD + "/kein-id/vergleich").status()).isEqualTo(404);
        assertThat(ruf(w, PFAD + "/" + w.kz4() + "/vergleich?basis=BB-0002").status()).isEqualTo(404);
        Antwort falsch = ruf(w, PFAD + "/" + w.kz4() + "/vergleich?von=2027-13");
        assertThat(falsch.status()).isEqualTo(400);
        assertThat(falsch.body().get("feld").asText()).isEqualTo("von");
        assertThat(ruf(w, PFAD + "/" + w.kz4() + "/vergleich?periode=monat").status()).isEqualTo(400);
    }

    // ================================================================================ Konzept Auswerten a1, PR1

    /**
     * {@code GET /api/v1/kennzahlen?mit=auswertung}: jede Kennzahl mit Monatswerten trägt das Urteil des letzten
     * abgeschlossenen Monats (März 2026 am 15.04.2026), die zwölf Monate davor mit den Zeilen des Vergleichs und den
     * jüngsten Wert - dieselben Zahlen wie {@code …/vergleich}. Ohne {@code mit} fehlt das Feld.
     */
    @Test
    void auswertungAnDerListeLiestDenVergleichDesLetztenMonats() throws Exception {
        Welt w = welt();
        Antwort ohne = ruf(w, PFAD);
        assertThat(ohne.status()).as(ohne.text()).isEqualTo(200);
        assertThat(ohne.text()).doesNotContain("auswertung");

        Antwort a = ruf(w, PFAD + "?mit=auswertung");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        JsonNode kz4 = kennzahlIn(a.body(), "KZ-0004").get("auswertung");
        assertThat(kz4.get("monat").asText()).isEqualTo("2026-03");
        assertThat(kz4.at("/wert/periode").asText()).isEqualTo("2026-03");
        assertThat(zahl(kz4.at("/wert/wert"))).isEqualByComparingTo(
                new BigDecimal("100000").divide(new BigDecimal("390000"), 20, RoundingMode.HALF_UP));
        assertThat(kz4.at("/wert/zustand").asText()).isEqualTo("vollständig");
        // Kein März 2025: ohne beide Werte keine Veränderung zum Vorjahr.
        assertThat(kz4.get("vorjahr").isNull()).isTrue();

        JsonNode monate = kz4.get("monate");
        assertThat(monate).hasSize(12);
        assertThat(monate.get(0).get("periode").asText()).isEqualTo("2025-04");
        assertThat(monate.get(0).get("wert").isNull()).isTrue();
        // Dezember bis Februar: dieselben Urteile und Δ wie R2/R11.
        assertThat(monate.get(8).get("periode").asText()).isEqualTo("2025-12");
        assertThat(monate.get(8).get("delta_prozent").asText()).isEqualTo("12.9");
        assertThat(monate.get(8).get("urteil").asText()).isEqualTo("schlechter");
        assertThat(List.of(monate.get(7), monate.get(9), monate.get(10)).stream().map(m -> m.get("urteil").asText()))
                .containsExactly("im_rahmen", "besser", "im_rahmen");

        JsonNode v = kz4.get("vergleich");
        assertThat(v.get("bezugsbasis").asText()).isEqualTo("BB-0001");
        assertThat(v.get("urteil").asText()).isEqualTo("nicht_anwendbar");
        assertThat(v.get("grund").asText()).isEqualTo("variable_ausserhalb");
        assertThat(v.get("satz").asText()).startsWith("Modell nicht anwendbar: Produktionsmenge Spritzguss im März 2026");
        assertThat(v.get("erster_monat").isNull()).isTrue();
        assertThat(kz4.get("energieziel").isNull()).isTrue();

        // Gas: der jüngste Wert ist der Januar, der März hat keinen - das Urteil sagt es, der Wert bleibt der Januar.
        JsonNode kz6 = kennzahlIn(a.body(), "KZ-0006").get("auswertung");
        assertThat(kz6.at("/wert/periode").asText()).isEqualTo("2026-01");
        assertThat(kz6.at("/vergleich/urteil").asText()).isEqualTo("nicht_anwendbar");
        assertThat(kz6.at("/vergleich/grund").asText()).isEqualTo("keine_werte");

        // Ohne Bezugsbasis: kein Vergleich, keine Abweichung - nur die Werte.
        JsonNode kz7 = kennzahlIn(a.body(), "KZ-0007").get("auswertung");
        assertThat(kz7.get("vergleich").isNull()).isTrue();
        assertThat(kz7.get("monate").findValues("delta_prozent")).allMatch(JsonNode::isNull);
        assertThat(kz7.at("/monate/11/wert").isNull()).isFalse();

        // Modul beendet: das Urteil gilt dem letzten vollen Monat bis zum letzten gebuchten Tag.
        String beendet = mvc.perform(request(HttpMethod.GET, PFAD + "?mit=auswertung")
                .requestAttr(ModulStichtag.ATTRIBUT, java.time.LocalDate.parse("2026-02-28")).with(ines(w)))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(kennzahlIn(MAPPER.readTree(beendet), "KZ-0004").at("/auswertung/monat").asText())
                .isEqualTo("2026-02");
    }

    /**
     * Vorjahr und „Vergleich ab …“: die Veränderung des jüngsten Werts gegen denselben Monat ein Jahr davor ist die
     * Operation {@code roh} (ohne Urteil); gilt die erste freigegebene Fassung erst ab Juni, nennt der Vergleich Juni als
     * ersten Monat. Archivierte tragen keine Auswertung; ein falscher Wert von {@code mit} ist 400.
     */
    @Test
    void auswertungVorjahrErsterMonatArchivUndAnfrage() throws Exception {
        Welt w = welt();
        UUID bz1 = root.queryForObject("SELECT id FROM bezugsgroesse WHERE tenant_id = ? AND kennzeichen = 'BZ-1'",
                UUID.class, w.mandant());
        monat(w, w.ohneBasis(), "MS-21", null, "BZ-1", "kg", "2025-03-01", "90000", "300000");
        TenantContext.set(w.mandant());
        UUID bb = basis(w, w.ohneBasis());
        TenantContext.clear();
        fassung(w.mandant(), bb, 1, bz1, "verhaeltnis", "2025-10/2025-10", "2026-06-01", null, "0.2837", null, null,
                null, null);

        JsonNode kz7 = kennzahlIn(ruf(w, PFAD + "?mit=auswertung").body(), "KZ-0007").get("auswertung");
        assertThat(kz7.at("/vorjahr/periode").asText()).isEqualTo("2025-03");
        assertThat(zahl(kz7.at("/vorjahr/wert"))).isEqualByComparingTo("0.3");
        assertThat(kz7.at("/vorjahr/delta_prozent").asText()).isEqualTo("-14.5");
        assertThat(kz7.at("/vorjahr/richtung").asText()).isEqualTo("weniger");
        assertThat(kz7.at("/vorjahr").has("urteil")).isFalse();
        assertThat(kz7.at("/vergleich/urteil").asText()).isEqualTo("nicht_anwendbar");
        assertThat(kz7.at("/vergleich/grund").asText()).isEqualTo("basis_fehlt");
        assertThat(kz7.at("/vergleich/erster_monat").asText()).isEqualTo("2026-06");
        // PR2 (§10.6): solange für keinen der zwölf Monate eine Fassung gilt, gibt es keinen Zeitraum.
        assertThat(kz7.get("zeitraum").isNull()).isTrue();

        root.update("UPDATE kennzahl SET archiviert_am = now() WHERE id = ?", w.kz6());
        Antwort a = ruf(w, PFAD + "?mit=auswertung");
        assertThat(kennzahlIn(a.body(), "KZ-0006").has("auswertung")).isFalse();

        Antwort falsch = ruf(w, PFAD + "?mit=werte");
        assertThat(falsch.status()).isEqualTo(400);
        assertThat(falsch.body().get("code").asText()).isEqualTo("anfrage_ungueltig");
        assertThat(falsch.body().get("feld").asText()).isEqualTo("mit");
    }

    // ================================================================================ Konzept Auswerten a1, PR2

    /**
     * {@code GET /api/v1/kennzahlen/{id}?mit=auswertung}: die Seite einer Kennzahl liest dieselbe Auswertung wie die Liste,
     * dazu die Veränderung zum Vormonat und je Monat die Mengen ihrer Kacheln - erwartet ÷ Nenner, gemessen − erwartet und
     * deren Summe über die Monate mit Urteil (Oktober 2025 gegen Fassung 1, November bis Februar gegen Fassung 2).
     */
    @Test
    void auswertungEinerKennzahlMitVormonatUndMengen() throws Exception {
        Welt w = welt();
        Antwort ohne = ruf(w, PFAD + "/" + w.kz4());
        assertThat(ohne.status()).as(ohne.text()).isEqualTo(200);
        assertThat(ohne.text()).doesNotContain("auswertung");

        Antwort a = ruf(w, PFAD + "/" + w.kz4() + "?mit=auswertung");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        JsonNode kz4 = a.body().get("auswertung");
        assertThat(kz4.get("monat").asText()).isEqualTo("2026-03");
        // Dieselbe Auswertung wie an der Liste.
        assertThat(kz4.get("monate")).isEqualTo(kennzahlIn(ruf(w, PFAD + "?mit=auswertung").body(), "KZ-0004")
                .at("/auswertung/monate"));
        assertThat(kz4.at("/vormonat/periode").asText()).isEqualTo("2026-02");
        assertThat(kz4.at("/vormonat/richtung").asText()).isEqualTo("weniger");
        assertThat(kz4.at("/vormonat").has("urteil")).isFalse();

        JsonNode monate = kz4.get("monate");
        JsonNode okt = monate.get(6), dez = monate.get(8), feb = monate.get(10), mar = monate.get(11);
        assertThat(okt.get("periode").asText()).isEqualTo("2025-10");
        // 88 000 − 0,2837 × 310 000 = 53 kWh, im Rahmen.
        assertThat(zahl(okt.get("abweichung"))).isEqualByComparingTo("53");
        assertThat(zahl(okt.get("zusammen"))).isEqualByComparingTo("53");
        // R2: 78 000 − 69 098 = 8 902 kWh; erwartet 69 098 ÷ 250 000 kg = 0,276392 kWh je kg.
        assertThat(zahl(dez.get("abweichung"))).isEqualByComparingTo("8902");
        assertThat(zahl(dez.get("erwartet_wert"))).isEqualByComparingTo("0.276392");
        assertThat(zahl(dez.get("zusammen"))).isEqualByComparingTo("8956");
        assertThat(zahl(feb.get("abweichung"))).isEqualByComparingTo("-484.5");
        assertThat(zahl(feb.get("zusammen"))).isEqualByComparingTo("5658.5");
        // März: außerhalb der Spannweite - kein erwartet, also keine Menge und keine Summe; nie 0.
        assertThat(mar.get("abweichung").isNull()).isTrue();
        assertThat(mar.get("erwartet_wert").isNull()).isTrue();
        assertThat(mar.get("zusammen").isNull()).isTrue();
        assertThat(monate.get(0).get("zusammen").isNull()).isTrue();
        // Jeder Monat trägt sein Vorjahr roh; am jüngsten ist es dasselbe wie `auswertung.vorjahr` - nie ein Urteil.
        assertThat(monate).allMatch(m -> m.has("vorjahr"));
        assertThat(mar.get("vorjahr")).isEqualTo(kz4.get("vorjahr"));
        assertThat(mar.get("vorjahr").has("urteil")).isFalse();
        // Review r3 (§10.6 mit P4): Fassung 1 galt bis 31.10.2025, Fassung 2 ab 01.11.2025. Der Zeitraum rechnet gegen die
        // Fassung am letzten Tag des März - Fassung 2 - und beginnt darum im November, nicht im April: April bis Oktober
        // stehen mit ihrem Urteil gegen Fassung 1 in `monate`, zählen aber nicht gegen Fassung 2.
        assertThat(kz4.at("/zeitraum/von").asText()).isEqualTo("2025-11");
        assertThat(kz4.at("/zeitraum/bis").asText()).isEqualTo("2026-03");
        assertThat(okt.get("urteil").asText()).isEqualTo("im_rahmen");

        Antwort falsch = ruf(w, PFAD + "/" + w.kz4() + "?mit=werte");
        assertThat(falsch.status()).isEqualTo(400);
        assertThat(falsch.body().get("feld").asText()).isEqualTo("mit");
    }

    /**
     * §10.6: gilt die erste Fassung erst ab Dezember 2025, beginnt der Zeitraum im Dezember - Oktober und November tragen
     * Werte, aber für sie galt die Fassung noch nicht (P4 hätte sie sonst gegen sie gerechnet). Gilt sie erst nach dem
     * Monat des Urteils, gibt es keinen Zeitraum ({@link #auswertungVorjahrErsterMonatArchivUndAnfrage}).
     */
    @Test
    void derZeitraumBeginntMitDemErstenMonatMitFassung() throws Exception {
        Welt w = welt();
        UUID bz1 = root.queryForObject("SELECT id FROM bezugsgroesse WHERE tenant_id = ? AND kennzeichen = 'BZ-1'",
                UUID.class, w.mandant());
        TenantContext.set(w.mandant());
        UUID bb = basis(w, w.ohneBasis());
        TenantContext.clear();
        fassung(w.mandant(), bb, 1, bz1, "verhaeltnis", "2024-10/2024-10", "2025-12-01", null, "0.2837", null, null,
                null, null);

        JsonNode kz7 = ruf(w, PFAD + "/" + w.ohneBasis() + "?mit=auswertung").body().get("auswertung");
        JsonNode z = kz7.get("zeitraum");
        assertThat(z.get("von").asText()).isEqualTo("2025-12");
        assertThat(z.get("bis").asText()).isEqualTo("2026-03");
        assertThat(z.get("monate").asText()).isEqualTo("4 von 4");
        // Σ 337 500 ÷ Σ 353 206,5 kWh (0,2837 je kg).
        assertThat(z.get("delta_prozent").asText()).isEqualTo("-4.4");
        assertThat(z.get("urteil").asText()).isEqualTo("besser");
        // Der Monat davor trägt einen Wert, aber kein Urteil: keine Fassung.
        assertThat(kz7.at("/monate/7/periode").asText()).isEqualTo("2025-11");
        assertThat(kz7.at("/monate/7/grund").asText()).isEqualTo("basis_fehlt");
        assertThat(kz7.at("/monate/7/zusammen").isNull()).isTrue();
    }

    /**
     * P4 je Monat (Entscheid 07.10.2026, Auswerten Befund 5): gilt die erste Fassung erst ab Dezember 2025, zählt der
     * Kopf des Vergleichs Oktober 2025 bis März 2026 nur Dezember bis März. Oktober und November tragen Werte, aber keine
     * Fassung - sie zählen weder als Null noch gegen die Fassung des März; mit einer Fassung sagen Kopf und Zeilen
     * dasselbe (dieselben Monate, dieselben Summen; zum Fassungswechsel {@link #derKopfEinerBasisDieImZeitraumEndet}).
     * Liegt der ganze Zeitraum vor der ersten Fassung, ist kein Monat bewertbar, und der Satz sagt, ab wann sie gilt.
     */
    @Test
    void derKopfZaehltNurMonateMitGeltenderFassung() throws Exception {
        Welt w = welt();
        UUID bz1 = root.queryForObject("SELECT id FROM bezugsgroesse WHERE tenant_id = ? AND kennzeichen = 'BZ-1'",
                UUID.class, w.mandant());
        TenantContext.set(w.mandant());
        UUID bb = basis(w, w.ohneBasis());
        TenantContext.clear();
        fassung(w.mandant(), bb, 1, bz1, "verhaeltnis", "2024-10/2024-10", "2025-12-01", null, "0.2837", null, null,
                null, null);

        Antwort a = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2025-10&bis=2026-03");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        JsonNode monate = a.body().get("monate");
        assertThat(monate.get(0).at("/bereinigt/grund").asText()).isEqualTo("basis_fehlt");
        assertThat(monate.get(1).at("/bereinigt/grund").asText()).isEqualTo("basis_fehlt");
        JsonNode z = a.body().get("zeitraum");
        // Σ Dezember bis März: 337 500 kWh gegen 0,2837 × 1 245 000 kg = 353 206,5 kWh (wie die Auswertung ab Geltung).
        assertThat(zahl(z.get("gemessen"))).isEqualByComparingTo("337500");
        assertThat(zahl(z.get("erwartet"))).isEqualByComparingTo("353206.5");
        assertThat(z.get("delta_prozent").asText()).isEqualTo("-4.4");
        assertThat(z.get("urteil").asText()).isEqualTo("besser");
        assertThat(z.get("monate").asText()).isEqualTo("4 von 6");
        assertThat(z.get("kennzeichen").toString()).contains("4 von 6 Monaten");
        assertThat(z.get("satz").asText()).isEqualTo("Oktober 2025 bis März 2026: 4 von 6 Monaten bewertbar, die "
                + "Bezugsbasis gilt erst ab Dezember 2025. 337 500 kWh gemessen, 353 207 kWh erwartet — 4,4 % weniger: "
                + "besser (Summe über vier Monate). Die Bezugsbasis ist vorläufig (1 von 12 Monaten).");
        // Eine Fassung trägt alle gezählten Monate: Kopf und Zeilen nennen dieselben Monate und dieselben Summen.
        BigDecimal gemessen = BigDecimal.ZERO, erwartet = BigDecimal.ZERO;
        int bewertbar = 0;
        for (JsonNode m : monate) {
            if (!m.at("/bereinigt/erwartet").isNull()) {
                gemessen = gemessen.add(zahl(m.at("/bereinigt/gemessen/wert")));
                erwartet = erwartet.add(zahl(m.at("/bereinigt/erwartet")));
                bewertbar++;
            }
        }
        assertThat(gemessen).isEqualByComparingTo(zahl(z.get("gemessen")));
        assertThat(erwartet).isEqualByComparingTo(zahl(z.get("erwartet")));
        assertThat(bewertbar + " von " + monate.size()).isEqualTo(z.get("monate").asText());

        JsonNode vorher = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2025-10&bis=2025-11").body()
                .get("zeitraum");
        assertThat(vorher.get("urteil").asText()).isEqualTo("nicht_anwendbar");
        assertThat(vorher.get("grund").asText()).isEqualTo("basis_fehlt");
        assertThat(vorher.get("monate").asText()).isEqualTo("0 von 2");
        assertThat(vorher.get("gemessen").isNull()).isTrue();
        assertThat(vorher.get("satz").asText()).isEqualTo("Oktober 2025 bis November 2025: nicht bewertbar — kein Monat "
                + "mit Vergleich. Die Bezugsbasis gilt erst ab Dezember 2025.");
    }

    /**
     * Review #1446 S2 (a): endet die Basis im Zeitraum, liest der Kopf die Fassung des letzten Monats mit Fassung; die
     * Monate nach dem Ende zählen nicht („endete am“). Gilt danach wieder eine Fassung, sagt der Satz „gilt wieder ab“;
     * liegt die Lücke in der Mitte, nennt er nur ihre Zahl und rechnet gegen die Fassung des letzten Monats - dann zählen
     * Kopf und Zeilen dieselben Monate, „erwartet“ weicht aber von der Summe der Zeilen ab (S1). Die Seite der Kennzahl
     * endet ihren Zeitraum mit dem letzten Monat der Fassung.
     */
    @Test
    void derKopfEinerBasisDieImZeitraumEndet() throws Exception {
        Welt w = welt();
        UUID bz1 = root.queryForObject("SELECT id FROM bezugsgroesse WHERE tenant_id = ? AND kennzeichen = 'BZ-1'",
                UUID.class, w.mandant());
        TenantContext.set(w.mandant());
        UUID bb = basis(w, w.ohneBasis());
        TenantContext.clear();
        fassung(w.mandant(), bb, 1, bz1, "verhaeltnis", "2024-10/2024-10", "2025-10-01", "2025-12-31", "0.2837", null,
                null, null, null);

        Antwort a = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2025-10&bis=2026-03");
        assertThat(a.status()).as(a.text()).isEqualTo(200);
        assertThat(a.body().at("/monate/3/bereinigt/grund").asText()).isEqualTo("basis_beendet");
        JsonNode z = a.body().get("zeitraum");
        // Oktober bis Dezember gegen Fassung 1: 251 500 kWh gegen 0,2837 × 880 000 kg = 249 656 kWh.
        assertThat(z.get("fassung").asInt()).isEqualTo(1);
        assertThat(zahl(z.get("gemessen"))).isEqualByComparingTo("251500");
        assertThat(zahl(z.get("erwartet"))).isEqualByComparingTo("249656");
        assertThat(z.get("urteil").asText()).isEqualTo("im_rahmen");
        assertThat(z.get("monate").asText()).isEqualTo("3 von 6");
        assertThat(z.get("satz").asText()).isEqualTo("Oktober 2025 bis März 2026: 3 von 6 Monaten bewertbar, die "
                + "Bezugsbasis endete am 31.12.2025. 251 500 kWh gemessen, 249 656 kWh erwartet — 0,7 %: im Rahmen der "
                + "Bezugsbasis (Summe über drei Monate). Die Bezugsbasis ist vorläufig (1 von 12 Monaten).");
        // Die Seite der Kennzahl: ihr Zeitraum endet mit dem letzten Monat der Fassung - dieselben Summen wie der Kopf.
        JsonNode seite = ruf(w, PFAD + "/" + w.ohneBasis() + "?mit=auswertung").body().at("/auswertung/zeitraum");
        assertThat(seite.get("von").asText()).isEqualTo("2025-10");
        assertThat(seite.get("bis").asText()).isEqualTo("2025-12");
        assertThat(seite.get("monate").asText()).isEqualTo("3 von 3");
        assertThat(seite.get("delta_prozent").asText()).isEqualTo(z.get("delta_prozent").asText());

        // Fassung 2 gilt wieder ab März 2026 (Verhältnis 0,26).
        fassung(w.mandant(), bb, 2, bz1, "verhaeltnis", "2025-01/2025-12", "2026-03-01", null, "0.26", null, null, null,
                null);
        JsonNode wieder = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2026-01&bis=2026-03").body()
                .get("zeitraum");
        assertThat(wieder.get("monate").asText()).isEqualTo("1 von 3");
        assertThat(wieder.get("satz").asText()).isEqualTo("Januar 2026 bis März 2026: 1 von 3 Monaten bewertbar, die "
                + "Bezugsbasis gilt wieder ab März 2026. 100 000 kWh gemessen, 101 400 kWh erwartet — 1,4 %: im Rahmen der "
                + "Bezugsbasis (Summe über einen Monat).");
        JsonNode luecke = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2026-01&bis=2026-02").body()
                .get("zeitraum");
        assertThat(luecke.get("grund").asText()).isEqualTo("basis_beendet");
        assertThat(luecke.get("monate").asText()).isEqualTo("0 von 2");
        assertThat(luecke.get("satz").asText()).isEqualTo("Januar 2026 bis Februar 2026: nicht bewertbar — kein Monat "
                + "mit Vergleich. Die Bezugsbasis endete am 31.12.2025 und gilt wieder ab März 2026.");

        // Die Lücke in der Mitte: vier Monate zählen, alle gegen Fassung 2 (0,26 × 1 270 000 kg = 330 200 kWh).
        Antwort mitte = ruf(w, PFAD + "/" + w.ohneBasis() + "/vergleich?von=2025-10&bis=2026-03");
        JsonNode zm = mitte.body().get("zeitraum");
        assertThat(zm.get("fassung").asInt()).isEqualTo(2);
        assertThat(zm.get("monate").asText()).isEqualTo("4 von 6");
        assertThat(zahl(zm.get("erwartet"))).isEqualByComparingTo("330200");
        assertThat(zm.get("satz").asText()).isEqualTo("Oktober 2025 bis März 2026: 4 von 6 Monaten bewertbar, in 2 "
                + "Monaten gilt keine Fassung der Bezugsbasis. 351 500 kWh gemessen, 330 200 kWh erwartet — 6,5 % mehr: "
                + "schlechter (Summe über vier Monate).");
        int mitErwartet = 0;
        for (JsonNode m : mitte.body().get("monate")) {
            mitErwartet += m.at("/bereinigt/erwartet").isNull() ? 0 : 1;
        }
        assertThat(mitErwartet + " von 6").isEqualTo(zm.get("monate").asText());
    }

    /**
     * Review r3 (Aufwand je Kennzahl): die Auswertung der Liste lädt den Katalog des Mandanten einmal - nicht je Kennzahl
     * und je Dienst neu; ebenso die Leitkachel.
     */
    @Test
    void auswertungDerListeLaedtDenKatalogEinmal() throws Exception {
        Welt w = welt();
        clearInvocations(kennzahlRepo);
        assertThat(ruf(w, PFAD + "?mit=auswertung").status()).isEqualTo(200);
        verify(kennzahlRepo, times(1)).alle();
        verify(kennzahlRepo, times(1)).alleFassungen();
        verify(kennzahlRepo, times(1)).alleEingaenge();
    }

    /**
     * Review r3 (§10.8 „ein Urteil, eine Ableitung“): die Leitkachel der Übersicht urteilt auf der Uhr der Kennzahlen -
     * hier gestellt auf den 15.04.2026 wie die Bühne der Prüfumgebung - über denselben Monat wie die Karte, nicht über
     * den letzten Monat der echten Zeit. Das fällige, noch nicht bewertete Energieziel 2025 verdrängt das laufende 2026
     * weder an der Karte noch an der Kachel, und die Liste nennt dieselbe Leitkennzahl.
     */
    @Test
    void leitkachelUndKarteUrteilenAufDerUhrDerKennzahlenUeberDasLaufendeZiel() throws Exception {
        Welt w = welt();
        UUID bb1 = root.queryForObject("SELECT id FROM bezugsbasis WHERE kennzahl_id = ?", UUID.class, w.kz4());
        ziel(w, w.kz4(), bb1, "EZ-2025-0001", "-3.0", "2025-11/2025-12");
        ziel(w, w.kz4(), bb1, "EZ-2026-0001", "-2.5", "2026-01/2026-12");

        Antwort liste = ruf(w, PFAD + "?mit=auswertung");
        assertThat(liste.status()).as(liste.text()).isEqualTo(200);
        JsonNode karte = kennzahlIn(liste.body(), "KZ-0004").get("auswertung");
        Antwort kpis = ruf(w, "/api/v1/portfolio/kpis");
        assertThat(kpis.status()).as(kpis.text()).isEqualTo(200);
        JsonNode leit = kpis.body().get("leit");

        assertThat(liste.body().get("leitkennzahl").asText()).isEqualTo(w.kz4().toString());
        assertThat(leit.get("kennzeichen").asText()).isEqualTo("KZ-0004");
        // März 2026: der letzte abgeschlossene Monat auf der Uhr der Kennzahlen (die echte Zeit läge Monate später).
        assertThat(karte.get("monat").asText()).isEqualTo("2026-03");
        assertThat(String.format("%d-%02d", leit.get("jahr").asInt(), leit.get("monat").asInt()))
                .isEqualTo(karte.at("/wert/periode").asText()).isEqualTo("2026-03");
        // Die Kachel trägt den Wert als JSON-Zahl (der Test liest sie als double), die Karte als exakten Text.
        assertThat(zahl(leit.get("wert"))).isCloseTo(zahl(karte.at("/wert/wert")), within(new BigDecimal("1e-12")));
        assertThat(leit.get("urteil").asText()).isEqualTo(karte.at("/vergleich/urteil").asText())
                .isEqualTo("nicht_anwendbar");
        // Das laufende Ziel 2026 steht an Karte und Kachel - nicht das fällige 2025 mit der früheren Zielperiode.
        assertThat(karte.at("/energieziel/kennzeichen").asText()).isEqualTo("EZ-2026-0001");
        assertThat(leit.at("/ziel_stand/kennzeichen").asText()).isEqualTo("EZ-2026-0001");
        assertThat(zahl(leit.get("ziel_prozent"))).isEqualByComparingTo("-2.5");
        assertThat(leit.get("ziel_wortlaut").asText()).isEqualTo("EZ-2026-0001: 2,5 % weniger");
        // Trend des März (100.000 / 390.000) gegen den Februar (81.500 / 305.000): −4,0 %.
        assertThat(zahl(leit.get("trend_prozent"))).isEqualByComparingTo("-4.0");
        // Die Seite der Kennzahl nennt dieselbe Leitkennzahl (Stern) - KZ-0006 hat kein Ziel und führt nicht.
        assertThat(ruf(w, PFAD + "/" + w.kz4() + "?mit=auswertung").body().get("leitkennzahl").asBoolean()).isTrue();
        JsonNode kz6 = ruf(w, PFAD + "/" + w.kz6() + "?mit=auswertung").body();
        assertThat(kz6.get("leitkennzahl").asBoolean()).isFalse();
        assertThat(ruf(w, PFAD + "/" + w.kz4()).body().has("leitkennzahl")).isFalse();
    }

    /**
     * Ein offenes Energieziel an der Kennzahl, direkt geschrieben (Muster {@code ManagementbewertungVorlageApiTest}) -
     * angelegt am 15.10.2025, vor beiden Zielperioden und vor dem Beginn von Fassung 2.
     */
    private static void ziel(Welt w, UUID kennzahl, UUID basis, String kennzeichen, String prozent, String periode) {
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) VALUES (?, 'IK', 'benutzer', "
                + "'Ines Kaltenbach', 'aktiv') ON CONFLICT DO NOTHING", w.mandant());
        root.update("INSERT INTO energieziel (tenant_id, kennzeichen, kennzahl_id, bezugsbasis_id, fassung, "
                + "zielwert_prozent, zielperiode, wortlaut, begruendung, verantwortlich_sub, verantwortlich_name, "
                + "verantwortlich_konto, actor_sub, actor_name, actor_rolle, actor_art, angelegt_am) VALUES (?, ?, ?, ?, 2, "
                + "?, ?, ?, 'Beschluss der Managementbewertung.', 'IK', 'Ines Kaltenbach', 'benutzer', 'IK', "
                + "'Ines Kaltenbach', 'energiemanager', 'kunde', '2025-10-15T09:00:00Z')", w.mandant(), kennzeichen,
                kennzahl, basis, new BigDecimal(prozent), periode,
                kennzeichen + ": " + prozent.substring(1).replace('.', ',') + " % weniger");
    }

    private static JsonNode kennzahlIn(JsonNode liste, String kennzeichen) {
        for (JsonNode k : liste.get("kennzahlen")) {
            if (kennzeichen.equals(k.get("kennzeichen").asText())) {
                return k;
            }
        }
        throw new AssertionError(kennzeichen + " fehlt in " + liste);
    }

    // ================================================================================ Welt

    private Welt welt() throws Exception {
        int nr = NR.incrementAndGet();
        UUID t = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class, "Vergleich #" + nr);
        UUID u = root.queryForObject("INSERT INTO unternehmen (tenant_id, name, zeitzone) VALUES (?, ?, 'Europe/Berlin') "
                + "RETURNING id", UUID.class, t, "Kunststoffwerk Ahrenberg GmbH");
        UUID st1 = root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, zeitzone, "
                + "zustand) VALUES (?, ?, 'Werk Ahrenberg', 'ST-1', 'Europe/Berlin', 'aktiv') RETURNING id", UUID.class, t, u);
        UUID g2 = root.queryForObject("INSERT INTO ort (tenant_id, art, name, kurzzeichen, zustand) VALUES (?, 'gebaeude', "
                + "'Halle 2', 'G-2', 'aktiv') RETURNING id", UUID.class, t);
        root.update("INSERT INTO ort_zuordnung (tenant_id, ort_id, eltern_standort_id, gueltig_ab) VALUES (?, ?, ?, "
                + "'2020-01-01')", t, g2, st1);
        for (String ms : List.of("MS-20", "MS-21")) {
            UUID id = root.queryForObject("INSERT INTO messstelle (tenant_id, kennzeichen, name, art, medium, groesse, "
                    + "richtung, einheit, wertart) VALUES (?, ?, ?, 'gemessen', 'Strom', 'Wirkenergie', 'Bezug', 'kWh', "
                    + "'Zählerstand') RETURNING id", UUID.class, t, ms, "Messstelle " + ms);
            root.update("INSERT INTO messstelle_ort (tenant_id, messstelle_id, ort_id, standort_id, gueltig_ab) "
                    + "VALUES (?, ?, ?, NULL, '2020-01-01')", t, id, g2);
        }
        UUID bz1 = root.queryForObject("INSERT INTO bezugsgroesse (tenant_id, kennzeichen, name, wertart, einheit, "
                + "periode_art, geltung_art, ort_id) VALUES (?, 'BZ-1', 'Produktionsmenge Spritzguss', 'periodenwert', "
                + "'kg', 'monat', 'gebaeude', ?) RETURNING id", UUID.class, t, g2);
        // BZ-8 wie das Wetter-Archiv sie führt (IP-12b): Gradtagzahl am Standort, an die bezogene Temperatur gebunden.
        UUID bz8 = root.queryForObject("INSERT INTO bezugsgroesse (tenant_id, kennzeichen, name, wertart, einheit, "
                + "periode_art, geltung_art, standort_id, art) VALUES (?, 'BZ-8', 'Gradtagzahl Werk', 'periodenwert', 'Kd', "
                + "'monat', 'standort', ?, 'gradtagzahl') RETURNING id", UUID.class, t, st1);
        root.update("INSERT INTO bezugsgroesse_wetterbezug (tenant_id, bezugsgroesse_id, von, actor_name, actor_art) "
                + "VALUES (?, ?, '2024-11-01', 'Jonas Wendlinger', 'kunde')", t, bz8);
        Welt ohne = new Welt(t, g2, null, null, null);
        UUID kz4 = kennzahl(ohne, "KZ-0004", e("zaehler", "messstelle", "MS-20"), e("nenner", "bezugsgroesse", "BZ-1"));
        UUID kz6 = kennzahl(ohne, "KZ-0006", e("zaehler", "messstelle", "MS-21"), e("nenner", "bezugsgroesse", "BZ-8"));
        UUID kz7 = kennzahl(ohne, "KZ-0007", e("zaehler", "messstelle", "MS-21"), e("nenner", "bezugsgroesse", "BZ-1"));
        Welt w = new Welt(t, g2, kz4, kz6, kz7);

        // Die Monate von R2/R11 und März 2026 (R4); dazu Oktober 2025 als Vormonat und für Fassung 1.
        String[][] spritzguss = {{"2025-10-01", "88000", "310000"}, {"2025-11-01", "85500", "320000"},
            {"2025-12-01", "78000", "250000"}, {"2026-01-01", "78000", "300000"}, {"2026-02-01", "81500", "305000"},
            {"2026-03-01", "100000", "390000"}};
        for (String[] m : spritzguss) {
            monat(w, kz4, "MS-20", bz1, "BZ-1", "kg", m[0], m[1], m[2]);
            monat(w, kz7, "MS-21", null, "BZ-1", "kg", m[0], m[1], m[2]);
        }
        monat(w, kz6, "MS-21", bz8, "BZ-8", "Kd", "2026-01-01", "1930", "480");

        TenantContext.set(t);
        UUID bb1 = basis(w, kz4);
        fassung(t, bb1, 1, bz1, "verhaeltnis", "2024-10/2024-10", "2024-11-01", "2025-10-31", "0.2837", null, null, null,
                null);
        fassung(t, bb1, 2, bz1, "regression_eine_variable", "2024-11/2025-10", "2025-11-01", null, "0.2685",
                "{\"a\": 10523, \"b\": 0.2343}", "0.8", "254000", "341000");
        UUID bb2 = basis(w, kz6);
        fassung(t, bb2, 1, bz8, "gradtage", "2024-11/2025-10", "2025-11-01", null, "4.2465",
                "{\"a\": 119, \"b\": 3.8}", "4.6", null, null);
        TenantContext.clear();
        return w;
    }

    /** Eine Monatszeile der Kennzahl, wie der Rechenlauf sie schreibt (Version 1), und der Bezugsgrößen-Wert (Fassung 1). */
    private static void monat(Welt w, UUID kennzahl, String ms, UUID bz, String bzKennzeichen, String bzEinheit,
            String erster, String zaehlerText, String nennerText) throws Exception {
        // BZ-8 ist bezogen: der Rechenlauf erbt ihr Kennzeichen in die Kennzahl (IP-12b, Rang 54).
        String kennzeichen = "BZ-8".equals(bzKennzeichen) ? MAPPER.writeValueAsString(List.of(BEZOGEN)) : "[]";
        monat(w, kennzahl, ms, bz, bzKennzeichen, bzEinheit, erster, zaehlerText, nennerText, "vollständig", null,
                kennzeichen);
    }

    /** Wie oben, mit Mengen-Zustand, Richtung (Q3: nur bei unvollständig) und den Kennzeichen des Kennzahl-Werts. */
    private static void monat(Welt w, UUID kennzahl, String ms, UUID bz, String bzKennzeichen, String bzEinheit,
            String erster, String zaehlerText, String nennerText, String mengeZustand, String richtung,
            String kennzeichen) throws Exception {
        LocalDate von = LocalDate.parse(erster);
        LocalDate bis = von.plusMonths(1).minusDays(1);
        BigDecimal zaehler = new BigDecimal(zaehlerText);
        BigDecimal nenner = new BigDecimal(nennerText);
        Timestamp am = Timestamp.from(von.plusMonths(1).atStartOfDay().toInstant(ZoneOffset.UTC).plusSeconds(7200));
        UUID fassung = root.queryForObject("SELECT id FROM kennzahl_fassung WHERE kennzahl_id = ? AND nummer = 1",
                UUID.class, kennzahl);
        UUID wert = UUID.randomUUID();
        root.update("INSERT INTO kennzahl_wert (id, tenant_id, kennzahl_id, periode_art, periode_von, periode_bis, zeitzone, "
                + "version, wert, zaehler, nenner, menge_zustand, richtung, kennzeichen, zustand, endgueltig_ab, "
                + "definition_fassung_id, berechnet_am) VALUES (?, ?, ?, 'monat', ?, ?, 'Europe/Berlin', 1, ?, ?, ?, "
                + "?, ?, ?::jsonb, 'endgueltig', ?, ?, ?)", wert, w.mandant(), kennzahl, Date.valueOf(von),
                Date.valueOf(bis), zaehler.divide(nenner, 20, RoundingMode.HALF_UP), zaehler, nenner, mengeZustand,
                richtung, kennzeichen, am, fassung, am);
        root.update("INSERT INTO kennzahl_wert_eingang (tenant_id, wert_id, kennzahl_id, position, rolle, art, objekt, "
                + "messstelle_id, wert, einheit, menge_zustand, version) VALUES (?, ?, ?, 0, 'zaehler', 'messstelle', "
                + "?, (SELECT id FROM messstelle WHERE tenant_id = ? AND kennzeichen = ?), ?, 'kWh', ?, 1)",
                w.mandant(), wert, kennzahl, ms, w.mandant(), ms, zaehler, mengeZustand);
        root.update("INSERT INTO kennzahl_wert_eingang (tenant_id, wert_id, kennzahl_id, position, rolle, art, objekt, "
                + "bezugsgroesse_id, wert, einheit, menge_zustand, fassung) VALUES (?, ?, ?, 1, 'nenner', 'bezugsgroesse', "
                + "?, (SELECT id FROM bezugsgroesse WHERE tenant_id = ? AND kennzeichen = ?), ?, ?, 'vollständig', 1)",
                w.mandant(), wert, kennzahl, bzKennzeichen, w.mandant(), bzKennzeichen, nenner, bzEinheit);
        if (bz != null && "BZ-8".equals(bzKennzeichen)) {
            // Bezogen wie der Abruf des Wetter-Archivs schreibt (Herkunft, Quelle, Abrufzeit, Kennzeichen).
            root.update("INSERT INTO bezugsgroesse_wert (tenant_id, bezugsgroesse_id, wertart, einheit, periode_art, "
                    + "periode_von, periode_bis, zeitzone, fassung, vorgang, status, betrag, herkunft_art, kennzeichen, "
                    + "actor_name, actor_art, bezug_quelle, abgerufen_am, bezug_herkunft) VALUES (?, ?, 'periodenwert', ?, "
                    + "'monat', ?, ?, 'Europe/Berlin', 1, 'erstwert', 'wirksam', ?, 'bezogen', ?::jsonb, 'Wetter-Archiv', "
                    + "'voltpilot', 'Open-Meteo-Archiv', ?, ?::jsonb)", w.mandant(), bz, bzEinheit, Date.valueOf(von),
                    Date.valueOf(bis), nenner, MAPPER.writeValueAsString(List.of(BEZOGEN)),
                    Timestamp.from(Instant.parse("2026-02-01T02:00:00Z")),
                    "{\"zustand\": \"vollständig\", \"tage\": 31, \"tage_erwartet\": 31}");
        } else if (bz != null) {
            root.update("INSERT INTO bezugsgroesse_wert (tenant_id, bezugsgroesse_id, wertart, einheit, periode_art, "
                    + "periode_von, periode_bis, zeitzone, fassung, vorgang, status, betrag, herkunft_art, actor_sub, "
                    + "actor_name, actor_rolle, actor_art) VALUES (?, ?, 'periodenwert', ?, 'monat', ?, ?, 'Europe/Berlin', "
                    + "1, 'erstwert', 'wirksam', ?, 'eingabe', 'IK', 'Ines Kaltenbach', 'energiemanager', 'kunde')",
                    w.mandant(), bz, bzEinheit, Date.valueOf(von), Date.valueOf(bis), nenner);
        }
    }

    /** Die Bezugsbasis über die Route von IP-7 (BB-…, Verantwortliche der Kennzahl). */
    private UUID basis(Welt w, UUID kennzahl) throws Exception {
        MvcResult r = mvc.perform(request(HttpMethod.POST, PFAD + "/" + kennzahl + "/bezugsbasen").with(ines(w))
                .contentType(MediaType.APPLICATION_JSON)).andReturn();
        assertThat(r.getResponse().getStatus()).as(r.getResponse().getContentAsString()).isEqualTo(201);
        return UUID.fromString(MAPPER.readTree(r.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .get("id").asText());
    }

    /** Eine freigegebene Fassung, direkt geschrieben (Freigabe-Route IP-8); Fassung 1 von BB-0001 ist beendet. */
    private static void fassung(UUID t, UUID basis, int nummer, UUID bz, String methode, String referenzperiode,
            String giltAb, String giltBis, String basiswert, String koeffizienten, String streuung, String von,
            String bis) {
        UUID f = root.queryForObject("INSERT INTO bezugsbasis_fassung (tenant_id, bezugsbasis_id, fassung, referenzperiode, "
                + "methode, datenlage, gilt_ab, gilt_bis, beendet_am, beendet_grund, toleranz_prozent, anpassungsgruende, "
                + "begruendung, basiswert, koeffizienten, streuung_prozent, actor_sub, actor_name, actor_rolle, actor_art, "
                + "freigabe_status, freigabe_sub, freigabe_name, freigabe_rolle, freigabe_art, freigabe_am, freigegeben_am) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 2.0, ?::text[], 'Freigabe im Vergleichs-Test.', ?, ?::jsonb, ?, "
                + "'IK', 'Ines Kaltenbach', 'energiemanager', 'kunde', 'freigegeben', 'IK', 'Ines Kaltenbach', "
                + "'energiemanager', 'kunde', now(), now()) RETURNING id", UUID.class, t, basis, nummer, referenzperiode,
                methode, nummer == 1 && "verhaeltnis".equals(methode) ? "vorlaeufig" : "vollstaendig",
                Date.valueOf(giltAb), giltBis == null ? null : Date.valueOf(giltBis),
                giltBis == null ? null : Timestamp.from(HEUTE), giltBis == null ? null : "Fassung 2 ersetzt das Verhältnis.",
                nummer > 1 ? "{referenzperiode_vervollstaendigt}" : "{}", new BigDecimal(basiswert), koeffizienten,
                streuung == null ? null : new BigDecimal(streuung));
        root.update("INSERT INTO bezugsbasis_variable (tenant_id, fassung_id, position, bezugsgroesse_id, "
                + "bezugsgroesse_fassung, spannweite_von, spannweite_bis) VALUES (?, ?, 1, ?, 1, ?, ?)", t, f, bz,
                von == null ? null : new BigDecimal(von), bis == null ? null : new BigDecimal(bis));
    }

    @SafeVarargs
    private UUID kennzahl(Welt w, String kennzeichen, Map<String, Object>... eingaenge) throws Exception {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("kennzeichen", kennzeichen);
        m.put("name", kennzeichen + " quotient");
        m.put("rechenform", "quotient");
        m.put("geltung_art", "gebaeude");
        m.put("geltung_id", w.g2().toString());
        m.put("eingaenge", List.of(eingaenge));
        MvcResult r = mvc.perform(request(HttpMethod.POST, PFAD).with(ines(w)).contentType(MediaType.APPLICATION_JSON)
                .content(MAPPER.writeValueAsString(m))).andReturn();
        assertThat(r.getResponse().getStatus()).as(kennzeichen + " " + r.getResponse().getContentAsString())
                .isEqualTo(201);
        return UUID.fromString(MAPPER.readTree(r.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .get("id").asText());
    }

    private static Map<String, Object> e(String rolle, String art, String kennzeichen) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("rolle", rolle);
        m.put("art", art);
        m.put("kennzeichen", kennzeichen);
        return m;
    }

    private static org.springframework.test.web.servlet.request.RequestPostProcessor ines(Welt w) {
        return jwt().jwt(j -> {
            j.subject("sub-ines-" + w.mandant());
            j.claim("preferred_username", "Ines Kaltenbach");
            j.claim("tenant_id", w.mandant().toString());
        });
    }

    /** Die Zahlen des Vergleichs sind JSON-Texte (exakte Dezimalen, §16) — {@code decimalValue()} gäbe auf Text 0. */
    private static BigDecimal zahl(JsonNode n) {
        return new BigDecimal(n.asText());
    }

    private Antwort ruf(Welt w, String pfad) throws Exception {
        MvcResult r = mvc.perform(request(HttpMethod.GET, pfad).with(ines(w))).andReturn();
        String text = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        return new Antwort(r.getResponse().getStatus(), text.isEmpty() ? NullNode.getInstance() : MAPPER.readTree(text),
                text);
    }

}
