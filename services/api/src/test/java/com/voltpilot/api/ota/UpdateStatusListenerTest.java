package com.voltpilot.api.ota;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.repo.UpdateStatusRepository;
import com.voltpilot.api.web.dto.DeviceDto;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * The OTA Stufe-0 ingest of the heartbeat's top-level {@code version} plus the
 * additive {@code update} block - a PURE unit test, so it runs without Docker
 * (the end-to-end journey lives in
 * {@code AdminApiTest.otaUpdateStatusIsIngestedAndTheFleetCarriesTheRegisterSoll}).
 *
 * <p>What it protects: this is the ONLY thing that tells the platform which
 * build a box runs. The whole stage exists so „veraltet" stops being a guess,
 * so what must NOT be stored matters as much as what must - a fabricated
 * sequence number would corrupt the register ordering the verdict rests on,
 * and an unknown state word would become a portal sentence nobody can render.
 */
class UpdateStatusListenerTest {

    private static final UUID TENANT = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-000000000002");
    private static final UUID DEVICE = UUID.fromString("00000000-0000-0000-0000-000000000003");
    private static final String TOPIC = "ems/" + TENANT + "/" + SITE + "/" + DEVICE + "/status";

    private DeviceRepository devices;
    private UpdateStatusRepository store;
    private UpdateStatusListener listener;

    @BeforeEach
    void setUp() {
        devices = mock(DeviceRepository.class);
        store = mock(UpdateStatusRepository.class);
        when(devices.findById(DEVICE)).thenReturn(Optional.of(new DeviceDto(
                DEVICE, SITE, "demo-inverter-01", "inverter", null, "active",
                Instant.now(), Instant.now())));
        listener = new UpdateStatusListener("tcp://localhost:1883", "", "", devices, store);
    }

    /** One heartbeat in; the captured upsert arguments out. */
    private record Row(String version, String backend, String current, Long currentSeq,
            String target, Long targetSeq, String state, String reason,
            String lastKnownGood, String targetVerdict, String blocker, String rootKeyIds,
            String trustSetKeyIds, String trustSetGeneratedAt, String trustSetSignedBy,
            String trustSetError) {
    }

