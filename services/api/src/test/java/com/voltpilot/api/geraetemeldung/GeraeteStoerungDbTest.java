package com.voltpilot.api.geraetemeldung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.measurement.MeasurementCatalog;
import com.voltpilot.api.measurement.MeasurementSelectionService;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.AnlagensteuerungDto;
import java.io.InputStream;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Teil "geraet-stoerungen": der Abgleich legt die Stör- und Zustandswörter in den Messplan der Box, ohne eine
 * Abwahl zu überstimmen und ohne die weiche Grenze von 120 Werten je Minute zu überschreiten; die Karte liest sie
 * aus den gespeicherten Proben, als Laufzeitrolle {@code voltpilot_app} unter RLS.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class GeraeteStoerungDbTest {
    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", () -> "voltpilot_app");
        r.add("spring.datasource.password", () -> "stoerung_test_pw");
        r.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        r.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        r.add("spring.flyway.placeholders.appDbPassword", () -> "stoerung_test_pw");
        r.add("spring.flyway.placeholders.adminDbPassword", () -> "stoerung_admin_pw");
        r.add("voltpilot.admin-datasource.password", () -> "stoerung_admin_pw");
    }

    private static final AtomicLong SEQ = new AtomicLong(1);
    private static final String BASIS = "deye.hybrid_3p.settings.battery-low-soc";
    private static final String ALARM = "deye.hybrid_3p.state.device-alarm";
    private static final String STATE = "deye.hybrid_3p.state.device-state";
    private static final String FEHLER = "deye.hybrid_3p.state.device-fault";

    @Autowired GeraeteStoerungAbgleich abgleich;
    @Autowired GeraeteMeldungenService meldungen;
    @Autowired GeraeteMeldungenRepository proben;
    @Autowired com.voltpilot.api.erzeuger.AnlagensteuerungService anlagen;
    @Autowired MeasurementSelectionService selections;
    @Autowired MeasurementCatalog catalog;
    static JdbcTemplate root;

    @BeforeAll static void start() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    record Welt(UUID tenant, UUID site, UUID box, UUID wr) {}

    private static Welt welt(String name, String brand, String family) {
        UUID tenant = root.queryForObject("INSERT INTO tenant(name) VALUES (?) RETURNING id", UUID.class, name);
        UUID site = root.queryForObject("INSERT INTO site(tenant_id,name) VALUES (?, ?) RETURNING id",
                UUID.class, tenant, name);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, tenant, site, "edge-" + name.toLowerCase().replaceAll("[^a-z0-9]", ""));
        UUID wr = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, device_id, "
                + "control, source_kind, entity_type, brand, family) VALUES (?, ?, 'pv-inverter', 'Wechselrichter', "
                + "?, FALSE, 'builtin', 'pv-inverter', ?, ?) RETURNING id", UUID.class, tenant, site, box, brand,
                family);
        return new Welt(tenant, site, box, wr);
    }

    private static <T> T als(UUID tenant, Supplier<T> was) {
        TenantContext.set(tenant);
        try {
            return was.get();
        } finally {
            TenantContext.clear();
        }
    }

    private List<String> abgleichen(Welt w) {
        GeraeteStoerungAbgleich.Kandidat k = abgleich.kandidaten().stream()
                .filter(c -> c.entityId().equals(w.wr())).findFirst().orElseThrow();
        return als(w.tenant(), () -> abgleich.abgleichen(k));
    }

    private void basisPunkt(Welt w) {
        als(w.tenant(), () -> selections.punktErgaenzen(w.box(), w.wr(), BASIS, "test"));
    }

    private List<String> imPlan(Welt w, String akteur) {
        return root.queryForList("SELECT point_key FROM device_measurement_selection WHERE device_id = ? "
                + "AND entity_id = ? AND enabled AND changed_by = ? ORDER BY point_key", String.class, w.box(),
                w.wr(), akteur);
    }

    private static void probe(Welt w, Instant zeit, String punkt, Number zahl, String rawText, String guete) {
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, "
                + "entity_id, point_key, raw_numeric, raw_text, quality, catalog_version, edge_sequence, "
                + "aggregation_kind, long_term_cadence_s) VALUES (?, now(), ?, ?, ?, ?, ?, ?, ?, ?, '2026.12.22.1', "
                + "?, 'bitfield', 900)", Timestamp.from(zeit), w.tenant(), w.site(), w.box(), w.wr(), punkt, zahl,
                rawText, guete, SEQ.getAndIncrement());
    }

    @Test
    void dieWoerterKommenInDenPlanEinmalUndNurZuEinerKomponenteMitAuswahl() {
        Welt w = welt("Woerter Deye", "deye", "hybrid_3p");

        // Ohne jede Auswahl überlässt der Abgleich der Automatik beim Anlegen das Feld.
        assertThat(abgleichen(w)).isEmpty();
        assertThat(imPlan(w, MeasurementSelectionService.GERAETE_STOERUNG_AKTEUR)).isEmpty();

        basisPunkt(w);
        assertThat(abgleichen(w)).containsExactlyInAnyOrder(ALARM, FEHLER, STATE);
        assertThat(imPlan(w, MeasurementSelectionService.GERAETE_STOERUNG_AKTEUR))
                .containsExactly(ALARM, FEHLER, STATE);
        assertThat(root.queryForObject("SELECT cadence_s FROM device_measurement_selection WHERE device_id = ? "
                + "AND point_key = ?", Integer.class, w.box(), ALARM)).isEqualTo(60);

        // Ein zweiter Lauf legt nichts mehr an.
        assertThat(abgleichen(w)).isEmpty();
    }

    @Test
    void eineAbwahlVonHandBleibtStehen() {
        Welt w = welt("Woerter Abwahl", "deye", "hybrid_3p");
        basisPunkt(w);
        abgleichen(w);
        root.update("UPDATE device_measurement_selection SET enabled = FALSE, disabled_at = now(), changed_by = 'user:installateur' "
                + "WHERE device_id = ? AND point_key = ?", w.box(), FEHLER);

        assertThat(abgleichen(w)).isEmpty();
        assertThat(root.queryForObject("SELECT enabled FROM device_measurement_selection WHERE device_id = ? "
                + "AND point_key = ?", Boolean.class, w.box(), FEHLER)).isFalse();
    }

    /** Planzeilen beider SunSpec-Kodierungen dürfen die Karte nicht lahmlegen. */
    @ParameterizedTest
    @ValueSource(strings = {"applied", "first_sample"})
    void sunSpecWoerterKommenNurAusModellenDieDieBoxAngenommenHat(String angenommen) {
        Welt w = welt("Woerter SunSpec " + angenommen, "fronius", "sunspec");
        als(w.tenant(), () -> selections.punktErgaenzen(w.box(), w.wr(), "sunspec.model_103.phvpha", "test"));
        als(w.tenant(), () -> selections.punktErgaenzen(w.box(), w.wr(), "sunspec.model_113.phvpha", "test"));

        assertThat(abgleichen(w)).as("vor der Antwort der Box ist kein Modell belegt").isEmpty();

        root.update("UPDATE device_measurement_selection SET apply_status = ?, applied_at = now() "
                + "WHERE device_id = ? AND point_key = 'sunspec.model_103.phvpha'", angenommen, w.box());
        root.update("UPDATE device_measurement_selection SET apply_status = 'rejected', "
                + "apply_reason = 'driver_unavailable' WHERE device_id = ? AND point_key = 'sunspec.model_113.phvpha'",
                w.box());

        assertThat(abgleichen(w)).isNotEmpty().allMatch(p -> p.startsWith("sunspec.model_103."));
    }

    /** Eine Biogas-Anlage, wie das Portal sie anlegt: Anlagensteuerung ohne Familie, ihre Box über die Datenquelle. */
    private Welt anlagensteuerung(String name) {
        UUID tenant = root.queryForObject("INSERT INTO tenant(name) VALUES (?) RETURNING id", UUID.class, name);
        UUID site = root.queryForObject("INSERT INTO site(tenant_id,name) VALUES (?, ?) RETURNING id",
                UUID.class, tenant, name);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref, supports, "
                + "supports_reported_at) VALUES (?, ?, ?, '[\"erzeuger_registerbild\"]'::jsonb, now()) RETURNING id",
                UUID.class, tenant, site, "edge-" + name.toLowerCase().replaceAll("[^a-z0-9]", ""));
        UUID quelle = root.queryForObject("INSERT INTO data_source (tenant_id, site_id, kennzeichen, protokoll, "
                + "adresse, geraete_ids, kadenz_s) VALUES (?, ?, 'DQ-1', 'modbus_tcp', '192.168.1.50:503', '{1}', 5) "
                + "RETURNING id", UUID.class, tenant, site);
        root.update("INSERT INTO data_source_assignment (tenant_id, data_source_id, device_id, protokoll, adresse, "
                + "effective_from) SELECT d.tenant_id, d.id, ?, d.protokoll, d.adresse, "
                + "date_trunc('minute', now()) - interval '1 day' FROM data_source d WHERE d.id = ?", box, quelle);
        var einheiten = List.of(new AnlagensteuerungDto.NeueEinheit(1, "bhkw_motor", "BHKW 1", null, null,
                new java.math.BigDecimal("250"), null));
        var s = als(tenant, () -> anlagen.anlegen(site, new AnlagensteuerungDto.Anlegen(quelle, 1, "Biogas", "WAGO",
                "PFC200 750-8212", null, null, null, "bhkw", null, null, null, null, einheiten, null), "sub-test"));
        UUID entity = root.queryForObject("SELECT entity_id FROM geraet_komponente WHERE geraet_id = ?", UUID.class,
                s.geraetId());
        return new Welt(tenant, site, box, entity);
    }

    @Test
    void eineEchteAnlagensteuerungBekommtDieFehlercodesDesMotorsUndDieKarteLiestSie() {
        // Teil bhkw-stoerungen: die Anlagensteuerung hat weder Familie noch device_id; ihre Box kommt über die
        // Zuständigkeit der Datenquelle. Die Fehlercodes kommen nur für Motorblöcke, die der Plan schon liest.
        Welt m = anlagensteuerung("Woerter Motor");
        als(m.tenant(), () -> selections.punktErgaenzen(m.box(), m.wr(), "biogas.m[2].kuehlwasser", "test"));
        assertThat(abgleichen(m)).containsExactlyInAnyOrder("biogas.m[2].fehler1", "biogas.m[2].fehler2",
                "biogas.m[2].fehler3", "biogas.m[2].fehler4", "biogas.m[2].einheit");
        assertThat(abgleichen(m)).as("ein zweiter Lauf legt nichts mehr an").isEmpty();

        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        root.update("UPDATE device_measurement_selection SET apply_status = 'applied', applied_at = now() "
                + "WHERE device_id = ? AND point_key LIKE 'biogas.m[2].%'", m.box());
        probe(m, jetzt.minusSeconds(60), "biogas.m[2].fehler1", 2112, null, "good");
        probe(m, jetzt.minusSeconds(60), "biogas.m[2].fehler2", 0, null, "good");
        probe(m, jetzt.minusSeconds(60), "biogas.m[2].fehler3", 0, null, "good");
        probe(m, jetzt.minusSeconds(60), "biogas.m[2].fehler4", 0, null, "good");
        probe(m, jetzt.minusSeconds(60), "biogas.m[2].einheit", 3, null, "good");
        var komponenten = als(m.tenant(), () -> proben.komponenten(m.site(), List.of("voltpilot.biogas_bild_v1")));
        assertThat(komponenten).singleElement().satisfies(k -> {
            assertThat(k.entityId()).isEqualTo(m.wr());
            assertThat(k.deviceId()).isEqualTo(m.box());
            assertThat(k.motor()).isTrue();
        });
        var antwort = als(m.tenant(), () -> meldungen.lesen(m.box(), m.wr(), jetzt));
        assertThat(antwort.status()).isEqualTo("meldet");
        assertThat(antwort.aktuell()).singleElement().satisfies(z -> {
            assertThat(z.block()).isEqualTo(2);
            assertThat(z.einheit()).isEqualTo(3);
            assertThat(z.titel()).isEqualTo("Motordrehzahl zu hoch (Grenzwert 1)");
        });
    }

    @Test
    void huaweiBekommtSeineVierWoerter() {
        Welt hw = welt("Woerter Huawei", "huawei", "huawei_sun2000_luna");
        als(hw.tenant(), () -> selections.punktErgaenzen(hw.box(), hw.wr(), "huawei_sun2000_luna.mppt-count",
                "test"));
        assertThat(abgleichen(hw)).containsExactlyInAnyOrder("huawei_sun2000_luna.alarm-1",
                "huawei_sun2000_luna.alarm-2", "huawei_sun2000_luna.alarm-3", "huawei_sun2000_luna.device-status");
    }

    @Test
    void imVollenPlanKommenKeineWoerterDazu() throws Exception {
        Welt w = welt("Woerter Voll", "deye", "hybrid_3p");
        // Punkte im Takt von 5 s: je 12 Werte je Minute, elf davon sind 132 und liegen über der weichen Grenze.
        List<String> schnell = new ArrayList<>();
        // Maven packt die Datei unter dem Inhaltsstand (measurement.catalog.version), nicht unter dem Laufzeitstand.
        try (InputStream in = getClass().getResourceAsStream("/measurementcatalog/measurement-point-catalog-"
                + catalog.inhaltsstand() + ".json")) {
            JsonNode punkte = new ObjectMapper().readTree(in).path("points");
            for (JsonNode p : punkte) {
                if ("hybrid_3p".equals(p.path("family").asText()) && p.path("readable").asBoolean()
                        && p.path("default_cadence_s").asInt(999) <= 5 && schnell.size() < 11) {
                    schnell.add(p.path("point_key").asText());
                }
            }
        }
        assertThat(schnell).hasSize(11);
        als(w.tenant(), () -> selections.automatischAuswaehlen(w.box(), w.wr(), schnell));

        assertThat(abgleichen(w)).isEmpty();
        assertThat(imPlan(w, MeasurementSelectionService.GERAETE_STOERUNG_AKTEUR)).isEmpty();
    }

    @Test
    void dieKarteZeigtKlartextMitZeitraumUndKenntNichtGelesenesNichtAlsInOrdnung() {
        Welt w = welt("Karte Deye", "deye", "hybrid_3p");
        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);

        // Kein Wort im Plan: die Box liest nichts, die Karte sagt nicht "keine Störung".
        assertThat(als(w.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt)).status()).isEqualTo("nicht_gelesen");

        basisPunkt(w);
        abgleichen(w);
        // Im Plan, aber von der Box noch nicht angewendet und ohne Probe: sie liest erst nach ihrem Update.
        assertThat(als(w.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt)).status())
                .isEqualTo("wartet_auf_box");
        root.update("UPDATE device_measurement_selection SET apply_status = 'applied', applied_at = now() "
                + "WHERE device_id = ? AND point_key LIKE '%.state.device-%'", w.box());
        // Angewendet, aber noch keine Probe: unbekannt.
        assertThat(als(w.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt)).status()).isEqualTo("unbekannt");

        // Deye: Alarm Bit 3 (Zähler) kam vor 20 Minuten und ging vor 10 wieder; Fehler Bit 63 liegt seit 5 Minuten an.
        probe(w, jetzt.minusSeconds(1500), ALARM, null, "00000000", "good");
        probe(w, jetzt.minusSeconds(1200), ALARM, null, "00080000", "good");
        probe(w, jetzt.minusSeconds(600), ALARM, null, "00000000", "good");
        probe(w, jetzt.minusSeconds(60), ALARM, null, "00000000", "good");
        probe(w, jetzt.minusSeconds(1500), FEHLER, null, "0000000000000000", "good");
        probe(w, jetzt.minusSeconds(300), FEHLER, null, "0000000000008000", "good");
        probe(w, jetzt.minusSeconds(60), FEHLER, null, "0000000000008000", "good");
        probe(w, jetzt.minusSeconds(60), STATE, 4, null, "good");

        var antwort = als(w.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt));
        assertThat(antwort.status()).isEqualTo("meldet");
        assertThat(antwort.aktuell()).extracting(GeraeteMeldungenService.Zeile::titel)
                .containsExactlyInAnyOrder("Wechselrichter zu heiß", "Gerät meldet Fehler");
        var takt = als(w.tenant(), () -> meldungen.lesenAktuell(w.box(), w.wr(), jetzt));
        assertThat(takt.status()).as("der Takt liest dieselbe frische Störung mit Zeitgrenze").isEqualTo("meldet");
        assertThat(takt.aktuell()).extracting(GeraeteMeldungenService.Zeile::titel)
                .containsExactlyInAnyOrder("Wechselrichter zu heiß", "Gerät meldet Fehler");
        var heiss = antwort.aktuell().stream().filter(z -> z.code() == 63).findFirst().orElseThrow();
        assertThat(heiss.von()).isEqualTo(jetzt.minusSeconds(300));
        assertThat(heiss.bis()).isNull();
        assertThat(heiss.herstellertext()).isEqualTo("Temperature is too high");
        assertThat(heiss.herkunft()).contains("Deye");
        assertThat(antwort.verlauf()).hasSize(1);
        assertThat(antwort.verlauf().getFirst().titel()).isEqualTo("Zähler antwortet nicht");
        assertThat(antwort.verlauf().getFirst().von()).isEqualTo(jetzt.minusSeconds(1200));
        assertThat(antwort.verlauf().getFirst().bis()).isEqualTo(jetzt.minusSeconds(600));

        // Ein anderer Mandant sieht das Gerät nicht: 404, nie die Daten.
        Welt fremd = welt("Karte Fremd", "deye", "hybrid_3p");
        assertThatThrownBy(() -> als(fremd.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt)))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("404");
    }

    @Test
    void eineAblehnungDurchsBudgetWartetNichtAufEinUpdate() {
        Welt w = welt("Karte Budget", "deye", "hybrid_3p");
        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        basisPunkt(w);
        abgleichen(w);
        root.update("UPDATE device_measurement_selection SET apply_status = 'rejected', "
                + "apply_reason = 'budget_samples' WHERE device_id = ? AND point_key LIKE '%.state.device-%'", w.box());
        assertThat(als(w.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt)).status())
                .as("ein Update behebt das Budget nicht: nie der Satz über das nächste Update").isEqualTo("unbekannt");

        root.update("UPDATE device_measurement_selection SET apply_reason = 'unsupported_catalog' "
                + "WHERE device_id = ? AND point_key LIKE '%.state.device-%'", w.box());
        assertThat(als(w.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt)).status())
                .isEqualTo("wartet_auf_box");
    }

    @Test
    void einAltesWortIstUnbekanntUndNieKeineStoerung() {
        Welt w = welt("Karte Alt", "deye", "hybrid_3p");
        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        basisPunkt(w);
        abgleichen(w);
        probe(w, jetzt.minusSeconds(7200), ALARM, null, "00000000", "good");
        probe(w, jetzt.minusSeconds(7200), FEHLER, null, "0000000000000000", "good");
        probe(w, jetzt.minusSeconds(7200), STATE, 2, null, "good");

        assertThat(als(w.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt)).status()).isEqualTo("unbekannt");
        // Der Takt der Überwachung liest mit Zeitgrenze (nur die letzten zehn Minuten): zwei Stunden alt ist dort nichts.
        assertThat(als(w.tenant(), () -> meldungen.lesenAktuell(w.box(), w.wr(), jetzt)).status())
                .as("Takt: nur alte Proben").isIn("unbekannt", "wartet_auf_box");

        probe(w, jetzt.minusSeconds(30), ALARM, null, "00000000", "good");
        probe(w, jetzt.minusSeconds(30), FEHLER, null, "0000000000000000", "good");
        probe(w, jetzt.minusSeconds(30), STATE, 2, null, "invalid");
        assertThat(als(w.tenant(), () -> meldungen.lesen(w.box(), w.wr(), jetzt)).status())
                .as("ein Wort mit schlechter Güte macht den Stand unbekannt").isEqualTo("unbekannt");
    }
}
