package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.chargers.ChargingBoostPublisher;
import com.voltpilot.api.chargers.ChargingConfigPublisher;
import com.voltpilot.api.consumers.ConsumerOverridePublisher;
import com.voltpilot.api.direktvermarktung.DirektvermarktungPublisher;
import com.voltpilot.api.entities.EntityRegistryRepository;
import com.voltpilot.api.entities.EntityRegistryService;
import com.voltpilot.api.interventions.DeviceOverrideRenewalRunner;
import com.voltpilot.api.registerwrite.RegisterWritePublisher;
import com.voltpilot.api.repo.DeviceOverrideRepository;
import com.voltpilot.api.web.dto.ChargingConfigDto.AllowedChargePointDto;
import com.voltpilot.api.web.dto.ChargingConfigDto.WallboxDto;
import com.voltpilot.api.web.dto.FahrzeugDto.VehicleProfileDto;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.eclipse.paho.client.mqttv3.MqttClient;
import org.eclipse.paho.client.mqttv3.persist.MemoryPersistence;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/**
 * Die Sender an die Box gegen einen echten Broker (VOE-156, Teil modul-sperre): ohne das Modul geht kein Start hinaus,
 * Anhalten, Rücknahme und Grenze gehen immer. Der Kunde ist Basis Industrie ohne Buchung - er steuert nichts.
 */
