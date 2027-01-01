package com.voltpilot.api.measurement;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.voltpilot.api.uems.BoxFaehigkeiten;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Revisions-Anstoß (AP-07 IP-18b Einschalten): nur ein Wechsel von
 * {@code measurement_config_per_component} oder {@code wind_bild} stößt an - jede andere Änderung der
 * gemeldeten Liste lässt die Box bei ihrem Plan, und ein Fehler erreicht die Meldung nie.
 */
class MessplanRevisionsAnstossTest {
    private static final UUID BOX = UUID.fromString("00000000-0000-0000-0000-0000000000b0");
    private static final String WORT = MeasurementConfigPublisher.FAEHIGKEIT_JE_KOMPONENTE;
    private static final String WIND = com.voltpilot.api.wind.WindBild.FAEHIGKEIT;

    @Test
    void nurDerWechselDesWortsStoesstAn() {
        MeasurementSelectionService service = mock(MeasurementSelectionService.class);
        MessplanRevisionsAnstoss anstoss = new MessplanRevisionsAnstoss(service);

        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, null, List.of("data_sources")));
        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, List.of("data_sources"),
                List.of("data_sources", "events")));
        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, List.of(WORT), List.of(WORT, "events")));
        verify(service, never()).planNeuAusliefern(any(), anyBoolean(), anyBoolean());

        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, List.of("data_sources"),
                List.of("data_sources", WORT)));
        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, null, List.of(WORT)));
        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, List.of(WORT), List.of()));
        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, List.of(WORT), null));
        verify(service, times(4)).planNeuAusliefern(BOX, true, false);
    }

    /**
     * Auftrag „Wind im Vertrag“ (VOE-508 Teil 1): eine Box mit dem Wort {@code wind_bild} bekommt Wind - auch
     * eine, die es erst nach ihrem Update meldet.
     */
    @Test
    void derWechselDesWindWortsStoesstAuchAn() {
        MeasurementSelectionService service = mock(MeasurementSelectionService.class);
        MessplanRevisionsAnstoss anstoss = new MessplanRevisionsAnstoss(service);

        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, List.of(WORT), List.of(WORT, WIND)));
        anstoss.nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, List.of(WIND), List.of()));
        verify(service, times(2)).planNeuAusliefern(BOX, false, true);
    }

    @Test
    void einFehlerDesAnstossesErreichtDieMeldungNie() {
        MeasurementSelectionService service = mock(MeasurementSelectionService.class);
        when(service.planNeuAusliefern(any(), anyBoolean(), anyBoolean())).thenThrow(new IllegalStateException("db weg"));
        new MessplanRevisionsAnstoss(service)
                .nachFaehigkeitsmeldung(new BoxFaehigkeiten.Gemeldet(BOX, null, List.of(WORT)));
        verify(service).planNeuAusliefern(BOX, true, false);
    }
}
