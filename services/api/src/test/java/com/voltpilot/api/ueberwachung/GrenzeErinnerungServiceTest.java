package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.voltpilot.api.erzeuger.LeistungsgrenzeRepository;
import com.voltpilot.api.erzeuger.LeistungsgrenzeRepository.Grenze;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import com.voltpilot.api.versand.UeberwachungSichtPruefung;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/** Die tägliche Erinnerung an eine Grenze ohne Ende: wann, an wen und mit welchem Text. */
class GrenzeErinnerungServiceTest {

    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");
    /** 14.12.2026, 13:10 Uhr in Berlin. */
    private static final Instant GESETZT = Instant.parse("2026-12-14T12:10:00Z");
    private static final Instant MORGEN_FRUEH = Instant.parse("2026-12-15T06:00:00Z");
    private static final UUID ANLAGE = UUID.fromString("00000000-0000-0000-0000-00000000a001");
    private static final UUID STANDORT = UUID.fromString("00000000-0000-0000-0000-00000000b001");

    private final LeistungsgrenzeRepository grenzen = mock(LeistungsgrenzeRepository.class);
    private final UeberwachungRepository repo = mock(UeberwachungRepository.class);
    private final UeberwachungsService ueberwachung = mock(UeberwachungsService.class);
    private final ZugriffRepository zugriffe = mock(ZugriffRepository.class);
    private final BenachrichtigungAusgang ausgang = mock(BenachrichtigungAusgang.class);
    private final GrenzeErinnerungService dienst = new GrenzeErinnerungService(grenzen, repo, ueberwachung, zugriffe,
            "https://portal.example/");

    GrenzeErinnerungServiceTest() {
        dienst.setAusgang(ausgang);
        when(repo.anlageName(ANLAGE)).thenReturn("Biogas");
        when(repo.standortHeute(ANLAGE)).thenReturn(STANDORT);
        when(repo.standortZeitzone(STANDORT)).thenReturn("Europe/Berlin");
        when(grenzen.erinnert(any(), anyInt(), any())).thenReturn(true);
    }

    private Grenze grenze(String kw, Instant erinnert, int nr) {
        Grenze g = new Grenze(UUID.randomUUID(), ANLAGE, UUID.randomUUID(), UUID.randomUUID(), new BigDecimal(kw),
                new BigDecimal("100.000"), GESETZT, "sub-a", "A. Beispiel", null, null, null, null, nr, erinnert);
        when(grenzen.ohneEnde()).thenReturn(List.of(g));
        return g;
    }

    @Test
    void faelligEinmalJeTagAbSiebenUhrUndNieAmTagDesSetzens() {
        assertThat(GrenzeErinnerungService.faellig(GESETZT, Instant.parse("2026-12-14T22:30:00Z"), BERLIN)).isFalse();
        assertThat(GrenzeErinnerungService.faellig(GESETZT, Instant.parse("2026-12-15T05:59:59Z"), BERLIN)).isFalse();
        assertThat(GrenzeErinnerungService.faellig(GESETZT, MORGEN_FRUEH, BERLIN)).as("7 Uhr in Berlin").isTrue();
        assertThat(GrenzeErinnerungService.faellig(MORGEN_FRUEH, Instant.parse("2026-12-15T20:00:00Z"), BERLIN))
                .isFalse();
        assertThat(GrenzeErinnerungService.faellig(GESETZT, Instant.parse("2026-12-16T15:00:00Z"), BERLIN))
                .as("nach einem Ausfall der Cloud kommt sie, sobald sie wieder läuft").isTrue();
    }

    @Test
    void sieGehtAnAlleEmpfaengerDerAnlageUndAnDiePersonDieSieGesetztHat() {
        Grenze g = grenze("62.500", null, 0);
        UeberwachungZeile eigene = regel();
        UeberwachungZeile fremde = regel();
        when(repo.aktive()).thenReturn(List.of(eigene, fremde));
        when(ueberwachung.betrifftAnlage(eigene, ANLAGE)).thenReturn(true);
        when(ueberwachung.empfaengerAufloesen(eigene, STANDORT)).thenReturn(Set.of("sub-b"));
        when(ueberwachung.empfaengerAufloesen(fremde, STANDORT)).thenReturn(Set.of("sub-fremd"));

        assertThat(dienst.lauf(MORGEN_FRUEH)).isEqualTo(1);

        ArgumentCaptor<String> text = ArgumentCaptor.forClass(String.class);
        verify(ausgang).email(eq("grenze_von_hand"), eq(g.id()), eq("sub-a"), eq("erinnerung"), eq(1),
                eq("Biogas: von Hand auf 62,5 kW begrenzt"), text.capture(), eq(MORGEN_FRUEH));
        assertThat(text.getValue()).startsWith("Die Leistung ist seit 14. Dezember, 13:10 Uhr von Hand auf 62,5 kW "
                + "begrenzt.\nGesetzt von A. Beispiel.\nDie Grenze gilt, bis jemand sie aufhebt.")
                .contains("https://portal.example/#/anlage/" + ANLAGE + "/steuerung");
        verify(ausgang).email(anyString(), any(), eq("sub-b"), any(), anyInt(), any(), any(), any());
        verify(ausgang).webpush(anyString(), any(), eq("sub-b"), any(), anyInt(), any(), any(), any(), any());
        verify(ausgang, never()).email(anyString(), any(), eq("sub-fremd"), any(), anyInt(), any(), any(), any());
    }

    @Test
    void ohneZugangBekommtNiemandSieUndDannDieKundenadministratoren() {
        grenze("0.000", null, 0);
        when(repo.aktive()).thenReturn(List.of());
        dienst.setSicht(new UeberwachungSichtPruefung() {
            @Override
            public boolean sichtbar(UUID alarmId, String sub, Instant jetzt) {
                return false;
            }

            @Override
            public boolean anlageSichtbar(UUID standort, String sub, Instant jetzt) {
                return false;
            }
        });
        when(zugriffe.wirksamImKundenbereich(any(), any())).thenReturn(List.of());
        dienst.lauf(MORGEN_FRUEH);
        verify(zugriffe).wirksamImKundenbereich(any(), any());
        verifyNoInteractions(ausgang);
    }

    @Test
    void einAndererLaufHatSchonErinnert() {
        grenze("60.000", null, 0);
        when(grenzen.erinnert(any(), anyInt(), any())).thenReturn(false);
        assertThat(dienst.lauf(MORGEN_FRUEH)).isZero();
        verifyNoInteractions(ausgang);
    }

    private static UeberwachungZeile regel() {
        return new UeberwachungZeile(UUID.randomUUID(), null, 1, null, "erzeuger.nicht_bereit", null, null, "warnung",
                null, "eigen", "sub-b", null, null);
    }
}
