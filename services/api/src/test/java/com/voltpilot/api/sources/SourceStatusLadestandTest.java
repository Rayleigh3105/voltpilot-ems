package com.voltpilot.api.sources;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.repo.DeviceSourceStatusRepository;
import com.voltpilot.api.repo.DeviceSourceStatusRepository.SourceRow;
import com.voltpilot.api.web.dto.DeviceDto;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * Der Ladestand steht oben im Herzschlag und gehört zum Haupt-Wechselrichter: nur dessen Zeile trägt ihn, und nur,
 * wenn er ein Ladestand sein kann.
 */
class SourceStatusLadestandTest {

    private static final UUID MANDANT = UUID.fromString("00000000-0000-0000-0000-0000000000f1");
    private static final UUID ANLAGE = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
    private static final UUID BOX = UUID.fromString("00000000-0000-0000-0000-0000000000b1");

    private final DeviceRepository geraete = mock(DeviceRepository.class);
    private final DeviceSourceStatusRepository stand = mock(DeviceSourceStatusRepository.class);
    private final SourceStatusListener listener =
            new SourceStatusListener("tcp://localhost:1883", "", "", geraete, stand);

    @SuppressWarnings("unchecked")
    private List<SourceRow> zeilen(String ladestand) {
        when(geraete.findById(BOX)).thenReturn(Optional.of(new DeviceDto(BOX, ANLAGE, "VP-1", "box", "Box", "claimed",
                null, null, null, null, null)));
        String nachricht = """
                {"tenant_id":"%s","site_id":"%s","device_id":"%s","soc_pct":%s,
                 "sources":{"reported_at":"2026-12-12T08:33:00Z","entries":[
                  {"id":"inverter","kind":"primary","health":"ok"},
                  {"id":"pv-2","kind":"source","role":"pv-generation","health":"ok"}]}}"""
                .formatted(MANDANT, ANLAGE, BOX, ladestand);
        listener.handle("ems/" + MANDANT + "/" + ANLAGE + "/" + BOX + "/status",
                nachricht.getBytes(StandardCharsets.UTF_8));
        ArgumentCaptor<List<SourceRow>> rows = ArgumentCaptor.forClass(List.class);
        verify(stand).replaceForDevice(eq(BOX), eq(MANDANT), eq(ANLAGE), any(), rows.capture());
        return rows.getValue();
    }

    @Test
    void nurDerHauptWechselrichterTraegtDenLadestand() {
        assertThat(zeilen("64.5")).extracting(SourceRow::sourceId, SourceRow::socPct)
                .containsExactly(tuple("inverter", 64.5), tuple("pv-2", null));
    }

    @Test
    void ohneLadestandBleibtErUnbekannt() {
        assertThat(zeilen("null")).allSatisfy(z -> assertThat(z.socPct()).isNull());
    }

    @Test
    void einUnmoeglicherWertIstKeinLadestand() {
        assertThat(zeilen("6553.5")).allSatisfy(z -> assertThat(z.socPct()).isNull());
    }
}
