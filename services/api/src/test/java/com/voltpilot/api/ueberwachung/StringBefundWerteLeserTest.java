package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.voltpilot.api.strings.StringAnsicht;
import com.voltpilot.api.strings.StringDienst;
import com.voltpilot.api.strings.StringRegel;
import com.voltpilot.api.strings.StringRepository;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Zwei gleiche Wechselrichter melden getrennt (VOE-598 Kriterium 3): jeder nur seine eigenen Eingänge. */
class StringBefundWerteLeserTest {

    private static final UUID ANLAGE = UUID.fromString("00000000-0000-0000-0000-0000000000b1");
    private static final UUID SUED = UUID.fromString("00000000-0000-0000-0000-0000000000b2");
    private static final UUID NORD = UUID.fromString("00000000-0000-0000-0000-0000000000b3");
    private static final Instant JETZT = Instant.parse("2026-12-22T12:00:00Z");

    @Test
    void jederWechselrichterNenntNurSeinenEigenenBefund() {
        StringRepository repo = mock(StringRepository.class);
        StringDienst dienst = mock(StringDienst.class);
        when(dienst.aktiv(any())).thenReturn(true);
        when(repo.derAnlage(ANLAGE)).thenReturn(List.of(komponente(SUED, "Dach Süd"), komponente(NORD, "Dach Nord")));
        when(repo.offene(ANLAGE)).thenReturn(List.of(new StringRepository.Befund(UUID.randomUUID(), ANLAGE, NORD, 2,
                StringRegel.OFFEN, JETZT.minusSeconds(86400), null, JETZT, 100, Map.of(), Map.of(), Map.of())));
        StringBefundWerteLeser leser = new StringBefundWerteLeser(repo, dienst, mock(StringAnsicht.class));
        WerteKatalog.Eintrag eintrag = new WerteKatalog().eintrag("pv.string_auffaellig");

        WerteLeser.Lesung nord = leser.lese(eintrag, WerteLeser.Bezug.ding(ANLAGE, "wechselrichter:" + NORD), JETZT);
        WerteLeser.Lesung sued = leser.lese(eintrag, WerteLeser.Bezug.ding(ANLAGE, "wechselrichter:" + SUED), JETZT);

        assertThat(nord.zustandswort()).isEqualTo(StringBefundWerteLeser.AUFFAELLIG);
        assertThat(nord.text()).startsWith("Dach Nord: ");
        assertThat(sued.bekannt()).as("ohne eigene Werte unbekannt, nicht der Befund des anderen").isFalse();
    }

    private static StringRepository.Komponente komponente(UUID id, String name) {
        return new StringRepository.Komponente(ANLAGE, id, UUID.randomUUID(), "box", "inverter", name, "hybrid_3p");
    }
}
