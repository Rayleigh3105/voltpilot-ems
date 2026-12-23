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

        Stand motor(int zustand, long tBits, double sollW) {
            jetzt.put(TE + "t_zustand", (double) zustand);
            jetzt.put(TE + "t_bits", (double) tBits);
            jetzt.put(TE + "t_p_soll_w", sollW);
            reihe.put(TE + "t_zustand", m -> (double) zustand);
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
        };
        when(steuerungen.steuerungen(s)).thenReturn(List.of(new Steuerung(geraet, s, "SPS", null, null, null, null,
                JETZT, entity, null, null, null, null)));
        when(steuerungen.einheiten(geraet)).thenReturn(List.of(new Teil(UUID.randomUUID(), geraet, "einheit", 1,
                "BHKW 1", null, null, JETZT, null, 1, "bhkw_motor", BigDecimal.valueOf(400), null, null)));
        when(steuerungen.fassung(geraet)).thenReturn(Optional.of(new Fassung(UUID.randomUUID(), "erzeuger_v1", 3000,
                3, "w", 1, "biogas", null, "[]", 60, null, JETZT)));
        when(steuerungen.juengste(any(), any(), any())).thenAnswer(inv -> {
            List<String> keys = inv.getArgument(2);
            List<Jungster> out = new ArrayList<>();
            for (String k : keys) {
                Double v = stand[0].jetzt.get(k);
                if (v != null) {
                    out.add(new Jungster(k, uhr.minusSeconds(10), BigDecimal.valueOf(v), "good"));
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
        when(lage.fuer(any())).thenReturn(new LageDto("aktuell", JETZT, JETZT, JETZT, null, null, null, null, null));
        return new Welt(t, s, new BiogasBefundDienst(spy, steuerungen, lage));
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
        assertThat(l.text()).startsWith("BHKW 1 steht seit 12:55 Uhr ohne erkannten Grund");
        assertThat(lies(w, "biogas.motor_steht", JETZT).zustandswort()).as("die andere Art ist ok").isEqualTo("ok");

        st.motor(2, 3, 400_000);
        lauf(w, JETZT.plusSeconds(120));

        assertThat(arten(w)).isEmpty();
        assertThat(lies(w, "biogas.motor_steht_ohne_grund", JETZT.plusSeconds(120)).zustandswort()).isEqualTo("ok");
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
}
