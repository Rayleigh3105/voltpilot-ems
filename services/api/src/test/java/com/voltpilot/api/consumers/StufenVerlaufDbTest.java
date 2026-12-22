package com.voltpilot.api.consumers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.entities.EntityRegistryPublisher;
import com.voltpilot.api.probe.ProbeService;
import com.voltpilot.api.repo.ConsumerRuntimeStatusRepository;
import com.voltpilot.api.repo.ConsumerStageEventRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der Stufen-Verlauf eines Heizstabs gegen die echte Datenbank als Laufzeitrolle {@code voltpilot_app} unter RLS, mit
 * dem ECHTEN Verbraucher-Zuhörer (Heizstab-Verlaufsseite, Teil 1): Schreiber (nur Wechsel, Lücken, Unbekannt nie
 * aus), Mandantenzaun, Aufbewahrung, Tages-Deckel, Berliner Tage an den Zeitumstellungen und die Leseroute samt
 * ihrer Energiesumme. Die Herzschläge tragen ihre Zeit selbst ({@code ts}) - so sind Lücken und Tagesgrenzen
 * reproduzierbar, ohne die Uhr anzuhalten.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class StufenVerlaufDbTest {

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", () -> "voltpilot_app");
        r.add("spring.datasource.password", () -> "stufen_test_pw");
        r.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        r.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        r.add("spring.flyway.placeholders.appDbPassword", () -> "stufen_test_pw");
        r.add("spring.flyway.placeholders.adminDbPassword", () -> "stufen_admin_pw");
        r.add("voltpilot.admin-datasource.password", () -> "stufen_admin_pw");
    }

    @Autowired DeviceRepository devices;
    @Autowired ConsumerRuntimeStatusRepository store;
    @Autowired ConsumerRequirementLedgerWriter ledger;
    @Autowired com.voltpilot.api.rules.RuleEventWriter ruleEvents;
    @Autowired com.voltpilot.api.command.CommandLogWriter commandLog;
    @Autowired HeizstabGeraet heizstab;
    @Autowired StufenVerlaufLeser leser;
    @Autowired ConsumerStageEventRepository events;
    @Autowired JdbcTemplate app;
    @Autowired MockMvc mvc;
    @MockitoBean EntityRegistryPublisher registryPublisher;
    @MockitoBean ProbeService probes;
    static JdbcTemplate root;
    private static final ObjectMapper JSON = new ObjectMapper();

    @BeforeAll
    static void start() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    /** Die Uhr des Servers im Test: 90 Tage Aufbewahrung rechnen von hier (nach dem frühesten Herzschlag der Tests), nicht von den Zeiten der Herzschläge. */
    private static final Instant SERVER_JETZT = Instant.parse("2026-03-30T12:00:00Z");

    record Welt(UUID tenant, UUID site, UUID box, UUID stab) {}

    /** Ein Hof mit einer Box und einem Heizstab an den Ausgängen 0, 1, 2 des Shelly (L1-L3, je 2,0 kW). */
    private Welt welt(String name) {
        UUID t = root.queryForObject("INSERT INTO tenant(name) VALUES (?) RETURNING id", UUID.class, name);
        UUID site = root.queryForObject("INSERT INTO site(tenant_id, name) VALUES (?, 'Hof') RETURNING id",
                UUID.class, t);
        UUID box = UUID.randomUUID();
        root.update("INSERT INTO device (id, tenant_id, site_id, external_ref, kind) VALUES (?, ?, ?, ?, 'edge')",
                box, t, site, "edge-stufen-" + box.toString().substring(0, 8));
        UUID stab = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, entity_type, "
                + "communication, connection_json, capabilities) VALUES (?, ?, 'heating-rod', 'Heizstab Warmwasser', "
                + "'heating-rod', 'shelly_http', '{\"ip\":\"192.0.2.7\",\"channels\":[0,1,2],"
                + "\"output_kw\":[2.0,2.0,2.0]}'::jsonb, '{\"measure\":[],\"actuate\":[{\"command\":\"setpoint_kw\"}]}'"
                + "::jsonb) RETURNING id", UUID.class, t, site);
        root.update("INSERT INTO consumer_profile (entity_id, tenant_id, site_id, control_kind, rated_power_kw, "
                + "levels_kw) VALUES (?, ?, ?, 'stepped', 6.0, '[0, 2.0, 4.0, 6.0]'::jsonb)", stab, t, site);
        return new Welt(t, site, box, stab);
    }

    private static <T> T als(UUID tenant, Supplier<T> was) {
        TenantContext.set(tenant);
        try {
            return was.get();
        } finally {
            TenantContext.clear();
        }
    }

    private ConsumerRuntimeStatusListener listener() {
        ConsumerRuntimeStatusListener l = new ConsumerRuntimeStatusListener("tcp://unused", "", "", devices, store,
                ledger, ruleEvents, commandLog);
        // Ein frischer Schreiber je Aufruf: sein stündlicher Aufräum-Takt gehört nicht zwischen die Tests.
        StufenVerlaufSchreiber frisch = new StufenVerlaufSchreiber(events, heizstab);
        frisch.uhrStellen(Clock.fixed(SERVER_JETZT, ZoneOffset.UTC));
        l.stufenVerlauf(frisch);
        return l;
    }

    /** Der Eintrag des Stabs: bestätigte Ausgänge ({@code null} = keine Rücklesung), Zustand, Reglercode, Tageslaufzeit. */
    private static String eintrag(String state, String reason, List<Integer> an, String regler, int laufzeit) {
        StringBuilder s = new StringBuilder("\"state\":\"" + state + "\"");
        if (reason != null) {
            s.append(",\"reason_code\":\"").append(reason).append('"');
        }
        s.append(",\"requirement_progress\":{\"runtime_seconds_today\":").append(laufzeit).append('}');
        int n = an == null ? 0 : an.size();
        s.append(",\"stage\":{\"commanded\":").append(n);
        if (an != null) {
            s.append(",\"confirmed\":").append(n).append(",\"confirmed_kw\":").append(2.0 * n)
                    .append(",\"outputs_on\":").append(an);
        }
        s.append('}');
        if (regler != null) {
            s.append(",\"heizstab\":{\"stufe\":").append(n).append(",\"code\":\"").append(regler).append("\"}");
        }
        return s.toString();
    }

    private void beat(Welt w, String ts, String eintrag) {
        beatAn(w, w.tenant(), ts, eintrag);
    }

    private void beatAn(Welt w, UUID payloadTenant, String ts, String eintrag) {
        String body = "{\"tenant_id\":\"" + payloadTenant + "\",\"site_id\":\"" + w.site() + "\",\"device_id\":\""
                + w.box() + "\",\"ts\":\"" + ts + "\",\"consumers\":{\"" + w.stab() + "\":{" + eintrag + "}}}";
        listener().handle("ems/" + w.tenant() + "/" + w.site() + "/" + w.box() + "/status",
                body.getBytes(StandardCharsets.UTF_8));
    }

    /** Ein Herzschlag der Box, in dem der Stab nicht vorkommt (nur ein unbekannter Eintrag). */
    private void beatOhneStab(Welt w, String ts) {
        String body = "{\"tenant_id\":\"" + w.tenant() + "\",\"site_id\":\"" + w.site() + "\",\"device_id\":\""
                + w.box() + "\",\"ts\":\"" + ts + "\",\"consumers\":{\"" + UUID.randomUUID()
                + "\":{\"state\":\"idle\"}}}";
        listener().handle("ems/" + w.tenant() + "/" + w.site() + "/" + w.box() + "/status",
                body.getBytes(StandardCharsets.UTF_8));
    }

    /** Minütliche Herzschläge von {@code von} bis einschließlich {@code bis} (volle Minuten, UTC) mit gleichem Stand. */
    private void minuetlich(Welt w, String tag, String von, String bis, List<Integer> an, String regler, int laufzeit0) {
        Instant t = Instant.parse(tag + "T" + von + ":00Z");
        Instant ende = Instant.parse(tag + "T" + bis + ":00Z");
        int laufzeit = laufzeit0;
        while (!t.isAfter(ende)) {
            beat(w, t.toString(), eintrag("running_optimized", null, an, regler, laufzeit));
            t = t.plusSeconds(60);
            laufzeit += 60;
        }
    }

    private List<String> zeilen(Welt w) {
        return root.query("SELECT kind || ':' || coalesce(array_to_string(phasen, ','), '?') || ':' "
                        + "|| coalesce(quelle, '-') || ':' || coalesce(regler_code, '-') FROM consumer_stage_event "
                        + "WHERE entity_id = ? ORDER BY occurred_at, id", (rs, i) -> rs.getString(1), w.stab());
    }

    // -- Schreiber ----------------------------------------------------------------------------------------------

    @Test
    void nurEinWechselWirdGeschriebenUndOhneRuecklesungSindDiePhasenUnbekanntNieAus() {
        Welt w = welt("Stufen Schreiber");
        beat(w, "2026-12-22T10:00:00Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 0));
        beat(w, "2026-12-22T10:00:15Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 15));
        beat(w, "2026-12-22T10:00:30Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 30));
        assertThat(zeilen(w)).as("drei gleiche Herzschläge, eine Zeile").containsExactly("wechsel:1:sonne:ueberschuss");

        beat(w, "2026-12-22T10:00:45Z", eintrag("running_optimized", null, List.of(0, 1), "ueberschuss", 45));
        beat(w, "2026-12-22T10:01:00Z", eintrag("running_manual", null, List.of(0, 1), null, 60));
        beat(w, "2026-12-22T10:01:15Z", eintrag("running_manual", null, null, null, 75)); // keine Rücklesung
        beat(w, "2026-12-22T10:01:30Z", eintrag("waiting", null, List.of(), "kein_ueberschuss", 90));

        assertThat(zeilen(w)).containsExactly("wechsel:1:sonne:ueberschuss", "wechsel:1,2:sonne:ueberschuss",
                "wechsel:1,2:hand:-", "wechsel:?:-:-", "wechsel::-:kein_ueberschuss");
    }

    @Test
    void eineBoxLueckeUeber60SekundenIstEineEigeneZeileUnd60SekundenSindKeine() {
        Welt w = welt("Stufen Luecke");
        beat(w, "2026-12-22T10:00:00Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 0));
        beat(w, "2026-12-22T10:01:00Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 60));
        assertThat(zeilen(w)).as("genau 60 s sind noch keine Lücke").hasSize(1);

        beat(w, "2026-12-22T10:02:01Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 121));
        assertThat(zeilen(w)).containsExactly("wechsel:1:sonne:ueberschuss", "luecke:?:-:-",
                "wechsel:1:sonne:ueberschuss");
        assertThat(root.queryForObject("SELECT gap_from FROM consumer_stage_event WHERE entity_id = ? AND "
                + "kind = 'luecke'", java.sql.Timestamp.class, w.stab()).toInstant())
                .isEqualTo(Instant.parse("2026-12-22T10:01:00Z"));
    }

    // -- Mandantenzaun ------------------------------------------------------------------------------------------

    @Test
    void derMandantKommtAusDerGeraetezuordnungNieAusDerNutzlast() {
        Welt w = welt("Stufen Zaun A");
        Welt fremd = welt("Stufen Zaun B");
        // Ein Herzschlag mit der Kennung eines fremden Mandanten in der Nutzlast: verworfen, es entsteht nichts.
        beatAn(w, fremd.tenant(), "2026-12-22T10:00:00Z", eintrag("running_optimized", null, List.of(0), null, 0));
        assertThat(zeilen(w)).isEmpty();

        beat(w, "2026-12-22T10:00:00Z", eintrag("running_optimized", null, List.of(0), null, 0));
        assertThat(root.queryForObject("SELECT tenant_id FROM consumer_stage_event WHERE entity_id = ?", UUID.class,
                w.stab())).isEqualTo(w.tenant());

        Instant von = Instant.parse("2026-12-22T00:00:00Z");
        Instant bis = Instant.parse("2026-12-23T00:00:00Z");
        assertThat(als(w.tenant(), () -> events.imFenster(w.stab(), von, bis))).hasSize(1);
        assertThat(als(fremd.tenant(), () -> events.imFenster(w.stab(), von, bis))).isEmpty();
    }

    @Test
    void dieTabelleIstUnterForceRlsUndEinFremdesSchreibenWirdAbgelehnt() {
        Welt w = welt("Stufen RLS A");
        Welt fremd = welt("Stufen RLS B");
        assertThat(root.queryForObject("SELECT relrowsecurity AND relforcerowsecurity FROM pg_class "
                + "WHERE relname = 'consumer_stage_event'", Boolean.class)).isTrue();
        assertThat(root.queryForObject("SELECT has_sequence_privilege('voltpilot_app', "
                + "'consumer_stage_event_id_seq', 'USAGE')", Boolean.class)).isTrue();
        // Der Mandant A kann keine Zeile des Mandanten B anhängen (WITH CHECK).
        assertThatThrownBy(() -> als(w.tenant(), () -> app.update("INSERT INTO consumer_stage_event (tenant_id, "
                + "site_id, device_id, entity_id, kind, occurred_at) VALUES (?, ?, ?, ?, 'wechsel', now())",
                fremd.tenant(), w.site(), w.box(), w.stab()))).isInstanceOf(DataAccessException.class);
    }

    // -- Aufbewahrung und Tages-Deckel --------------------------------------------------------------------------

    @Test
    void nach90TagenWirdGeraeumtNachDerServeruhrNurDerEigeneMandantUndNurDasAlte() {
        Welt w = welt("Stufen Alt A");
        Welt fremd = welt("Stufen Alt B");
        Instant jetzt = SERVER_JETZT;
        Instant alt = jetzt.minus(java.time.Duration.ofDays(91));
        Instant frisch = jetzt.minus(java.time.Duration.ofDays(89));
        for (Welt x : List.of(w, fremd)) {
            root.update("INSERT INTO consumer_stage_event (tenant_id, site_id, device_id, entity_id, kind, "
                    + "occurred_at, phasen) VALUES (?, ?, ?, ?, 'wechsel', ?, '{1}')", x.tenant(),
                    x.site(), x.box(), x.stab(), java.sql.Timestamp.from(alt));
        }
        root.update("INSERT INTO consumer_stage_event (tenant_id, site_id, device_id, entity_id, kind, "
                + "occurred_at, phasen) VALUES (?, ?, ?, ?, 'wechsel', ?, '{1}')", w.tenant(), w.site(),
                w.box(), w.stab(), java.sql.Timestamp.from(frisch));

        // Die Uhr der Box geht 200 Tage vor: nach ihr wäre auch die 89 Tage alte Zeile "älter als 90 Tage".
        beat(w, jetzt.plus(java.time.Duration.ofDays(200)).toString(),
                eintrag("running_optimized", null, List.of(0), "ueberschuss", 0));

        assertThat(root.queryForList("SELECT occurred_at FROM consumer_stage_event WHERE entity_id = ? "
                + "AND occurred_at < ?", java.sql.Timestamp.class, w.stab(), java.sql.Timestamp.from(jetzt)))
                .as("die 91 Tage alte Zeile ist weg, die 89 Tage alte bleibt").hasSize(1);
        assertThat(root.queryForObject("SELECT count(*) FROM consumer_stage_event WHERE entity_id = ?",
                Integer.class, fremd.stab())).as("ein fremder Mandant wird nicht berührt").isEqualTo(1);
    }

    @Test
    void einStabOhneStufeOderOhneEintragIstUnbekanntNieDerAlteStand() {
        Welt w = welt("Stufen Stufenlos");
        beat(w, "2026-12-22T10:00:00Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 0));
        beat(w, "2026-12-22T10:00:15Z", "\"state\":\"running_optimized\"");
        beat(w, "2026-12-22T10:00:30Z", "\"state\":\"running_optimized\"");
        assertThat(zeilen(w)).as("Stufe fehlt: unbekannt, nur einmal")
                .containsExactly("wechsel:1:sonne:ueberschuss", "wechsel:?:-:-");

        beat(w, "2026-12-22T10:00:45Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 45));
        beatOhneStab(w, "2026-12-22T10:01:00Z");
        assertThat(zeilen(w)).as("zurück, dann fehlt der Stab im Herzschlag").containsExactly(
                "wechsel:1:sonne:ueberschuss", "wechsel:?:-:-", "wechsel:1:sonne:ueberschuss", "wechsel:?:-:-");

        beat(w, "2026-12-22T10:02:00Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 60));
        beat(w, "2026-12-22T10:06:00Z", "\"state\":\"running_optimized\"");
        assertThat(zeilen(w).subList(4, 7)).as("fünf Minuten Schweigen vor einem Herzschlag ohne Stufe")
                .containsExactly("wechsel:1:sonne:ueberschuss", "luecke:?:-:-", "wechsel:?:-:-");
    }

    @Test
    void derTagesDeckelSchreibtSichSelbstEinmalInsProtokoll() {
        Welt w = welt("Stufen Deckel");
        root.update("INSERT INTO consumer_stage_event (tenant_id, site_id, device_id, entity_id, kind, occurred_at, "
                + "phasen) SELECT ?, ?, ?, ?, 'wechsel', '2026-12-22T00:00:00Z'::timestamptz + (g || ' seconds')::interval, "
                + "'{1}' FROM generate_series(1, ?) g", w.tenant(), w.site(), w.box(), w.stab(),
                StufenVerlaufSchreiber.MAX_ZEILEN_JE_VERBRAUCHER_TAG);

        beat(w, "2026-12-22T10:00:00Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 0));
        beat(w, "2026-12-22T10:00:15Z", eintrag("running_optimized", null, List.of(0, 1), "ueberschuss", 15));
        beat(w, "2026-12-22T10:00:30Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 30));

        assertThat(root.queryForObject("SELECT count(*) FROM consumer_stage_event WHERE entity_id = ?",
                Integer.class, w.stab())).isEqualTo(StufenVerlaufSchreiber.MAX_ZEILEN_JE_VERBRAUCHER_TAG + 1);
        assertThat(root.queryForObject("SELECT count(*) FROM consumer_stage_event WHERE entity_id = ? AND "
                + "kind = 'gedeckelt'", Integer.class, w.stab())).isEqualTo(1);
    }

    // -- Berliner Tage ------------------------------------------------------------------------------------------

    private JsonNode verlauf(Welt w, Instant jetzt, String query) throws Exception {
        leser.uhrStellen(Clock.fixed(jetzt, ZoneOffset.UTC));
        try {
            String antwort = mvc.perform(get("/api/v1/sites/" + w.site() + "/consumers/" + w.stab() + "/verlauf" + query)
                            .with(jwt().jwt(j -> j.claim("tenant_id", w.tenant().toString()))
                                    .authorities(new SimpleGrantedAuthority("ROLE_user"))))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
            return JSON.readTree(antwort);
        } finally {
            leser.uhrStellen(Clock.systemUTC());
        }
    }

    @Test
    void anDerHerbstUmstellungHatDerTag25StundenUndDieAchseZaehltEchteMinuten() throws Exception {
        Welt w = welt("Stufen Herbst");
        // 25.10.2026: 02:00-03:00 gibt es zweimal. 00:55Z-01:05Z ist 02:55 MESZ bis 02:05 MEZ: zehn echte Minuten.
        minuetlich(w, "2026-10-25", "00:50", "00:54", List.of(), "kein_ueberschuss", 0);
        minuetlich(w, "2026-10-25", "00:55", "01:04", List.of(0), "ueberschuss", 0);
        beat(w, "2026-10-25T01:05:00Z", eintrag("waiting", null, List.of(), "kein_ueberschuss", 600));
        beat(w, "2026-10-25T01:06:00Z", eintrag("waiting", null, List.of(), "kein_ueberschuss", 600));

        JsonNode tag = verlauf(w, Instant.parse("2026-10-26T10:00:00Z"), "?tag=2026-10-25").path("tage").get(0);
        assertThat(tag.path("stunden").asInt()).isEqualTo(25);
        assertThat(tag.path("minuten").asInt()).isEqualTo(1500);
        assertThat(tag.path("beginn").asText()).isEqualTo("2026-10-24T22:00:00Z");
        assertThat(tag.path("ende").asText()).isEqualTo("2026-10-25T23:00:00Z");
        JsonNode abschnitt = tag.path("abschnitte").get(0);
        // 00:55Z - 22:00Z = 175 Minuten; bis 01:05Z = 185 (halboffen).
        assertThat(abschnitt.path("vonMinute").asInt()).isEqualTo(175);
        assertThat(abschnitt.path("bisMinute").asInt()).isEqualTo(185);
        assertThat(abschnitt.path("beginnReglerCode").asText()).isEqualTo("ueberschuss");
        assertThat(abschnitt.path("endeReglerCode").asText()).isEqualTo("kein_ueberschuss");
        assertThat(tag.path("summen").path("geheiztSekunden").asInt()).isEqualTo(600);
    }

    @Test
    void anDerFruehjahrsUmstellungHatDerTag23Stunden() throws Exception {
        Welt w = welt("Stufen Fruehjahr");
        // 29.03.2026: 02:00 MEZ springt auf 03:00 MESZ. 00:55Z-01:05Z ist 01:55 MEZ bis 03:05 MESZ: zehn Minuten.
        minuetlich(w, "2026-03-29", "00:50", "00:54", List.of(), "kein_ueberschuss", 0);
        minuetlich(w, "2026-03-29", "00:55", "01:04", List.of(0, 1), "ueberschuss", 0);
        beat(w, "2026-03-29T01:05:00Z", eintrag("waiting", null, List.of(), "kein_ueberschuss", 600));

        JsonNode tag = verlauf(w, Instant.parse("2026-03-30T10:00:00Z"), "?tag=2026-03-29").path("tage").get(0);
        assertThat(tag.path("stunden").asInt()).isEqualTo(23);
        assertThat(tag.path("minuten").asInt()).isEqualTo(1380);
        assertThat(tag.path("beginn").asText()).isEqualTo("2026-03-28T23:00:00Z");
        JsonNode abschnitt = tag.path("abschnitte").get(0);
        assertThat(abschnitt.path("vonMinute").asInt()).isEqualTo(115); // 00:55Z - 23:00Z
        assertThat(abschnitt.path("bisMinute").asInt()).isEqualTo(125);
        assertThat(abschnitt.path("stufe").asInt()).isEqualTo(2);
    }

    @Test
    void einAbschnittUeberMitternachtGehoertJedemTagNurMitSeinemStueckUndDieEnergieDemTagAnDemSieLief()
            throws Exception {
        Welt w = welt("Stufen Mitternacht");
        // 22.12./23.12.2026, CET: Mitternacht ist 23:00Z. L1 heizt von 22:58Z bis 23:02Z; der Zähler der Box
        // zählt ihren Tag in UTC und läuft über die Berliner Mitternacht weiter.
        minuetlich(w, "2026-12-22", "22:55", "22:57", List.of(), "kein_ueberschuss", 0);
        minuetlich(w, "2026-12-22", "22:58", "23:01", List.of(0), "ueberschuss", 100);
        beat(w, "2026-12-22T23:02:00Z", eintrag("waiting", null, List.of(), "kein_ueberschuss", 340));

        JsonNode antwort = verlauf(w, Instant.parse("2026-12-24T10:00:00Z"), "?tag=2026-12-23&tage=7");
        assertThat(antwort.path("tage")).hasSize(7);
        assertThat(antwort.path("tage").get(0).path("tag").asText()).isEqualTo("2026-12-17");
        JsonNode alt = antwort.path("tage").get(5);
        JsonNode neu = antwort.path("tage").get(6);
        assertThat(alt.path("tag").asText()).isEqualTo("2026-12-22");
        assertThat(neu.path("tag").asText()).isEqualTo("2026-12-23");
        assertThat(alt.path("summen").path("geheiztSekunden").asInt()).isEqualTo(120);
        assertThat(neu.path("summen").path("geheiztSekunden").asInt()).isEqualTo(120);
        assertThat(alt.path("abschnitte").get(0).path("bisMinute").asInt()).isEqualTo(1440);
        assertThat(neu.path("abschnitte").get(0).path("vonMinute").asInt()).isEqualTo(0);
        assertThat(alt.path("abschnitte").get(0).path("energieKwh").asDouble()).isGreaterThan(0.0);
        assertThat(neu.path("abschnitte").get(0).path("energieKwh").asDouble()).isGreaterThan(0.0);
        // Aufzeichnung beginnt am Abend des 22.: der Tag davor ist "nicht aufgezeichnet", nie "aus".
        assertThat(antwort.path("tage").get(4).path("aufgezeichnet").asBoolean()).isFalse();
        assertThat(alt.path("aufgezeichnet").asBoolean()).isTrue();
    }

    @Test
    void einNeustartDerBoxMarkiertDenZaehlerSprungUndDieEnergieRechnetNieUeberIhnHinweg() throws Exception {
        Welt w = welt("Stufen Neustart");
        minuetlich(w, "2026-12-22", "10:00", "10:02", List.of(0, 1), "ueberschuss", 0); // 0,0667 kWh bis 10:02
        minuetlich(w, "2026-12-22", "10:03", "10:04", List.of(0, 1), "ueberschuss", 0); // Neustart: Laufzeit fällt
        beat(w, "2026-12-22T10:05:00Z", eintrag("waiting", null, List.of(), "kein_ueberschuss", 120));

        assertThat(zeilen(w)).containsExactly("wechsel:1,2:sonne:ueberschuss", "zaehler:1,2:sonne:ueberschuss",
                "wechsel::-:kein_ueberschuss");
        JsonNode tag = verlauf(w, Instant.parse("2026-12-22T10:30:00Z"), "").path("tage").get(0);
        double summe = 0;
        for (JsonNode a : tag.path("abschnitte")) {
            assertThat(a.path("energieKwh").asDouble()).isGreaterThanOrEqualTo(0.0);
            summe += a.path("energieKwh").asDouble();
        }
        // 4 kW: 120 s vor dem Neustart (0,133 kWh) und 120 s danach (0,133 kWh) - nicht 0,133 - 0,267.
        assertThat(summe).isEqualTo(0.267, org.assertj.core.data.Offset.offset(0.002));
    }

    // -- Leseroute ----------------------------------------------------------------------------------------------

    @Test
    void dieSummeDesHeutigenTagesIstDieAngenommeneEnergieDerBoxUndEreignisseKommenAusDenProtokollen() throws Exception {
        Welt w = welt("Stufen Heute");
        minuetlich(w, "2026-12-22", "10:00", "10:09", List.of(0), "ueberschuss", 0);
        for (int i = 0; i < 6; i++) {
            Instant t = Instant.parse("2026-12-22T10:10:00Z").plusSeconds(60L * i);
            beat(w, t.toString(), eintrag("running_manual", null, List.of(0, 1, 2), null, 600 + 60 * i));
        }
        beat(w, "2026-12-22T10:16:00Z", eintrag("waiting", null, List.of(), "kein_ueberschuss", 960));
        root.update("INSERT INTO consumer_audit_event (tenant_id, site_id, entity_id, event_type, actor, "
                + "occurred_at) VALUES (?, ?, ?, 'override_started', 'kunde', '2026-12-22T10:10:00Z')", w.tenant(),
                w.site(), w.stab());
        root.update("INSERT INTO consumer_audit_event (tenant_id, site_id, entity_id, event_type, actor, "
                + "occurred_at) VALUES (?, ?, ?, 'override_cleared', 'kunde', '2026-12-22T10:16:00Z')", w.tenant(),
                w.site(), w.stab());
        root.update("INSERT INTO consumer_audit_event (tenant_id, site_id, entity_id, event_type, actor, "
                + "occurred_at) VALUES (?, ?, ?, 'policy_saved', 'kunde', '2026-12-22T09:00:00Z')", w.tenant(),
                w.site(), w.stab());

        JsonNode antwort = verlauf(w, Instant.parse("2026-12-22T10:16:20Z"), "");
        JsonNode tag = antwort.path("tage").get(0);
        assertThat(tag.path("tag").asText()).isEqualTo("2026-12-22");

        // Eine Rechnung: dieselbe Zahl wie die Statusroute der Box und wie die Summe des Tages.
        JsonNode status = JSON.readTree(mvc.perform(get("/api/v1/sites/" + w.site() + "/consumers/" + w.stab()
                        + "/status").with(jwt().jwt(j -> j.claim("tenant_id", w.tenant().toString()))
                        .authorities(new SimpleGrantedAuthority("ROLE_user")))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));
        double heute = status.path("stufeEnergieKwhHeute").asDouble();
        assertThat(heute).isGreaterThan(0.0);
        assertThat(antwort.path("energieHeuteKwh").asDouble()).isEqualTo(heute);
        assertThat(tag.path("summen").path("energieKwh").asDouble()).isEqualTo(heute);
        assertThat(tag.path("summen").path("energieVollstaendig").asBoolean()).isTrue();
        double jePhase = 0;
        for (JsonNode p : tag.path("summen").path("jePhase")) {
            jePhase += p.path("energieKwh").asDouble();
        }
        assertThat(jePhase).isCloseTo(heute, org.assertj.core.data.Offset.offset(0.003));

        // Quellen: 10:00-10:10 Sonne (L1), 10:10-10:16 Hand (L1-L3).
        List<String> quellen = new ArrayList<>();
        tag.path("summen").path("jeQuelle").forEach(q -> quellen.add(q.path("quelle").asText() + ":"
                + q.path("sekunden").asInt()));
        assertThat(quellen).containsExactlyInAnyOrder("sonne:600", "hand:360");
        assertThat(tag.path("summen").path("geheiztSekunden").asInt()).isEqualTo(960);
        assertThat(tag.path("summen").path("jePhase").get(0).path("sekunden").asInt()).isEqualTo(960);
        assertThat(tag.path("summen").path("jePhase").get(2).path("sekunden").asInt()).isEqualTo(360);

        List<String> arten = new ArrayList<>();
        tag.path("ereignisse").forEach(e -> arten.add(e.path("art").asText()));
        assertThat(arten).contains("einstellung", "hand_an", "zurueck_zu_smart");
        assertThat(arten.indexOf("einstellung")).isLessThan(arten.indexOf("hand_an"));
    }

    @Test
    void schweigtDieBoxSteigtEineOffeneLueckeAufUndKeinAusWirdBehauptet() throws Exception {
        Welt w = welt("Stufen Offen");
        minuetlich(w, "2026-12-22", "10:00", "10:04", List.of(0), "ueberschuss", 0);

        JsonNode tag = verlauf(w, Instant.parse("2026-12-22T10:30:00Z"), "").path("tage").get(0);
        assertThat(tag.path("abschnitte").get(0).path("bis").asText()).isEqualTo("2026-12-22T10:04:00Z");
        assertThat(tag.path("abschnitte").get(0).path("offen").asBoolean()).isFalse();
        JsonNode luecke = tag.path("luecken").get(0);
        assertThat(luecke.path("art").asText()).isEqualTo("box_still");
        assertThat(luecke.path("offen").asBoolean()).isTrue();
        assertThat(luecke.path("von").asText()).isEqualTo("2026-12-22T10:04:00Z");
        assertThat(tag.path("summen").path("keineDatenSekunden").asInt()).isEqualTo(26 * 60);
    }

    @Test
    void schreibtDerLetzteHerzschlagVorDemSchweigenNochEineZeileLaeuftSieNichtAlsBestaetigtWeiter()
            throws Exception {
        Welt w = welt("Stufen Letzte Zeile");
        minuetlich(w, "2026-12-22", "10:00", "10:02", List.of(0), "ueberschuss", 0);
        beat(w, "2026-12-22T10:03:00Z", eintrag("running_optimized", null, List.of(0, 1), "ueberschuss", 180));

        JsonNode tag = verlauf(w, Instant.parse("2026-12-22T10:30:00Z"), "").path("tage").get(0);
        for (JsonNode a : tag.path("abschnitte")) {
            assertThat(a.path("offen").asBoolean()).as("kein Abschnitt läuft bis jetzt weiter").isFalse();
            assertThat(a.path("bis").asText()).isLessThanOrEqualTo("2026-12-22T10:03:00Z");
        }
        JsonNode luecke = tag.path("luecken").get(0);
        assertThat(luecke.path("art").asText()).isEqualTo("box_still");
        assertThat(luecke.path("von").asText()).isEqualTo("2026-12-22T10:03:00Z");
        assertThat(luecke.path("offen").asBoolean()).isTrue();
    }

    @Test
    void einVergangenerTagBeiSchweigenderBoxEndetMitDemLetztenHerzschlagNichtMitMitternacht() throws Exception {
        Welt w = welt("Stufen Gestern");
        minuetlich(w, "2026-12-22", "10:00", "10:04", List.of(0), "ueberschuss", 0);

        JsonNode tag = verlauf(w, Instant.parse("2026-12-23T12:00:00Z"), "?tag=2026-12-22").path("tage").get(0);
        assertThat(tag.path("abschnitte")).hasSize(1);
        assertThat(tag.path("abschnitte").get(0).path("bis").asText()).isEqualTo("2026-12-22T10:04:00Z");
        JsonNode luecke = tag.path("luecken").get(0);
        assertThat(luecke.path("art").asText()).isEqualTo("box_still");
        assertThat(luecke.path("offen").asBoolean()).as("ein vergangener Tag hat keine offene Lücke").isFalse();
        assertThat(luecke.path("von").asText()).isEqualTo("2026-12-22T10:04:00Z");
    }

    @Test
    void nachDemTagesDeckelLaeuftDerLetzteStandNichtAlsBestaetigtWeiter() throws Exception {
        Welt w = welt("Stufen Nach Deckel");
        root.update("INSERT INTO consumer_stage_event (tenant_id, site_id, device_id, entity_id, kind, occurred_at, "
                + "phasen) SELECT ?, ?, ?, ?, 'wechsel', '2026-12-22T00:00:00Z'::timestamptz + (g || ' seconds')::interval, "
                + "'{1}' FROM generate_series(1, ?) g", w.tenant(), w.site(), w.box(), w.stab(),
                StufenVerlaufSchreiber.MAX_ZEILEN_JE_VERBRAUCHER_TAG);
        beat(w, "2026-12-22T10:00:00Z", eintrag("running_optimized", null, List.of(0), "ueberschuss", 0));
        beat(w, "2026-12-22T10:00:15Z", eintrag("running_optimized", null, List.of(0, 1), "ueberschuss", 15));

        JsonNode tag = verlauf(w, Instant.parse("2026-12-22T10:00:30Z"), "").path("tage").get(0);
        JsonNode letzteAbschnitt = tag.path("abschnitte").get(tag.path("abschnitte").size() - 1);
        assertThat(letzteAbschnitt.path("bis").asText()).isEqualTo("2026-12-22T10:00:00Z");
        JsonNode luecke = tag.path("luecken").get(tag.path("luecken").size() - 1);
        assertThat(luecke.path("art").asText()).isEqualTo("ohne_rueckmeldung");
        assertThat(luecke.path("von").asText()).isEqualTo("2026-12-22T10:00:00Z");
    }

    @Test
    void fremdeUndFalscheAnfragenWerdenAbgewiesen() throws Exception {
        Welt w = welt("Stufen Route A");
        Welt fremd = welt("Stufen Route B");
        String pfad = "/api/v1/sites/" + w.site() + "/consumers/" + w.stab() + "/verlauf";
        var eigener = jwt().jwt(j -> j.claim("tenant_id", w.tenant().toString()))
                .authorities(new SimpleGrantedAuthority("ROLE_user"));
        mvc.perform(get(pfad).with(jwt().jwt(j -> j.claim("tenant_id", fremd.tenant().toString()))
                .authorities(new SimpleGrantedAuthority("ROLE_user")))).andExpect(status().isNotFound());
        mvc.perform(get(pfad + "?tage=3").with(eigener)).andExpect(status().isBadRequest());
        mvc.perform(get(pfad + "?tag=gestern").with(eigener)).andExpect(status().isBadRequest());
        mvc.perform(get(pfad + "?tag=2999-01-01").with(eigener)).andExpect(status().isBadRequest());
        mvc.perform(get(pfad + "?tag=2020-01-01").with(eigener)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/sites/" + w.site() + "/consumers/" + UUID.randomUUID() + "/verlauf").with(eigener))
                .andExpect(status().isNotFound());
        mvc.perform(get(pfad).with(eigener)).andExpect(status().isOk());
    }
}
