package com.voltpilot.api.lage;

import static com.voltpilot.api.lage.LageFaelle.anlage;
import static com.voltpilot.api.lage.LageFaelle.quelle;
import static com.voltpilot.api.lage.LageFaelle.um;
import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.lage.StoerungsWaechter.Zeichen;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Die Störung bei VoltPilot: selbst erkannt, aus jedem der vier Zeichen, und von selbst wieder vorbei. */
class StoerungsWaechterTest {

    private static final Schreibweg LAEUFT = new Schreibweg(true, false, null);
    private static final Zeichen GUT = new Zeichen(true, true, LAEUFT, null);

    private final StoerungsWaechter w = new StoerungsWaechter();

    private Stoerung takt(Zeichen z, Instant jetzt) {
        return w.pruefe(z, jetzt);
    }

    /** 12.12.2026, 00:20 Uhr: die Datenbank liest, schreibt aber nicht mehr. */
    @Test
    void eineDatenbankDieNichtSchreibtIstNachEinerMinuteEineStoerung() {
        takt(GUT, um("00:00"));
        Zeichen gesperrt = new Zeichen(true, false, LAEUFT, null);

        assertThat(takt(gesperrt, um("00:20"))).as("ein einzelner Fehler").isNull();
        assertThat(takt(gesperrt, um("00:20").plusSeconds(60))).isNull();
        assertThat(takt(gesperrt, um("00:20").plusSeconds(70)))
                .isEqualTo(new Stoerung(um("00:20"), null, Stoerung.DATENBANK));
        assertThat(takt(gesperrt, um("00:30"))).as("sie beginnt nur einmal").isNull();

        assertThat(takt(GUT, um("08:45"))).isEqualTo(new Stoerung(um("00:20"), um("08:45"), Stoerung.DATENBANK));
        assertThat(w.laufend()).isNull();
        assertThat(w.wiederDa()).isEqualTo(um("08:45"));
    }

    @Test
    void ohneEigeneBrokerVerbindungSchweigenAlleBoxen() {
        takt(GUT, um("10:00"));
        Zeichen getrennt = new Zeichen(false, true, LAEUFT, null);
        takt(getrennt, um("10:10"));

        assertThat(w.lauscht(um("10:10"))).as("sofort taub, auch vor der Störung").isFalse();
        assertThat(takt(getrennt, um("10:12")).grund()).isEqualTo(Stoerung.VERBINDUNG);
        // Zurück, aber noch nicht sicher: die ersten Herzschläge fehlen noch.
        assertThat(takt(GUT, um("10:20"))).isNull();
        assertThat(w.lauscht(um("10:21"))).isFalse();
        assertThat(takt(GUT, um("10:22")).ende()).isEqualTo(um("10:22"));
        assertThat(w.lauscht(um("10:22"))).isTrue();
    }

    @Test
    void einStehenderWriterIstEineStoerung() {
        takt(GUT, um("10:00"));

        assertThat(takt(new Zeichen(true, true, new Schreibweg(true, false, um("10:05")), null), um("10:11")))
                .isEqualTo(new Stoerung(um("10:05"), null, Stoerung.SCHREIBWEG));
    }

    /** Ein Prozess, der gar nicht zuhört (Zuhörer abgeschaltet), behauptet nichts über die Verbindung. */
    @Test
    void ohneZuhoererGibtEsKeineVerbindungsStoerung() {
        Zeichen ohne = new Zeichen(null, true, LAEUFT, null);
        takt(ohne, um("10:00"));

        assertThat(takt(ohne, um("11:00"))).isNull();
        assertThat(w.lauscht(um("11:00"))).isTrue();
    }

    /** Ein Neustart mitten in der Störung beendet sie nicht, nur weil der Broker noch nicht verbunden ist. */
    @Test
    void eineGespeicherteStoerungUeberstehtDenNeustart() {
        w.laden(List.of(new Stoerung(um("00:20"), null, Stoerung.DATENBANK)));

        assertThat(takt(new Zeichen(false, true, LAEUFT, null), um("03:00"))).isNull();
        assertThat(w.laufend().beginn()).isEqualTo(um("00:20"));
        takt(GUT, um("03:01"));
        assertThat(takt(GUT, um("03:03")).ende()).isEqualTo(um("03:03"));
    }

