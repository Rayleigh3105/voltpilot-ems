package com.voltpilot.api.uems;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.voltpilot.api.ota.UpdateStatusListener;
import com.voltpilot.api.provisioning.BrokerVerbindung;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.repo.DeviceSourceStatusRepository;
import com.voltpilot.api.repo.DeviceSourceStatusRepository.Messwert;
import com.voltpilot.api.repo.UpdateStatusRepository;
import com.voltpilot.api.sources.SourceStatusListener;
import com.voltpilot.api.web.dto.DeviceDto;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * Teil-Herzschlag ({@code bloecke.stand = teil}, Vertrag {@code docs/contracts/mqtt-status-bloecke.md}): ein fehlender
 * Block ist UNVERÄNDERT. Ohne den Marker und im vollen Schlag gilt weiter: was fehlt, gibt es nicht - alte Boxen
 * bleiben gültig. Quelle der Absicht: Auftrag VOE-158, Teil Herzschlag-Blöcke.
 */
class HerzschlagBloeckeEmpfangTest {

    private static final UUID MANDANT = UUID.fromString("00000000-0000-0000-0000-0000000000f1");
    private static final UUID ANLAGE = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
    private static final UUID BOX = UUID.fromString("00000000-0000-0000-0000-0000000000b1");
    private static final String TOPIC = "ems/" + MANDANT + "/" + ANLAGE + "/" + BOX + "/status";
    private static final String TS = "2026-12-18T09:00:15Z";

    private DeviceRepository geraete;

    @BeforeEach
    void setUp() {
        geraete = mock(DeviceRepository.class);
        when(geraete.findById(BOX)).thenReturn(Optional.of(
                new DeviceDto(BOX, ANLAGE, "VP-1", "box", "Box", "claimed", null, null, null, null, null)));
    }

    private static byte[] schlag(String marker, String rest) {
        return ("{\"tenant_id\":\"" + MANDANT + "\",\"site_id\":\"" + ANLAGE + "\",\"device_id\":\"" + BOX
                + "\",\"ts\":\"" + TS + "\",\"soc_pct\":64.5" + (marker == null ? "" : "," + marker)
                + (rest == null ? "" : "," + rest) + "}").getBytes(StandardCharsets.UTF_8);
    }

    private static final String TEIL = "\"bloecke\":{\"stand\":\"teil\"}";
    private static final String VOLL = "\"bloecke\":{\"stand\":\"voll\"}";
    private static final String LESEN = "\"source_readings\":[{\"id\":\"inverter\",\"pv_kw\":3.4,\"power_kw\":-1.2,"
            + "\"load_kw\":0.9,\"age_s\":2,\"bms\":{\"bms_soc_pct\":71}},{\"id\":\"src-shelly\",\"power_kw\":-1.2}]";

    // ---- sources: die Messwerte jedes Schlags -------------------------------------------------------------

    @Test
    void teilSchlagSchreibtDieMesswerteInDieBestehendenQuellenzeilen() {
        var stand = mock(DeviceSourceStatusRepository.class);
        new SourceStatusListener("tcp://localhost:1883", "", "", geraete, stand)
                .handle(TOPIC, schlag(TEIL, LESEN));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<Messwert>> werte = ArgumentCaptor.forClass(List.class);
        verify(stand).updateReadings(eq(BOX), eq(Instant.parse(TS)), werte.capture());
        verify(stand, never()).replaceForDevice(any(), any(), any(), any(), anyList());
        Messwert wr = werte.getValue().get(0);
        assertThat(wr.sourceId()).isEqualTo("inverter");
        assertThat(wr.pvKw()).isEqualTo(3.4);
        assertThat(wr.readAt()).isEqualTo(Instant.parse("2026-12-18T09:00:13Z"));
        assertThat(wr.bms()).containsEntry("bms_soc_pct", 71.0);
        assertThat(wr.socPct()).isEqualTo(64.5);
        assertThat(werte.getValue().get(1).readAt()).isNull();
    }

    // reported_at des vollen Pfads ist auf die Sekunde gekürzt; ein Teil-Schlag mit Nanosekunden würde einen
    // geänderten Block derselben Sekunde als älter abweisen lassen.
    @Test
    void teilSchlagSchreibtReportedAtAufDieSekundeGekuerzt() {
        var stand = mock(DeviceSourceStatusRepository.class);
        byte[] schlag = new String(schlag(TEIL, LESEN), StandardCharsets.UTF_8)
                .replace(TS, "2026-12-18T09:00:15.789123Z").getBytes(StandardCharsets.UTF_8);
        new SourceStatusListener("tcp://localhost:1883", "", "", geraete, stand).handle(TOPIC, schlag);
        verify(stand).updateReadings(eq(BOX), eq(Instant.parse(TS)), anyList());
    }

