package com.voltpilot.api.hochlast;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Quelle: Auftrag. VoltPilot bekommt eine Meldung, wenn im November das Folgejahr fehlt. */
class HochlastzeitenPflegeTest {

    private static final UUID NETZ = UUID.fromString("5b0c3f7e-8d42-4a5e-9c1b-2f6a7d9e0b13");

    private static final List<HochlastzeitenDto.AdminBetreiber> GENUTZT = List.of(new HochlastzeitenDto.AdminBetreiber(
            NETZ, "Netzgesellschaft Düsseldorf", List.of(new HochlastzeitenDto.AdminNutzung("ms_ns", 1)),
            List.of(new HochlastzeitenDto.Veroeffentlichung("ms_ns", 2027,
                    List.of(new Fenster("winter", "17:30", "20:00")), "https://www.netz-duesseldorf.de/",
                    LocalDate.parse("2026-10-28"), LocalDate.parse("2026-11-02")))));

    @Test
    void einFensterDerLaengeNullWirdAlsKeinFensterGespeichert() {
        var eingetragen = new HochlastzeitenDto.Veroeffentlichung("ms", 2026,
                List.of(new Fenster("winter", "13:15", "13:15"), new Fenster("sommer", "11:00", "14:00")),
                "https://netz.example/hochlastzeiten.pdf", null, LocalDate.parse("2026-11-02"));

        assertThat(HochlastzeitenPflege.pruefen(eingetragen).zeiten())
                .containsExactly(new Fenster("sommer", "11:00", "14:00"));
    }

    @Test
    void dasFolgejahrFehltErstAbNovember() {
        assertThat(HochlastzeitenPflege.fehlt(GENUTZT, LocalDate.parse("2027-10-31"))).isEmpty();
        assertThat(HochlastzeitenPflege.fehlt(GENUTZT, LocalDate.parse("2027-11-01")))
                .containsExactly(new HochlastzeitenDto.Fehlt(NETZ, "Netzgesellschaft Düsseldorf", "ms_ns", 2028));
    }
}
