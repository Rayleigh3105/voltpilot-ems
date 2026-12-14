package com.voltpilot.api.erzeuger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.consumers.ConsumerOverridePublisher;
import com.voltpilot.api.entities.EntityRegistryPublisher;
import com.voltpilot.api.interventions.DeviceOverrideRenewalRunner;
import com.voltpilot.api.interventions.GrenzeRegel;
import com.voltpilot.api.probe.ProbeResult;
import com.voltpilot.api.probe.ProbeService;
import com.voltpilot.api.repo.DeviceOverrideRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.AnlagensteuerungDto;
import com.voltpilot.api.web.dto.ErzeugerVorgabenDto;
import com.voltpilot.api.web.dto.KoppelbildDto;
import com.voltpilot.api.web.dto.LeistungsgrenzeDto;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * „Leistung begrenzen“ gegen die echte Datenbank, als Laufzeitrolle {@code voltpilot_app} unter RLS: Regler und Sperre,
 * setzen, ändern und aufheben, das stündliche Erneuern, das Nachsenden nach einem Neustart der Box, der Verlauf mit
 * Person und das Ende mit der Freigabe. Der Motor hat 100 kW und 40 kW Mindestlast.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class LeistungsgrenzeDbTest {
    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", () -> "voltpilot_app");
        r.add("spring.datasource.password", () -> "grenze_test_pw");
        r.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        r.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        r.add("spring.flyway.placeholders.appDbPassword", () -> "grenze_test_pw");
        r.add("spring.flyway.placeholders.adminDbPassword", () -> "grenze_admin_pw");
        r.add("voltpilot.admin-datasource.password", () -> "grenze_admin_pw");
    }

    private static final String WER = "sub-a";

    @Autowired AnlagensteuerungService anlegen;
    @Autowired AnlagensteuerungRepository steuerungen;
    @Autowired KoppelbildService koppelbild;
    @Autowired KoppelbildRepository koppelbildRepo;
    @Autowired AnlagensteuerungQuelle quelle;
    @Autowired LeistungsgrenzeService dienst;
    @Autowired LeistungsgrenzeRepository repo;
    @Autowired DeviceOverrideRepository eingriffe;
    @Autowired VorgabenService vorgaben;
    @Autowired DeviceRepository devices;
    @Autowired TransactionTemplate tx;
    @Autowired @Qualifier("adminJdbcTemplate") JdbcTemplate admin;
    @MockitoBean EntityRegistryPublisher registryPublisher;
    @MockitoBean ProbeService probes;
    @MockitoBean ConsumerOverridePublisher publisher;
    static JdbcTemplate root;
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static int seq = 1;

    @BeforeAll static void start() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @BeforeEach void boxErreichbar() {
        when(publisher.publishGrenze(any(), any(), any(), any(), any(), anyInt(), any())).thenReturn(true);
        when(publisher.publishWithdraw(any(), any(), any(), any())).thenReturn(true);
    }

    record Welt(UUID tenant, UUID site, UUID box, UUID geraet, UUID entity) {}

    private static final String MOTOR = "{\"art\":\"limit_w\",\"ziel\":\"erzeugung_gesamt\",\"nr\":0,\"min\":0,"
            + "\"max\":100000,\"bits\":[\"bereit\"]}";

    /** Ein Motor an einer Anlagensteuerung, die die Box liest - ohne Freigabe und ohne Mindestlast. */
    private Welt angebot(String name) {
        UUID tenant = root.queryForObject("INSERT INTO tenant(name) VALUES (?) RETURNING id", UUID.class, name);
        UUID site = root.queryForObject("INSERT INTO site(tenant_id,name) VALUES (?, 'Biogas') RETURNING id",
                UUID.class, tenant);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, tenant, site, "edge-" + name.toLowerCase().replaceAll("[^a-z0-9]", ""));
        UUID q = root.queryForObject("INSERT INTO data_source (tenant_id, site_id, kennzeichen, protokoll, adresse, "
                + "geraete_ids, kadenz_s) VALUES (?, ?, 'DQ-1', 'modbus_tcp', '192.168.1.50:503', '{1}', 5) RETURNING id",
                UUID.class, tenant, site);
        root.update("INSERT INTO data_source_assignment (tenant_id, data_source_id, device_id, protokoll, adresse, "
                + "effective_from) SELECT d.tenant_id, d.id, ?, d.protokoll, d.adresse, "
                + "date_trunc('minute', now()) - interval '1 day' FROM data_source d WHERE d.id = ?", box, q);
        meldet(box, ErzeugerRegisterbild.FAEHIGKEIT, AnlagensteuerungQuelle.FAEHIGKEIT, Koppelbild.FAEHIGKEIT,
                GrenzeRegel.FAEHIGKEIT);
        AnlagensteuerungDto.Anlagensteuerung s = als(tenant, () -> anlegen.anlegen(site,
                new AnlagensteuerungDto.Anlegen(q, 1, "Motorsteuerung", "WAGO", "PFC200 750-8212", null, null, null,
                        "bhkw", 1042L, null, null, null, List.of(new AnlagensteuerungDto.NeueEinheit(1, "bhkw_motor",
                                "Motor 1", null, null, new BigDecimal("100"), null)), null), "sub-einrichter"));
        Welt w = new Welt(tenant, site, box, s.geraetId(), s.entityId());
        herzschlag(w, null);
        return w;
    }

    /** Derselbe Motor mit bestandenem Schalt-Test, Freigabe, 40 kW Mindestlast und freiem Netz. */
    private Welt motor(String name) {
        Welt w = angebot(name);
        freigeben(w);
        als(w.tenant(), () -> dienst.betriebsgrenzen(w.geraet(), new LeistungsgrenzeDto.BetriebsgrenzenAnfrage(
                new BigDecimal("40"), false), WER));
        netz(w, 2, Instant.now().minusSeconds(2));
        clearInvocations(publisher);
        return w;
    }

    private void freigeben(Welt w) {
        when(probes.koppelTest(any(), any(), any(), any())).thenReturn(new ProbeResult("r1", null, null,
                List.of(ProbeResult.OpResult.ausKoppelTest("stellplatz-1", true, null, null,
                        new ProbeResult.KoppelTest("bereit", null, "angenommen", new ProbeResult.KoppelAngebot(
                                "limit_w", "erzeugung_gesamt", 0, 0, 100_000, List.of("bereit")), true, 3,
                                "angenommen", 60_000L)))));
        als(w.tenant(), () -> koppelbild.testen(w.geraet(), 1, new KoppelbildDto.TestAnfrage(60_000L), WER));
        als(w.tenant(), () -> koppelbild.freigeben(w.geraet(), 1, new KoppelbildDto.FreigabeAnfrage(true), WER));
    }

    private static void meldet(UUID box, String... woerter) {
        root.update("UPDATE device SET supports = ?::jsonb, supports_reported_at = now() WHERE id = ?",
                MAPPER.valueToTree(List.of(woerter)).toString(), box);
    }

    private static <T> T als(UUID tenant, Supplier<T> was) {
        TenantContext.set(tenant);
        try {
            return was.get();
        } finally {
            TenantContext.clear();
        }
    }

    /** Was die Steuerung über den Netzbetreiber meldet ({@code n_bits}). */
    private void netz(Welt w, long bits, Instant zeit) {
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, entity_id, "
                + "point_key, raw_numeric, decoded_numeric, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) VALUES (?, now(), ?, ?, ?, ?, ?, ?, ?, 'good', '2026.09.23.3', ?, 'gauge', 300)",
                Timestamp.from(zeit), w.tenant(), w.site(), w.box(), w.entity(), VorgabenAbleitung.N_BITS, bits, bits,
                seq++);
    }

    /** Ein Herzschlag der Box; {@code wunsch} ist, was sie gerade an die Steuerung schreibt ({@code null} = nichts). */
    private void herzschlag(Welt w, String wunsch, String... angebot) {
        herzschlag(w, Instant.now(), wunsch, angebot);
    }

    private void herzschlag(Welt w, Instant gelesen, String wunsch, String... angebot) {
        KoppelbildStandListener listener = new KoppelbildStandListener("tcp://unused", "", "", devices, koppelbildRepo,
                koppelbild, quelle, tx);
        listener.setGrenzen(dienst);
        String platz = "{\"platz\":1,\"angebot\":" + (angebot.length == 0 ? MOTOR : angebot[0]) + ","
                + (wunsch == null ? "" : "\"wunsch\":" + wunsch + ",") + "\"test\":false,\"urteil\":\""
                + (wunsch == null ? "kein_wunsch" : "angenommen") + "\",\"folge\":7}";
        listener.handle("ems/" + w.tenant() + "/" + w.site() + "/" + w.box() + "/status", ("{\"tenant_id\":\""
                + w.tenant() + "\",\"site_id\":\"" + w.site() + "\",\"device_id\":\"" + w.box() + "\",\"koppel\":[{"
                + "\"steuerung\":\"" + w.entity() + "\",\"data_source_id\":\"DQ-1\",\"lage\":\"bereit\","
                + "\"gelesen_at\":\"" + gelesen + "\",\"bibliothek\":\"1.0\",\"kopf_urteil\":\"angenommen\","
                + "\"rest_s\":58,\"q_bits\":[\"fernsteuerung_frei\",\"edge_lebt\"],\"angenommen_zaehler\":97,"
                + "\"abgelehnt_zaehler\":0,\"plaetze\":[" + platz + "]}]}").getBytes(StandardCharsets.UTF_8));
    }

    private static String hand(long watt) {
        return "{\"art\":\"limit_w\",\"grund\":\"hand\",\"wert\":" + watt + ",\"folge\":7}";
    }

    private LeistungsgrenzeDto.Stand stand(Welt w) {
        return als(w.tenant(), () -> dienst.stand(w.site(), w.geraet()));
    }

    private LeistungsgrenzeDto.Stand setzen(Welt w, String kw, Integer minuten) {
        return als(w.tenant(), () -> dienst.setzen(w.site(), w.geraet(), new LeistungsgrenzeDto.Anfrage(
                new BigDecimal(kw), minuten, null, minuten == null ? Boolean.TRUE : null), WER));
    }

    private LeistungsgrenzeDto.Stand aufheben(Welt w) {
        return als(w.tenant(), () -> dienst.aufheben(w.site(), w.geraet(), "sub-b"));
    }

    private void abgelehnt(HttpStatus status, String satz, Supplier<?> was) {
        assertThatThrownBy(was::get).isInstanceOfSatisfying(ResponseStatusException.class, e -> {
            assertThat(e.getStatusCode()).isEqualTo(status);
            assertThat(e.getReason()).contains(satz);
        });
    }

    private void nieGesendet(Welt w) {
        verify(publisher, never()).publishGrenze(any(), any(), any(), eq(w.entity()), any(), anyInt(), any());
    }

    private static Integer zeilen(Welt w) {
        return root.queryForObject("SELECT count(*) FROM device_override WHERE entity_id = ?", Integer.class, w.entity());
    }

    // ------------------------------------------------------------------ Regler

    @Test
    void denReglerGibtEsErstMitFreigabeMindestlastUndEinerBoxDieEsKann() {
        Welt w = angebot("Grenze-Regler");
        netz(w, 2, Instant.now());
        assertThat(stand(w).grund()).isEqualTo("nicht_freigegeben");
        abgelehnt(HttpStatus.CONFLICT, "noch nicht freigegeben", () -> setzen(w, "60", 60));
        freigeben(w);
        LeistungsgrenzeDto.Stand ohne = stand(w);
        assertThat(ohne.grund()).isEqualTo("mindestlast_fehlt");
        assertThat(ohne.moeglich()).isFalse();
        assertThat(ohne.regler().motor()).isTrue();
        abgelehnt(HttpStatus.CONFLICT, "Mindestlast", () -> setzen(w, "60", 60));

        LeistungsgrenzeDto.Stand mit = als(w.tenant(), () -> dienst.betriebsgrenzen(w.geraet(),
                new LeistungsgrenzeDto.BetriebsgrenzenAnfrage(new BigDecimal("40"), false), WER));
        assertThat(mit.moeglich()).isTrue();
        assertThat(mit.sperre().gesperrt()).isFalse();
        assertThat(mit.regler().vollKw()).isEqualByComparingTo("100");
        assertThat(mit.regler().untenKw()).isEqualByComparingTo("40");
        assertThat(mit.regler().ausErlaubt()).as("Abstellen erst nach der Bestätigung").isFalse();
        abgelehnt(HttpStatus.BAD_REQUEST, "Unter 40 kW", () -> setzen(w, "39", 60));
        abgelehnt(HttpStatus.BAD_REQUEST, "Abstellen", () -> setzen(w, "0", 60));
        abgelehnt(HttpStatus.BAD_REQUEST, "wie lange", () -> als(w.tenant(), () -> dienst.setzen(w.site(), w.geraet(),
                new LeistungsgrenzeDto.Anfrage(new BigDecimal("60"), null, null, null), WER)));
        als(w.tenant(), () -> dienst.betriebsgrenzen(w.geraet(),
                new LeistungsgrenzeDto.BetriebsgrenzenAnfrage(new BigDecimal("40"), true), WER));
        assertThat(setzen(w, "0", 60).grenze().wertKw()).isEqualByComparingTo("0");
        aufheben(w);

        // Eine ältere Box verwürfe den Auftrag still: dann gibt es keinen Regler, und gesendet wird nichts.
        clearInvocations(publisher);
        meldet(w.box(), ErzeugerRegisterbild.FAEHIGKEIT, AnlagensteuerungQuelle.FAEHIGKEIT, Koppelbild.FAEHIGKEIT);
        assertThat(stand(w).grund()).isEqualTo("box_kann_nicht");
        abgelehnt(HttpStatus.CONFLICT, "neue Version", () -> setzen(w, "60", 60));
        nieGesendet(w);
    }

    // ------------------------------------------------------------------ setzen, ändern, aufheben

    @Test
    void setzenAendernUndAufhebenMitPersonImVerlauf() {
        Welt w = motor("Grenze-Weg");
        LeistungsgrenzeDto.Stand s = setzen(w, "60", 60);
        assertThat(s.grenze().wertKw()).isEqualByComparingTo("60");
        assertThat(s.grenze().gesetztVon()).isEqualTo(WER);
        assertThat(s.grenze().giltBis()).isNotNull();
        assertThat(s.grenze().gesendetAt()).isNotNull();
        assertThat(s.grenze().boxHaeltBis()).isEqualTo(s.grenze().giltBis());
        assertThat(s.grenze().antwort()).as("noch keine Antwort der Steuerung").isEqualTo("offen");
        verify(publisher).publishGrenze(eq(w.tenant()), eq(w.site()), eq(w.box()), eq(w.entity()),
                eq(new BigDecimal("60.0")), eq(3600), any());
        // Die Steuerung nimmt genau diesen Wert an.
        herzschlag(w, hand(60_000));
        assertThat(stand(w).grenze().antwort()).isEqualTo("angenommen");

        LeistungsgrenzeDto.Stand neu = setzen(w, "45", null);
        assertThat(neu.grenze().giltBis()).as("bis ich sie aufhebe").isNull();
        assertThat(neu.grenze().antwort()).as("die Antwort galt dem alten Wert").isEqualTo("offen");
        verify(publisher).publishGrenze(any(), any(), any(), any(), eq(new BigDecimal("45.0")), eq(14_400), any());
        assertThat(zeilen(w)).isEqualTo(1);

        LeistungsgrenzeDto.Stand auf = aufheben(w);
        assertThat(auf.grenze()).isNull();
        assertThat(auf.wirdAufgehoben()).as("die Box schreibt noch die alte").isTrue();
        assertThat(zeilen(w)).isZero();
        verify(publisher).publishWithdraw(w.tenant(), w.site(), w.box(), w.entity());
        herzschlag(w, null);
        assertThat(stand(w).wirdAufgehoben()).isFalse();

        // Der Verlauf: beide Grenzen mit Person, die erste geändert, die zweite aufgehoben.
        List<ErzeugerVorgabenDto.Vorgabe> v = als(w.tenant(), () -> vorgaben.chronik(w.site(), null, null, null,
                null)).vorgaben().stream().filter(x -> x.vonHand() != null).toList();
        assertThat(v).hasSize(2);
        assertThat(v).allSatisfy(x -> {
            assertThat(x.urheber()).isEqualTo("hand");
            assertThat(x.art()).isEqualTo("p_begrenzung");
            assertThat(x.vonHand().person()).isEqualTo(WER);
            assertThat(x.energieKwh()).as("nicht geschätzt, nie 0").isNull();
        });
        assertThat(v).extracting(x -> x.vonHand().beendetWie()).containsExactlyInAnyOrder("ersetzt", "aufgehoben");
        assertThat(v).filteredOn(x -> "aufgehoben".equals(x.vonHand().beendetWie())).singleElement().satisfies(x -> {
            assertThat(x.vonHand().beendetVon()).isEqualTo("sub-b");
            assertThat(x.vorgabeProzent()).isEqualByComparingTo("45");
            assertThat(x.vorgabeW()).isEqualByComparingTo("45000");
        });
        assertThat(root.queryForList("SELECT event_type FROM consumer_audit_event WHERE entity_id = ? AND event_type "
                + "LIKE 'device_override_%' ORDER BY id", String.class, w.entity()))
                .containsExactly("device_override_started", "device_override_started", "device_override_cleared");
    }

    @Test
    void hundertProzentHebtDieGrenzeAufUndSetztKeine() {
        Welt w = motor("Grenze-Hundert");
        assertThat(setzen(w, "100", 60).grenze()).isNull();
        nieGesendet(w);
        setzen(w, "60", 60);
        // Auch unter der Sperre: 100 % ist ein Aufheben.
        netz(w, 7, Instant.now());
        assertThat(setzen(w, "100", 60).grenze()).isNull();
        verify(publisher).publishWithdraw(w.tenant(), w.site(), w.box(), w.entity());
        assertThat(zeilen(w)).isZero();
    }

    // ------------------------------------------------------------------ Sperre

    @Test
    void solangeDerNetzbetreiberBegrenztWirdNichtsGesetztAberAufgehoben() {
        Welt w = motor("Grenze-Sperre");
        setzen(w, "60", null);
        clearInvocations(publisher);

        netz(w, 7, Instant.now().minusSeconds(1));
        LeistungsgrenzeDto.Stand s = stand(w);
        assertThat(s.sperre()).isEqualTo(new LeistungsgrenzeDto.Sperre(true, "netzbetreiber"));
        assertThat(s.grenze()).as("die eigene Grenze bleibt gesetzt").isNotNull();
        abgelehnt(HttpStatus.CONFLICT, "Der Netzbetreiber begrenzt gerade", () -> setzen(w, "80", 60));
        netz(w, 8, Instant.now().plusMillis(500));
        abgelehnt(HttpStatus.CONFLICT, "Not-Aus", () -> setzen(w, "80", 60));
        nieGesendet(w);
        assertThat(aufheben(w).grenze()).isNull();

        // Alte oder fehlende Werte sperren: ob er begrenzt, weiß dann niemand.
        root.update("DELETE FROM device_measurement_sample WHERE entity_id = ?", w.entity());
        assertThat(stand(w).sperre()).isEqualTo(new LeistungsgrenzeDto.Sperre(true, "unbekannt"));
        netz(w, 2, Instant.now().minusSeconds(200));
        abgelehnt(HttpStatus.CONFLICT, "nicht bekannt", () -> setzen(w, "80", 60));
        netz(w, 2, Instant.now());
        assertThat(setzen(w, "80", 60).grenze().wertKw()).isEqualByComparingTo("80");

        // Eine Pause der ganzen Anlage: die Box schickt dann gar nichts an die Steuerung.
        aufheben(w);
        als(w.tenant(), () -> eingriffe.putPause(w.site(), Instant.now().plusSeconds(1800), WER));
        assertThat(stand(w).sperre().grund()).isEqualTo("pausiert");
        abgelehnt(HttpStatus.CONFLICT, "steuert diese Anlage gerade nicht", () -> setzen(w, "80", 60));
    }

    // ------------------------------------------------------------------ erneuern

    @Test
    void derTaktErneuertStuendlichUndWecktNichtsAufgehobenesWiederAuf() {
        Welt w = motor("Grenze-Takt");
        setzen(w, "60", null);
        clearInvocations(publisher);
        Instant jetzt = Instant.now();
        takt(jetzt);
        nieGesendet(w);
        takt(jetzt.plus(Duration.ofMinutes(61)));
        verify(publisher).publishGrenze(eq(w.tenant()), eq(w.site()), eq(w.box()), eq(w.entity()),
                eq(new BigDecimal("60.000")), eq(14_400), any());

        // Scheitert das Senden, bleibt sie fällig und kommt mit dem nächsten Takt.
        clearInvocations(publisher);
        // Der Takt geht über alle Anlagen, also zählen nur die Aufträge dieser.
        when(publisher.publishGrenze(any(), any(), any(), eq(w.entity()), any(), anyInt(), any())).thenReturn(false, true);
        takt(jetzt.plus(Duration.ofMinutes(130)));
        takt(jetzt.plus(Duration.ofMinutes(131)));
        verify(publisher, org.mockito.Mockito.times(2))
                .publishGrenze(any(), any(), any(), eq(w.entity()), any(), anyInt(), any());

        // Aufgehoben: erst die Zeile, dann die Rücknahme - und der Takt findet nichts mehr.
        clearInvocations(publisher);
        aufheben(w);
        takt(jetzt.plus(Duration.ofHours(9)));
        assertThat(als(w.tenant(), () -> dienst.erneuern(w.entity(), jetzt.plus(Duration.ofHours(9))))).isFalse();
        herzschlag(w, jetzt.plusSeconds(120), null);
        InOrder reihe = inOrder(publisher);
        reihe.verify(publisher).publishWithdraw(w.tenant(), w.site(), w.box(), w.entity());
        reihe.verify(publisher, never()).publishGrenze(any(), any(), any(), eq(w.entity()), any(), anyInt(), any());
    }

    @Test
    void eineGrenzeAufZeitEndetVonSelbstUndDerAllgemeineTaktFasstSieNichtAn() {
        Welt w = motor("Grenze-Ablauf");
        setzen(w, "60", 15);
        clearInvocations(publisher);
        assertThat(eingriffe.dueForRenewal(admin, Instant.now().plus(Duration.ofDays(1))))
                .noneMatch(r -> r.entityId() != null && r.entityId().equals(w.entity()));
        takt(Instant.now().plus(Duration.ofMinutes(16)));
        nieGesendet(w);
        assertThat(root.queryForMap("SELECT beendet_wie, beendet_at = gilt_bis AS am_ende, beendet_sub "
                + "FROM grenze_von_hand WHERE entity_id = ?", w.entity())).containsEntry("beendet_wie", "abgelaufen")
                .containsEntry("am_ende", true).containsEntry("beendet_sub", null);
    }

    // ------------------------------------------------------------------ Neustart der Box

    @Test
    void nachEinemNeustartDerBoxKommtDieGrenzeOhneZutunWieder() {
        Welt w = motor("Grenze-Neustart");
        setzen(w, "60", null);
        clearInvocations(publisher);
        Instant spaeter = Instant.now().plusSeconds(90);

        herzschlag(w, spaeter, hand(60_000));
        nieGesendet(w);
        herzschlag(w, spaeter, null);
        verify(publisher).publishGrenze(eq(w.tenant()), eq(w.site()), eq(w.box()), eq(w.entity()),
                eq(new BigDecimal("60.000")), eq(14_400), any());

        // Die Rücknahme kam nicht an: die Box schreibt die Grenze weiter, also wird sie noch einmal zurückgenommen.
        aufheben(w);
        clearInvocations(publisher);
        herzschlag(w, Instant.now().plusSeconds(90), hand(60_000));
        verify(publisher).publishWithdraw(w.tenant(), w.site(), w.box(), w.entity());
        nieGesendet(w);
    }

    // ------------------------------------------------------------------ Freigabe und Mandant

    @Test
    void mitDerFreigabeEndetAuchDieGrenze() {
        Welt w = motor("Grenze-Freigabe");
        setzen(w, "60", null);
        als(w.tenant(), () -> koppelbild.zuruecknehmen(w.geraet(), 1, "sub-b"));
        assertThat(zeilen(w)).isZero();
        assertThat(stand(w).grenze()).isNull();
        verify(publisher).publishWithdraw(w.tenant(), w.site(), w.box(), w.entity());

        // Dasselbe, wenn das Anlagenprogramm sein Angebot ändert.
        freigeben(w);
        setzen(w, "60", null);
        clearInvocations(publisher);
        herzschlag(w, Instant.now(), hand(60_000), MOTOR.replace("100000", "90000"));
        assertThat(zeilen(w)).isZero();
        verify(publisher).publishWithdraw(w.tenant(), w.site(), w.box(), w.entity());
        assertThat(root.queryForList("SELECT beendet_wie FROM grenze_von_hand WHERE entity_id = ?", String.class,
                w.entity())).containsExactly("freigabe_entfallen", "freigabe_entfallen");
    }

    @Test
    void einFremderMandantSiehtUndStelltNichts() {
        Welt w = motor("Grenze-Eigen");
        Welt fremd = angebot("Grenze-Fremd");
        setzen(w, "60", null);
        clearInvocations(publisher);
        abgelehnt(HttpStatus.NOT_FOUND, "nicht gefunden",
                () -> als(fremd.tenant(), () -> dienst.stand(w.site(), w.geraet())));
        abgelehnt(HttpStatus.NOT_FOUND, "nicht gefunden",
                () -> als(fremd.tenant(), () -> dienst.aufheben(w.site(), w.geraet(), WER)));
        abgelehnt(HttpStatus.NOT_FOUND, "nicht gefunden",
                () -> als(fremd.tenant(), () -> dienst.stand(fremd.site(), w.geraet())));
        assertThat(als(fremd.tenant(), () -> repo.juengste(w.entity()))).isEmpty();
        assertThat(als(fremd.tenant(), () -> eingriffe.grenze(w.entity()))).isEmpty();
        assertThat(als(fremd.tenant(), repo::ohneEnde)).isEmpty();
        assertThat(zeilen(w)).isEqualTo(1);
        verify(publisher, never()).publishWithdraw(any(), any(), any(), any());
    }

    /** Ein Durchlauf des Minuten-Takts zu dieser Uhrzeit, über alle Kundenbereiche; als Bean ist er im Testlauf aus. */
    private void takt(Instant jetzt) {
        DeviceOverrideRenewalRunner runner = new DeviceOverrideRenewalRunner(eingriffe, null, admin, null, null);
        runner.setGrenzen(dienst, repo);
        runner.grenzenOnce(jetzt);
    }

    // ------------------------------------------------------------------ Erinnerung

    @Test
    void erinnertWirdNurAnLaufendeGrenzenOhneEndeUndJeZaehlerstandEinmal() {
        Welt w = motor("Grenze-Erinnerung");
        setzen(w, "60", 60);
        assertThat(als(w.tenant(), repo::ohneEnde)).as("auf Zeit").isEmpty();
        setzen(w, "60", null);
        LeistungsgrenzeRepository.Grenze g = als(w.tenant(), repo::ohneEnde).get(0);
        assertThat(g.wertKw()).isEqualByComparingTo("60");
        Instant morgen = Instant.now().plus(Duration.ofDays(1));
        assertThat(als(w.tenant(), () -> repo.erinnert(g.id(), 0, morgen))).isTrue();
        assertThat(als(w.tenant(), () -> repo.erinnert(g.id(), 0, morgen))).as("derselbe Zählerstand").isFalse();
        assertThat(als(w.tenant(), repo::ohneEnde)).singleElement()
                .satisfies(x -> assertThat(x.erinnertNr()).isEqualTo(1));
        aufheben(w);
        assertThat(als(w.tenant(), repo::ohneEnde)).isEmpty();
    }
}
