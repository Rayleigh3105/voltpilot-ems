package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import org.junit.jupiter.api.Test;

/**
 * Der Beginn im Satz der Meldung „Wechselrichter liefert nichts" (Folgeauftrag „Kachel nennt bei mehrtägigem Ausfall
 * das Datum"): die Überwachung schreibt den Satz beim Auslösen fest und liest ihn an späteren Tagen wieder vor, darum
 * steht über den Jahreswechsel auch das Jahr dabei. Den Tag im Satz belegt {@code PvBefundDienstIT}.
 */
class PvBefundWerteLeserTest {

    @Test
    void nenntDasJahrNachDemJahreswechsel() {
        // 30.12.2026, 14:00 Uhr Winterzeit, gelesen am 2.1.2027.
        assertThat(PvBefundWerteLeser.beginn(Instant.parse("2026-12-30T13:00:00Z"),
                Instant.parse("2027-01-02T09:00:00Z"))).isEqualTo("30.12.2026, 14:00 Uhr");
    }

    @Test
    void liestTagUndJahrNachBerlinerZeit() {
        // 31.12.2026, 23:30 Uhr in Berlin ist in UTC noch 22:30 Uhr; gelesen um 00:30 Uhr am 1.1.2027 in Berlin.
        assertThat(PvBefundWerteLeser.beginn(Instant.parse("2026-12-31T22:30:00Z"),
                Instant.parse("2026-12-31T23:30:00Z"))).isEqualTo("31.12.2026, 23:30 Uhr");
    }
}