    private Row ingest(String bodyFields) {
        String payload = "{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE + "\","
                + "\"device_id\":\"" + DEVICE + "\"," + bodyFields + "}";
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));
        ArgumentCaptor<String> version = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> backend = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> current = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Long> currentSeq = ArgumentCaptor.forClass(Long.class);
        ArgumentCaptor<String> target = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Long> targetSeq = ArgumentCaptor.forClass(Long.class);
        ArgumentCaptor<String> state = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> reason = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> lkg = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> verdict = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> blocker = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> roots = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> trustKeys = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> trustGen = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> trustBy = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> trustErr = ArgumentCaptor.forClass(String.class);
        verify(store).upsert(eq(DEVICE), eq(SITE), version.capture(), backend.capture(),
                current.capture(), currentSeq.capture(), target.capture(), targetSeq.capture(),
                state.capture(), reason.capture(), lkg.capture(),
                verdict.capture(), blocker.capture(), roots.capture(), trustKeys.capture(),
                trustGen.capture(), trustBy.capture(), trustErr.capture(),
                any());
        return new Row(version.getValue(), backend.getValue(), current.getValue(),
                currentSeq.getValue(), target.getValue(), targetSeq.getValue(),
                state.getValue(), reason.getValue(), lkg.getValue(),
                verdict.getValue(), blocker.getValue(), roots.getValue(), trustKeys.getValue(),
                trustGen.getValue(), trustBy.getValue(), trustErr.getValue());
    }

    private void assertNothingStored() {
        verify(store, never()).upsert(any(), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(),
                any());
    }

    /**
     * The Stufe-0 heartbeat of a healthy box: the top-level version plus an
     * idle update block naming the compose backend. This is the shape the
     * fleet's "Soll gegen Ist" column reads.
     */
    @Test
    void aStufe0HeartbeatIsStoredWithTheStampedVersion() {
        Row row = ingest("\"version\":\"edge-2026.08.0+3bf8c0380000\","
                + "\"update\":{\"backend\":\"compose\","
                + "\"current\":\"edge-2026.08.0+3bf8c0380000\",\"state\":\"idle\"}");

        assertThat(row.version()).isEqualTo("edge-2026.08.0+3bf8c0380000");
        assertThat(row.backend()).isEqualTo("compose");
        assertThat(row.current()).isEqualTo("edge-2026.08.0+3bf8c0380000");
        assertThat(row.state()).isEqualTo("idle");
        // Nothing the device could not know is invented on the way in.
        assertThat(row.currentSeq()).isNull();
        assertThat(row.target()).isNull();
        assertThat(row.targetSeq()).isNull();
        assertThat(row.reason()).isNull();
        assertThat(row.lastKnownGood()).isNull();
    }

    /**
     * THE regression guard of the whole increment (scout §2.3 hole 1): a box on
     * which no automation was ever rolled out sends NO {@code flows} block -
     * the ingest that hangs on it never saw such a device. This listener does.
     */
    @Test
    void aDeviceWithoutAnyFlowsBlockStillReportsItsVersion() {
        Row row = ingest("\"version\":\"665d59b80000\","
                + "\"update\":{\"backend\":\"compose\",\"current\":\"665d59b80000\","
                + "\"state\":\"idle\"}");

        // Verbatim, including a bare commit SHA - the register lookup, not the
        // ingest, decides that such a version is "nicht registriert".
        assertThat(row.version()).isEqualTo("665d59b80000");
        assertThat(row.state()).isEqualTo("idle");
    }

    /**
     * Der Canary-Soak-Fall, jetzt maschinenlesbar: das Gerät DARF nicht
     * anwenden und nennt den Hebel beim Namen. Der Name ist genau das, was der
     * Oberfläche erspart, den deutschen Satz nach Stichworten zu durchsuchen.
     */
    @Test
    void aReportedBlockerIsStoredNextToItsGermanReason() {
        Row row = ingest("\"version\":\"edge-2026.08.0\","
                + "\"update\":{\"backend\":\"compose\",\"current\":\"edge-2026.08.0\","
                + "\"state\":\"deferred\",\"target_verdict\":\"ok\","
                + "\"blocker\":\"neutralzeit\","
                + "\"reason\":\"Autonomie blockiert: keine belegte Neutral-Zeit.\"}");

        assertThat(row.blocker()).isEqualTo("neutralzeit");
        assertThat(row.reason()).startsWith("Autonomie blockiert: ");
        assertThat(row.targetVerdict()).isEqualTo("ok");
    }

    /**
     * Ein Wort außerhalb des Sperr-Vertrags wird VERWORFEN - dieselbe Regel wie
     * beim unbekannten Zustand. Was bleibt, ist der deutsche Grund: die Aussage
     * geht nicht verloren, nur der Hebel-Hinweis.
     */
    @Test
    void anUnknownBlockerIsDroppedWhileTheReasonSurvives() {
        Row row = ingest("\"version\":\"edge-2026.08.0\","
                + "\"update\":{\"backend\":\"compose\",\"state\":\"deferred\","
                + "\"blocker\":\"mondphase\",\"reason\":\"Autonomie blockiert: irgendwas.\"}");

        assertThat(row.blocker()).isNull();
        assertThat(row.reason()).isEqualTo("Autonomie blockiert: irgendwas.");
    }

    /**
     * Ein älterer Edge-Stand meldet das Feld gar nicht - dann bleibt es leer.
     * Aus dieser Leere darf nie „nicht blockiert" werden; die Ableitung liest
     * dafür den gepinnten Satzanfang (siehe {@code RolloutStatesTest}).
     */
    @Test
    void anEdgeWithoutTheFieldStoresNoBlocker() {
        Row row = ingest("\"version\":\"edge-2026.08.0\","
                + "\"update\":{\"backend\":\"compose\",\"state\":\"idle\"}");

        assertThat(row.blocker()).isNull();
    }

    /**
     * An OLDER edge (no version, no update block) must leave no trace at all -
     * a row would turn "we have never heard" into a claim, and the fleet view
     * must be able to say „unbekannt".
     */
    @Test
    void anOlderEdgeWithoutEitherFieldStoresNothing() {
        String payload = "{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE + "\","
                + "\"device_id\":\"" + DEVICE + "\",\"online\":true,"
                + "\"flows\":{\"core_version\":\"1.4.0\",\"applied\":[]}}";
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));
        assertNothingStored();
    }

    /**
     * A state outside the contract vocabulary is DROPPED, not stored: a word
     * the cloud does not understand must not become a portal sentence. The
     * version around it still lands - the rest of the report is not poisoned
     * by one unknown field.
     */
    @Test
    void anUnknownStateIsDroppedWhileTheRestIsKept() {
        Row row = ingest("\"version\":\"edge-2026.08.0\","
                + "\"update\":{\"backend\":\"compose\",\"current\":\"edge-2026.08.0\","
                + "\"state\":\"teleporting\"}");

        assertThat(row.state()).isNull();
        assertThat(row.version()).isEqualTo("edge-2026.08.0");
        assertThat(row.backend()).isEqualTo("compose");
    }

    /**
     * The later stages' fields are ingested when they DO arrive - the schema is
     * ready so Stufe 2 needs no second migration - but a sequence number that
     * is not a whole non-negative number is not the register's ordering and is
     * dropped rather than coerced.
     */
    @Test
    void theLaterStageFieldsAreIngestedButAGarbageSequenceIsDropped() {
        Row good = ingest("\"version\":\"edge-2026.07.2\","
                + "\"update\":{\"backend\":\"compose\",\"current\":\"edge-2026.07.2\","
                + "\"current_seq\":11,\"target\":\"edge-2026.08.0\",\"target_seq\":12,"
                + "\"channel\":\"stable\",\"state\":\"downloading\","
                + "\"last_known_good\":\"edge-2026.07.1\"}");
        assertThat(good.currentSeq()).isEqualTo(11L);
        assertThat(good.targetSeq()).isEqualTo(12L);
        assertThat(good.target()).isEqualTo("edge-2026.08.0");
        // Ein Kanal reist seit dem Ein-Schritt-Umbau gar nicht mehr - eine ältere
        // Box darf ihn trotzdem melden, er wird schlicht überlesen.
        assertThat(good.state()).isEqualTo("downloading");
        assertThat(good.lastKnownGood()).isEqualTo("edge-2026.07.1");

        setUp(); // fresh mocks for the second ingest
        Row bad = ingest("\"version\":\"edge-2026.07.2\","
                + "\"update\":{\"backend\":\"compose\",\"current_seq\":\"zwölf\","
                + "\"target_seq\":-3,\"state\":\"idle\"}");
        assertThat(bad.currentSeq()).isNull();
        assertThat(bad.targetSeq()).isNull();
    }

    /**
     * A device may only ever speak for itself: the topic identity is
     * re-validated against the payload identity exactly like every sibling
     * listener on this filter.
     */
    @Test
    void aSpoofedIdentityIsIgnored() {
        UUID other = UUID.fromString("00000000-0000-0000-0000-0000000000ff");
        String payload = "{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE + "\","
                + "\"device_id\":\"" + other + "\",\"version\":\"edge-2026.08.0\","
                + "\"update\":{\"backend\":\"compose\",\"state\":\"idle\"}}";
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));
        assertNothingStored();
    }

    /** A device the tenant's RLS view does not know is skipped. */
    @Test
    void anUnknownDeviceIsSkipped() {
        when(devices.findById(DEVICE)).thenReturn(Optional.empty());
        String payload = "{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE + "\","
                + "\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-2026.08.0\"}";
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));
        assertNothingStored();
    }

    // ── OTA Stufe 4: die Vertrauens-Identität ────────────────────────────

    /**
     * Eine gekreuzte Box meldet ihre geprüfte Vertrauens-Identität; die
     * Schlüssel-Listen werden SORTIERT abgelegt, damit zwei Boxen mit demselben
     * Set denselben String ergeben - die Oberfläche vergleicht sie.
     */
    @Test
    void theTrustIdentityIsIngestedAndItsKeyListsAreSorted() {
        Row r = ingest("\"version\":\"edge-2026.08.0\",\"update\":{\"backend\":\"compose\","
                + "\"state\":\"idle\",\"trust\":{\"root_key_ids\":[\"root-2026-a\"],"
                + "\"trust_set_key_ids\":[\"rel-2026-c\",\"rel-2026-a\"],"
                + "\"trust_set_generated_at\":\"2026-09-01T10:00:00Z\","
                + "\"trust_set_signed_by\":\"root-2026-a\"}}");

        assertThat(r.rootKeyIds()).isEqualTo("root-2026-a");
        assertThat(r.trustSetKeyIds()).isEqualTo("rel-2026-a,rel-2026-c");
        assertThat(r.trustSetGeneratedAt()).isEqualTo("2026-09-01T10:00:00Z");
        assertThat(r.trustSetSignedBy()).isEqualTo("root-2026-a");
    }

    /**
     * DIE Unterscheidung, an der die ganze TOFU-Verfolgung hängt: ein älterer
     * Edge-Stand meldet den Block GAR NICHT → {@code null} („unbekannt"), ein
     * schlüsselloses Image meldet ihn mit LEERER Liste → {@code ""} („Crossover
     * offen"). Beides als dasselbe zu speichern hieße, aus einer Wissenslücke
     * einen Befund zu machen.
     */
    @Test
    void anOlderEdgeIsUnknownWhileAKeylessImageIsAnOpenCrossover() {
        Row alt = ingest("\"version\":\"3bf8c038a1b2\",\"update\":{\"backend\":\"compose\","
                + "\"state\":\"idle\"}}".replace("}}", "}"));
        assertThat(alt.rootKeyIds()).isNull();
        assertThat(alt.trustSetError()).isNull();

        reset(store);
        Row leer = ingest("\"version\":\"3bf8c038a1b2\",\"update\":{\"backend\":\"compose\","
                + "\"state\":\"idle\",\"trust\":{\"root_key_ids\":[],"
                + "\"trust_set_error\":\"Diesem Stand ist kein Vertrauensanker eingebacken.\"}}");
        assertThat(leer.rootKeyIds()).isEqualTo("");
        assertThat(leer.trustSetError()).contains("Vertrauensanker");
    }

    /**
     * Eine Kennung, die nicht der Kontrakt-Form entspricht, wird VERWORFEN -
     * dieselbe Regel wie beim unbekannten Zustand. Sie ist hier zusätzlich die
     * Zusicherung, dass kein Komma in die komma-getrennte Ablage gerät.
     */
    @Test
    void aMalformedKeyIdIsDroppedInsteadOfStored() {
        Row r = ingest("\"version\":\"edge-2026.08.0\",\"update\":{\"backend\":\"compose\","
                + "\"state\":\"idle\",\"trust\":{\"root_key_ids\":[\"root-2026-a\",\"a,b\","
                + "\"UPPER\",\"\"]}}");

        assertThat(r.rootKeyIds()).isEqualTo("root-2026-a");
    }

    /** Garbage on the topic never throws and never stores. */
    @Test
    void garbageIsIgnored() {
        listener.handle(TOPIC, "not json".getBytes(StandardCharsets.UTF_8));
        listener.handle("ems/nope/status", "{}".getBytes(StandardCharsets.UTF_8));
        listener.handle("ems/a/b/c/status",
                "{\"version\":\"x\"}".getBytes(StandardCharsets.UTF_8));
        assertNothingStored();
    }

    // -----------------------------------------------------------------
    // Die eigene Erreichbarkeit der Box (Anlagen-Zentrale Stufe 2, D5)
    // -----------------------------------------------------------------

    /**
     * Der BEWIESENE Weg gewinnt: {@code host} ist eine Adresse, unter der ein
     * Browser die lokale Oberfläche wirklich erreicht hat - {@code ip} nur die
     * eigene Netzwerk-Adresse. Meldet die Box beides, ist die bewiesene die
     * Antwort auf „wie erreiche ich meine Box".
     */
    @Test
    void theProvenAddressWinsOverTheOwnInterfaceAddress() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-2026.08.10\","
                + "\"network\":{\"reported_at\":\"2026-08-21T09:12:00Z\","
                + "\"host\":\"192.168.254.51:8484\",\"seen_at\":\"2026-08-21T09:11:44Z\","
                + "\"ip\":\"172.18.0.4\",\"iface\":\"eth0\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices).setLanAddress(eq(DEVICE), eq("192.168.254.51:8484"),
                eq(Instant.parse("2026-08-21T09:11:44Z")), eq("erreicht"));
    }

    /**
     * Regression: a support visit over WireGuard must not replace the endpoint
     * a customer can open. The host-side LAN endpoint is detected/configured
     * outside Docker and therefore outranks the observed VPN Host header.
     */
    @Test
    void theConfiguredCustomerLanEndpointWinsOverAnObservedVpnAddress() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-2026.08.10\","
                + "\"network\":{\"reported_at\":\"2026-08-28T07:10:00Z\","
                + "\"lan_host\":\"192.168.178.42:8484\","
                + "\"host\":\"10.10.1.23:8484\",\"seen_at\":\"2026-08-28T07:09:53Z\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices).setLanAddress(eq(DEVICE), eq("192.168.178.42:8484"),
                eq(Instant.parse("2026-08-28T07:10:00Z")), eq("schnittstelle"));
    }

    /**
     * Regression 04.11.2026 (Edge Light, Pilot-Mango): the portal's "Adresse in
     * der Säule eintragen" showed {@code ws://10.10.1.25:8887/ocpp} - the
     * maintenance-tunnel address a technician had opened the web app under.
     * The box had sent only {@code host} (it set no VP_LAN_HOST and withheld
     * its own address among several interfaces). The fixed box detects its
     * address in the customer network itself and sends it as {@code lan_host};
     * the tunnel observation it drops, so the block carries no {@code host}
     * at all. That heartbeat stores the WAN-side address as the detected
     * customer-LAN endpoint - the one a charge point can reach.
     */
    @Test
    void anEdgeLightHeartbeatStoresItsDetectedCustomerNetworkAddress() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-light-2026.11.4\","
                + "\"network\":{\"reported_at\":\"2026-11-04T18:20:00Z\","
                + "\"lan_host\":\"192.168.178.21:8484\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices).setLanAddress(eq(DEVICE), eq("192.168.178.21:8484"),
                eq(Instant.parse("2026-11-04T18:20:00Z")), eq("schnittstelle"));
    }

    /** Ohne bewiesene Adresse ist die eigene Schnittstelle die schwächere, aber
     *  ehrliche Aussage - und sie wird als solche BENANNT. */
    @Test
    void theInterfaceAddressIsStoredWithItsOwnWeakerLabel() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-2026.08.10\","
                + "\"network\":{\"reported_at\":\"2026-08-21T09:12:00Z\","
                + "\"ip\":\"192.168.0.31\",\"iface\":\"eth0\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices).setLanAddress(eq(DEVICE), eq("192.168.0.31"),
                eq(Instant.parse("2026-08-21T09:12:00Z")), eq("schnittstelle"));
    }

    /**
     * ⚠ Ein Herzschlag OHNE den Block schreibt GAR NICHTS - eine gespeicherte
     * Adresse überlebt damit eine stille Strecke, statt zu verschwinden, und
     * ein älterer Edge-Stand kann nie „nicht erreichbar" bedeuten.
     */
    @Test
    void aHeartbeatWithoutTheBlockNeverTouchesTheStoredAddress() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-2026.08.10\"}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices, never()).setLanAddress(any(), any(), any(), any());
        // … und der Stand wird trotzdem ganz normal fortgeschrieben.
        verify(store).upsert(eq(DEVICE), eq(SITE), eq("edge-2026.08.10"), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(),
                any(), any());
    }

    /** Ein leerer Block behauptet nichts - nie eine Adresse aus dem Nichts. */
    @Test
    void anEmptyBlockClaimsNoAddress() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-2026.08.10\","
                + "\"network\":{\"reported_at\":\"2026-08-21T09:12:00Z\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices, never()).setLanAddress(any(), any(), any(), any());
    }

    /** Eine gefälschte Identität schreibt keine Adresse - dieselbe Haltung wie
     *  für jede andere Zeile dieses Zuhörers. */
    @Test
    void aSpoofedIdentityStoresNoAddress() {
        UUID fremd = UUID.fromString("00000000-0000-0000-0000-0000000000ff");
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + fremd + "\","
                + "\"network\":{\"host\":\"192.168.254.51:8484\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices, never()).setLanAddress(any(), any(), any(), any());
    }

    /**
     * Ein Herzschlag, der NUR die Adresse trägt (ein Gerät ohne Stand-Meldung),
     * speichert sie - und behauptet dabei KEINEN Software-Stand.
     */
    @Test
    void anAddressOnlyHeartbeatStoresItWithoutClaimingAVersion() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\","
                + "\"network\":{\"host\":\"192.168.254.51:8484\","
                + "\"seen_at\":\"2026-08-21T09:11:44Z\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices).setLanAddress(eq(DEVICE), eq("192.168.254.51:8484"),
                eq(Instant.parse("2026-08-21T09:11:44Z")), eq("erreicht"));
        verify(store, never()).upsert(any(), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(),
                any());
    }

    // -----------------------------------------------------------------
    // Konzept vp-edge-light-wlan (E1=B, Scheibe S5): wie Edge Light gerade
    // zum Kundenrouter kommt, dazu bei WLAN das Signal.
    // -----------------------------------------------------------------

    @Test
    void aWlanHeartbeatStoresTheLinkKindAndItsSignal() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-light-2026.11.14\","
                + "\"network\":{\"reported_at\":\"2026-11-14T09:00:00Z\","
                + "\"link_kind\":\"wlan\",\"signal_dbm\":-62}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices).setLinkStatus(eq(DEVICE), eq("wlan"), eq(-62),
                eq(Instant.parse("2026-11-14T09:00:00Z")));
    }

    /** Am Kabel gibt es kein Signal zu melden - eine erfundene Zahl wäre schlimmer als keine. */
    @Test
    void aCableHeartbeatStoresTheLinkKindWithoutAnyInventedSignal() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-light-2026.11.14\","
                + "\"network\":{\"reported_at\":\"2026-11-14T09:00:00Z\","
                + "\"link_kind\":\"kabel\",\"signal_dbm\":-62}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices).setLinkStatus(eq(DEVICE), eq("kabel"), eq((Integer) null),
                eq(Instant.parse("2026-11-14T09:00:00Z")));
    }

    /** Ein Wort außerhalb des Vokabulars (ein künftiger Skript-Stand) wird VERWORFEN statt gespeichert. */
    @Test
    void anUnknownLinkKindIsDroppedInsteadOfStored() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-light-2026.11.14\","
                + "\"network\":{\"reported_at\":\"2026-11-14T09:00:00Z\","
                + "\"link_kind\":\"mesh\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices, never()).setLinkStatus(any(), any(), any(), any());
    }

    /** Ohne link_kind wird nichts geschrieben - eine Docker-Box sendet das Feld nie. */
    @Test
    void aNetworkBlockWithoutLinkKindStoresNoLinkStatus() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-2026.08.10\","
                + "\"network\":{\"reported_at\":\"2026-08-21T09:12:00Z\","
                + "\"host\":\"192.168.254.51:8484\"}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices, never()).setLinkStatus(any(), any(), any(), any());
    }

    /** Ein absurder Wert (außerhalb jedes plausiblen Funk-Bereichs) wird verworfen, nicht gespeichert. */
    @Test
    void anImplausibleSignalIsDroppedInsteadOfStored() {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-light-2026.11.14\","
                + "\"network\":{\"reported_at\":\"2026-11-14T09:00:00Z\","
                + "\"link_kind\":\"wlan\",\"signal_dbm\":5}}")
                .getBytes(StandardCharsets.UTF_8));

        verify(devices).setLinkStatus(eq(DEVICE), eq("wlan"), eq((Integer) null), any());
    }

    // -----------------------------------------------------------------
    // Tunnel-Gesundheit ehrlich melden (Auftrag a): was die Box selbst über
    // ihren Schlüssel-Abholer der Fernwartung meldet (network.wartung).
    // -----------------------------------------------------------------

    private void wartung(String block) {
        listener.handle(TOPIC, ("{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE
                + "\",\"device_id\":\"" + DEVICE + "\",\"version\":\"edge-light-2026.12.08\","
                + "\"network\":{\"reported_at\":\"2026-12-08T12:48:00Z\",\"link_kind\":\"wlan\""
                + (block == null ? "" : ",\"wartung\":" + block) + "}}")
                .getBytes(StandardCharsets.UTF_8));
    }

    /** Laufzeit-Sekunden werden mit der Uhr der API zu Zeitpunkten - die Uhr der Box zählt nicht. */
    @Test
    void derAbholerStandWirdMitDerUhrDerApiUmgerechnetGespeichert() {
        Instant vorher = Instant.now();
        wartung("{\"laufzeit_s\":86400,\"antwort_vor_s\":1200,"
                + "\"grund\":\"Tunnel wg_wartung unten (keine Route zu 10.10.32.1 ueber den Tunnel)\"}");
        Instant nachher = Instant.now();

        ArgumentCaptor<Instant> am = ArgumentCaptor.forClass(Instant.class);
        ArgumentCaptor<Instant> antwort = ArgumentCaptor.forClass(Instant.class);
        ArgumentCaptor<Instant> start = ArgumentCaptor.forClass(Instant.class);
        verify(devices).setWartungStand(eq(DEVICE), am.capture(), antwort.capture(), start.capture(),
                eq("Tunnel wg_wartung unten (keine Route zu 10.10.32.1 ueber den Tunnel)"));
        assertThat(am.getValue()).isBetween(vorher, nachher);
        assertThat(antwort.getValue()).isEqualTo(am.getValue().minusSeconds(1200));
        assertThat(start.getValue()).isEqualTo(am.getValue().minusSeconds(86400));
    }

    /** Ohne antwort_vor_s: seit dem Start keine gültige Antwort - gespeichert als null, nicht als 0. */
    @Test
    void ohneAntwortSeitDemStartBleibtDieAntwortLeer() {
        wartung("{\"laufzeit_s\":2400,\"grund\":\"keine Antwort von 10.10.32.1:8022\"}");

        verify(devices).setWartungStand(eq(DEVICE), any(), eq((Instant) null), any(),
                eq("keine Antwort von 10.10.32.1:8022"));
    }

    /** Gelang die letzte Anfrage, gibt es keinen Grund. */
    @Test
    void ohneGrundWirdKeinGrundGespeichert() {
        wartung("{\"laufzeit_s\":86400,\"antwort_vor_s\":12}");

        verify(devices).setWartungStand(eq(DEVICE), any(), any(), any(), eq((String) null));
    }

    /** Ein unplausibler Block wird ganz verworfen, statt eine halbe Aussage zu speichern. */
    @Test
    void einUnplausiblerAbholerStandWirdVerworfen() {
        for (String block : List.of(
                "{\"antwort_vor_s\":12}",
                "{\"laufzeit_s\":-1}",
                "{\"laufzeit_s\":\"86400\"}",
                "{\"laufzeit_s\":12.5}",
                "{\"laufzeit_s\":600,\"antwort_vor_s\":601}",
                "{\"laufzeit_s\":600,\"antwort_vor_s\":\"5\"}",
                "{\"laufzeit_s\":" + (UpdateStatusListener.MAX_LAUFZEIT_S + 1) + "}",
                "\"kaputt\"")) {
            wartung(block);
        }
        wartung(null);

        verify(devices, never()).setWartungStand(any(), any(), any(), any(), any());
    }

    /** Der Grund kommt von der Box: ohne Steuerzeichen und gekürzt. */
    @Test
    void derGrundWirdOhneSteuerzeichenUndGekuerztGespeichert() {
        wartung("{\"laufzeit_s\":600,\"grund\":\"Zeile eins\\nZeile\\tzwei\"}");
        verify(devices).setWartungStand(eq(DEVICE), any(), any(), any(), eq("Zeile eins Zeile zwei"));

        wartung("{\"laufzeit_s\":600,\"grund\":\"" + "x".repeat(400) + "\"}");
        verify(devices).setWartungStand(eq(DEVICE), any(), any(), any(),
                eq("x".repeat(UpdateStatusListener.MAX_WARTUNG_GRUND)));
    }
}
