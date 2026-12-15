package com.voltpilot.api.lage;

import static com.voltpilot.api.lage.LageFaelle.anlage;
import static com.voltpilot.api.lage.LageFaelle.quelle;
import static com.voltpilot.api.lage.LageFaelle.um;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.voltpilot.api.lage.LageFaelle.Anlage;
import com.voltpilot.api.lage.LageFaelle.Geraet;
import com.voltpilot.api.web.dto.LageDto.JetztDto;
import org.junit.jupiter.api.Test;

/**
 * Was der Herzschlag über „jetzt“ sagt und was nicht. Jede Zahl, die er nicht eindeutig trägt, bleibt weg - eine
 * falsche Live-Zahl ist schlimmer als „Stand 06:24 Uhr“.
 */
class HerzschlagbildTest {

    private static JetztDto bild(Anlage a) {
        return Herzschlagbild.aus(a.werte("06:24", "06:24").herzschlag("09:33").bau(), um("09:33"));
    }

    /** Engelhardt: eine Anlagensteuerung, kein Wechselrichter an der Box, kein Speicher. */
    @Test
    void engelhardtZeigtErzeugungUndEinspeisungDerAnlagensteuerung() {
        JetztDto b = bild(anlage().quellen(quelle("plant-controller").liest("09:33").pv(41.2).netz(-41.0)));

        assertThat(b.ts()).isEqualTo(um("09:33"));
        assertThat(b.pvKw()).isEqualTo(41.2);
        assertThat(b.gridKw()).isEqualTo(-41.0);
        assertThat(b.battKw()).isNull();
        assertThat(b.socPct()).isNull();
    }

    /** Ein Hybrid allein: dieselbe Rechnung wie beim Speichern (Netz − Haus + Erzeugung = Batterie). */
    @Test
    void einWechselrichterAlleinTraegtDasGanzeBild() {
        JetztDto b = bild(anlage().mitSpeicher()
                .quellen(quelle(null).liest("09:33").pv(6.0).netz(-1.5).haus(1.2).soc(64)));

        assertThat(b.loadKw()).isEqualTo(1.2);
        assertThat(b.battKw()).isCloseTo(3.3, within(1e-9));
        assertThat(b.socPct()).isEqualTo(64);
    }

    /** Hybrid, Netzzähler, zweite PV: Erzeugung, Netz und Ladestand sind eindeutig, Haus und Batterie nicht. */
    @Test
    void mitMehrerenGeraetenBleibenHausUndBatterieUnbekannt() {
        JetztDto b = bild(anlage().mitSpeicher().quellen(
                quelle(null).liest("09:33").pv(6.0).netz(0.4).haus(1.2).soc(64),
                quelle("pv-generation").liest("09:33").pv(4.0), quelle("grid-meter").liest("09:33").netz(-2.0)));

        assertThat(b.pvKw()).isEqualTo(10.0);
        assertThat(b.gridKw()).as("der Netzzähler, nicht der Wechselrichter").isEqualTo(-2.0);
        assertThat(b.socPct()).isEqualTo(64);
        assertThat(b.loadKw()).isNull();
        assertThat(b.battKw()).isNull();
    }

    @Test
    void ohneSpeicherErgibtSichDasHausAusErzeugungUndNetz() {
        JetztDto b = bild(anlage().quellen(quelle("pv-generation").liest("09:33").pv(4.0),
                quelle("grid-meter").liest("09:33").netz(-2.5)));

        assertThat(b.loadKw()).isEqualTo(1.5);
    }

    /** Ein Teil ist keine Summe: liest einer von zweien nicht, gibt es keine Erzeugung. */
    @Test
    void eineStummeQuelleNimmtDerSummeDieAussage() {
        Geraet zaehler = quelle("grid-meter").liest("09:33").netz(1.0);
        assertThat(bild(anlage().quellen(quelle("pv-generation").liest("09:33").pv(4.0),
                quelle("pv-generation").stumm("08:00").pv(3.0), zaehler)).pvKw()).isNull();
        // Auch ein Wechselrichter, der noch nie gelesen hat, könnte Erzeugung haben.
        assertThat(bild(anlage().quellen(quelle(null), quelle("pv-generation").liest("09:33").pv(4.0), zaehler))
                .pvKw()).isNull();
    }

    @Test
    void zweiNetzmessungenSindNichtEindeutig() {
        assertThat(bild(anlage().quellen(quelle("pv-generation").liest("09:33").pv(4.0),
                quelle("grid-meter").liest("09:33").netz(1.0), quelle("grid-meter").liest("09:33").netz(2.0)))
                .gridKw()).isNull();
        assertThat(bild(anlage().quellen(quelle(null).liest("09:33").pv(4.0).netz(1.0),
                quelle("plant-controller").liest("09:33").netz(2.0))).gridKw()).isNull();
    }

    /** Die Steuerung meldet die ganze Anlage: nie Wechselrichter plus Steuerung. */
    @Test
    void steuerungUndWechselrichterWerdenNichtAddiert() {
        assertThat(bild(anlage().quellen(quelle(null).liest("09:33").pv(6.0).netz(1.0),
                quelle("plant-controller").liest("09:33").pv(40.0))).pvKw()).isNull();
    }

    /** Was der letzte gespeicherte Wert nicht trug, kennt die Box anders als der Herzschlag. */
    @Test
    void einKanalOhneGespeichertenWertErscheintNicht() {
        JetztDto b = bild(anlage().kanaele(true, true, false, true)
                .quellen(quelle(null).liest("09:33").pv(6.0).netz(1.0).haus(2.0)));

        assertThat(b.gridKw()).isNull();
        assertThat(b.pvKw()).isEqualTo(6.0);
    }

    @Test
    void ohneEindeutigeBoxOderFrischenHerzschlagGibtEsKeinBild() {
        Geraet wr = quelle(null).liest("09:33").pv(6.0);
        assertThat(bild(anlage().boxen(2).quellen(wr))).isNull();
        assertThat(bild(anlage())).isNull();
        assertThat(Herzschlagbild.aus(anlage().werte("06:24", "06:24").herzschlag("09:31").quellen(wr).bau(),
                um("09:33"))).isNull();
    }

    /** Die Uhr der Box geht zehn Minuten vor: gezählt wird nur, wie lange vor IHRER Meldung sie gelesen hat. */
    @Test
    void eineFalscheBoxUhrVerschiebtDenStandNicht() {
        JetztDto b = bild(anlage().quellen(
                quelle(null).gelesen("ok", um("09:43").minusSeconds(8), um("09:43")).pv(6.0)));

        assertThat(b.ts()).isEqualTo(um("09:33").minusSeconds(8));
    }
}