@Testcontainers(disabledWithoutDocker = true)
class ModulVersandBrokerTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final UUID TENANT = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID DEVICE = UUID.fromString("00000000-0000-0000-0000-000000000003");
    private static final UUID PUMPE = UUID.fromString("00000000-0000-0000-0000-000000000004");
    private static final Instant AT = Instant.parse("2026-12-18T10:00:00Z");

    @Container
    static final GenericContainer<?> EMQX = new GenericContainer<>(DockerImageName.parse("emqx/emqx:5.8.3"))
            .withExposedPorts(1883);

    /** Je Fall eine eigene Anlage: der Broker hält retained Dokumente der früheren Fälle. */
    private final UUID SITE = UUID.randomUUID();
    private final BlockingQueue<String> angekommen = new LinkedBlockingQueue<>();
    private final ModulBuchungRepository buchungen = mock(ModulBuchungRepository.class);
    private MqttClient box;
    private ModulSperre sperre;

    private static String brokerUrl() {
        return "tcp://" + EMQX.getHost() + ":" + EMQX.getMappedPort(1883);
    }

    @BeforeEach
    void verbinde() throws Exception {
        when(buchungen.kunde(any(), any())).thenReturn(Optional.of(new ModulBuchungRepository.Kunde("CI", Set.of(), Set.of(), java.util.Map.of())));
        when(buchungen.entitaetstyp(PUMPE)).thenReturn(Optional.of("pump"));
        sperre = new ModulSperre(new ModulKatalog(JSON), buchungen, new ModulProperties(true));
        box = new MqttClient(brokerUrl(), "box-" + UUID.randomUUID(), new MemoryPersistence());
        box.connect();
        box.subscribe("ems/+/" + SITE + "/#", 1,
                (topic, m) -> angekommen.add(new String(m.getPayload(), StandardCharsets.UTF_8)));
    }

    @AfterEach
    void trenne() throws Exception {
        box.disconnect();
        box.close();
    }

    private <T> T mitSperre(T sender) {
        ReflectionTestUtils.invokeMethod(sender, "setModulSperre", sperre);
        return sender;
    }

    private JsonNode naechste() throws Exception {
        String m = angekommen.poll(10, TimeUnit.SECONDS);
        assertThat(m).as("an der Box angekommen").isNotNull();
        return JSON.readTree(m);
    }

    @Test
    void ladeboostNurDerStartBrauchtDieWallboxImPaket() throws Exception {
        ChargingBoostPublisher p = mitSperre(new ChargingBoostPublisher(brokerUrl(), "", ""));
        assertThat(p.publish(TENANT, SITE, DEVICE, "saeule-1", 1, 30, false, false, false, "t", AT)).isFalse();
        assertThat(p.publish(TENANT, SITE, DEVICE, "saeule-1", 1, null, false, false, true, "t", AT)).isTrue();
        assertThat(naechste().path("action").asText()).as("der Start davor kam nie an").isEqualTo("pause");
        assertThat(p.publish(TENANT, SITE, DEVICE, "saeule-1", 1, null, false, true, false, "t", AT)).isTrue();
        assertThat(naechste().path("cancel").asBoolean()).isTrue();
    }

    @Test
    void handeingriffAnhaltenGehtImmerStartenNicht() throws Exception {
        ConsumerOverridePublisher p = mitSperre(new ConsumerOverridePublisher(brokerUrl(), "", ""));
        assertThat(p.publishOverride(TENANT, SITE, DEVICE, PUMPE, true, null, 600, AT)).isFalse();
        assertThat(p.publishOverride(TENANT, SITE, DEVICE, PUMPE, null, new BigDecimal("2.0"), 600, AT)).isFalse();
        assertThat(p.publishPhasenOverride(TENANT, SITE, DEVICE, PUMPE, new BigDecimal("2.0"), List.of(1), 600, AT))
                .isFalse();
        assertThat(p.publishOverride(TENANT, SITE, DEVICE, PUMPE, false, null, 600, AT)).isTrue();
        assertThat(naechste().path("command").path("value").asBoolean()).isFalse();
        assertThat(p.publishOverride(TENANT, SITE, DEVICE, PUMPE, null, BigDecimal.ZERO, 600, AT)).isTrue();
        assertThat(naechste().path("command").path("value").decimalValue()).isEqualByComparingTo("0");
        assertThat(p.publishGrenze(TENANT, SITE, DEVICE, PUMPE, new BigDecimal("5"), 600, AT)).isTrue();
        assertThat(naechste().path("command").path("type").asText()).isEqualTo("limit_kw");
    }

    @Test
    void direktvermarktungOhneErzeugerModulNurDerRueckzug() throws Exception {
        DirektvermarktungPublisher p = mitSperre(new DirektvermarktungPublisher(brokerUrl(), "", ""));
        assertThat(p.publishProfil(TENANT, SITE, DEVICE, "{\"profil\":1}".getBytes(StandardCharsets.UTF_8))).isFalse();
        assertThat(p.clearProfil(TENANT, SITE, DEVICE)).isTrue();
        assertThat(angekommen.poll(10, TimeUnit.SECONDS)).as("als Erstes der Rückzug: das leere Payload").isEmpty();
    }

    @Test
    void registerschreibenBrauchtIndividuell() {
        RegisterWritePublisher p = mitSperre(new RegisterWritePublisher(brokerUrl(), "", ""));
        assertThatThrownBy(() -> p.publish(TENANT, SITE, DEVICE, "r-1", AT, "t", null))
                .isInstanceOf(ModulNichtGebucht.class);
        assertThat(angekommen).isEmpty();
    }

    /** Grenze und Säulenliste sind Schutz und bleiben; die Regeln setzt das Dokument ausdrücklich zurück. */
    @Test
    void ladeKonfigurationOhneLadeparkBehaeltGrenzeUndSetztRegelnZurueck() throws Exception {
        ChargingConfigPublisher p = mitSperre(new ChargingConfigPublisher(brokerUrl(), "", ""));
        AllowedChargePointDto saeule = new AllowedChargePointDto("saeule-1", "Säule", 11.0, 1, "nur_sonne", 4.2, null, 5,
                null, null, true);
        UUID wallbox = UUID.randomUUID();
        assertThat(p.publish(TENANT, SITE, DEVICE, 40.0, 35, List.of("saeule-1"), "nur_sonne", "auto_vor_speicher",
                List.of(saeule), List.of(), null, 3, List.of(new WallboxDto(wallbox, "Garage", 11.0, 4.2, 4)),
                List.of(new VehicleProfileDto("tag", "Wagen", "nur_sonne", 4.2)), AT)).isTrue();
        JsonNode d = naechste();
        assertThat(d.path("grid_limit_kw").asDouble()).isEqualTo(40.0);
        assertThat(d.has("priority_charge_point_ids")).isTrue();
        assertThat(d.path("priority_charge_point_ids")).isEmpty();
        // Auftrag Phasenschutz: reine Messkunden bekommen die Hauptsicherung nicht.
        assertThat(d.has("main_fuse_a")).isFalse();
        assertThat(d.path("surplus_policy").asText()).isEqualTo("schnell");
        assertThat(d.path("storage_priority").asText()).isEqualTo("speicher_vor_auto");
        assertThat(d.path("storage_rank").asInt()).isEqualTo(1);
        assertThat(d.has("vehicle_profiles")).isTrue();
        assertThat(d.path("vehicle_profiles")).isEmpty();
        JsonNode s = d.path("charge_points").path(0);
        assertThat(s.path("id").asText()).isEqualTo("saeule-1");
        assertThat(s.path("source").asText()).isEqualTo("schnell");
        // Ein fehlender Rang ließe den alten auf der Box stehen; Rang 2 liegt unter dem Speicher.
        assertThat(s.path("rank").asInt()).isEqualTo(2);
        assertThat(s.path("storage_release").asBoolean()).isFalse();
        assertThat(d.path("wallboxes").path(0).path("rank").asInt()).isEqualTo(2);
    }

    /**
     * Die Box behält jeden Wert, bis ein neuer kommt, und nach erneuter Buchung lässt das Dokument weg, was der Kunde nie
     * gewählt hat. Deshalb setzt die Rücknahme auch nur Gespeichertes zurück.
     */
    @Test
    void ladeKonfigurationOhneLadeparkErfindetKeineWerte() throws Exception {
        ChargingConfigPublisher p = mitSperre(new ChargingConfigPublisher(brokerUrl(), "", ""));
        AllowedChargePointDto saeule = new AllowedChargePointDto("saeule-1", "Säule", 11.0, 1, null, null, null, null,
                null, null, false);
        assertThat(p.publish(TENANT, SITE, DEVICE, 40.0, null, List.of(), null, null, List.of(saeule), List.of(), null, null,
                List.of(new WallboxDto(UUID.randomUUID(), "Garage", 11.0, null, null)), List.of(), AT)).isTrue();
        JsonNode d = naechste();
        assertThat(d.has("surplus_policy")).isFalse();
        assertThat(d.has("storage_priority")).isFalse();
        assertThat(d.has("storage_rank")).isFalse();
        JsonNode s = d.path("charge_points").path(0);
        assertThat(s.path("id").asText()).isEqualTo("saeule-1");
        assertThat(s.has("source")).isFalse();
        assertThat(s.has("rank")).isFalse();
        assertThat(d.path("wallboxes").path(0).has("rank")).isFalse();
    }

    /** Anhalten von Hand wird erneuert, auch ohne Paket; ein Speicher-Eingriff ohne Speicher-Fahrplan verfällt. */
    @Test
    @SuppressWarnings("unchecked")
    void derErneuernLaeuferLaesstNurDasAnhaltenWeiterlaufen() {
        DeviceOverrideRepository overrides = mock(DeviceOverrideRepository.class);
        EntityRegistryRepository entities = mock(EntityRegistryRepository.class);
        JdbcTemplate admin = mock(JdbcTemplate.class);
        ConsumerOverridePublisher publisher = mock(ConsumerOverridePublisher.class);
        ObjectProvider<ConsumerOverridePublisher> pp = mock(ObjectProvider.class);
        when(pp.getIfAvailable()).thenReturn(publisher);
        UUID halten = UUID.randomUUID();
        UUID pause = UUID.randomUUID();
        when(overrides.dueForRenewal(any(), any())).thenReturn(List.of(
                new DeviceOverrideRepository.Renewal(1, TENANT, SITE, DeviceOverrideRepository.KIND_HOLD, halten,
                        BigDecimal.ZERO, AT.plusSeconds(3600)),
                new DeviceOverrideRepository.Renewal(2, TENANT, SITE, DeviceOverrideRepository.KIND_PAUSE, pause,
                        BigDecimal.ZERO, AT.plusSeconds(3600))));
        when(admin.queryForList(any(String.class), org.mockito.ArgumentMatchers.eq(String.class), any(Object[].class)))
                .thenReturn(List.of("battery-hybrid"));
        when(entities.batteryAsset(SITE))
                .thenReturn(new EntityRegistryRepository.BatteryAsset(DEVICE, null, null, null, null));
        DeviceOverrideRenewalRunner runner = mitSperre(new DeviceOverrideRenewalRunner(overrides, entities, admin, pp,
                mock(ObjectProvider.class)));

        ReflectionTestUtils.invokeMethod(runner, "renewOnce", AT);

        verify(publisher).publishOverride(org.mockito.ArgumentMatchers.eq(TENANT), org.mockito.ArgumentMatchers.eq(SITE),
                org.mockito.ArgumentMatchers.eq(DEVICE), org.mockito.ArgumentMatchers.eq(pause), any(), any(),
                org.mockito.ArgumentMatchers.anyInt(), any());
        verifyNoMoreInteractions(publisher);
    }
}
