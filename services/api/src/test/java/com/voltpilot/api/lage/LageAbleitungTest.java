package com.voltpilot.api.lage;

import static com.voltpilot.api.lage.LageFaelle.ANLAGE;
import static com.voltpilot.api.lage.LageFaelle.anlage;
import static com.voltpilot.api.lage.LageFaelle.quelle;
import static com.voltpilot.api.lage.LageFaelle.um;
import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.lage.LageAbleitung.Umfeld;
import com.voltpilot.api.lage.LageAbleitung.Urteil;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die Lagen des Konzepts „Live zuerst, der Rest kommt nach“ (§4.1) als feste Fälle. Uhrzeiten sind Berliner
 * Zeit am 12.12.2026, dem Tag des Ausfalls.
 */
class LageAbleitungTest {

    private static final Schreibweg LAEUFT = new Schreibweg(true, false, null);
    private static final Schreibweg HINTERHER = new Schreibweg(true, true, null);
    private static final Umfeld RUHIG = new Umfeld(LAEUFT, null, true, null);

    private static String zustand(AnlageFakten f, Umfeld u, String jetzt) {
        return LageAbleitung.urteil(f, u, null, null, um(jetzt)).zustand();
    }

    @Test
    void aktuellIstEineAnlageMitFrischenWerten() {
        assertThat(zustand(anlage().werte("12:29", "12:29").herzschlag("12:30").bau(), RUHIG, "12:30"))
                .isEqualTo("aktuell");
    }

    /**
     * Engelhardt, 12.12.2026, 09:33 Uhr: die Box ist verbunden und liest, der jüngste gespeicherte Wert ist von
     * 06:24 Uhr, und der Writer arbeitet an Werten, die um 06:24 Uhr angekommen sind. Das Portal sagte „Box meldet
     * sich nicht“ und „Anlagensteuerung meldet sich nicht“. Richtig ist: VoltPilot holt auf.
     */
    @Test
    void engelhardtHoltAufObwohlNichtsFrischAnkommt() {
        AnlageFakten f = anlage().werte("06:24", "06:24").herzschlag("09:33")
                .quellen(quelle("plant-controller").liest("09:33")).bau();

        assertThat(zustand(f, new Umfeld(HINTERHER, null, true, null), "09:33")).isEqualTo("holt_auf");
        // Ohne den Fortschritt des Writers wäre dieselbe Anlage nicht von einer stummen zu unterscheiden.
        assertThat(zustand(f, RUHIG, "09:33")).isEqualTo("werte_fehlen");
    }

    /** Der Puffer der Box: alte Messzeit, aber gerade eben angekommen. Dafür braucht es den Writer nicht. */
    @Test
    void nachlieferungAusDerBoxErkenntManAnDerAnkunft() {
        AnlageFakten f = anlage().werte("09:15", "12:30").herzschlag("12:30").bau();

        assertThat(zustand(f, RUHIG, "12:30")).isEqualTo("holt_auf");
        assertThat(zustand(f, new Umfeld(Schreibweg.UNBEKANNT, null, true, null), "12:30")).isEqualTo("holt_auf");
    }

    @Test
    void werteFehlenNenntDasGeraetDasNichtLiefert() {
        Urteil steuerung = LageAbleitung.urteil(anlage().werte("06:24", "06:24").herzschlag("09:33")
                .quellen(quelle("plant-controller").stumm("06:24")).bau(), RUHIG, null, null, um("09:33"));
        Urteil wechselrichter = LageAbleitung.urteil(anlage().werte("06:24", "06:24").herzschlag("09:33")
                .quellen(quelle(null).stumm("06:24"), quelle("pv-generation").liest("09:33")).bau(), RUHIG, null,
                null, um("09:33"));
        Urteil mehrere = LageAbleitung.urteil(anlage().werte("06:24", "06:24").herzschlag("09:33")
                .quellen(quelle("grid-meter").stumm("06:24"), quelle("pv-generation").stumm("06:24")).bau(), RUHIG,
                null, null, um("09:33"));

        assertThat(steuerung).isEqualTo(new Urteil("werte_fehlen", "anlagensteuerung"));
        assertThat(wechselrichter).isEqualTo(new Urteil("werte_fehlen", "wechselrichter"));
        assertThat(mehrere).isEqualTo(new Urteil("werte_fehlen", "geraete"));
    }

    /** Die Box liest, und trotzdem kommt nichts an: keine Schuldzuweisung an ein Gerät. */
    @Test
    void werteFehlenOhneSchuldigesGeraetNenntKeins() {
        assertThat(LageAbleitung.urteil(anlage().werte("06:24", "06:24").herzschlag("09:33")
                .quellen(quelle(null).liest("09:33")).bau(), RUHIG, null, null, um("09:33")))
                .isEqualTo(new Urteil("werte_fehlen", null));
    }

