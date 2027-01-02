package com.voltpilot.api.chargers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.voltpilot.api.repo.DeviceChargerStatusRepository;
import com.voltpilot.api.uems.AnlageStandortRepository;
import com.voltpilot.api.uems.NetzanschlussRepository;
import com.voltpilot.api.uems.StandortRepository;
import com.voltpilot.api.web.dto.ChargingConfigDto;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

/**
 * Rücknahme nach Modulende (VOE-156, Teil modul-sperre): das Lade-Dokument geht nur an Anlagen, für die das Portal
 * etwas gespeichert hat. Ein erstes Dokument aus lauter leeren Listen nähme der Box ihren lokal gepflegten Vorrang.
 */
class ChargingRegelnNeuSendenTest {

    private static final UUID TENANT = UUID.randomUUID();
    private static final UUID SITE = UUID.randomUUID();
    private static final UUID BOX = UUID.randomUUID();

    private final ChargingConfigRepository configs = mock(ChargingConfigRepository.class);
    private final ChargingConfigPublisher publisher = mock(ChargingConfigPublisher.class);

    @SuppressWarnings("unchecked")
    private ChargingConfigService dienst(ChargingConfigDto gespeichert) {
        ObjectProvider<ChargingConfigPublisher> sender = mock(ObjectProvider.class);
        when(sender.getIfAvailable()).thenReturn(publisher);
        when(configs.forSite(SITE)).thenReturn(gespeichert);
        when(configs.deviceIds(SITE)).thenReturn(List.of(BOX));
        when(configs.deviceIdsWithChargePoints(SITE)).thenReturn(List.of());
        return new ChargingConfigService(null, configs, mock(DeviceChargerStatusRepository.class), sender,
                mock(ObjectProvider.class), mock(NetzanschlussRepository.class),
                mock(AnlageStandortRepository.class), mock(StandortRepository.class));
    }

    private static ChargingConfigDto konfiguration(Instant gespeichertAm) {
        return new ChargingConfigDto(null, List.of(), null, null, List.of(), List.of(), null, null, List.of(),
                gespeichertAm, null);
    }

    @Test
    void eineAnlageOhneLadeEinrichtungBekommtKeinDokument() {
        assertThat(dienst(konfiguration(null)).regelnNeuSenden(TENANT, SITE)).as("nichts offen").isTrue();
        verifyNoInteractions(publisher);
    }

    @Test
    void eineEingerichteteAnlageBekommtIhrDokumentNeu() {
        // Der Stub-Publisher meldet "nicht zugestellt": genau daran sieht man, dass versucht wurde.
        assertThat(dienst(konfiguration(Instant.parse("2026-12-01T08:00:00Z"))).regelnNeuSenden(TENANT, SITE))
                .isFalse();
        org.mockito.Mockito.verify(publisher).publish(any(), any(), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any());
    }
}
