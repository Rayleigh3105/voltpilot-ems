package com.voltpilot.api.history;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.optimizer.OptimizerDiagnosticsService;
import com.voltpilot.api.repo.EarningsRepository;
import com.voltpilot.api.repo.HistoryRepository;
import com.voltpilot.api.web.dto.HistoryDto;
import com.voltpilot.api.web.dto.HistoryEventDto;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Der Verlauf, während eine Anlage nachliefert: was noch unterwegs ist, ist weder eine Datenlücke noch ein stilles
 * Gerät. Gerechnet am gestrigen Tag, dessen letzte Werte (bis 06:15 Uhr) noch die jüngsten der Anlage sind.
 */
class HistoryNachlieferungTest {

    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");
    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-0000000001a9");
    private static final LocalDate GESTERN = LocalDate.now(BERLIN).minusDays(1);

    private HistoryRepository repo;
    private LageDienst lage;
    private HistoryService service;

    @BeforeEach
    void dienst() {
        repo = mock(HistoryRepository.class);
        lage = mock(LageDienst.class);
        when(repo.tariffContext(SITE)).thenReturn(new HistoryRepository.TariffContext("fest", true));
        when(repo.coverage(eq(SITE), any(), any())).thenReturn(
                new HistoryRepository.CoverageRow(um(0, 0), um(6, 15), 26, um(0, 0), um(6, 15), 0));
        service = new HistoryService(repo, mock(OptimizerDiagnosticsService.class), mock(EarningsRepository.class),
                true);
    }

    private static Instant um(int stunde, int minute) {
        return GESTERN.atTime(stunde, minute).atZone(BERLIN).toInstant();
    }

    @Test
    void waehrendDieAnlageNachliefertIstDerRestKeineLuecke() {
        when(lage.liefertNach(SITE)).thenReturn(true);
        service.setLage(lage);

        HistoryDto h = service.history(SITE, "DE-LU", HistoryRange.DAY, GESTERN);

        assertThat(h.events()).isEmpty();
        assertThat(h.coverage().expectedTo()).isEqualTo(um(6, 30));
        assertThat(h.coverage().gaps()).isZero();
    }

    /** Liefert sie nicht nach, bleibt es beim bisherigen Urteil: die Anlage schweigt seit 06:30 Uhr. */
    @Test
    void ohneNachlieferungBleibtDasGeraetStill() {
        when(lage.liefertNach(SITE)).thenReturn(false);
        service.setLage(lage);

        HistoryDto h = service.history(SITE, "DE-LU", HistoryRange.DAY, GESTERN);

        assertThat(h.events()).extracting(HistoryEventDto::type).containsExactly("geraet-still");
        assertThat(h.coverage().gaps()).isEqualTo(1);
    }
}