    @Test
    void ohneHerzschlagIstDieBoxNichtVerbunden() {
        assertThat(zustand(anlage().werte("08:02", "08:02").herzschlag("08:02").bau(), RUHIG, "09:33"))
                .isEqualTo("box_nicht_verbunden");
    }

    /** Vorrang: eine Störung bei uns schlägt jede Aussage über die Box - frische Werte aber widerlegen sie. */
    @Test
    void stoerungSchlaegtBoxNichtVerbundenAberNichtFrischeWerte() {
        Umfeld gestoert = new Umfeld(LAEUFT, new Stoerung(um("00:20"), null, Stoerung.DATENBANK), true, null);

        assertThat(zustand(anlage().werte("00:20", "00:20").herzschlag("00:20").bau(), gestoert, "02:00"))
                .isEqualTo("stoerung_voltpilot");
        assertThat(zustand(anlage().werte("00:20", "00:20").herzschlag("02:00").bau(), gestoert, "02:00"))
                .isEqualTo("stoerung_voltpilot");
        assertThat(zustand(anlage().werte("01:59", "01:59").herzschlag("00:20").bau(), gestoert, "02:00"))
                .isEqualTo("aktuell");
    }

    /** Kurz nach dem eigenen Start hat VoltPilot noch keinen Herzschlag gehört: das sagt nichts über die Box. */
    @Test
    void solangeVoltPilotNichtLauschtBleibtDasLetzteUrteil() {
        Umfeld taub = new Umfeld(LAEUFT, null, false, null);
        AnlageFakten f = anlage().werte("08:02", "08:02").herzschlag("08:02").bau();

        assertThat(zustand(f, taub, "09:33")).isNull();
        assertThat(LageAbleitung.urteil(f, taub, new Urteil("holt_auf", null), null, um("09:33")).zustand())
                .isEqualTo("holt_auf");
    }

    @Test
    void nachDerWiederverbindungFlackertNichtWerteFehlen() {
        AnlageFakten f = anlage().werte("09:15", "09:15").herzschlag("12:30").quellen(quelle(null).liest("12:30"))
                .bau();

        assertThat(LageAbleitung.urteil(f, RUHIG, null, um("12:29"), um("12:30")).zustand()).isEqualTo("holt_auf");
        assertThat(LageAbleitung.urteil(f, RUHIG, null, um("12:20"), um("12:30")).zustand())
                .isEqualTo("werte_fehlen");
        assertThat(zustand(f, new Umfeld(LAEUFT, null, true, um("12:28")), "12:30")).isEqualTo("holt_auf");
    }

    @Test
    void ohneBoxOderJemalsWerteGibtEsKeineAussage() {
        assertThat(zustand(anlage().boxen(0).werte("12:29", "12:29").bau(), RUHIG, "12:30")).isNull();
        assertThat(zustand(anlage().herzschlag("12:30").bau(), RUHIG, "12:30")).isNull();
    }

    /** Ein älterer Box-Stand ohne Herzschlag-Meldung zeigt seine Verbindung durch Werte. */
    @Test
    void ohneHerzschlagMeldungZaehltDieAnkunft() {
        assertThat(zustand(anlage().werte("09:15", "12:30").bau(), RUHIG, "12:30")).isEqualTo("holt_auf");
        assertThat(zustand(anlage().werte("09:15", "09:15").bau(), RUHIG, "12:30")).isEqualTo("box_nicht_verbunden");
    }

    // ---- Merker: von, Ursache, Ende -------------------------------------------

    private static LageMerker weiter(LageMerker alt, String zustand, AnlageFakten f, List<Stoerung> stoerungen,
            String verdichtet, String jetzt) {
        return LageAbleitung.fortschreiben(alt, new Urteil(zustand, null), f, stoerungen,
                verdichtet == null ? null : um(verdichtet), um(jetzt));
    }

    @Test
    void derMerkerHaeltBeginnUndUrsacheEinerStoerungBeiVoltPilot() {
        Stoerung nacht = new Stoerung(um("00:20"), um("08:45"), Stoerung.DATENBANK);
        LageMerker m = weiter(null, "stoerung_voltpilot", anlage().werte("00:20", "00:20").bau(), List.of(nacht),
                null, "00:26");
        assertThat(m.werteVon()).isEqualTo(um("00:20"));

        m = weiter(m, "holt_auf", anlage().werte("01:10", "01:10").bau(), List.of(nacht), null, "08:50");

        assertThat(m.werteVon()).as("der Beginn bleibt, auch wenn der Stand wandert").isEqualTo(um("00:20"));
        assertThat(m.ursache()).isEqualTo("voltpilot");
        assertThat(m.holtAufSeit()).isEqualTo(um("08:50"));
    }

