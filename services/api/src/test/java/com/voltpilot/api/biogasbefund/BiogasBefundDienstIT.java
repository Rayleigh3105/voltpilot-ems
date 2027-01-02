package com.voltpilot.api.biogasbefund;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Eimer;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Fassung;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Jungster;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.GeraetRepository.Teil;
import com.voltpilot.api.ueberwachung.BiogasBefundWerteLeser;
import com.voltpilot.api.ueberwachung.WerteKatalog;
import com.voltpilot.api.ueberwachung.WerteLeser;
import com.voltpilot.api.web.dto.LageDto;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der Biogas-Befund-Dienst von den Registerwerten bis zur Meldung (VOE-293 Teil bhkw-befunde): ein Motor steht und
 * der Befund öffnet, bei laufendem Motor endet er, die Meldung des Lesers sagt es. Dazu die Stopps, die der Auftrag
 * nicht als Halt zählt (Abruf des Direktvermarkters, Störung mit Soll 0), und dass ein Befund ohne Bewertung nie als
 * Entwarnung gelesen wird.
 *
 * <p>Ersatz: Die Registerwerte kommen aus einem Stand, den der Test setzt (die Schlüssel sind die echten des
 * Registerbilds v1); ein echter Verlauf einer Engelhardt-Steuerung liegt dem Repository nicht bei.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class BiogasBefundDienstIT {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    /** 12:00:30 UTC = 13:00 Uhr in Berlin (Winterzeit). */
    private static final Instant JETZT = Instant.parse("2026-12-23T12:00:30Z");
    private static final String TE = "erzeuger.te[1].";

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
        // Der Takt läuft nur, wenn ein Test ihn ruft.
        registry.add("voltpilot.ueberwachung.enabled", () -> "false");
        registry.add("voltpilot.biogas-befund.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    BiogasBefundWerteLeser leser;
    @Autowired
    WerteKatalog katalog;
    @Autowired
    com.voltpilot.api.ueberwachung.UeberwachungsService ueberwachung;
    @MockitoBean
    LageDienst lage;
    @MockitoBean
    AnlagensteuerungRepository steuerungen;

    /** Der Zeitpunkt des laufenden Takts: die Steuerung meldet jeden Wert vor zehn Sekunden. */
    private Instant uhr = JETZT;

    private static JdbcTemplate root;

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
    }

    /** Der Stand der Steuerung: jüngste Werte und Minutenreihen je Punktschlüssel. */
    private static final class Stand {
        final Map<String, Double> jetzt = new HashMap<>();
        final Map<String, Function<Instant, Double>> reihe = new HashMap<>();
        /** Alter des jüngsten Werts je Punkt in Sekunden; ohne Eintrag 10. */
        final Map<String, Long> alterS = new HashMap<>();

        Stand motor(int zustand, long tBits, double sollW) {
            return motor(1, zustand, tBits, sollW);
        }

        Stand motor(int te, int zustand, long tBits, double sollW) {
            String p = "erzeuger.te[" + te + "].";
            jetzt.put(p + "t_zustand", (double) zustand);
            jetzt.put(p + "t_bits", (double) tBits);
            jetzt.put(p + "t_p_soll_w", sollW);
            reihe.put(p + "t_zustand", m -> (double) zustand);
            return this;
        }

        /** Ein Wert des Biogas-Bilds ({@code biogas.gas.<name>}), jetzt und in jeder Minute der Reihe. */
        Stand gas(String name, double wert) {
            jetzt.put("biogas.gas." + name, wert);
            reihe.put("biogas.gas." + name, m -> wert);
            return this;
        }

        Stand anlage(long aBits, Double fuellstand) {
            jetzt.put("erzeuger.a.a_bits", (double) aBits);
            jetzt.put("erzeuger.a.a_gueltig", fuellstand == null ? 0.0 : 16.0);
            jetzt.put("erzeuger.a.p_installiert_kw", 400.0);
            jetzt.put("erzeuger.wirkung.quelle_p", 0.0);
            jetzt.put("erzeuger.wirkung.p_grenze_w", 0.0);
            reihe.put("erzeuger.a.a_bits", m -> (double) aBits);
            if (fuellstand != null) {
                jetzt.put("erzeuger.a.speicher_fuellstand", fuellstand);
                reihe.put("erzeuger.a.speicher_fuellstand", m -> fuellstand);
            }
            return this;
        }
    }

    /** Die Motorgrenze für Schwefelwasserstoff, die der Betreiber eingetragen hat; {@code null} = nicht eingetragen. */
    private Integer h2sGrenze;

    /** Die eingebauten Motoren der Steuerung, je Lauf neu gelesen: ein Test kann sie zwischen zwei Läufen umbenennen. */
    private List<Teil> motoren = List.of(motor(1, "BHKW 1"));

    /** Ein BHKW-Motor, wie der Assistent ihn anlegt: der Typ steht im Bild, die Bezeichnung ist frei. */
    private static Teil motor(int te, String bezeichnung) {
        return new Teil(UUID.randomUUID(), UUID.randomUUID(), "einheit", te, bezeichnung, "MAN E0836LE", null, JETZT,
                null, te, "bhkw_motor", BigDecimal.valueOf(400), null, "MAN E0836LE");
    }

    private record Welt(UUID mandant, UUID site, BiogasBefundDienst dienst) {}

    private Welt welt(Stand[] stand) {
        UUID t = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class,
                "Biogas " + UUID.randomUUID());
        UUID s = root.queryForObject("INSERT INTO site (tenant_id, name, latitude, longitude, bidding_zone) "
                + "VALUES (?, 'Hof Engelhardt', 48.7, 12.6, 'DE-LU') RETURNING id", UUID.class, t);
        UUID geraet = UUID.randomUUID();
        UUID entity = UUID.randomUUID();
        BiogasBefundRepository spy = new BiogasBefundRepository(jdbc) {
            @Override
            public List<UUID> anlagenMitBhkw() {
                return List.of(s);
            }

            @Override
            public Integer h2sGrenzePpm(UUID geraetId) {
                return h2sGrenze;
            }
        };
        when(steuerungen.steuerungen(s)).thenReturn(List.of(new Steuerung(geraet, s, "SPS", null, null, null, null,
                JETZT, entity, null, null, null, null)));
        when(steuerungen.einheiten(geraet)).thenAnswer(inv -> motoren);
        when(steuerungen.fassung(geraet)).thenReturn(Optional.of(new Fassung(UUID.randomUUID(), "erzeuger_v1", 3000,
                3, "w", 1, "biogas", null, "[]", 60, null, JETZT)));
        when(steuerungen.juengste(any(), any(), any())).thenAnswer(inv -> {
            List<String> keys = inv.getArgument(2);
            List<Jungster> out = new ArrayList<>();
            for (String k : keys) {
                Double v = stand[0].jetzt.get(k);
                if (v != null) {
                    out.add(new Jungster(k, uhr.minusSeconds(stand[0].alterS.getOrDefault(k, 10L)), BigDecimal.valueOf(v), "good"));
                }
            }
            return out;
        });
        when(steuerungen.verlauf(any(), any(), any(), any(), any(), org.mockito.ArgumentMatchers.anyInt(),
                org.mockito.ArgumentMatchers.anyBoolean())).thenAnswer(inv -> {
            List<String> keys = inv.getArgument(2);
            Instant von = inv.getArgument(3);
            Instant bis = inv.getArgument(4);
            List<Eimer> out = new ArrayList<>();
            for (String k : keys) {
                Function<Instant, Double> f = stand[0].reihe.get(k);
                for (Instant m = von; m.isBefore(bis); m = m.plus(1, ChronoUnit.MINUTES)) {
                    Double v = f == null ? null : f.apply(m);
                    if (v != null) {
                        BigDecimal d = BigDecimal.valueOf(v);
                        out.add(new Eimer(k, m, d, d, d, d, 1));
                    }
                }
            }
            return out;
        });
        root.update("INSERT INTO measurement_point (id, tenant_id, site_id, role, label, control, entity_type, "
                + "capabilities, guard_config) VALUES (?, ?, ?, 'anlagensteuerung', 'SPS', FALSE, 'anlagensteuerung', "
                + "'{}'::jsonb, '{}'::jsonb)", entity, t, s);
        root.update("INSERT INTO device (tenant_id, site_id, external_ref, status) VALUES (?, ?, ?, 'online')", t, s,
                "edge-" + UUID.randomUUID());
        when(lage.fuer(any())).thenReturn(new LageDto("aktuell", JETZT, JETZT, JETZT, null, null, null, null, null));
        return new Welt(t, s, new BiogasBefundDienst(spy, steuerungen, lage));
    }

    /** Ein guter Wert des Biogas-Bilds in der Messreihe der Anlagensteuerung, wie ihn die Box liefern würde. */
    private void belege(Welt w, String punkt, Instant zeit) {
        belege(w, punkt, zeit, 1);
    }

    private void belege(Welt w, String punkt, Instant zeit, double wert) {
        UUID punktId = root.queryForObject("SELECT id FROM measurement_point WHERE site_id = ? "
                + "AND entity_type = 'anlagensteuerung'", UUID.class, w.site());
        UUID geraet = root.queryForObject("SELECT id FROM device WHERE site_id = ?", UUID.class, w.site());
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, entity_id, "
                + "point_key, raw_numeric, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'good', 'test', 1, 'gauge', 300)",
                java.sql.Timestamp.from(zeit), java.sql.Timestamp.from(zeit), w.mandant(), w.site(), geraet, punktId,
                punkt, wert);
    }

    private void lauf(Welt w, Instant jetzt) {
        uhr = jetzt;
        TenantContext.set(w.mandant());
        try {
            w.dienst().lauf(jetzt);
        } finally {
            TenantContext.clear();
        }
    }

    private WerteLeser.Lesung lies(Welt w, String wertart, Instant jetzt) {
        TenantContext.set(w.mandant());
        try {
            return leser.lese(katalog.eintrag(wertart), WerteLeser.Bezug.anlage(w.site()), jetzt);
        } finally {
            TenantContext.clear();
        }
    }

    private List<String> arten(Welt w) {
        return root.queryForList("SELECT art FROM biogas_befund WHERE site_id = ? AND zustand = 'offen' ORDER BY art",
                String.class, w.site());
    }

    @Test
    void motorStehtOhneGasspeicherSignal_oeffnetUndEndetWennErWiederLaeuft() {
        Stand st = new Stand().motor(1, 3, 400_000).anlage(0, null);
        Welt w = welt(new Stand[] {st});

        lauf(w, JETZT);

        assertThat(arten(w)).containsExactly("motor_steht_ohne_grund");
        WerteLeser.Lesung l = lies(w, "biogas.motor_steht_ohne_grund", JETZT);
        assertThat(l.zustandswort()).isEqualTo("steht_ohne_grund");
        assertThat(l.text()).startsWith("BHKW 1 steht seit dem 23.12., 12:55 Uhr ohne erkannten Grund");
        assertThat(lies(w, "biogas.motor_steht", JETZT).zustandswort()).as("die andere Art ist ok").isEqualTo("ok");

        st.motor(2, 3, 400_000);
        lauf(w, JETZT.plusSeconds(120));

        assertThat(arten(w)).isEmpty();
        assertThat(lies(w, "biogas.motor_steht_ohne_grund", JETZT.plusSeconds(120)).zustandswort()).isEqualTo("ok");
    }

    /**
     * Fehlerbehebung (Befund nannte den Motor nach dem Typ aus dem Bild): zwei Motoren gleichen Typs ohne
     * Bezeichnung. Befund und Meldung nennen den stehenden so wie seine Motorzeile im Portal („Motor 2“), nicht nach
     * dem Typ aus dem Bild, der beide gleich nennen würde.
     */
    @Test
    void zweiMotorenGleichenTyps_befundUndMeldungNennenDenStehendenWieDieMotorzeile() {
        motoren = List.of(motor(1, null), motor(2, null));
        Welt w = welt(new Stand[] {new Stand().motor(1, 2, 3, 400_000).motor(2, 1, 3, 400_000).anlage(0, 62.0)});

        lauf(w, JETZT);

        assertThat(root.queryForList("SELECT einheit_nr, einheit_name FROM biogas_befund WHERE site_id = ? "
                + "AND zustand = 'offen' AND art = 'motor_steht'", w.site()))
                .containsExactly(Map.of("einheit_nr", 2, "einheit_name", "Motor 2"));
        assertThat(lies(w, "biogas.motor_steht", JETZT).text())
                .startsWith("Motor 2 steht seit dem 23.12., 12:55 Uhr, obwohl Gas da ist (Gasspeicher 62 %).");
    }

    /**
     * Fehlerbehebung (Befund nannte den Motor nach dem Typ aus dem Bild): ein offener Befund trägt nach dem nächsten
     * Lauf den Namen, den das Portal dem Motor gerade gibt - auch einer, den der Dienst vor dieser Regel mit dem Typ
     * aus dem Bild geöffnet hat, und nach einem Umbenennen.
     */
    @Test
    void offenerBefund_traegtNachDemNaechstenLaufDenAktuellenNamen() {
        motoren = List.of(motor(1, null));
        Welt w = welt(new Stand[] {new Stand().motor(1, 3, 400_000).anlage(0, 62.0)});
        lauf(w, JETZT);
        // So stand der Befund in der Tabelle, solange der Dienst einen Motor ohne Bezeichnung nach seinem Typ nannte.
        root.update("UPDATE biogas_befund SET einheit_name = 'MAN E0836LE' WHERE site_id = ?", w.site());

        lauf(w, JETZT.plusSeconds(60));
        assertThat(lies(w, "biogas.motor_steht", JETZT.plusSeconds(60)).text()).startsWith("Motor 1 steht seit dem 23.12., 12:55 Uhr");

        motoren = List.of(motor(1, "BHKW Nord"));
        lauf(w, JETZT.plusSeconds(120));
        assertThat(root.queryForObject("SELECT einheit_name FROM biogas_befund WHERE site_id = ? AND zustand = 'offen'",
                String.class, w.site())).isEqualTo("BHKW Nord");
        assertThat(lies(w, "biogas.motor_steht", JETZT.plusSeconds(120)).text()).startsWith("BHKW Nord steht seit dem 23.12., 12:55 Uhr");
    }

    @Test
    void motorStehtMitGas_nenntVerlustSollMalDauerSeitBeginn() {
        Welt w = welt(new Stand[] {new Stand().motor(1, 3, 400_000).anlage(0, 62.0)});

        lauf(w, JETZT);
        lauf(w, JETZT.plus(10, ChronoUnit.MINUTES));

        assertThat(arten(w)).containsExactly("motor_steht");
        // Beginn 11:55 UTC (fünf Minuten vor dem ersten Lauf um 12:00), Stand 12:10: 15 Minuten x 400 kW / 60 = 100 kWh.
        assertThat(root.queryForObject("SELECT verlust_kwh FROM biogas_befund WHERE site_id = ?", Double.class,
                w.site())).isEqualTo(100.0);
        assertThat(lies(w, "biogas.motor_steht", JETZT).text()).contains("obwohl Gas da ist (Gasspeicher 62 %)");
    }

    // Befund der Prüfung zu VOE-598: Zeit, in der Wartung oder Netzbetreiber den Motor hielten, ist kein Stillstand.
    @Test
    void motorBleibtNachWartungAus_derBeginnLiegtNachDemLetztenHalt() {
        Welt w = welt(new Stand[] {new Stand().motor(0, 3, 400_000).anlage(0, 62.0)});
        Instant von = JETZT.minus(4, ChronoUnit.DAYS);
        verlauf(w, "erzeuger.te[1].t_zustand", von, JETZT, "0");
        // Motorbit 6 (Wartung) bis 20.12. 09:00 UTC, danach eine Grenze des Netzbetreibers von 10 bis 11 Uhr.
        verlauf(w, "erzeuger.te[1].t_bits", von, JETZT, "CASE WHEN g.m < '2026-12-20T09:00:00Z' THEN 67 ELSE 3 END");
        String begrenzt = "g.m >= '2026-12-20T10:00:00Z' AND g.m < '2026-12-20T11:00:00Z'";
        verlauf(w, "erzeuger.wirkung.quelle_p", von, JETZT, "CASE WHEN " + begrenzt + " THEN 1 ELSE 0 END");
        verlauf(w, "erzeuger.wirkung.p_grenze_w", von, JETZT, "0");

        lauf(w, JETZT);

        assertThat(root.queryForObject("SELECT seit FROM biogas_befund WHERE site_id = ?", java.sql.Timestamp.class,
                w.site()).toInstant()).isEqualTo(Instant.parse("2026-12-20T11:00:30Z"));
        assertThat(lies(w, "biogas.motor_steht", JETZT).text()).startsWith("BHKW 1 steht seit dem 20.12., 12:00 Uhr");
    }

    @Test
    void abrufDesDirektvermarktersHaeltDenMotorNicht() {
        // t_bits 11 = Werte gültig, Soll gültig, dv_aktiv (Bit 3): der Direktvermarkter ruft ab und der Motor steht.
        Welt w = welt(new Stand[] {new Stand().motor(1, 11, 400_000).anlage(0, 62.0)});

        lauf(w, JETZT);

        assertThat(arten(w)).containsExactly("motor_steht");
    }

    @Test
    void stoerungMitSollNull_bleibtBefundOhneVerlust() {
        // Die Steuerung setzt das Soll bei einer Störung auf 0 (zustand 4, Bit 4 gesetzt).
        Welt w = welt(new Stand[] {new Stand().motor(4, 19, 0).anlage(0, 62.0)});

        lauf(w, JETZT);

        assertThat(arten(w)).containsExactly("motor_steht");
        assertThat(root.queryForObject("SELECT verlust_kwh FROM biogas_befund WHERE site_id = ?", Double.class,
                w.site())).as("unbekannt ist keine 0 kWh").isNull();
    }

    @Test
    void wartungLaesstDenBefundStehen_undNachSechsStundenLiestDieMeldungUnbekanntStattOk() {
        Stand st = new Stand().motor(1, 3, 400_000).anlage(0, 62.0);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("motor_steht");

        st.anlage(16, 62.0); // Anlage meldet Wartung: nicht bewerten, der Befund bleibt
        lauf(w, JETZT.plus(30, ChronoUnit.MINUTES));
        assertThat(arten(w)).containsExactly("motor_steht");

        Instant spaeter = JETZT.plus(7, ChronoUnit.HOURS);
        lauf(w, spaeter);
        assertThat(arten(w)).as("kein Schließen ohne Beobachtung").containsExactly("motor_steht");
        assertThat(lies(w, "biogas.motor_steht", spaeter).bekannt())
                .as("seit Stunden nicht bewertet: unbekannt, keine Entwarnung").isFalse();
    }

    @Test
    void gasspeicherVollMitStehendemMotor_istDringend() {
        Stand st = new Stand().motor(1, 3, 400_000).anlage(0, null);
        // 30 Minuten steigend von 88 auf 93 %.
        Instant minute = JETZT.truncatedTo(ChronoUnit.MINUTES);
        st.jetzt.put("erzeuger.a.a_gueltig", 16.0);
        st.jetzt.put("erzeuger.a.speicher_fuellstand", 93.0);
        st.reihe.put("erzeuger.a.speicher_fuellstand",
                m -> 93.0 - ChronoUnit.MINUTES.between(m, minute) / 6.0);
        Welt w = welt(new Stand[] {st});

        lauf(w, JETZT);

        assertThat(arten(w)).contains("gasspeicher_voll", "motor_steht");
        WerteLeser.Lesung dringend = lies(w, "biogas.gasspeicher_voll_motor_steht", JETZT);
        assertThat(dringend.zustandswort()).isEqualTo("voll_motor_steht");
        assertThat(dringend.text()).contains("Der Gasspeicher steht bei 93 %", "Ein Motor steht");
    }

    @Test
    void fensterMitWartungsminute_schliesstDenBefundNicht() {
        Stand st = new Stand().motor(1, 3, 400_000).anlage(0, 62.0);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("motor_steht");

        // Jetzt steht er weiter, aber vor drei Minuten meldete die Steuerung Hand/Wartung: nichts gesehen, das schließt.
        Instant minute = JETZT.plus(10, ChronoUnit.MINUTES).truncatedTo(ChronoUnit.MINUTES);
        st.reihe.put(TE + "t_zustand", m -> ChronoUnit.MINUTES.between(m, minute) == 3 ? 5.0 : 1.0);
        lauf(w, JETZT.plus(10, ChronoUnit.MINUTES));

        assertThat(arten(w)).containsExactly("motor_steht");
    }

    @Test
    void kippendesGassignal_schliesstDenBefundDerAnderenArtNicht_nurEinLaufSchliesstBeide() {
        Stand st = new Stand().motor(1, 3, 400_000).anlage(0, 62.0);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("motor_steht");

        st.anlage(0, null); // das Gasspeicher-Signal fällt aus
        lauf(w, JETZT.plusSeconds(60));
        assertThat(arten(w)).as("der Befund mit Gas altert zu unbekannt, er wird nicht geschlossen")
                .containsExactly("motor_steht", "motor_steht_ohne_grund");

        st.motor(2, 3, 400_000);
        lauf(w, JETZT.plusSeconds(120));
        assertThat(arten(w)).as("ein gesehener Lauf schließt beide").isEmpty();
    }

    @Test
    void unbekannterMotorzustand_laesstDenVollBefundDringendBleiben() {
        Stand st = new Stand().motor(1, 3, 400_000).anlage(0, null);
        Instant minute = JETZT.truncatedTo(ChronoUnit.MINUTES);
        st.jetzt.put("erzeuger.a.a_gueltig", 16.0);
        st.jetzt.put("erzeuger.a.speicher_fuellstand", 93.0);
        st.reihe.put("erzeuger.a.speicher_fuellstand", m -> 93.0 - ChronoUnit.MINUTES.between(m, minute) / 6.0);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(root.queryForObject("SELECT motor_steht FROM biogas_befund WHERE site_id = ? AND art = "
                + "'gasspeicher_voll'", Boolean.class, w.site())).isTrue();

        // Der Motorzustand fehlt jetzt (veraltet): kein Lauf, also keine Herabstufung auf Warnung.
        st.jetzt.remove(TE + "t_zustand");
        st.reihe.remove(TE + "t_zustand");
        lauf(w, JETZT.plusSeconds(60));

        assertThat(root.queryForObject("SELECT motor_steht FROM biogas_befund WHERE site_id = ? AND art = "
                + "'gasspeicher_voll'", Boolean.class, w.site())).isTrue();
    }
    @Test
    void ueberdruckDerAnlage_oeffnetSofortUndEndetErstWennDieAnlageEsNichtMehrMeldet() {
        Stand st = new Stand().motor(2, 3, 400_000).anlage(0, null).gas("gas_bits", 1).gas("speicherdruck", 8);
        Welt w = welt(new Stand[] {st});

        lauf(w, JETZT);

        assertThat(arten(w)).containsExactly("ueberdruck");
        WerteLeser.Lesung l = lies(w, "biogas.ueberdruck", JETZT);
        assertThat(l.zustandswort()).isEqualTo("ueberdruck");
        assertThat(l.text()).isEqualTo("Die Anlage meldet seit dem 23.12., 13:00 Uhr Überdruck im Gassystem (Druck im Gasspeicher 8 mbar).");
        belege(w, "biogas.gas.gas_bits", JETZT.minusSeconds(10));
        assertThat(lies(w, "biogas.unterdruck", JETZT).zustandswort()).isEqualTo("ok");

        // Die Gasmeldung ist nicht mehr gültig (kein Sample): nichts bewerten, der Befund bleibt.
        st.jetzt.remove("biogas.gas.gas_bits");
        lauf(w, JETZT.plusSeconds(120));
        assertThat(arten(w)).containsExactly("ueberdruck");

        st.gas("gas_bits", 0);
        lauf(w, JETZT.plusSeconds(240));
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void ohneFrischenWertDesBiogasBildsSagtDieMeldungNieInOrdnung() {
        Welt w = welt(new Stand[] {new Stand().motor(2, 3, 400_000).anlage(0, null)});

        lauf(w, JETZT);

        assertThat(arten(w)).isEmpty();
        assertThat(lies(w, "biogas.fackel", JETZT).bekannt()).as("kein Fackel-Signal gelesen: unbekannt").isFalse();
        belege(w, "biogas.gas.fackel", JETZT.minusSeconds(200));
        assertThat(lies(w, "biogas.fackel", JETZT).bekannt()).as("Wert älter als drei Minuten: unbekannt").isFalse();
        belege(w, "biogas.gas.fackel", JETZT.minusSeconds(30));
        assertThat(lies(w, "biogas.fackel", JETZT).zustandswort()).isEqualTo("ok");
    }

    @Test
    void unterdruckOhneDruckwert_nenntKeinenDruck() {
        Welt w = welt(new Stand[] {new Stand().motor(2, 3, 400_000).anlage(0, null).gas("gas_bits", 2)});

        lauf(w, JETZT);

        assertThat(arten(w)).containsExactly("unterdruck");
        assertThat(lies(w, "biogas.unterdruck", JETZT).text())
                .isEqualTo("Die Anlage meldet seit dem 23.12., 13:00 Uhr Unterdruck im Gassystem.");
    }

    @Test
    void fackelBrenntErstNachMehrAlsFuenfMinuten_undZaehltDieFackelstunden() {
        Stand st = new Stand().motor(2, 3, 400_000).anlage(0, null).gas("fackel_stunden", 1873.4);
        Instant minute = JETZT.truncatedTo(ChronoUnit.MINUTES);
        // Die Fackel brennt seit genau fünf Minuten: noch kein Befund.
        st.jetzt.put("biogas.gas.fackel", 1.0);
        st.reihe.put("biogas.gas.fackel", m -> ChronoUnit.MINUTES.between(m, minute) >= 6 ? 0.0 : 1.0);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(arten(w)).isEmpty();

        st.gas("fackel", 1);
        lauf(w, JETZT.plusSeconds(60));
        assertThat(arten(w)).containsExactly("fackel");
        WerteLeser.Lesung l = lies(w, "biogas.fackel", JETZT.plusSeconds(60));
        assertThat(l.zustandswort()).isEqualTo("brennt");
        assertThat(l.text()).isEqualTo("Die Fackel brennt seit dem 23.12., 12:56 Uhr. Zählerstand: 1.873,4 Fackelstunden.");

        st.gas("fackel", 0);
        lauf(w, JETZT.plusSeconds(120));
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void fackelOhneZaehlerNenntKeineStunden() {
        Stand st = new Stand().motor(2, 3, 400_000).anlage(0, null).gas("fackel", 1);
        Welt w = welt(new Stand[] {st});

        lauf(w, JETZT);

        assertThat(lies(w, "biogas.fackel", JETZT).text()).isEqualTo("Die Fackel brennt seit dem 23.12., 12:55 Uhr.");
    }

    @Test
    void schwefelwasserstoffUeberDerMotorgrenze_eineStundeLang_istGasNichtInOrdnung() {
        h2sGrenze = 200;
        Welt w = welt(new Stand[] {new Stand().motor(2, 3, 400_000).anlage(0, null).gas("analyse_alter_s", 600)
                .gas("methan", 52).gas("sauerstoff", 0.3).gas("schwefelwasserstoff", 250)});

        lauf(w, JETZT);

        assertThat(arten(w)).containsExactly("gasqualitaet");
        WerteLeser.Lesung l = lies(w, "biogas.gasqualitaet", JETZT);
        assertThat(l.zustandswort()).isEqualTo("nicht_in_ordnung");
        assertThat(l.text()).isEqualTo("Das Biogas ist seit dem 23.12., 12:00 Uhr nicht in Ordnung: Schwefelwasserstoff 250 ppm "
                + "(Motorgrenze 200 ppm, seit über einer Stunde).");
        assertThat(root.queryForObject("SELECT gruende FROM biogas_befund WHERE site_id = ?", String.class, w.site()))
                .isEqualTo("h2s");
    }

    @Test
    void ohneEingetrageneMotorgrenzeBewertetVoltPilotDenSchwefelwasserstoffNicht() {
        h2sGrenze = null;
        Welt w = welt(new Stand[] {new Stand().motor(2, 3, 400_000).anlage(0, null).gas("analyse_alter_s", 600)
                .gas("methan", 52).gas("sauerstoff", 0.3).gas("schwefelwasserstoff", 900)});

        lauf(w, JETZT);

        assertThat(arten(w)).isEmpty();
    }

    @Test
    void methanUnter45UndSauerstoffUeber1_nennenBeideWerte() {
        Welt w = welt(new Stand[] {new Stand().motor(2, 3, 400_000).anlage(0, null).gas("analyse_alter_s", 600)
                .gas("methan", 44.2).gas("sauerstoff", 1.2).gas("schwefelwasserstoff", 50)});

        lauf(w, JETZT);

        assertThat(arten(w)).containsExactly("gasqualitaet");
        assertThat(lies(w, "biogas.gasqualitaet", JETZT).text()).isEqualTo("Das Biogas ist seit dem 23.12., 12:50 Uhr nicht in Ordnung: "
                + "Methan 44,2 % (unter 45 %) und Sauerstoff 1,2 % (über 1 %).");
    }

    @Test
    void eineAnalyseAelterAlsZweiStundenWirdNichtBewertet_einOffenerBefundBleibt() {
        Stand st = new Stand().motor(2, 3, 400_000).anlage(0, null).gas("analyse_alter_s", 600).gas("methan", 44)
                .gas("sauerstoff", 0.3).gas("schwefelwasserstoff", 50);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("gasqualitaet");

        // Die Analyse ist drei Stunden alt und zeigt wieder gute Werte: das ist keine Entwarnung.
        st.gas("analyse_alter_s", 3 * 3600).gas("methan", 55);
        lauf(w, JETZT.plusSeconds(120));
        assertThat(arten(w)).containsExactly("gasqualitaet");

        st.gas("analyse_alter_s", 600);
        lauf(w, JETZT.plusSeconds(240));
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void einVeralteterWertEntwarntNie_einOffenerBefundBleibt() {
        Stand st = new Stand().motor(2, 3, 400_000).anlage(0, null).gas("gas_bits", 1).gas("fackel", 1);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("fackel", "ueberdruck");

        // Beide Werte stehen jetzt auf 0, sind aber älter als 180 Sekunden (die Box liefert nichts Neues, die
        // Minutenreihe der Fackel hat keine frischen Werte): keine Entwarnung.
        st.gas("gas_bits", 0).gas("fackel", 0);
        st.reihe.put("biogas.gas.fackel", m -> null);
        st.alterS.put("biogas.gas.gas_bits", 200L);
        st.alterS.put("biogas.gas.fackel", 200L);
        lauf(w, JETZT.plusSeconds(120));
        assertThat(arten(w)).containsExactly("fackel", "ueberdruck");
    }

    @Test
    void gasqualitaet_unbekanntStattOk_wennDieAnalyseAelterAlsZweiStundenIst() {
        Welt w = welt(new Stand[] {new Stand().motor(2, 3, 400_000).anlage(0, null)});
        lauf(w, JETZT);
        belege(w, "biogas.gas.methan", JETZT.minusSeconds(30), 52);
        belege(w, "biogas.gas.analyse_alter_s", JETZT.minusSeconds(30), 3 * 3600);
        assertThat(lies(w, "biogas.gasqualitaet", JETZT).bekannt()).as("Analyse drei Stunden alt").isFalse();
        belege(w, "biogas.gas.analyse_alter_s", JETZT.minusSeconds(10), 600);
        assertThat(lies(w, "biogas.gasqualitaet", JETZT).zustandswort()).isEqualTo("ok");
    }

    @Test
    void einWertDerNieAusserhalbStand_haeltDenBefundNichtOffen() {
        h2sGrenze = 200;
        Stand st = new Stand().motor(2, 3, 400_000).anlage(0, null).gas("analyse_alter_s", 600).gas("methan", 44)
                .gas("sauerstoff", 0.3).gas("schwefelwasserstoff", 50);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(root.queryForObject("SELECT gruende FROM biogas_befund WHERE site_id = ?", String.class, w.site()))
                .isEqualTo("methan");

        // Methan ist zurück, Sauerstoff steht auf 0,9 % (unter seiner Öffnungsgrenze 1 %, über der Rückkehrgrenze 0,8 %):
        // der Befund endet, Sauerstoff hält ihn nicht.
        st.gas("methan", 50).gas("sauerstoff", 0.9);
        lauf(w, JETZT.plusSeconds(120));
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void imRueckkehrbandNenntDerSatzDieRueckkehrgrenzeStattDerOeffnungsgrenze() {
        h2sGrenze = 200;
        Stand st = new Stand().motor(2, 3, 400_000).anlage(0, null).gas("analyse_alter_s", 600).gas("methan", 44)
                .gas("sauerstoff", 1.2).gas("schwefelwasserstoff", 250);
        st.reihe.put("biogas.gas.schwefelwasserstoff", m -> 250.0);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(root.queryForObject("SELECT gruende FROM biogas_befund WHERE site_id = ?", String.class, w.site()))
                .isEqualTo("h2s,methan,sauerstoff");

        // Alle drei Werte liegen wieder innerhalb ihrer Öffnungsgrenze, aber noch nicht an der Rückkehrgrenze.
        st.gas("methan", 46).gas("sauerstoff", 0.9).gas("schwefelwasserstoff", 190);
        lauf(w, JETZT.plusSeconds(120));
        assertThat(arten(w)).containsExactly("gasqualitaet");
        assertThat(lies(w, "biogas.gasqualitaet", JETZT.plusSeconds(120)).text()).isEqualTo(
                "Das Biogas ist seit dem 23.12., 12:00 Uhr nicht in Ordnung: Schwefelwasserstoff 190 ppm (Motorgrenze 200 ppm, wieder "
                        + "in Ordnung bis 180 ppm), Methan 46 % (wieder in Ordnung ab 47 %) und Sauerstoff 0,9 % (wieder in "
                        + "Ordnung bis 0,8 %).");
    }

    @Test
    void sauerstoffNennt104ProzentMitZweiStellen() {
        Welt w = welt(new Stand[] {new Stand().motor(2, 3, 400_000).anlage(0, null).gas("analyse_alter_s", 600)
                .gas("methan", 52).gas("sauerstoff", 1.04).gas("schwefelwasserstoff", 50)});
        lauf(w, JETZT);
        assertThat(lies(w, "biogas.gasqualitaet", JETZT).text()).isEqualTo(
                "Das Biogas ist seit dem 23.12., 12:50 Uhr nicht in Ordnung: Sauerstoff 1,04 % (über 1 %).");
    }

    @Test
    void dieNeuenMeldungenHabenDieSchwereDesPlans() {
        assertThat(katalog.eintrag("biogas.ueberdruck").vorschlag().schwere()).isEqualTo("dringend");
        assertThat(katalog.eintrag("biogas.unterdruck").vorschlag().schwere()).isEqualTo("dringend");
        assertThat(katalog.eintrag("biogas.fackel").vorschlag().schwere()).isEqualTo("warnung");
        assertThat(katalog.eintrag("biogas.gasqualitaet").vorschlag().schwere()).isEqualTo("warnung");
    }

    /** Ein Behälter und ein Antrieb im Biogas-Bild: Art, aktueller Wert und Minutenreihe (Antrieb 1 ist Rührwerk, Behälter 1 Fermenter). */
    private static Stand bild(Stand st, double temperatur, double fuellstand, int zustand) {
        st.jetzt.put("biogas.b[1].art", 1.0);
        st.jetzt.put("biogas.a[1].art", 1.0);
        st.jetzt.put("biogas.a[1].behaelter", 1.0);
        st.jetzt.put("biogas.b[1].temperatur", temperatur);
        st.reihe.put("biogas.b[1].temperatur", m -> temperatur);
        st.jetzt.put("biogas.b[1].fuellstand", fuellstand);
        st.jetzt.put("biogas.a[1].zustand", (double) zustand);
        st.reihe.put("biogas.a[1].zustand", m -> (double) zustand);
        return st;
    }

    /** Sieben bis acht Tage Messreihe der Box: ein Wert je Minute von {@code von} bis {@code bis}, der Wert aus dem SQL-Ausdruck über {@code m} (Minute). */
    private void verlauf(Welt w, String punkt, Instant von, Instant bis, String ausdruck) {
        UUID punktId = root.queryForObject("SELECT id FROM measurement_point WHERE site_id = ? "
                + "AND entity_type = 'anlagensteuerung'", UUID.class, w.site());
        UUID geraet = root.queryForObject("SELECT id FROM device WHERE site_id = ?", UUID.class, w.site());
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, entity_id, "
                + "point_key, raw_numeric, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) SELECT g, g, ?, ?, ?, ?, ?, (" + ausdruck + "), 'good', 'test', 1, 'gauge', 300 "
                + "FROM generate_series(?::timestamptz, ?::timestamptz, interval '1 minute') AS g(m) "
                + "CROSS JOIN LATERAL (SELECT floor(extract(epoch FROM g.m) / 60)::int AS min) x",
                w.mandant(), w.site(), geraet, punktId, punkt, java.sql.Timestamp.from(von), java.sql.Timestamp.from(bis));
    }

    @Test
    void behaelterInDerProbewoche_wirdNurGelerntAuchBei44Grad() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 44.0, 50, 1);
        Welt w = welt(new Stand[] {st});
        // Die erste Probe ist erst einen Tag alt: Probewoche, auch zwei Stunden 44 °C sind kein Befund.
        verlauf(w, "biogas.b[1].temperatur", JETZT.minus(1, ChronoUnit.DAYS), JETZT.minus(3, ChronoUnit.HOURS), "42.0");
        lauf(w, JETZT);
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void behaelterZuWarm_nachDerProbewocheNachZweiStundenAusserhalbDesEigenenBereichs() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 44.0, 50, 1);
        // Acht Tage Messreihe bei 41,5 bis 42,5 (Wert nach Minute): 44,0 °C liegt zwei Stunden darüber.
        Welt w2 = welt(new Stand[] {st});
        verlauf(w2, "biogas.b[1].temperatur", JETZT.minus(8, ChronoUnit.DAYS), JETZT.minus(3, ChronoUnit.HOURS),
                "41.5 + (x.min % 11) * 0.1");
        lauf(w2, JETZT);
        assertThat(arten(w2)).containsExactly("behaelter_zu_warm");
        Map<String, Object> zeile = root.queryForMap("SELECT einheit_nr, einheit_name, temperatur_c, ueblich_von_c, "
                + "ueblich_bis_c FROM biogas_befund WHERE site_id = ? AND art = 'behaelter_zu_warm'", w2.site());
        assertThat(zeile.get("einheit_nr")).isEqualTo(1);
        assertThat(zeile.get("einheit_name")).isEqualTo("Fermenter");
        assertThat(((BigDecimal) zeile.get("temperatur_c")).doubleValue()).isEqualTo(44.0);
        assertThat(((BigDecimal) zeile.get("ueblich_von_c")).doubleValue()).isEqualTo(41.5);
        assertThat(((BigDecimal) zeile.get("ueblich_bis_c")).doubleValue()).isEqualTo(42.5);
        WerteLeser.Lesung l = lies(w2, "biogas.behaelter_zu_warm", JETZT);
        assertThat(l.zustandswort()).isEqualTo("zu_warm");
        assertThat(l.text()).isEqualTo("Fermenter (44,0 °C, üblich 41,5 bis 42,5 °C) ist seit dem 23.12., 11:01 Uhr zu warm.");

        st.jetzt.put("biogas.b[1].temperatur", 42.0);
        st.reihe.put("biogas.b[1].temperatur", m -> 42.0);
        lauf(w2, JETZT.plusSeconds(60));
        assertThat(arten(w2)).isEmpty();
    }

    @Test
    void behaelterZuWarm_bleibtOffenWennDieAbweichungMehrAlsZehnStundenAnhaelt() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 44.0, 50, 1);
        Welt w = welt(new Stand[] {st});
        verlauf(w, "biogas.b[1].temperatur", JETZT.minus(8, ChronoUnit.DAYS), JETZT.minus(3, ChronoUnit.HOURS),
                "41.5 + (x.min % 11) * 0.1");
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("behaelter_zu_warm");

        // Elf Stunden später: das Abweichen füllt über 5 % der sieben Tage vor den letzten zwei Stunden.
        Instant spaeter = JETZT.plus(11, ChronoUnit.HOURS);
        verlauf(w, "biogas.b[1].temperatur", JETZT.minus(3, ChronoUnit.HOURS).plusSeconds(60),
                spaeter.minus(3, ChronoUnit.HOURS), "44.0");
        lauf(w, spaeter);
        assertThat(arten(w)).containsExactly("behaelter_zu_warm");
        Map<String, Object> zeile = root.queryForMap("SELECT ueblich_von_c, ueblich_bis_c FROM biogas_befund "
                + "WHERE site_id = ? AND art = 'behaelter_zu_warm'", w.site());
        assertThat(((BigDecimal) zeile.get("ueblich_bis_c")).doubleValue()).isEqualTo(42.5);
    }

    @Test
    void behaelterZuWarm_endetNachSiebenTagenAmNeuenBereich() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 44.0, 50, 1);
        Welt w = welt(new Stand[] {st});
        verlauf(w, "biogas.b[1].temperatur", JETZT.minus(8, ChronoUnit.DAYS), JETZT.minus(3, ChronoUnit.HOURS),
                "41.5 + (x.min % 11) * 0.1");
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("behaelter_zu_warm");

        // Der Betreiber hat den Behälter bewusst auf 44 °C gestellt: nach acht Tagen ist das der Bereich der letzten sieben.
        Instant spaeter = JETZT.plus(8, ChronoUnit.DAYS);
        verlauf(w, "biogas.b[1].temperatur", JETZT.minus(3, ChronoUnit.HOURS).plusSeconds(60), spaeter, "44.0");
        lauf(w, spaeter);
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void behaelterZuKalt_unterDemBereichPlusSpielraum() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 40.0, 50, 1);
        Welt w = welt(new Stand[] {st});
        verlauf(w, "biogas.b[1].temperatur", JETZT.minus(8, ChronoUnit.DAYS), JETZT.minus(3, ChronoUnit.HOURS),
                "41.5 + (x.min % 11) * 0.1");
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("behaelter_zu_kalt");
    }

    @Test
    void behaelterImSpielraumNebenDemBereich_istKeinBefund() {
        Stand st2 = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 41.2, 50, 1);
        Welt w2 = welt(new Stand[] {st2});
        verlauf(w2, "biogas.b[1].temperatur", JETZT.minus(8, ChronoUnit.DAYS), JETZT.minus(3, ChronoUnit.HOURS),
                "41.5 + (x.min % 11) * 0.1");
        lauf(w2, JETZT);
        assertThat(arten(w2)).isEmpty();
    }

    @Test
    void ohneTemperaturWertImmerBleibtDerBefundOffen_undNiemandSagtNull() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 44.0, 50, 1);
        Welt w = welt(new Stand[] {st});
        verlauf(w, "biogas.b[1].temperatur", JETZT.minus(8, ChronoUnit.DAYS), JETZT.minus(3, ChronoUnit.HOURS),
                "41.5 + (x.min % 11) * 0.1");
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("behaelter_zu_warm");

        st.jetzt.remove("biogas.b[1].temperatur");
        st.reihe.remove("biogas.b[1].temperatur");
        lauf(w, JETZT.plusSeconds(60));
        assertThat(arten(w)).containsExactly("behaelter_zu_warm");
    }

    @Test
    void antriebInStoerungFuenfMinuten_oeffnetUndEndetWennErWiederLaeuft() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 42.0, 50, 3);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("antrieb_gestoert");
        assertThat(root.queryForObject("SELECT einheit_name FROM biogas_befund WHERE site_id = ? AND art = 'antrieb_gestoert'",
                String.class, w.site())).isEqualTo("Rührwerk 1");
        assertThat(lies(w, "biogas.antrieb_gestoert", JETZT).text())
                .isEqualTo("Rührwerk 1 meldet seit dem 23.12., 12:55 Uhr eine Störung.");

        bild(st, 42.0, 50, 1);
        lauf(w, JETZT.plusSeconds(60));
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void antriebDerLaengerStehtAlsInDenLetztenSiebenTagen_istEinHinweis() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 42.0, 50, 2);
        Welt w = welt(new Stand[] {st});
        // Acht Tage lang: 180 Minuten läuft das Rührwerk, 20 Minuten Pause; zuletzt 100 Minuten Pause am Stück.
        Instant stehtSeit = JETZT.minus(100, ChronoUnit.MINUTES);
        verlauf(w, "biogas.a[1].zustand", JETZT.minus(8, ChronoUnit.DAYS), stehtSeit.minus(1, ChronoUnit.MINUTES),
                "CASE WHEN x.min % 200 < 180 THEN 1 ELSE 2 END");
        verlauf(w, "biogas.a[1].zustand", stehtSeit, JETZT, "2");
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("antrieb_steht_lang");
        Map<String, Object> zeile = root.queryForMap("SELECT dauer_min, ueblich_max_min FROM biogas_befund "
                + "WHERE site_id = ? AND art = 'antrieb_steht_lang'", w.site());
        assertThat(zeile.get("ueblich_max_min")).isEqualTo(20);
        assertThat((Integer) zeile.get("dauer_min")).isBetween(99, 101);

        bild(st, 42.0, 50, 1);
        lauf(w, JETZT.plusSeconds(60));
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void luckeImStillstand_zaehltNichtAlsStehzeit() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 42.0, 50, 2);
        Welt w = welt(new Stand[] {st});
        // Üblich 20 Minuten Pause; der Stillstand hat 30 Minuten Daten, 60 Minuten Lücke, dann 10 Minuten Daten.
        Instant ende = JETZT;
        Instant zweiterTeil = ende.minus(10, ChronoUnit.MINUTES);
        Instant luckeVon = zweiterTeil.minus(60, ChronoUnit.MINUTES);
        Instant ersterTeil = luckeVon.minus(30, ChronoUnit.MINUTES);
        verlauf(w, "biogas.a[1].zustand", JETZT.minus(8, ChronoUnit.DAYS), ersterTeil.minus(1, ChronoUnit.MINUTES),
                "CASE WHEN x.min % 200 < 180 THEN 1 ELSE 2 END");
        verlauf(w, "biogas.a[1].zustand", ersterTeil, luckeVon, "2");
        verlauf(w, "biogas.a[1].zustand", zweiterTeil, ende, "2");
        lauf(w, JETZT);
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void antriebInDerProbewoche_stehtNichtLaengerAlsSonst() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 42.0, 50, 2);
        Welt w = welt(new Stand[] {st});
        verlauf(w, "biogas.a[1].zustand", JETZT.minus(1, ChronoUnit.DAYS), JETZT, "CASE WHEN x.min % 200 < 100 THEN 1 ELSE 2 END");
        lauf(w, JETZT);
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void behaelterAb95Prozent_istFastVoll_undSchliesstErstUnter92() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 42.0, 95.0, 1);
        Welt w = welt(new Stand[] {st});
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("behaelter_fast_voll");
        assertThat(lies(w, "biogas.behaelter_fast_voll", JETZT).text()).isEqualTo("Fermenter (95 %) ist fast voll.");

        st.jetzt.put("biogas.b[1].fuellstand", 93.0);
        lauf(w, JETZT.plusSeconds(60));
        assertThat(arten(w)).containsExactly("behaelter_fast_voll");

        st.jetzt.put("biogas.b[1].fuellstand", 91.0);
        lauf(w, JETZT.plusSeconds(120));
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void behaelterDerInWenigerAlsVierWochenVollIst_istFastVoll() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 42.0, 74.0, 1);
        Welt w = welt(new Stand[] {st});
        long start = JETZT.minus(8, ChronoUnit.DAYS).getEpochSecond() / 60;
        // 3 Prozentpunkte je Tag von 50 % auf 74 %: voll (100 %) in knapp 9 Tagen, der Befund rundet auf ganze Tage.
        verlauf(w, "biogas.b[1].fuellstand", JETZT.minus(8, ChronoUnit.DAYS), JETZT, "50 + (x.min - " + start + ") * 3.0 / 1440");
        lauf(w, JETZT);
        assertThat(arten(w)).containsExactly("behaelter_fast_voll");
        Integer vollIn = root.queryForObject("SELECT voll_in_min FROM biogas_befund WHERE site_id = ? "
                + "AND art = 'behaelter_fast_voll'", Integer.class, w.site());
        assertThat(vollIn).isBetween(8 * 24 * 60, 10 * 24 * 60);

    }

    @Test
    void behaelterMitFlachemAnstieg_istNichtFastVoll() {
        Stand st = bild(new Stand().motor(2, 3, 400_000).anlage(0, null), 42.0, 74.0, 1);
        Welt w = welt(new Stand[] {st});
        long start = JETZT.minus(8, ChronoUnit.DAYS).getEpochSecond() / 60;
        // 0,5 Prozentpunkte je Tag: voll in rund 52 Tagen.
        verlauf(w, "biogas.b[1].fuellstand", JETZT.minus(8, ChronoUnit.DAYS), JETZT, "70 + (x.min - " + start + ") * 0.5 / 1440");
        lauf(w, JETZT);
        assertThat(arten(w)).isEmpty();
    }

    @Test
    void dieNeuenBehaelterMeldungenHabenDieSchwereDesPlans() {
        assertThat(katalog.eintrag("biogas.behaelter_zu_warm").vorschlag().schwere()).isEqualTo("warnung");
        assertThat(katalog.eintrag("biogas.behaelter_zu_kalt").vorschlag().schwere()).isEqualTo("warnung");
        assertThat(katalog.eintrag("biogas.antrieb_gestoert").vorschlag().schwere()).isEqualTo("warnung");
        assertThat(katalog.eintrag("biogas.antrieb_steht_lang").vorschlag().schwere()).isEqualTo("hinweis");
        assertThat(katalog.eintrag("biogas.behaelter_fast_voll").vorschlag().schwere()).isEqualTo("hinweis");
    }
    /**
     * VOE-598 Kriterium 6: nach dem Einschalten der Prüfung liegt der erste Befund NACH dem Einschalten, obwohl der
     * Motor schon vorher stand. Solange er nie als laufend gelesen wurde, ist das ein bestehender Zustand.
     */
    @Test
    void einMotorDerBeimEinschaltenSchonStandGehtNichtAlsNeueMeldungHinaus() {
        Welt w = welt(new Stand[] {new Stand().motor(1, 3, 400_000).anlage(0, 62.0)});
        root.update("INSERT INTO ueberwachung_pruefung (tenant_id, pruefung, eingeschaltet_seit) "
                + "VALUES (?, 'biogas_befund', NULL)", w.mandant());
        root.update("INSERT INTO ueberwachung (tenant_id, name, wertart, bezug, bedingung, schwere, empfaenger, "
                + "herkunft, angelegt_von) VALUES (?, 'Motor steht', 'biogas.motor_steht', "
                + "jsonb_build_object('anlage', ?::text), '{\"art\":\"zustand\",\"ziel\":[\"steht\"],\"dauer_s\":0,"
                + "\"erholen_s\":300}', 'dringend', '[]', 'ab_werk', 'system')", w.mandant(), w.site().toString());

        // Seit 09:00 UTC steht der Motor bei anstehendem Soll; davor lief er.
        verlauf(w, "erzeuger.te[1].t_zustand", JETZT.minus(5, ChronoUnit.HOURS), JETZT,
                "CASE WHEN g.m < '2026-12-23T09:00:00Z' THEN 2 ELSE 1 END");
        ueberwache(w, JETZT.minusSeconds(1200));
        lauf(w, JETZT);
        ueberwache(w, JETZT);
        ueberwache(w, JETZT.plusSeconds(15));

        assertThat(root.queryForList("SELECT v.text FROM alarm_verlauf v JOIN alarm a ON a.id = v.alarm_id "
                + "WHERE a.tenant_id = ? AND a.wertart = 'biogas.motor_steht' AND v.art = 'versand'", String.class,
                w.mandant())).containsExactly("nur im Portal: der Zustand bestand schon vorher");
        assertThat(root.queryForObject("SELECT seit FROM biogas_befund WHERE site_id = ?", java.sql.Timestamp.class,
                w.site()).toInstant()).isEqualTo(Instant.parse("2026-12-23T09:00:30Z"));
        assertThat(lies(w, "biogas.motor_steht", JETZT).text()).startsWith("BHKW 1 steht seit dem 23.12., 10:00 Uhr");
    }

    private void ueberwache(Welt w, Instant jetzt) {
        TenantContext.set(w.mandant());
        try {
            ueberwachung.lauf(jetzt);
        } finally {
            TenantContext.clear();
        }
    }

}
