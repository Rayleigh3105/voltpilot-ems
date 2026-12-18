package com.voltpilot.api.entities;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.voltpilot.api.components.ComponentApplyRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.web.dto.DeviceDto;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * Der {@code component_apply}-Ingest des Entitäts-Zuhörers - ein REINER
 * Unit-Test, er läuft also ohne Docker (die Reise durch die echte Datenbank
 * liegt in {@code ComponentApiTest}).
 *
 * <p>Was er schützt: dieser Block ist der EINZIGE Beleg der Cloud dafür, was
 * die Box mit einem Push gemacht hat. Er trägt seit Befund L8 eine vierte
 * Antwort - die RÜCKGABE der Autorität -, und aus ihr wird ein Kundensatz.
 * Eine stehen gebliebene Portal-Zeile hinter einer solchen Rückgabe war genau
 * der Befund.
 */
class EntityStatusListenerTest {

    private static final UUID TENANT = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-000000000002");
    private static final UUID DEVICE = UUID.fromString("00000000-0000-0000-0000-000000000003");
    private static final String TOPIC = "ems/" + TENANT + "/" + SITE + "/" + DEVICE + "/status";

    private DeviceRepository devices;
    private EntityObservedRepository observed;
    private ComponentApplyRepository componentApply;
    private EntityStatusListener listener;

    @BeforeEach
    void setUp() {
        devices = mock(DeviceRepository.class);
        observed = mock(EntityObservedRepository.class);
        componentApply = mock(ComponentApplyRepository.class);
        when(devices.findById(DEVICE)).thenReturn(Optional.of(new DeviceDto(
                DEVICE, SITE, "demo-inverter-01", "inverter", null, "active", Instant.now(),
                Instant.now())));
        listener = new EntityStatusListener("tcp://localhost:1883", "", "", devices, observed,
                componentApply);
    }

    @Test
    void auchEineLeereRegistryQuittiertDieUebergabeUndEinZusatzfehlerSchadetDemBestandNicht() {
        var repo = mock(com.voltpilot.api.uems.UebergabeRepository.class);
        listener.uebergaben(repo);
        ingest(null);
        verify(repo).herzschlag(eq(TENANT), eq(DEVICE), eq("r9"), any());
        org.mockito.Mockito.doThrow(new org.springframework.dao.DataAccessResourceFailureException("Probe"))
                .when(repo).herzschlag(any(), any(), any(), any());
        ingest(null);
        verify(observed, org.mockito.Mockito.times(2)).replaceForDevice(eq(DEVICE), eq(TENANT), eq(SITE),
                any(), anyList());
    }

    @Test
    void unbekannteBoxDarfKeineUebergabeQuittieren() {
        var repo = mock(com.voltpilot.api.uems.UebergabeRepository.class);
        listener.uebergaben(repo);
        when(devices.findById(DEVICE)).thenReturn(Optional.empty());
        ingest(null);
        verifyNoInteractions(repo);
    }

    /**
     * Die Quellenübergabe misst ihre Frist von 300 s am Empfang des Herzschlags. Ein Teil-Herzschlag ohne
     * Entities frischt den Empfang auf und lässt die Revision stehen; ohne Marker (alte Box) bleibt es dabei,
     * dass ein Herzschlag ohne Entities nichts zählt. Quelle: Review VOE-181 zu VOE-176.
     */
    @Test
    void teilHerzschlagOhneEntitiesFrischtNurDenEmpfangAufAlteBoxNicht() {
        var repo = mock(com.voltpilot.api.uems.UebergabeRepository.class);
        listener.uebergaben(repo);
        String kopf = "\"schema_version\":\"1.0\",\"tenant_id\":\"%s\",\"site_id\":\"%s\",\"device_id\":\"%s\""
                .formatted(TENANT, SITE, DEVICE);
        listener.handle(TOPIC, ("{" + kopf + "}").getBytes(StandardCharsets.UTF_8));
        org.mockito.Mockito.verifyNoInteractions(repo);
        listener.handle(TOPIC, ("{" + kopf + ",\"bloecke\":{\"stand\":\"teil\"}}").getBytes(StandardCharsets.UTF_8));
        verify(repo).empfangAuffrischen(eq(TENANT), eq(DEVICE), any());
        verify(repo, org.mockito.Mockito.never()).herzschlag(any(), any(), any(), any());
        verifyNoInteractions(observed);
    }