    /** Fünf Stunden ohne Internet und zwei Minuten Störung bei uns: es war das Internet. */
    @Test
    void eineKurzeStoerungInEinemLangenAusfallIstNichtDieUrsache() {
        Stoerung kurz = new Stoerung(um("10:00"), um("10:02"), Stoerung.VERBINDUNG);
        AnlageFakten f = anlage().werte("07:00", "07:00").bau();
        LageMerker m = weiter(null, "box_nicht_verbunden", f, List.of(), null, "07:06");

        assertThat(weiter(m, "holt_auf", f, List.of(kurz), null, "12:00").ursache()).isEqualTo("verbindung");
        assertThat(weiter(m, "holt_auf", f, List.of(), null, "12:00").ursache()).isEqualTo("verbindung");
    }

    /** Die Werte sind da, der Verlauf noch nicht: der Merker bleibt, bis die Verdichtung nachgezogen hat. */
    @Test
    void derMerkerEndetErstMitDemVerlauf() {
        AnlageFakten f = anlage().werte("09:40", "09:40").bau();
        LageMerker m = weiter(null, "holt_auf", anlage().werte("09:15", "09:15").bau(), List.of(), null, "09:30");

        m = weiter(m, "aktuell", f, List.of(), "08:00", "09:40");
        assertThat(m).isNotNull();
        assertThat(m.aufgeholtAm()).isEqualTo(um("09:40"));
        assertThat(weiter(m, "aktuell", f, List.of(), "08:00", "09:44").aufgeholtAm()).isEqualTo(um("09:40"));
        assertThat(weiter(m, "aktuell", f, List.of(), "09:45", "09:46")).isNull();
        assertThat(weiter(m, "aktuell", f, List.of(), null, "10:26")).as("nie für immer").isNull();
    }

    /** Ein Gerät war aus und ist wieder an: da wird nichts nachgeliefert. */
    @Test
    void ohneAufholphaseHinterlaesstDieRueckkehrNichts() {
        AnlageFakten f = anlage().werte("09:40", "09:40").bau();
        LageMerker m = weiter(null, "werte_fehlen", anlage().werte("09:15", "09:15").bau(), List.of(), null, "09:30");

        assertThat(m.siteId()).isEqualTo(ANLAGE);
        assertThat(weiter(m, "aktuell", f, List.of(), "09:00", "09:41")).isNull();
    }

    // ---- Restzeit ---------------------------------------------------------------

    private static Nachlieferungstempo tempo(String... paare) {
        Nachlieferungstempo t = new Nachlieferungstempo();
        for (int i = 0; i < paare.length; i += 2) {
            t.merke(um(paare[i]), um(paare[i + 1]));
        }
        return t;
    }

    @Test
    void dieRestzeitKommtAusZweiStaenden() {
        // In 5 Minuten 50 Minuten nachgeholt: Tempo 10, es fehlen 180 Minuten, also 20 Minuten.
        assertThat(tempo("09:25", "05:40", "09:30", "06:30").rest()).isEqualTo(Duration.ofMinutes(20));
    }

    @Test
    void ohneFortschrittGibtEsKeineRestzeit() {
        assertThat(tempo("09:30", "06:24").rest()).as("ein Stand").isNull();
        assertThat(tempo("09:29", "06:00", "09:30", "06:24").rest()).as("zu kurz auseinander").isNull();
        assertThat(tempo("09:25", "06:24", "09:30", "06:24").rest()).as("es steht").isNull();
        assertThat(tempo("09:25", "06:19", "09:30", "06:24").rest()).as("hält nur Schritt").isNull();
    }

    @Test
    void derVerlaufIstErstMitDemNaechstenLaufDerVerdichtungFertig() {
        Instant da = um("09:40");

        assertThat(LageAbleitung.verlaufFertig(da, um("09:43"))).isEqualTo(um("09:43"));
        assertThat(LageAbleitung.verlaufFertig(da, um("09:28"))).isEqualTo(um("09:43"));
        assertThat(LageAbleitung.verlaufFertig(da, null)).isEqualTo(um("09:55"));
        assertThat(LageAbleitung.minutenBis(um("09:43"), um("09:33"))).isEqualTo(10);
        assertThat(LageAbleitung.minutenBis(um("09:33"), um("09:33"))).isEqualTo(1);
    }
}
