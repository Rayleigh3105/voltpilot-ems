package com.voltpilot.api.erzeuger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verify;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.entities.EntityRegistryPublisher;
import com.voltpilot.api.measurement.ErzeugerRegisterbilder;
import com.voltpilot.api.measurement.MeasurementPlan;
import com.voltpilot.api.measurement.MeasurementSelectionRepository;
import com.voltpilot.api.measurement.MeasurementSelectionService;
import com.voltpilot.api.measurement.ZustellungOhneBroker;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.topology.TopologyService;
import com.voltpilot.api.uems.AenderungSatz;
import com.voltpilot.api.uems.BoxFaehigkeiten;
import com.voltpilot.api.uems.ErwarteteKadenz;
import com.voltpilot.api.uems.GeraetRepository;
import com.voltpilot.api.uems.RechteAbleitung.Konto;
import com.voltpilot.api.web.SiteController;
import com.voltpilot.api.web.dto.AnlagensteuerungDto;
import com.voltpilot.api.web.dto.SiteSourceDto;
import com.voltpilot.api.zugriff.ZugriffContext;
import com.voltpilot.api.zugriff.ZugriffContext.Zugang;
import com.voltpilot.api.zugriff.ZugriffContext.Zugriff;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * UEMS EZ-6 gegen die echte Datenbank, als Laufzeitrolle {@code voltpilot_app} unter RLS: die Anlagensteuerung
 * entsteht nur an einer Box mit {@code erzeuger_registerbild}, als EIN Gerät mit Einheiten, Fassung und genau einer
 * Komponente; Werte ohne Daten sind „keine_daten“ (nie 0), Namen aus dem Bild belegen nur leere Anzeigen vor, ein
 * fremder Mandant sieht nichts, und der Publisher liest die Fassung.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class AnlagensteuerungDbTest {
    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", () -> "voltpilot_app");
        r.add("spring.datasource.password", () -> "erzeuger_test_pw");
        r.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        r.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        r.add("spring.flyway.placeholders.appDbPassword", () -> "erzeuger_test_pw");
        r.add("spring.flyway.placeholders.adminDbPassword", () -> "erzeuger_admin_pw");
        r.add("voltpilot.admin-datasource.password", () -> "erzeuger_admin_pw");
    }

    @Autowired AnlagensteuerungService service;
    @Autowired ErzeugerRegisterbilder registerbilder;
    @Autowired GeraetRepository geraete;
    @Autowired AnlagensteuerungRepository repo;
    @Autowired AnlagensteuerungMessplan messplan;
    @Autowired MeasurementSelectionService auswahl;
    @Autowired MeasurementSelectionRepository auswahlRepo;
    @Autowired BoxFaehigkeiten faehigkeiten;
    @Autowired ErwarteteKadenz kadenzen;
    @Autowired AnlagensteuerungQuelle quelle;
    @Autowired TopologyService topologie;
    @Autowired SiteController anlagen;
    @MockitoBean EntityRegistryPublisher registryPublisher;
    static JdbcTemplate root;
    private static final ObjectMapper MAPPER = new ObjectMapper();

    @BeforeAll static void start() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    record Welt(UUID tenant, UUID site, UUID box, UUID quelle) {}

    private static Welt welt(String name) {
        UUID tenant = root.queryForObject("INSERT INTO tenant(name) VALUES (?) RETURNING id", UUID.class, name);
        UUID site = root.queryForObject("INSERT INTO site(tenant_id,name) VALUES (?, 'Gore') RETURNING id",
                UUID.class, tenant);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, tenant, site, "edge-" + name.toLowerCase().replaceAll("[^a-z0-9]", ""));
        UUID quelle = root.queryForObject("INSERT INTO data_source (tenant_id, site_id, kennzeichen, protokoll, adresse, "
                + "geraete_ids, kadenz_s) VALUES (?, ?, 'DQ-1', 'modbus_tcp', '192.168.1.50:503', '{1}', 5) RETURNING id",
                UUID.class, tenant, site);
        root.update("INSERT INTO data_source_assignment (tenant_id, data_source_id, device_id, protokoll, adresse, "
                + "effective_from) SELECT d.tenant_id, d.id, ?, d.protokoll, d.adresse, "
                + "date_trunc('minute', now()) - interval '1 day' FROM data_source d WHERE d.id = ?", box, quelle);
        return new Welt(tenant, site, box, quelle);
    }

    private static <T> T als(UUID tenant, Supplier<T> was) {
        TenantContext.set(tenant);
        try {
            return was.get();
        } finally {
            TenantContext.clear();
        }
    }

    private static <T> T alsMit(Zugriff zugriff, Supplier<T> was) {
        ZugriffContext.set(zugriff);
        try {
            return als(zugriff.kundenbereich(), was);
        } finally {
            ZugriffContext.clear();
        }
    }

    private static AnlagensteuerungDto.Anlegen gore(Welt w) {
        List<AnlagensteuerungDto.NeueEinheit> einheiten = List.of(
                new AnlagensteuerungDto.NeueEinheit(3, "pv_wechselrichter", "WR 3", null, "Growatt MAX 125KTL3-X",
                        new BigDecimal("125"), null),
                new AnlagensteuerungDto.NeueEinheit(1, "pv_wechselrichter", "WR 1", "Growatt MAX 125KTL3-X LV", null,
                        new BigDecimal("125"), "SEE912345678901"),
                new AnlagensteuerungDto.NeueEinheit(2, "pv_wechselrichter", "WR 2", null, null, null, null));
        return new AnlagensteuerungDto.Anlegen(w.quelle(), 1, "Anlagensteuerung Gore", "WAGO", "PFC200 750-8212",
                null, null, null, "pv", null, List.of(new AnlagensteuerungDto.RseStufe(1, new BigDecimal("60"))),
                null, null, einheiten, null);
    }

    @Test
    void erstMitFaehigkeitEntstehtEineSteuerungMitEinheitenFassungUndGenauEinerKomponente() {
        Welt w = welt("Erzeuger-Gore");
        AnlagensteuerungDto.Liste vorher = als(w.tenant(), () -> service.liste(w.site()));
        assertThat(vorher.einrichtung().moeglich()).isFalse();
        assertThat(vorher.einrichtung().grund()).isEqualTo("box_ohne_faehigkeit");
        assertThat(vorher.steuerungen()).isEmpty();
        // Mischbetrieb: eine Box ohne das Wort bekommt nie eine Steuerung, die sie nicht lesen kann.
        assertThatThrownBy(() -> als(w.tenant(), () -> service.anlegen(w.site(), gore(w), "sub-einrichter")))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(409));

        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", w.box());
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        assertThat(s.datenquelle().unitId()).isEqualTo(1);
        assertThat(s.datenquelle().boxId()).isEqualTo(w.box());
        assertThat(s.hersteller()).isEqualTo("WAGO");
        assertThat(s.fassung().teAnzahl()).isEqualTo(3);
        assertThat(s.fassung().funktionscode()).isEqualTo(4);
        assertThat(s.fassung().wortfolge()).isEqualTo("big");
        assertThat(s.fassung().steuerungKennung()).as("nicht vergeben, nie 0").isNull();
        assertThat(s.fassung().rseStufen()).singleElement()
                .satisfies(r -> assertThat(r.prozent()).isEqualByComparingTo("60"));
        assertThat(s.einheiten()).extracting(AnlagensteuerungDto.Einheit::teNr).containsExactly(1, 2, 3);
        // Ohne Anzeige-Typ belegt der Typname aus dem Bild vor; ein eigener bleibt.
        assertThat(s.einheiten().get(0).typ()).isEqualTo("Growatt MAX 125KTL3-X LV");
        assertThat(s.einheiten().get(2).typ()).isEqualTo("Growatt MAX 125KTL3-X");
        assertThat(s.einheiten().get(1).nennleistungKw()).as("nicht erhoben").isNull();

        // EIN Gerät: der Anlege-Trigger legt für die Komponente kein zweites an.
        assertThat(root.queryForObject("SELECT count(*) FROM geraet WHERE site_id = ?", Integer.class, w.site()))
                .isEqualTo(1);
        assertThat(root.queryForObject("SELECT data_source_id FROM measurement_point WHERE id = ?", UUID.class,
                s.entityId())).isEqualTo(w.quelle());
        assertThat(root.queryForObject("SELECT entity_type FROM measurement_point WHERE id = ?", String.class,
                s.entityId())).isEqualTo("anlagensteuerung");

        // Dieselbe Steuerung zweimal: 409. Lücken in den TE-Nummern: 400.
        assertThatThrownBy(() -> als(w.tenant(), () -> service.anlegen(w.site(), gore(w), "sub-einrichter")))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        AnlagensteuerungDto.Anlegen luecke = new AnlagensteuerungDto.Anlegen(w.quelle(), 1, null, null, null, null,
                null, null, "bhkw", null, null, null, null, List.of(
                        new AnlagensteuerungDto.NeueEinheit(1, null, null, null, null, null, null),
                        new AnlagensteuerungDto.NeueEinheit(3, null, null, null, null, null, null)), null);
        assertThatThrownBy(() -> als(w.tenant(), () -> service.anlegen(w.site(), luecke, "sub-einrichter")))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(400));

        AnlagensteuerungDto.Liste nachher = als(w.tenant(), () -> service.liste(w.site()));
        assertThat(nachher.einrichtung().moeglich()).isTrue();
        assertThat(nachher.steuerungen()).singleElement().extracting(AnlagensteuerungDto.Anlagensteuerung::geraetId)
                .isEqualTo(s.geraetId());

        // Der Publisher liest dieselbe laufende Fassung.
        List<Map<String, Object>> bilder = als(w.tenant(), () -> registerbilder.fuer(w.site(), List.of(
                new MeasurementPlan.Entry(s.entityId(), "erzeuger.te[3].t_p_ist_w", 5, null, "x", 90, null, null))));
        assertThat(new ObjectMapper().valueToTree(bilder).toString()).isEqualTo("[{\"entity_id\":\"" + s.entityId()
                + "\",\"basisadresse\":0,\"funktionscode\":4,\"wortfolge\":\"big\",\"te_anzahl\":3,"
                + "\"anlagenart\":\"pv\",\"veraltet_netzpunkt_s\":30}]");

        // Ein fremder Mandant sieht weder Anlage noch Gerät.
        Welt fremd = welt("Erzeuger-Fremd");
        assertThatThrownBy(() -> als(fremd.tenant(), () -> service.liste(w.site())))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThatThrownBy(() -> als(fremd.tenant(), () -> service.einheitAendern(s.geraetId(), 1,
                new AnlagensteuerungDto.EinheitAendern(null, "fremd", null, null, null))))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThat(als(fremd.tenant(), () -> registerbilder.fuer(w.site(), List.of(new MeasurementPlan.Entry(
                s.entityId(), "erzeuger.a.p_nvp_w", 5, null, "x", 90, null, null))))).isEmpty();
    }

    @Test
    void ohneWerteKeineDatenNieNullUndZustaendeSprechenIhrVokabular() {
        Welt w = welt("Erzeuger-Werte");
        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", w.box());
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));

        AnlagensteuerungDto.Werte leer = als(w.tenant(), () -> service.werte(w.site(), s.geraetId()));
        assertThat(leer.stand()).isEqualTo("noch_keine_daten");
        assertThat(leer.werte()).hasSize(26 + 3 * 7)
                .allSatisfy(x -> {
                    assertThat(x.wert()).isNull();
                    assertThat(x.zustand()).isEqualTo("keine_daten");
                });

        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        probe(w, s.entityId(), "erzeuger.a.p_nvp_w", -41230, "good", jetzt, 1);
        probe(w, s.entityId(), "erzeuger.wirkung.quelle_p", 1, "good", jetzt, 2);
        probe(w, s.entityId(), "erzeuger.nb.n_bits", 0b111, "good", jetzt, 3);
        probe(w, s.entityId(), "erzeuger.te[2].t_zustand", 9, "good", jetzt, 4);
        probe(w, s.entityId(), "erzeuger.a.p_erzeugung_w", 41000, "good", jetzt.minusSeconds(600), 5);
        AnlagensteuerungDto.Werte werte = als(w.tenant(), () -> service.werte(w.site(), s.geraetId()));
        assertThat(werte.stand()).isEqualTo("daten");
        Map<String, AnlagensteuerungDto.Wert> je = new java.util.HashMap<>();
        werte.werte().forEach(x -> je.put(x.pointKey(), x));
        assertThat(je.get("erzeuger.a.p_nvp_w").wert()).isEqualByComparingTo("-41230");
        assertThat(je.get("erzeuger.a.p_nvp_w").zustand()).isEqualTo("aktuell");
        assertThat(je.get("erzeuger.a.p_nvp_w").einheit()).isEqualTo("W");
        assertThat(je.get("erzeuger.wirkung.quelle_p").wort()).isEqualTo("netzbetreiber");
        assertThat(je.get("erzeuger.nb.n_bits").bits()).extracting(AnlagensteuerungDto.Bit::wort)
                .containsExactly("vorgabe_gueltig", "verbindung_steht", "wirkleistung_begrenzt");
        assertThat(je.get("erzeuger.te[2].t_zustand").teNr()).isEqualTo(2);
        assertThat(je.get("erzeuger.te[2].t_zustand").wort()).as("außerhalb des Vokabulars: roh, ohne Wort").isNull();
        assertThat(je.get("erzeuger.a.p_erzeugung_w").zustand()).isEqualTo("veraltet");
        assertThat(je.get("erzeuger.te[1].t_p_ist_w").wert()).isNull();
    }

    /**
     * {@code juengste} liest {@code device_measurement_sample} ohne {@code site} (SiteScopeArchitekturTest,
     * UEBER_MESSKOMPONENTE): die Reihe trägt nur den Mandanten-Zaun, den Standort-Zaun bringt die Quelle der
     * {@code entity_id}.
     */
    @Test
    void dieJuengstenWerteGibtEsNurUeberEineSichtbareSteuerung() {
        Welt w = welt("Erzeuger-Zaun");
        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", w.box());
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        probe(w, s.entityId(), "erzeuger.a.p_nvp_w", -41230, "good", Instant.now().truncatedTo(ChronoUnit.SECONDS), 1);
        List<String> punkt = List.of("erzeuger.a.p_nvp_w");

        Welt fremd = welt("Erzeuger-Zaun-Fremd");
        assertThat(als(fremd.tenant(), () -> repo.juengste(w.tenant(), s.entityId(), punkt))).singleElement()
                .as("fremder Mandant, selbst mit der richtigen tenant_id und entity_id: RLS")
                .extracting(AnlagensteuerungRepository.Jungster::zeit).isNull();

        Zugriff ohneStandort = new Zugriff("sub-zaun", Konto.BENUTZER, w.tenant(), Zugang.KONTO, List.of(),
                Instant.now());
        assertThat(alsMit(ohneStandort, () -> repo.steuerungen(w.site()))).isEmpty();
        assertThat(alsMit(ohneStandort, () -> repo.steuerung(s.geraetId()))).isEmpty();
        assertThatThrownBy(() -> alsMit(ohneStandort, () -> service.werte(w.site(), s.geraetId())))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThat(alsMit(ohneStandort, () -> repo.juengste(w.tenant(), s.entityId(), punkt))).singleElement()
                .as("die Reihe selbst hat keinen Standort-Zaun: deshalb nur eine entity_id aus STEUERUNG")
                .extracting(AnlagensteuerungRepository.Jungster::zeit).isNotNull();
    }

    @Test
    void programmstandOhneWertUnbekanntUndAelterAlsDieBibliothekWarnt() {
        Welt w = welt("Erzeuger-Programmstand");
        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", w.box());
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        assertThat(s.fassung().programmstandSoll()).as("folgt der Bibliothek").isNull();
        assertThat(s.programmstand().zustand()).isEqualTo("unbekannt");
        assertThat(s.programmstand().ist()).as("kein Wert, nie 0").isNull();
        assertThat(s.programmstand().soll()).isEqualTo(Programmstand.BIBLIOTHEK);
        assertThat(s.programmstand().sollQuelle()).isEqualTo("bibliothek");
        assertThat(s.programmstand().warnen()).isFalse();

        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        probe(w, s.entityId(), Programmstand.PUNKT, 2605, "good", jetzt.minusSeconds(60), 1);
        AnlagensteuerungDto.Programmstand alt = als(w.tenant(), () -> service.liste(w.site())).steuerungen().get(0)
                .programmstand();
        assertThat(alt.zustand()).isEqualTo("aelter");
        assertThat(alt.istText()).isEqualTo("26.05");
        assertThat(alt.warnen()).isTrue();
        assertThat(alt.gemessenAm().toInstant()).isEqualTo(jetzt.minusSeconds(60));

        // Der jüngste Wert zählt: nach dem Einspielen ist die Anlage aktuell.
        probe(w, s.entityId(), Programmstand.PUNKT, Programmstand.BIBLIOTHEK, "good", jetzt, 2);
        AnlagensteuerungDto.Programmstand neu = als(w.tenant(), () -> service.liste(w.site())).steuerungen().get(0)
                .programmstand();
        assertThat(neu.zustand()).isEqualTo("aktuell");
        assertThat(neu.warnen()).isFalse();

        // Ein Soll in der Fassung gilt vor der Bibliothek; ungültig ist 400 vor jedem Schreiben.
        root.update("UPDATE registerbild_fassung SET programmstand_soll = 2701 WHERE geraet_id = ?", s.geraetId());
        AnlagensteuerungDto.Programmstand fassung = als(w.tenant(), () -> service.liste(w.site())).steuerungen()
                .get(0).programmstand();
        assertThat(fassung.zustand()).isEqualTo("aelter");
        assertThat(fassung.sollText()).isEqualTo("27.01");
        assertThat(fassung.sollQuelle()).isEqualTo("fassung");
        assertThatThrownBy(() -> root.update("UPDATE registerbild_fassung SET programmstand_soll = 2613 "
                + "WHERE geraet_id = ?", s.geraetId())).hasMessageContaining("registerbild_fassung_programmstand_chk");
    }

    @Test
    void verlaufNenntJedeKurveDerFassungUndZaehltNurGuteWerteInIhremEimer() {
        Welt w = welt("Erzeuger-Verlauf");
        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", w.box());
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        java.time.LocalDate tag = java.time.LocalDate.of(2026, 10, 20);
        Instant mittag = tag.atTime(12, 0).atZone(AnlagensteuerungService.ZONE).toInstant();
        probe(w, s.entityId(), "erzeuger.te[2].t_p_ist_w", 40000, "good", mittag.plusSeconds(60), 1);
        probe(w, s.entityId(), "erzeuger.te[2].t_p_ist_w", 42000, "good", mittag.plusSeconds(120), 2);
        probe(w, s.entityId(), "erzeuger.te[2].t_p_ist_w", 99999, "invalid", mittag.plusSeconds(180), 3);
        probe(w, s.entityId(), "erzeuger.nb.n_p_prozent", 60, "good", mittag.plusSeconds(1200), 4);
        // GE-3: der Zählerstand Erzeugung je Einheit - die Seite der Einheit liest daraus die Energie heute.
        probe(w, s.entityId(), "erzeuger.te[2].t_e", 471820, "good", mittag.plusSeconds(60), 7);
        probe(w, s.entityId(), "erzeuger.te[2].t_e", 471823, "good", mittag.plusSeconds(600), 8);
        // Der Tag davor und ein Zustand gehören nicht in diese Kurven.
        probe(w, s.entityId(), "erzeuger.te[2].t_p_ist_w", 1, "good", mittag.minus(1, ChronoUnit.DAYS), 5);
        probe(w, s.entityId(), "erzeuger.te[2].t_zustand", 2, "good", mittag.plusSeconds(60), 6);

        AnlagensteuerungDto.Verlauf v = als(w.tenant(), () -> service.verlauf(w.site(), s.geraetId(), "day", tag));
        assertThat(v.range()).isEqualTo("day");
        assertThat(v.bucketMinutes()).isEqualTo(15);
        assertThat(v.kurven()).extracting(AnlagensteuerungDto.Kurve::pointKey)
                .as("jede Kurve der Fassung, auch ohne Eimer; kein Zustand, kein Alter")
                .containsExactlyElementsOf(ErzeugerRegisterbild.kurven(3))
                .contains("erzeuger.a.p_nvp_w", "erzeuger.a.speicher_fuellstand", "erzeuger.nb.n_p_prozent",
                        "erzeuger.dv.d_soll_w", "erzeuger.te[3].t_p_soll_w", "erzeuger.te[3].t_e")
                .doesNotContain("erzeuger.te[2].t_zustand", "erzeuger.a.a_alter_s", "erzeuger.nb.n_cosphi",
                        "erzeuger.nb.n_zaehler");
        Map<String, AnlagensteuerungDto.Kurve> je = new java.util.HashMap<>();
        v.kurven().forEach(k -> je.put(k.pointKey(), k));
        AnlagensteuerungDto.Kurve ist = je.get("erzeuger.te[2].t_p_ist_w");
        assertThat(ist.teNr()).isEqualTo(2);
        assertThat(ist.einheit()).isEqualTo("W");
        assertThat(ist.eimer()).singleElement().satisfies(e -> {
            assertThat(e.start().toInstant()).isEqualTo(mittag);
            assertThat(e.avg()).isEqualByComparingTo("41000");
            assertThat(e.max()).as("der ungültige Wert zählt nicht").isEqualByComparingTo("42000");
            assertThat(e.last()).isEqualByComparingTo("42000");
            assertThat(e.n()).isEqualTo(2);
        });
        assertThat(je.get("erzeuger.nb.n_p_prozent").eimer()).singleElement()
                .satisfies(e -> assertThat(e.start().toInstant()).isEqualTo(mittag.plusSeconds(900)));
        assertThat(je.get("erzeuger.a.p_nvp_w").eimer()).as("ohne Wert kein Eimer, nie 0").isEmpty();
        AnlagensteuerungDto.Kurve zaehler = je.get("erzeuger.te[2].t_e");
        assertThat(zaehler.einheit()).isEqualTo("kWh");
        assertThat(zaehler.eimer()).singleElement().satisfies(e -> {
            assertThat(e.min()).as("erste Lesung im Eimer").isEqualByComparingTo("471820");
            assertThat(e.last()).isEqualByComparingTo("471823");
        });

        AnlagensteuerungDto.Verlauf monat = als(w.tenant(), () -> service.verlauf(w.site(), s.geraetId(), "month",
                tag));
        assertThat(monat.from().toInstant()).isEqualTo(java.time.LocalDate.of(2026, 10, 1)
                .atStartOfDay(AnlagensteuerungService.ZONE).toInstant());
        assertThat(monat.kurven().stream().filter(k -> k.pointKey().equals("erzeuger.te[2].t_p_ist_w")).findFirst()
                .orElseThrow().eimer()).as("Berliner Tage").hasSize(2);

        assertThatThrownBy(() -> als(w.tenant(), () -> service.verlauf(w.site(), s.geraetId(), "quartal", tag)))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        UUID fremd = welt("Erzeuger-Verlauf-fremd").tenant();
        assertThatThrownBy(() -> als(fremd, () -> service.verlauf(w.site(), s.geraetId(), "day", tag)))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
    }

    /**
     * Die Namen aus dem Bild (Konzept §3.10). Seit Konzept Anlagenarten S2 (AK-7 A, Prüffall Engelhardt „mit dem Kunden
     * ist noch nicht ausgemacht, dass luox energy der Direktvermarkter ist“) ist der Direktvermarkter im Bild nur ein
     * Vorschlag: er landet in {@code direktvermarkter_bild}, nie im Feld des Kunden - weder leer noch belegt.
     */
    @Test
    void namenAusDemBildSindVorschlaegeUndDerNetzbetreiberWirdGemeldet() {
        Welt w = welt("Erzeuger-Namen");
        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", w.box());
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));

        AnlagensteuerungDto.NetzVermarktung leer = als(w.tenant(), () -> service.netzVermarktung(w.site()));
        assertThat(leer.revision()).isEqualTo(1);
        assertThat(leer.netzbetreiber()).as("kein Netzanschluss gebunden").isNull();
        assertThat(leer.hinweise()).isEmpty();

        AnlagensteuerungDto.NetzVermarktung n = als(w.tenant(), () -> service.namenAusBild(s.geraetId(),
                new AnlagensteuerungDto.NamenAusBild("N-ERGIE Netz GmbH", "WVV (Stadtwerke Würzburg)", List.of(
                        new AnlagensteuerungDto.TypAusBild(1, "Growatt Bild-Typ"),
                        new AnlagensteuerungDto.TypAusBild(2, "Growatt Bild-Typ"))), "sub-einrichter"));
        assertThat(n.namenAusBild().netzbetreiber()).isEqualTo("N-ERGIE Netz GmbH");
        assertThat(n.namenAusBild().direktvermarkter()).isEqualTo("WVV (Stadtwerke Würzburg)");
        assertThat(n.direktvermarkter()).as("S2: leer bleibt leer - der Name im Bild ist nur ein Vorschlag").isNull();
        assertThat(root.queryForObject("SELECT direktvermarkter FROM anlage_netz_vermarktung WHERE site_id = ?",
                String.class, w.site())).isNull();
        assertThat(n.hinweise()).singleElement().extracting(AnlagensteuerungDto.Hinweis::art)
                .isEqualTo("netzbetreiber_nicht_eingetragen");
        List<AnlagensteuerungDto.Einheit> einheiten = als(w.tenant(), () -> service.liste(w.site()))
                .steuerungen().get(0).einheiten();
        assertThat(einheiten.get(0).typ()).as("vorhandene Anzeige bleibt").isEqualTo("Growatt MAX 125KTL3-X LV");
        assertThat(einheiten.get(0).typBild()).isEqualTo("Growatt Bild-Typ");
        assertThat(einheiten.get(1).typ()).as("leere Anzeige wird vorbelegt").isEqualTo("Growatt Bild-Typ");
        // Eine Einheit, die die Steuerung nicht trägt: nie still umgehängt.
        assertThatThrownBy(() -> als(w.tenant(), () -> service.namenAusBild(s.geraetId(),
                new AnlagensteuerungDto.NamenAusBild(null, null, List.of(new AnlagensteuerungDto.TypAusBild(4, "X"))),
                "sub-einrichter"))).isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(409));

        // Umbenennen ändert nur die Anzeige.
        AnlagensteuerungDto.Einheit umbenannt = als(w.tenant(), () -> service.einheitAendern(s.geraetId(), 2,
                new AnlagensteuerungDto.EinheitAendern("pv_wechselrichter", "Süddach", "Growatt MAX 110KTL3-X",
                        new BigDecimal("110"), null)));
        assertThat(umbenannt.teNr()).isEqualTo(2);
        assertThat(umbenannt.typBild()).isEqualTo("Growatt Bild-Typ");
        assertThat(umbenannt.bezeichnung()).isEqualTo("Süddach");

        // Stammdaten: eine Prozentgrenze nur am statischen Einspeisemanagement, veraltete Revision 409.
        int revision = als(w.tenant(), () -> service.netzVermarktung(w.site())).revision();
        assertThatThrownBy(() -> als(w.tenant(), () -> service.netzVermarktungAendern(w.site(),
                new AnlagensteuerungDto.NetzVermarktungAendern(revision, null, null, "stufen", new BigDecimal("70")),
                "sub-einrichter"))).isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        AnlagensteuerungDto.NetzVermarktung g = als(w.tenant(), () -> service.netzVermarktungAendern(w.site(),
                new AnlagensteuerungDto.NetzVermarktungAendern(revision, "WVV", "relais_ma", "statisch",
                        new BigDecimal("70")), "sub-einrichter"));
        assertThat(g.revision()).isEqualTo(revision + 1);
        assertThat(g.direktvermarkterKanal()).isEqualTo("relais_ma");
        assertThatThrownBy(() -> als(w.tenant(), () -> service.netzVermarktungAendern(w.site(),
                new AnlagensteuerungDto.NetzVermarktungAendern(revision, "alt", null, null, null),
                "sub-einrichter"))).isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(409));

        // S2/AK-7: ein gespeicherter Name bleibt, was er ist - ein neues Bild ändert nur den Vorschlag.
        AnlagensteuerungDto.NetzVermarktung spaeter = als(w.tenant(), () -> service.namenAusBild(s.geraetId(),
                new AnlagensteuerungDto.NamenAusBild("N-ERGIE Netz GmbH", "luox energy", null), "sub-einrichter"));
        assertThat(spaeter.direktvermarkter()).isEqualTo("WVV");
        assertThat(spaeter.direktvermarkterKanal()).isEqualTo("relais_ma");
        assertThat(spaeter.namenAusBild().direktvermarkter()).isEqualTo("luox energy");
    }

    @Test
    void ersteStammdatenMitRevisionNullUndEinheitZiehtMitDemControllerUm() {
        Welt w = welt("Erzeuger-Wechsel");
        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", w.box());
        AnlagensteuerungDto.NetzVermarktung erst = als(w.tenant(), () -> service.netzVermarktungAendern(w.site(),
                new AnlagensteuerungDto.NetzVermarktungAendern(0, null, "keiner", "fernwirk", null), "sub"));
        assertThat(erst.revision()).isEqualTo(2);

        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w), "sub"));
        // Der Controllerwechsel kopiert jedes Teil: die Einheit behält TE-Nr., Art, Nennleistung und MaStR-SEE.
        // Der alte Einbau endet morgen, der neue beginnt dort (ein Einbau je Gerät und Zeitpunkt).
        Instant am = Instant.now().truncatedTo(ChronoUnit.MINUTES).plus(1, ChronoUnit.DAYS);
        root.update("UPDATE geraet SET ausgebaut_am = ? WHERE id = ?", Timestamp.from(am), s.geraetId());
        UUID neu = root.queryForObject("INSERT INTO geraet (tenant_id, site_id, kennzeichen, einbau_kennzeichen, "
                + "geraeteart, eingebaut_am) SELECT tenant_id, site_id, kennzeichen, kennzeichen || 'b', geraeteart, ? "
                + "FROM geraet WHERE id = ? RETURNING id", UUID.class, Timestamp.from(am), s.geraetId());
        GeraetRepository.Teil einheit = als(w.tenant(), () -> geraete.teileDes(s.geraetId())).stream()
                .filter(t -> Integer.valueOf(1).equals(t.teNr())).findFirst().orElseThrow();
        assertThat(einheit.istKarte()).isFalse();
        UUID kopie = als(w.tenant(), () -> geraete.karteWechseln(w.tenant(), einheit, neu, am, true));
        assertThat(root.queryForMap("SELECT teilart, te_nr, einheit_art, nennleistung_kw, registry_unit_id "
                + "FROM geraet_teil WHERE id = ?", kopie)).containsEntry("teilart", "erzeugungseinheit")
                .containsEntry("te_nr", 1).containsEntry("einheit_art", "pv_wechselrichter")
                .containsEntry("registry_unit_id", "SEE912345678901");
    }

    @Test
    void netzUndVermarktungAusDemAnlegeSchrittBelegtNurLeeres() {
        Welt w = welt("Erzeuger-Erstbelegung");
        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", w.box());
        // Der Kunde hat den Direktvermarkter schon gepflegt; das Einspeisemanagement ist noch leer.
        als(w.tenant(), () -> service.netzVermarktungAendern(w.site(),
                new AnlagensteuerungDto.NetzVermarktungAendern(0, "Next Kraftwerke", "modbus", null, null), "sub"));
        AnlagensteuerungDto.Anlegen basis = gore(w);
        AnlagensteuerungDto.Anlegen schief = mitNetz(basis, new AnlagensteuerungDto.NetzVermarktungVorbelegen(
                "WVV", "relais_ma", "stufen", new BigDecimal("70")));
        // Eine Prozentgrenze nur zum statischen Einspeisemanagement - geprüft, bevor etwas entsteht.
        assertThatThrownBy(() -> als(w.tenant(), () -> service.anlegen(w.site(), schief, "sub-einrichter")))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        assertThat(als(w.tenant(), () -> service.liste(w.site())).steuerungen()).isEmpty();

        als(w.tenant(), () -> service.anlegen(w.site(), mitNetz(basis, new AnlagensteuerungDto.NetzVermarktungVorbelegen(
                "WVV (Stadtwerke Würzburg)", "relais_ma", "stufen", null)), "sub-einrichter"));
        AnlagensteuerungDto.NetzVermarktung nv = als(w.tenant(), () -> service.netzVermarktung(w.site()));
        assertThat(nv.direktvermarkter()).isEqualTo("Next Kraftwerke");
        assertThat(nv.direktvermarkterKanal()).isEqualTo("modbus");
        assertThat(nv.einspeisemanagement()).isEqualTo("stufen");
        assertThat(nv.einspeisemanagementProzent()).isNull();
        assertThat(nv.revision()).isEqualTo(3);
    }

    /**
     * Berichtigung vom 07.12.2026 (Engelhardt, E2-A): der Weg „über die VoltPilot-Box“ wird gespeichert. Die Prüfung
     * der Tabelle (V20261207190000) kennt das Wort {@code box}, das {@code DV_KANAELE} annimmt. Ohne sie lehnte die
     * Datenbank ab, was die Route schon angenommen hatte.
     */
    @Test
    void derWegUeberDieBoxWirdGespeichert() {
        Welt w = welt("Erzeuger-Box");
        faehig(w.box());
        AnlagensteuerungDto.NetzVermarktung nv = als(w.tenant(), () -> service.netzVermarktungAendern(w.site(),
                new AnlagensteuerungDto.NetzVermarktungAendern(0, "luox energy", "box", "fernwirk", null), "sub"));
        assertThat(nv.direktvermarkterKanal()).isEqualTo("box");
        assertThat(nv.direktvermarkter()).isEqualTo("luox energy");
        assertThat(root.queryForObject("SELECT direktvermarkter_kanal FROM anlage_netz_vermarktung WHERE site_id = ?",
                String.class, w.site())).isEqualTo("box");
    }

    // ------------------------------------------------------------- EZ-18 Messplan automatisch

    private static void faehig(UUID box) {
        root.update("UPDATE device SET supports = '[\"erzeuger_registerbild\"]'::jsonb, supports_reported_at = now() "
                + "WHERE id = ?", box);
    }

    private static List<Map<String, Object>> zeilen(UUID box, UUID entity) {
        return root.queryForList("SELECT point_key, enabled, cadence_s, desired_revision, changed_by "
                + "FROM device_measurement_selection WHERE device_id = ? AND entity_id = ? ORDER BY desired_revision",
                box, entity);
    }

    private static List<JsonNode> protokoll(Welt w, UUID box) {
        return root.queryForList("SELECT neu::text FROM data_source_aenderung WHERE data_source_id = ? "
                + "AND art = 'messwerte_ausgewaehlt' AND device_id = ? ORDER BY id", String.class, w.quelle(), box)
                .stream().map(t -> {
                    try {
                        return MAPPER.readTree(t);
                    } catch (Exception e) {
                        throw new IllegalStateException(e);
                    }
                }).toList();
    }

    @Test
    void nachDemAnlegenLiestDieZustaendigeBoxDieSteuerungVonAllein() throws Exception {
        Welt w = welt("Erzeuger-Messplan");
        faehig(w.box());
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));

        // Jeder Punkt des Bilds für die zuständige Box, an der Komponente, mit dem Takt des Katalogs, je Punkt eine
        // Revision — niemand hat etwas angehakt.
        List<Map<String, Object>> zeilen = zeilen(w.box(), s.entityId());
        assertThat(zeilen).extracting(z -> (String) z.get("point_key"))
                .containsExactlyElementsOf(ErzeugerRegisterbild.punkte(3));
        assertThat(zeilen).allSatisfy(z -> {
            assertThat(z.get("enabled")).isEqualTo(true);
            assertThat(z.get("changed_by")).isEqualTo(MeasurementSelectionService.AUTOMATIK_AKTEUR);
        });
        Map<String, Object> takt = new java.util.HashMap<>();
        zeilen.forEach(z -> takt.put((String) z.get("point_key"), z.get("cadence_s")));
        assertThat(takt.get("erzeuger.a.p_erzeugung_w")).isEqualTo(60);
        assertThat(takt.get("erzeuger.te[2].t_p_ist_w")).isEqualTo(60);
        assertThat(takt.get("erzeuger.te[2].t_e")).isEqualTo(300);
        assertThat(takt.get("erzeuger.kopf.programmstand")).isEqualTo(300);
        assertThat(root.queryForObject("SELECT count(*) FROM device_measurement_selection_event WHERE device_id = ? "
                + "AND event_kind = 'selection_requested'", Integer.class, w.box())).isEqualTo(47);
        MeasurementSelectionService.State stand = als(w.tenant(), () -> auswahl.state(w.box()));
        assertThat(stand.desiredRevision()).isEqualTo(47);
        assertThat(stand.status()).as("wartet auf die Quittung der Box").isEqualTo("pending_edge");
        assertThat(stand.volumeEstimate().hardRejected()).isFalse();

        // Das Dokument, das der Publisher der Box zustellt: Revision 47, jeder Punkt mit seiner Komponente, und die
        // Parameter des Bilds — ohne sie bliebe jeder Erzeuger-Punkt ungelesen.
        JsonNode dokument = MAPPER.readTree(ZustellungOhneBroker.dokument(auswahlRepo, auswahl, kadenzen, MAPPER,
                w.tenant(), w.box(), faehigkeiten, registerbilder));
        assertThat(dokument.path("revision").asLong()).isEqualTo(47);
        assertThat(dokument.path("selections")).hasSize(47)
                .allSatisfy(e -> assertThat(e.path("entity_id").asText()).isEqualTo(s.entityId().toString()));
        assertThat(dokument.path("erzeuger_registerbilder")).hasSize(1);
        assertThat(dokument.path("erzeuger_registerbilder").get(0).path("entity_id").asText())
                .isEqualTo(s.entityId().toString());
        assertThat(dokument.path("erzeuger_registerbilder").get(0).path("te_anzahl").asInt()).isEqualTo(3);

        // Das Protokoll der Datenquelle nennt es, einmal, mit der Box.
        List<JsonNode> eintraege = protokoll(w, w.box());
        assertThat(eintraege).hasSize(1);
        JsonNode neu = eintraege.get(0);
        assertThat(neu.path("anlass").asText()).isEqualTo("anlegen");
        assertThat(neu.path("gewaehlt").asInt()).isEqualTo(47);
        assertThat(neu.path("ausgelassen")).isEmpty();
        assertThat(AenderungSatz.satz("datenquelle", "messwerte_ausgewaehlt", null, neu, null))
                .isEqualTo("Messwerte für die Box ausgewählt: 47 von 47");
        assertThat(root.queryForObject("SELECT actor_name FROM data_source_aenderung WHERE data_source_id = ? "
                + "AND art = 'messwerte_ausgewaehlt'", String.class, w.quelle())).isEqualTo("Messplan");

        // Eine versorgte Steuerung findet das Nachholen nicht.
        assertThat(messplan.nachholen()).doesNotContain(w.box());
        assertThat(zeilen(w.box(), s.entityId())).hasSize(47);
    }

    @Test
    void nachholenVersorgtEineSteuerungOhneAuswahlEinmalAchtetDieAbwahlUndFolgtDemBoxwechsel() {
        Welt w = welt("Erzeuger-Nachholen");
        faehig(w.box());
        UUID zuweisung = root.queryForObject("SELECT id FROM data_source_assignment WHERE data_source_id = ?",
                UUID.class, w.quelle());
        // Beim Anlegen ist die Übergabe der Quelle offen, es gibt keine ausführende Box — so steht die Steuerung da
        // wie eine, die vor EZ-18 angelegt wurde (Gore): ohne jede Auswahl.
        root.update("INSERT INTO data_source_handover (tenant_id, data_source_id, site_id, assignment_id, reader_id, "
                + "target_id, phase, due_at, event_id) VALUES (?, ?, ?, ?, ?, ?, 'removing', now(), gen_random_uuid())",
                w.tenant(), w.quelle(), w.site(), zuweisung, w.box(), w.box());
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        assertThat(zeilen(w.box(), s.entityId())).isEmpty();
        assertThat(messplan.nachholen()).as("Übergabe offen: wartet auf den nächsten Takt").doesNotContain(w.box());
        assertThat(zeilen(w.box(), s.entityId())).isEmpty();
        assertThat(protokoll(w, w.box())).isEmpty();

        // Die Übergabe ist durch: das Nachholen wählt alle Punkte, genau einmal.
        root.update("UPDATE data_source_handover SET phase = 'active' WHERE data_source_id = ?", w.quelle());
        assertThat(messplan.nachholen()).containsOnlyOnce(w.box());
        assertThat(zeilen(w.box(), s.entityId())).hasSize(47);
        assertThat(protokoll(w, w.box())).singleElement()
                .satisfies(n -> assertThat(n.path("anlass").asText()).isEqualTo("nachholen"));
        assertThat(messplan.nachholen()).doesNotContain(w.box());
        assertThat(root.queryForObject("SELECT count(*) FROM device_measurement_selection_event WHERE device_id = ?",
                Integer.class, w.box())).isEqualTo(47);

        // Eine Abwahl von Hand bleibt stehen: die Box hat eine Auswahl, das Nachholen fasst sie nicht an.
        als(w.tenant(), () -> auswahl.change(w.box(), s.entityId(), "erzeuger.nb.n_cosphi",
                new MeasurementSelectionService.Change(47, UUID.randomUUID(), false, null),
                new MeasurementSelectionService.Actor("sub-einrichter", "Ines")));
        assertThat(messplan.nachholen()).doesNotContain(w.box());
        assertThat(root.queryForObject("SELECT enabled FROM device_measurement_selection WHERE device_id = ? "
                + "AND entity_id = ? AND point_key = 'erzeuger.nb.n_cosphi'", Boolean.class, w.box(), s.entityId()))
                .isFalse();

        // „Zuständige Box wechseln“: die neue Box hat für die Steuerung keine Auswahl — das Nachholen versorgt sie,
        // sobald sie die Quelle ausführt.
        UUID neueBox = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, w.tenant(), w.site(), "edge-erzeugernachholenneu");
        faehig(neueBox);
        root.update("UPDATE data_source_assignment SET effective_to = date_trunc('minute', now()) WHERE id = ?",
                zuweisung);
        UUID zweite = root.queryForObject("INSERT INTO data_source_assignment (tenant_id, data_source_id, device_id, "
                + "protokoll, adresse, effective_from) SELECT d.tenant_id, d.id, ?, d.protokoll, d.adresse, "
                + "date_trunc('minute', now()) FROM data_source d WHERE d.id = ? RETURNING id", UUID.class, neueBox,
                w.quelle());
        root.update("UPDATE data_source_handover SET assignment_id = ?, reader_id = ?, target_id = ? "
                + "WHERE data_source_id = ?", zweite, neueBox, neueBox, w.quelle());
        assertThat(messplan.nachholen()).containsOnlyOnce(neueBox).doesNotContain(w.box());
        assertThat(zeilen(neueBox, s.entityId())).hasSize(47);
        assertThat(protokoll(w, neueBox)).singleElement()
                .satisfies(n -> assertThat(n.path("anlass").asText()).isEqualTo("nachholen"));
        assertThat(messplan.nachholen()).doesNotContain(neueBox);
    }

    @Test
    void auchDasBildMitZehnEinheitenPasstMitDemTaktDesKatalogsInsBudget() {
        Welt w = welt("Erzeuger-Budget");
        faehig(w.box());
        // Zehn Einheiten: 26 + 10 × 7 = 96 Punkte. Mit dem Takt 60 s (Leistungen, Zustände) und 300 s (Kopf, Energiezähler)
        // sind das 82 × 1 + 14 × 0,2 = 84,8 Messwerte je Minute, weit unter der Grenze von 600. Mit dem früheren
        // Takt 5 s waren es 723 und das Bild passte nur bis zur Einheit 7.
        List<AnlagensteuerungDto.NeueEinheit> zehn = IntStream.rangeClosed(1, 10)
                .mapToObj(n -> new AnlagensteuerungDto.NeueEinheit(n, "pv_wechselrichter", "WR " + n, null, null, null,
                        null)).toList();
        AnlagensteuerungDto.Anlegen gross = new AnlagensteuerungDto.Anlegen(w.quelle(), 1, "Große Anlage", null, null,
                null, null, null, "pv", null, null, null, null, zehn, null);
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gross,
                "sub-einrichter"));

        List<String> gewaehlt = zeilen(w.box(), s.entityId()).stream().map(z -> (String) z.get("point_key")).toList();
        assertThat(gewaehlt).containsExactlyElementsOf(ErzeugerRegisterbild.punkte(10));
        MeasurementSelectionService.State stand = als(w.tenant(), () -> auswahl.state(w.box()));
        assertThat(stand.volumeEstimate().hardRejected()).isFalse();
        assertThat(stand.volumeEstimate().samplesPerMinute()).isEqualTo(84.8);
    }

    @Test
    void reichtDasBudgetNichtWirdAusgelassenUndProtokolliertUndNichtNochmalVersucht() {
        Welt w = welt("Erzeuger-Budget-Voll");
        faehig(w.box());
        List<AnlagensteuerungDto.NeueEinheit> zehn = IntStream.rangeClosed(1, 10)
                .mapToObj(n -> new AnlagensteuerungDto.NeueEinheit(n, "pv_wechselrichter", "WR " + n, null, null, null,
                        null)).toList();
        AnlagensteuerungDto.Anlagensteuerung erste = als(w.tenant(), () -> service.anlegen(w.site(),
                new AnlagensteuerungDto.Anlegen(w.quelle(), 1, "Erste", null, null, null, null, null, "pv", null, null,
                        null, null, zehn, null), "sub-einrichter"));
        // Ein Betreiber hat 40 schnelle Punkte der ersten Anlage auf 5 s gestellt: 480 + rund 45 Werte je Minute von
        // der Grenze 600 belegt, für die zweite Anlage bleiben rund 75.
        root.update("UPDATE device_measurement_selection SET cadence_s = 5 WHERE device_id = ? AND entity_id = ? "
                + "AND point_key IN (SELECT point_key FROM device_measurement_selection WHERE device_id = ? "
                + "AND entity_id = ? AND cadence_s = 60 ORDER BY point_key LIMIT 40)",
                w.box(), erste.entityId(), w.box(), erste.entityId());

        root.update("UPDATE data_source SET geraete_ids = '{1,2}' WHERE id = ?", w.quelle());
        AnlagensteuerungDto.Anlagensteuerung zweite = als(w.tenant(), () -> service.anlegen(w.site(),
                new AnlagensteuerungDto.Anlegen(w.quelle(), 2, "Zweite", null, null, null, null, null, "pv", null, null,
                        null, null, zehn, null), "sub-einrichter"));

        List<String> gewaehltePunkte = zeilen(w.box(), zweite.entityId()).stream()
                .map(z -> (String) z.get("point_key")).toList();
        // Frei sind 600 - (84,8 + 40 × 11) = 75,2 Werte je Minute. Das Bild kommt in seiner Reihenfolge: die 26 festen
        // Punkte kosten 22,8 (4 Kopfpunkte zu 0,2, 22 zu 1), jede Einheit 6,2 (sechs Punkte zu 1, t_e zu 0,2). Die
        // Einheiten 1-8 passen ganz (72,4), von Einheit 9 passen t_zustand und t_bits (74,4); t_art (75,4) ist der
        // erste ausgelassene Punkt. Danach passen nur noch die Zähler t_e der Einheiten 9 und 10 (je 0,2).
        List<String> bild = ErzeugerRegisterbild.punkte(10);
        java.util.Set<String> erwartet = new java.util.HashSet<>(bild.subList(0, 26));
        erwartet.addAll(bild.subList(26, 26 + 8 * 7));
        erwartet.addAll(List.of("erzeuger.te[9].t_zustand", "erzeuger.te[9].t_bits", "erzeuger.te[9].t_e",
                "erzeuger.te[10].t_e"));
        assertThat(gewaehltePunkte).containsExactlyInAnyOrderElementsOf(erwartet);
        JsonNode neu = protokoll(w, w.box()).get(protokoll(w, w.box()).size() - 1);
        assertThat(neu.path("angefragt").asInt()).isEqualTo(96);
        assertThat(neu.path("gewaehlt").asInt()).isEqualTo(86);
        assertThat(neu.path("ausgelassen")).hasSize(10)
                .allSatisfy(a -> assertThat(a.path("grund").asText()).isEqualTo("budget"));
        assertThat(neu.path("ausgelassen").get(0).path("point_key").asText()).isEqualTo("erzeuger.te[9].t_art");
        assertThat(AenderungSatz.satz("datenquelle", "messwerte_ausgewaehlt", null, neu, null))
                .isEqualTo("Messwerte für die Box ausgewählt: 86 von 96, 10 ausgelassen (Messwertbudget)");
        assertThat(messplan.nachholen()).as("das Nachholen versucht es für diese Box nicht wieder")
                .doesNotContain(w.box());
        assertThat(zeilen(w.box(), zweite.entityId())).hasSize(86);
    }

    private static AnlagensteuerungDto.Anlegen mitNetz(AnlagensteuerungDto.Anlegen a,
            AnlagensteuerungDto.NetzVermarktungVorbelegen nv) {
        return new AnlagensteuerungDto.Anlegen(a.dataSourceId(), a.unitId(), a.bezeichnung(), a.hersteller(), a.typ(),
                a.basisadresse(), a.funktionscode(), a.wortfolge(), a.anlagenart(), a.steuerungKennung(), a.rseStufen(),
                a.veraltetNetzpunktS(), a.programmstandSoll(), a.einheiten(), nv);
    }

    // ------------------------------------------------------------- EZ-21 Box-Quelle der Anlagensteuerung

    private static void meldet(UUID box, String... woerter) {
        root.update("UPDATE device SET supports = ?::jsonb, supports_reported_at = now() WHERE id = ?",
                MAPPER.valueToTree(List.of(woerter)).toString(), box);
    }

    private static String pin(UUID entity) {
        return root.queryForObject("SELECT edge_source_id FROM measurement_point WHERE id = ?", String.class, entity);
    }

    /** Der Registry-Push, wie ihn die Cloud der Box zuletzt zugestellt hat — die Steuerung darin. */
    private JsonNode steuerungImPush(Welt w, UUID box) throws Exception {
        ArgumentCaptor<byte[]> nutzlast = ArgumentCaptor.forClass(byte[].class);
        verify(registryPublisher, atLeastOnce()).publishRegistry(eq(w.tenant()), eq(w.site()), eq(box),
                nutzlast.capture());
        JsonNode push = MAPPER.readTree(nutzlast.getValue());
        assertThat(push.path("device_id").asText()).isEqualTo(box.toString());
        for (JsonNode e : push.path("entities")) {
            if (AnlagensteuerungRepository.ENTITY_TYPE.equals(e.path("entity_type").asText())) return e;
        }
        throw new AssertionError("keine Anlagensteuerung im Push: " + push);
    }

    @Test
    void nachDemAnlegenTraegtDerPushAnEineBoxMitDemWortTreiberUndPin() throws Exception {
        Welt w = welt("Erzeuger-Quelle");
        meldet(w.box(), ErzeugerRegisterbild.FAEHIGKEIT, AnlagensteuerungQuelle.FAEHIGKEIT);
        clearInvocations(registryPublisher);
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        // Wie der Controller nach dem Commit.
        als(w.tenant(), () -> {
            quelle.zustellen(w.site());
            return null;
        });

        AnlagensteuerungQuelle.Transport t = new AnlagensteuerungQuelle.Transport("192.168.1.50", 503, 1);
        String erwartet = AnlagensteuerungQuelle.kennung(t);
        assertThat(pin(s.entityId())).as("der Pin steht an der Komponente").isEqualTo(erwartet);
        JsonNode e = steuerungImPush(w, w.box());
        assertThat(e.path("entity_id").asText()).isEqualTo(s.entityId().toString());
        assertThat(e.path("edge_source_id").asText()).isEqualTo(erwartet);
        assertThat(e.path("driver")).isEqualTo(MAPPER.readTree("""
                {"communication":"modbus_tcp","interval_s":5,
                 "connection":{"ip":"192.168.1.50","port":503,"unit_id":1},"data_source_id":"DQ-1"}"""));
        // Keine Marke, kein Modell, keine Rolle: die Box schlägt für eine SPS nichts im Katalog nach.
        assertThat(e.path("driver").has("brand")).isFalse();
        assertThat(e.path("driver").has("role")).isFalse();

        // Eine versorgte Steuerung findet das Nachholen nicht.
        assertThat(quelle.nachholen()).doesNotContain(w.site());
    }

    @Test
    void eineAlteBoxOhneDasWortBekommtDieSteuerungWieHeute() throws Exception {
        Welt w = welt("Erzeuger-Quelle-Alt");
        meldet(w.box(), ErzeugerRegisterbild.FAEHIGKEIT);
        clearInvocations(registryPublisher);
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        als(w.tenant(), () -> {
            quelle.zustellen(w.site());
            return null;
        });

        assertThat(pin(s.entityId())).as("kein Pin, solange die Box ihn nicht versteht").isNull();
        JsonNode e = steuerungImPush(w, w.box());
        assertThat(e.has("edge_source_id")).isFalse();
        assertThat(e.path("driver")).as("höchstens das Kennzeichen der Datenquelle, wie vor EZ-21")
                .isEqualTo(MAPPER.readTree("{\"data_source_id\":\"DQ-1\"}"));
        assertThat(quelle.nachholen()).as("die Box kann es nicht: nichts nachzuholen").doesNotContain(w.site());

        // Selbst ein gespeicherter Pin reist nicht an eine Box, die ihn nicht versteht (etwa nach einem Wechsel
        // auf eine ältere Box): ihr Push bleibt Byte für Byte der von vorher.
        root.update("UPDATE measurement_point SET edge_source_id = 'src-2hv35pcn' WHERE id = ?", s.entityId());
        clearInvocations(registryPublisher);
        als(w.tenant(), () -> {
            quelle.zustellen(w.site());
            return null;
        });
        JsonNode wieder = steuerungImPush(w, w.box());
        assertThat(wieder.has("edge_source_id")).isFalse();
        assertThat(wieder.path("driver").has("connection")).isFalse();
    }

    @Test
    void nachholenVersorgtGoreNachDemBoxUpdateEinmalUndFolgtAdresseUndBox() throws Exception {
        Welt w = welt("Erzeuger-Quelle-Gore");
        // So steht Gore da: angelegt an einer Box, die das Erzeuger-Bild liest, aber die Quelle nicht kennt.
        meldet(w.box(), ErzeugerRegisterbild.FAEHIGKEIT);
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        assertThat(pin(s.entityId())).isNull();
        assertThat(quelle.nachholen()).doesNotContain(w.site());

        // Das Box-Update: die Meldung der Box stößt Pin und Push sofort an (nach dem Commit der Meldung).
        clearInvocations(registryPublisher);
        als(w.tenant(), () -> {
            faehigkeiten.record(w.box(), Instant.now(), List.of(ErzeugerRegisterbild.FAEHIGKEIT,
                    AnlagensteuerungQuelle.FAEHIGKEIT));
            return null;
        });
        String erwartet = AnlagensteuerungQuelle.kennung(new AnlagensteuerungQuelle.Transport("192.168.1.50", 503, 1));
        assertThat(pin(s.entityId())).isEqualTo(erwartet);
        assertThat(steuerungImPush(w, w.box()).path("edge_source_id").asText()).isEqualTo(erwartet);
        assertThat(quelle.nachholen()).as("versorgt: nichts mehr nachzuholen").doesNotContain(w.site());

        // Ohne den Anstoß (Deploy NACH dem Box-Update): das Nachholen findet den fehlenden Pin, genau einmal.
        root.update("UPDATE measurement_point SET edge_source_id = NULL WHERE id = ?", s.entityId());
        clearInvocations(registryPublisher);
        assertThat(quelle.nachholen()).containsOnlyOnce(w.site());
        assertThat(pin(s.entityId())).isEqualTo(erwartet);
        assertThat(steuerungImPush(w, w.box()).path("driver").path("connection").path("ip").asText())
                .isEqualTo("192.168.1.50");
        assertThat(quelle.nachholen()).doesNotContain(w.site());

        // Eine geänderte Adresse der Datenquelle: Pin und Treiber folgen ihr.
        root.update("UPDATE data_source SET adresse = '192.168.1.51:502' WHERE id = ?", w.quelle());
        clearInvocations(registryPublisher);
        assertThat(quelle.nachholen()).containsOnlyOnce(w.site());
        String neu = AnlagensteuerungQuelle.kennung(new AnlagensteuerungQuelle.Transport("192.168.1.51", 502, 1));
        assertThat(pin(s.entityId())).isEqualTo(neu);
        JsonNode e = steuerungImPush(w, w.box());
        assertThat(e.path("edge_source_id").asText()).isEqualTo(neu);
        assertThat(e.path("driver").path("connection").path("port").asInt()).isEqualTo(502);

        // „Zuständige Box wechseln“: Treiber und Pin hängen an der Box, die die Quelle JETZT liest — eine ältere
        // neue Box bekommt sie nicht, eine mit dem Wort schon.
        UUID neueBox = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, w.tenant(), w.site(), "edge-erzeugerquelleneu");
        root.update("UPDATE data_source_assignment SET effective_to = date_trunc('minute', now()) "
                + "WHERE data_source_id = ?", w.quelle());
        root.update("INSERT INTO data_source_assignment (tenant_id, data_source_id, device_id, protokoll, adresse, "
                + "effective_from) SELECT d.tenant_id, d.id, ?, d.protokoll, d.adresse, date_trunc('minute', now()) "
                + "FROM data_source d WHERE d.id = ?", neueBox, w.quelle());
        meldet(neueBox, ErzeugerRegisterbild.FAEHIGKEIT);
        assertThat(als(w.tenant(), () -> quelle.fuerBox(w.site(), neueBox)).get(s.entityId()).driver()).isNull();
        meldet(neueBox, ErzeugerRegisterbild.FAEHIGKEIT, AnlagensteuerungQuelle.FAEHIGKEIT);
        var an = als(w.tenant(), () -> quelle.fuerBox(w.site(), neueBox)).get(s.entityId());
        assertThat(an.edgeSourceId()).isEqualTo(neu);
        assertThat(an.driver().path("connection").path("ip").asText()).isEqualTo("192.168.1.51");
        assertThat(als(w.tenant(), () -> quelle.pinsSetzen(w.site(), w.box())))
                .as("die alte Box liest die Quelle nicht mehr").isFalse();
    }

    /**
     * UEMS EZ-22 (Gore, Neue Halle): die Werte kamen an, Aufbau und Box-Seite sagten trotzdem „Wartet auf die ersten
     * Daten“. Die Topologie las die Lebendigkeit aus telemetry_v2 (eine Steuerung hat keinen Kanal dort), der
     * Quellstatus war der der Selbstverdrahtung (die die Quelle plant-controller nie liest). Beide folgen jetzt der
     * jüngsten Lesung des Erzeuger-Bilds, mit der Frist der Werte-Fläche.
     */
    @Test
    void topologieUndQuellstatusFolgenDerJuengstenLesungDerSteuerung() {
        Welt w = welt("Erzeuger-Lesung-Gore");
        meldet(w.box(), ErzeugerRegisterbild.FAEHIGKEIT, AnlagensteuerungQuelle.FAEHIGKEIT);
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        String pin = pin(s.entityId());
        assertThat(pin).isNotNull();
        // So meldet die Box die Quelle der Steuerung: die Selbstverdrahtung liest sie nie.
        root.update("INSERT INTO device_source_status (device_id, source_id, tenant_id, site_id, kind, role, label, "
                + "health, reported_at) VALUES (?, ?, ?, ?, 'source', 'plant-controller', 'Anlagensteuerung', 'never', "
                + "now())", w.box(), pin, w.tenant(), w.site());

        assertThat(gesundheit(w, s.entityId())).as("ohne Lesung: ehrlich nie").isEqualTo("never");
        assertThat(quelleDerSteuerung(w, pin).health()).isEqualTo("never");
        assertThat(quelleDerSteuerung(w, pin).readAt()).isNull();

        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        probe(w, s.entityId(), "erzeuger.a.p_erzeugung_w", 312400, "good", jetzt.minusSeconds(5), 1);
        probe(w, s.entityId(), "erzeuger.a.p_nvp_w", 877100, "good", jetzt, 2);
        assertThat(gesundheit(w, s.entityId())).isEqualTo("ok");
        SiteSourceDto liefert = quelleDerSteuerung(w, pin);
        assertThat(liefert.health()).isEqualTo("ok");
        assertThat(liefert.readAt()).as("die jüngste Lesung, nicht die erste").isEqualTo(jetzt);
        assertThat(liefert.label()).as("sonst bleibt die Meldung der Box").isEqualTo("Anlagensteuerung");

        // Eine Lesung jenseits der Frist der Werte-Fläche: die Steuerung meldet sich gerade nicht.
        root.update("DELETE FROM device_measurement_sample WHERE entity_id = ?", s.entityId());
        probe(w, s.entityId(), "erzeuger.kopf.programmstand", 2610, "good", jetzt.minusSeconds(600), 3);
        assertThat(gesundheit(w, s.entityId())).isEqualTo("stale");
        assertThat(quelleDerSteuerung(w, pin).health()).isEqualTo("stale");

        // Ein Spiegel ist keine Lesung der Steuerung.
        root.update("DELETE FROM device_measurement_sample WHERE entity_id = ?", s.entityId());
        probe(w, s.entityId(), "erzeuger.a.p_nvp_w", 877100, "good", jetzt, 4);
        root.update("UPDATE device_measurement_sample SET role = 'spiegel' WHERE entity_id = ?", s.entityId());
        assertThat(gesundheit(w, s.entityId())).isEqualTo("never");
    }

    /**
     * Der 12.12.2026 (Engelhardt): die Box liest die Steuerung, ihre gespeicherten Werte sind aber Stunden alt, weil sie
     * die ältesten zuerst nachliefert. Die Meldung der Box zählt als Lesung - bis die Box schweigt.
     */
    @Test
    void waehrendDerNachlieferungZaehltDieLesungDieDieBoxSelbstMeldet() {
        Welt w = welt("Erzeuger-Lesung-Nachlieferung");
        meldet(w.box(), ErzeugerRegisterbild.FAEHIGKEIT, AnlagensteuerungQuelle.FAEHIGKEIT);
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> service.anlegen(w.site(), gore(w),
                "sub-einrichter"));
        String pin = pin(s.entityId());
        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        probe(w, s.entityId(), "erzeuger.a.p_nvp_w", 877100, "good", jetzt.minusSeconds(9 * 3600), 1);
        // Die Uhr der Box geht eine Stunde nach; das Alter der Lesung (5 s) rechnet sie in sich selbst.
        root.update("INSERT INTO device_source_status (device_id, source_id, tenant_id, site_id, kind, role, label, "
                + "health, read_at, reported_at) VALUES (?, ?, ?, ?, 'source', 'plant-controller', 'Anlagensteuerung', "
                + "'ok', ?, ?)", w.box(), pin, w.tenant(), w.site(), Timestamp.from(jetzt.minusSeconds(3605)),
                Timestamp.from(jetzt.minusSeconds(3600)));
        root.update("UPDATE device SET device_status_seen_at = ? WHERE id = ?", Timestamp.from(jetzt), w.box());

        assertThat(gesundheit(w, s.entityId())).isEqualTo("ok");
        assertThat(quelleDerSteuerung(w, pin).health()).isEqualTo("ok");
        assertThat(quelleDerSteuerung(w, pin).readAt()).isEqualTo(jetzt.minusSeconds(5));

        root.update("UPDATE device SET device_status_seen_at = ? WHERE id = ?",
                Timestamp.from(jetzt.minusSeconds(600)), w.box());
        assertThat(gesundheit(w, s.entityId())).isEqualTo("stale");
        assertThat(quelleDerSteuerung(w, pin).readAt()).isEqualTo(jetzt.minusSeconds(9 * 3600));
    }

    private String gesundheit(Welt w, UUID entity) {
        return als(w.tenant(), () -> topologie.topology(w.site())).entities().stream()
                .filter(e -> e.id().equals(entity)).findFirst().orElseThrow().health();
    }

    private SiteSourceDto quelleDerSteuerung(Welt w, String pin) {
        return als(w.tenant(), () -> anlagen.siteSources(w.site())).stream()
                .filter(q -> q.sourceId().equals(pin)).findFirst().orElseThrow();
    }

    private static void probe(Welt w, UUID entity, String key, long zahl, String qualitaet, Instant zeit, int seq) {
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, entity_id, "
                + "point_key, raw_numeric, decoded_numeric, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) VALUES (?, now(), ?, ?, ?, ?, ?, ?, ?, ?, '2026.09.23.3', ?, 'gauge', 300)",
                Timestamp.from(zeit), w.tenant(), w.site(), w.box(), entity, key, zahl, zahl, qualitaet, seq);
    }
}