    @Test
    void ohneTeilMarkerSchreibenMesswerteNichts() {
        var stand = mock(DeviceSourceStatusRepository.class);
        var listener = new SourceStatusListener("tcp://localhost:1883", "", "", geraete, stand);
        listener.handle(TOPIC, schlag(null, LESEN));
        listener.handle(TOPIC, schlag(VOLL, LESEN));
        verify(stand, never()).updateReadings(any(), any(), anyList());
    }

    @Test
    void teilSchlagLoeschtKeineQuelle() {
        var stand = mock(DeviceSourceStatusRepository.class);
        new SourceStatusListener("tcp://localhost:1883", "", "", geraete, stand).handle(TOPIC, schlag(TEIL, null));
        verify(stand, never()).replaceForDevice(any(), any(), any(), any(), anyList());
    }

    // ---- supports: fehlt = unverändert, nicht "meldet nichts" -----------------------------------------------

    @Test
    void teilSchlagOhneSupportsLaesstDieGespeicherteFaehigkeitStehen() {
        var faehigkeiten = mock(BoxFaehigkeiten.class);
        var listener = new DataSourceStatusListener("tcp://unused", "", "", geraete,
                mock(DeviceDataSourceStatusRepository.class), faehigkeiten);
        listener.handle(TOPIC, schlag(TEIL, null));
        verify(faehigkeiten, never()).record(any(), any(), any());
        verify(geraete).markStatusSeen(BOX); // der Herzschlag selbst zählt weiter
    }

    @Test
    void alteBoxOhneSupportsMeldetWieBisherKeineFaehigkeit() {
        var faehigkeiten = mock(BoxFaehigkeiten.class);
        var listener = new DataSourceStatusListener("tcp://unused", "", "", geraete,
                mock(DeviceDataSourceStatusRepository.class), faehigkeiten);
        listener.handle(TOPIC, schlag(null, null));
        verify(faehigkeiten).record(eq(BOX), any(), eq(null));
    }

    @Test
    void teilSchlagMitSupportsSchreibtSie() {
        var faehigkeiten = mock(BoxFaehigkeiten.class);
        var listener = new DataSourceStatusListener("tcp://unused", "", "", geraete,
                mock(DeviceDataSourceStatusRepository.class), faehigkeiten);
        listener.handle(TOPIC, schlag(TEIL, "\"supports\":[\"events\"]"));
        verify(faehigkeiten).record(eq(BOX), any(), eq(List.of("events")));
    }

    // ---- update: ein fehlender Block darf den Stand nicht leeren --------------------------------------------

    @Test
    void teilSchlagOhneUpdateLeertDenGespeichertenUpdateStandNicht() {
        var store = mock(UpdateStatusRepository.class);
        var listener = new UpdateStatusListener("tcp://localhost:1883", "", "", geraete, store);
        listener.handle(TOPIC, schlag(TEIL, "\"version\":\"edge-1\""));
        verify(store, never()).upsert(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void alteBoxMitNurVersionSchreibtWieBisher() {
        var store = mock(UpdateStatusRepository.class);
        var listener = new UpdateStatusListener("tcp://localhost:1883", "", "", geraete, store);
        listener.handle(TOPIC, schlag(null, "\"version\":\"edge-1\""));
        verify(store).upsert(eq(BOX), eq(ANLAGE), eq("edge-1"), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    // ---- die Bitte um einen vollen Schlag -----------------------------------------------------------------

    private static final class Versand extends HerzschlagVollAnforderung {
        final List<String> gesendet = new ArrayList<>();
        final CountDownLatch angekommen;

        Versand(Clock uhr, int erwartet) {
            super(mock(BrokerVerbindung.class), uhr);
            this.angekommen = new CountDownLatch(erwartet);
        }

        @Override
        boolean senden(String topic) {
            synchronized (gesendet) {
                gesendet.add(topic);
            }
            angekommen.countDown();
            return true;
        }
    }

    @Test
    void ersterTeilSchlagOhneVollenLoestEineBitteAusUndNachVollemKeine() throws Exception {
        // Der Zähler steht auf 2: er läuft nur ab, wenn die Begrenzung versagt und eine zweite Bitte ankommt.
        var versand = new Versand(Clock.fixed(Instant.parse(TS), ZoneOffset.UTC), 2);
        versand.herzschlag(MANDANT, ANLAGE, BOX, true);
        versand.herzschlag(MANDANT, ANLAGE, BOX, true); // gleiche Minute: keine zweite Bitte
        assertThat(versand.angekommen.await(1, TimeUnit.SECONDS)).as("zweite Bitte in derselben Minute").isFalse();
        assertThat(versand.gesendet).containsExactly(
                "ems/" + MANDANT + "/" + ANLAGE + "/" + BOX + "/v2/status-anforderung");

        var danach = new Versand(Clock.fixed(Instant.parse(TS), ZoneOffset.UTC), 1);
        danach.herzschlag(MANDANT, ANLAGE, BOX, false); // ein voller Schlag ist da
        danach.herzschlag(MANDANT, ANLAGE, BOX, true);
        assertThat(danach.angekommen.await(300, TimeUnit.MILLISECONDS)).isFalse();
    }
}