    // ---- Die Annahme ---------------------------------------------------------------

    private static AnlageFakten liest(String ankunft) {
        return anlage().werte(ankunft, ankunft).herzschlag("09:33").quellen(quelle(null).liest("09:33")).bau();
    }

    @Test
    void kommtVonKeinerLesendenBoxEtwasAnStehtDieAnnahme() {
        Instant jetzt = um("09:33");
        assertThat(StoerungsWaechter.annahmeSteht(List.of(liest("09:10"), liest("09:12")), LAEUFT, jetzt))
                .isEqualTo(um("09:12"));
        assertThat(StoerungsWaechter.annahmeSteht(List.of(liest("09:10"), liest("09:32")), LAEUFT, jetzt))
                .as("eine liefert: es liegt nicht an der Annahme").isNull();
        assertThat(StoerungsWaechter.annahmeSteht(List.of(liest("09:10")), LAEUFT, jetzt))
                .as("eine Box beweist nichts").isNull();
        assertThat(StoerungsWaechter.annahmeSteht(List.of(liest("09:10"), liest("09:12")),
                new Schreibweg(true, true, null), jetzt)).as("angekommen, nur noch nicht geschrieben").isNull();
        AnlageFakten geraetAus = anlage().werte("09:10", "09:10").herzschlag("09:33")
                .quellen(quelle(null).stumm("09:10")).bau();
        assertThat(StoerungsWaechter.annahmeSteht(List.of(geraetAus, geraetAus), LAEUFT, jetzt)).isNull();
    }

    // ---- Der Schreibweg --------------------------------------------------------------

    private static Schreibweg.Zeile zeile(String thema, int partition, String bis, String am, Long wartend,
            String gemeldet) {
        return new Schreibweg.Zeile(thema, partition, um(bis), um(am), wartend, um(gemeldet));
    }

    @Test
    void derWriterIstHinterherWennErAelteresSchreibtAlsFuenfMinuten() {
        Instant jetzt = um("09:33");
        assertThat(Schreibweg.aus(List.of(), "telemetry.raw", jetzt)).isEqualTo(Schreibweg.UNBEKANNT);
        assertThat(Schreibweg.aus(List.of(zeile("telemetry.raw", 0, "06:24", "09:33", 4_000L, "09:33")),
                "telemetry.raw", jetzt)).isEqualTo(new Schreibweg(true, true, null));
        assertThat(Schreibweg.aus(List.of(zeile("telemetry.raw", 0, "06:24", "06:24", 0L, "09:33")),
                "telemetry.raw", jetzt)).as("nichts wartet: es kam nur nichts mehr").isEqualTo(LAEUFT);
        assertThat(Schreibweg.aus(List.of(zeile("measurements.raw", 0, "00:27", "09:33", 9_000L, "09:33"),
                zeile("telemetry.raw", 0, "09:33", "09:33", 2L, "09:33")), "telemetry.raw", jetzt))
                .as("nur das Thema der Hauptwerte entscheidet").isEqualTo(LAEUFT);
        assertThat(Schreibweg.aus(List.of(zeile("telemetry.raw", 0, "06:24", "09:33", null, "09:33")),
                "telemetry.raw", jetzt).hinterher()).as("Rückstand unbekannt, aber er schreibt gerade Altes").isTrue();
    }

    @Test
    void derWriterStehtWennErSchweigtOderNichtVorankommt() {
        Instant jetzt = um("09:33");
        assertThat(Schreibweg.aus(List.of(zeile("telemetry.raw", 0, "09:20", "09:20", 0L, "09:20")),
                "telemetry.raw", jetzt).stehtSeit()).isEqualTo(um("09:20"));
        assertThat(Schreibweg.aus(List.of(zeile("telemetry.raw", 0, "09:20", "09:21", 500L, "09:33")),
                "telemetry.raw", jetzt).stehtSeit()).isEqualTo(um("09:21"));
        assertThat(Schreibweg.aus(List.of(zeile("telemetry.raw", 0, "09:20", "09:21", 500L, "09:33"),
                zeile("telemetry.raw", 7, "01:00", "01:00", 500L, "01:00")), "telemetry.raw", jetzt).stehtSeit())
                .as("eine Partition, die niemand mehr meldet, zählt nicht").isEqualTo(um("09:21"));
    }
}