    /** Ein Herzschlag mit dem gegebenen {@code component_apply}-Block. */
    private void ingest(String applyBlock) {
        String block = applyBlock == null ? "" : ",\"component_apply\":" + applyBlock;
        String payload = """
                {"schema_version":"1.0","tenant_id":"%s","site_id":"%s","device_id":"%s",
                 "entities":{"revision":"r9"%s}}
                """.formatted(TENANT, SITE, DEVICE, block);
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Der behobene Befund (L8): meldet die Box die Rückgabe der Autorität,
     * RÄUMT der Upsert die Zeile - die zuletzt angewandte Revision, eine
     * Ablehnung und ein Halt gehören der Portal-Ära und dürfen sie nicht
     * überleben. Vorher schwieg die Box hier, die alte
     * {@code authority=portal}-Zeile blieb stehen, und das Portal behauptete
     * über eine wieder box-verwaltete Anlage dauerhaft einen Stand, den
     * niemand mehr fährt.
     */
    @Test
    void aReportedReturnOfAuthorityClearsTheRow() {
        ingest("{\"authority\":\"box\"}");

        ArgumentCaptor<String> authority = ArgumentCaptor.forClass(String.class);
        verify(componentApply).upsert(eq(DEVICE), eq(TENANT), eq(SITE), authority.capture(),
                eq(null), eq(null), eq(null), eq(null), eq(null), eq(null), any(), eq(null));
        assertThat(authority.getValue()).isEqualTo("box");
    }

    /**
     * <b>Die Zeile wird NICHT gelöscht - und es gibt strukturell keinen Weg
     * dorthin.</b> {@code authority=box} ist eine Aussage („diese Box pflegt
     * ihre Geräte selbst"); sie zu entfernen machte sie wieder von „hat sich
     * nie geäußert" ununterscheidbar - genau die Zweideutigkeit, aus der der
     * Befund entstand. Ein „Aufräumen" wäre die naheliegende künftige
     * Vereinfachung, deshalb steht der Wächter am REPOSITORY statt am Aufruf.
     */
    @Test
    void theReturnIsRecordedAndTheRepositoryOffersNoWayToDeleteARow() {
        ingest("{\"authority\":\"box\"}");
        verify(componentApply).upsert(any(), any(), any(), eq("box"), any(), any(), any(), any(),
                any(), any(), any(), any());
        assertThat(java.util.Arrays.stream(ComponentApplyRepository.class.getDeclaredMethods())
                .map(java.lang.reflect.Method::getName)
                .filter(n -> n.toLowerCase().contains("delete") || n.toLowerCase().contains("clear")
                        || n.toLowerCase().contains("remove")))
                .as("die Rückgabe wird BERICHTET, nicht weggeräumt")
                .isEmpty();
    }

    /** Der portal-verwaltete Normalfall bleibt Zeichen für Zeichen wie vorher. */
    @Test
    void aPortalManagedReportIsUnchanged() {
        ingest("""
                {"authority":"portal","revision":"r9","applied_at":"2026-08-31T10:00:00Z",
                 "refused_revision":"r8","refused_reason":"zwei Wechselrichter"}""");

        verify(componentApply).upsert(eq(DEVICE), eq(TENANT), eq(SITE), eq("portal"), eq("r9"),
                eq(Instant.parse("2026-08-31T10:00:00Z")), eq("r8"), eq("zwei Wechselrichter"),
                eq(null), eq(null), any(), eq(null));
    }

    /**
     * Die Geräte, die die Box beim Anwenden ÜBERSPRUNGEN hat (VoltPilotGATE,
     * 02.11.2026: drei Shelly-Ausgänge ohne Rolle), reisen mit Kennung und
     * Grund in die Zeile - unvollständige Einträge nicht, und ein leeres Feld
     * ist dasselbe wie keines.
     */
    @Test
    void rejectedComponentsTravelWithIdAndReasonOnly() {
        ingest("""
                {"authority":"portal","revision":"r9",
                 "rejected_components":[
                   {"entity_id":"53cfe532-0000-0000-0000-000000000000",
                    "reason":"für dieses Gerät (generic-load) ist nicht bestimmbar, welche Rolle es hat"},
                   {"entity_id":"","reason":"ohne Kennung"},
                   {"entity_id":"bcb311cf-0000-0000-0000-000000000000"}]}""");

        ArgumentCaptor<String> rejected = ArgumentCaptor.forClass(String.class);
        verify(componentApply).upsert(eq(DEVICE), eq(TENANT), eq(SITE), eq("portal"), eq("r9"),
                eq(null), eq(null), eq(null), eq(null), eq(null), any(), rejected.capture());
        assertThat(rejected.getValue()).isEqualTo(
                "[{\"entity_id\":\"53cfe532-0000-0000-0000-000000000000\","
                        + "\"reason\":\"für dieses Gerät (generic-load) ist nicht bestimmbar, welche Rolle es hat\"}]");
    }

    @Test
    void anEmptyRejectionListIsNoList() {
        ingest("{\"authority\":\"portal\",\"revision\":\"r9\",\"rejected_components\":[]}");
        verify(componentApply).upsert(any(), any(), any(), eq("portal"), any(), any(), any(), any(),
                any(), any(), any(), eq(null));
    }

    /**
     * ⚠ ABWESEND heißt UNBEKANNT. Eine ältere Box sendet den Block gar nicht -
     * dann wird die Zeile NICHT angefasst, und das Portal sagt „unbekannt"
     * statt „box-verwaltet" zu behaupten. Der Rest des Herzschlags wird
     * unverändert verarbeitet.
     */
    @Test
    void anOlderBoxWithoutTheBlockIsNeverReadAsAReturn() {
        ingest(null);

        verifyNoInteractions(componentApply);
        verify(observed).replaceForDevice(eq(DEVICE), eq(TENANT), eq(SITE), any(), anyList());
    }

    /** Ein Wort außerhalb des Vokabulars wird VERWORFEN, nie gespeichert. */
    @Test
    void anUnknownAuthorityWordIsDiscarded() {
        ingest("{\"authority\":\"irgendwas\"}");
        verifyNoInteractions(componentApply);
    }

    /**
     * Das Wiederfinden einer portal-verwalteten Box (Befund 3): ihre Meldungen gehen an die
     * Übernahme - streng gelesen, unter dem Mandanten des Herzschlags. Ohne Meldung oder auf einer
     * box-verwalteten Anlage wird sie gar nicht gefragt.
     */
    @Test
    void wiederfindenMeldungenGehenNurVonEinerPortalVerwaltetenBoxAnDieUebernahme() {
        var uebernahme = mock(com.voltpilot.api.components.WiederfindenUebernahme.class);
        listener.wiederfinden(uebernahme);
        String entity = "7b2f4a10-0000-0000-0000-0000000000a1";

        ingest("{\"authority\":\"portal\",\"revision\":\"r9\",\"wiederfinden\":[{\"entity_id\":\"" + entity
                + "\",\"mac\":\"00:11:22:aa:bb:30\",\"ip\":\"192.168.2.170\",\"new_ip\":\"192.168.2.181\"},"
                + "{\"entity_id\":\"" + entity + "\",\"mac\":\"kaputt\",\"ip\":\"192.168.2.170\"}]}");
        verify(uebernahme).abgleichen(TENANT, SITE, DEVICE, java.util.List.of(
                new com.voltpilot.api.components.Wiederfinden.Meldung(UUID.fromString(entity), "00:11:22:aa:bb:30",
                        "192.168.2.170", "192.168.2.181")));

        var still = mock(com.voltpilot.api.components.WiederfindenUebernahme.class);
        listener.wiederfinden(still);
        ingest("{\"authority\":\"portal\",\"revision\":\"r9\"}");
        ingest("{\"authority\":\"box\",\"wiederfinden\":[{\"entity_id\":\"" + entity
                + "\",\"mac\":\"00:11:22:aa:bb:30\",\"ip\":\"192.168.2.170\"}]}");
        verifyNoInteractions(still);
    }

    /** Eine gefälschte Identität erreicht die Zeile nie. */
    @Test
    void aSpoofedIdentityNeverReachesTheRow() {
        String foreign = UUID.fromString("00000000-0000-0000-0000-0000000000ff").toString();
        String payload = """
                {"schema_version":"1.0","tenant_id":"%s","site_id":"%s","device_id":"%s",
                 "entities":{"revision":"r9","component_apply":{"authority":"box"}}}
                """.formatted(TENANT, SITE, foreign);
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));

        verifyNoInteractions(componentApply);
        verifyNoInteractions(observed);
    }
}
