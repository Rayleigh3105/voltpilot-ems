package com.voltpilot.api.web.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Der VERLAUF eines Heizstabs: wann welche Phase (L1-L3) bestätigt lief, warum, und was der Kunde dazwischen tat -
 * je Berliner Tag, auf Wunsch für sieben Tage (Heizstab-Verlaufsseite).
 *
 * <p>Ehrlichkeit an der Antwort: {@code phasen} sind BESTÄTIGTE Ausgänge (Rücklesung), nie der Befehl. Fehlt die
 * Rücklesung oder schweigt die Box, steht das in {@code luecken} - eine Lücke ist nie "aus". Alles ohne Abschnitt
 * und ohne Lücke ist innerhalb der Aufzeichnung bestätigt aus; vor {@code aufzeichnungSeit} ist nichts bekannt.
 * Die Energie ist ANGENOMMEN (kein Zähler): derselbe Tageszähler wie {@code stufeEnergieKwhHeute}, hier auf die
 * Abschnitte verteilt. Er zählt bei Boxen ohne die Umstellung auf den Berliner Tag in UTC und beginnt nach einem Neustart neu; der Verlauf folgt ihm und markiert jeden
 * Sprung. Die Tagessumme weicht nach jedem Neustart und bei einer UTC-Box von {@code energieHeuteKwh} ab; bei einer UTC-Box gilt: von der Berliner bis zur UTC-Mitternacht (eine Stunde im
 * Winter, zwei im Sommer) zeigt die Box noch den Vortag, danach fehlt ihr, was der Stab in dieser Zeit heizte, und nach
 * einem Neustart fehlt ihr, was davor lief - beides bis zum Ende des Berliner Tages.
 *
 * @param aufzeichnungSeit  erste Zeile des Verlaufs dieses Verbrauchers; null = noch nichts aufgezeichnet
 * @param phasenAnzahl      Ausgänge des Stabs (L1..Ln); {@code phasenKw} deren Nennleistung (null = unbekannt)
 * @param handeingriff      der laufende Handeingriff oder null
 * @param energieHeuteKwh   {@code stufe_energie_kwh_heute} der Box (null = unbekannt)
 * @param befehleGekappt    das Befehlsprotokoll des Fensters war länger als sein Deckel
 */
public record StufenVerlaufDto(UUID entityId, Instant von, Instant bis, Instant aufzeichnungSeit, int phasenAnzahl,
        List<Double> phasenKw, List<TagDto> tage, SummenDto summen, Handeingriff handeingriff,
        BigDecimal energieHeuteKwh, boolean befehleGekappt) {

    /** Ein Berliner Tag: 23, 24 oder 25 Stunden. {@code minuten} = Länge der Achse. */
    public record TagDto(String tag, Instant beginn, Instant ende, int stunden, int minuten, boolean aufgezeichnet,
            List<AbschnittDto> abschnitte, List<LueckeDto> luecken, List<EreignisDto> ereignisse, SummenDto summen) {
    }

    /**
     * Ein Abschnitt mit mindestens einer bestätigt laufenden Phase, halboffen {@code [von, bis)}.
     * {@code vonMinute}/{@code bisMinute} sind Minuten ab Tagesbeginn (halboffen; {@code bis} aufgerundet, mindestens
     * eine Minute breit). Die Gründe sind die rohen Codes der Box - den deutschen Satz bildet das Portal.
     */
    public record AbschnittDto(Instant von, Instant bis, int vonMinute, int bisMinute, List<Integer> phasen,
            int stufe, String quelle, String beginnReglerCode, String beginnGrund, String endeReglerCode,
            String endeGrund, boolean offen, BigDecimal energieKwh) {
    }

    /**
     * Eine Zeit ohne belastbaren Stand. {@code art}: {@code box_still} (länger als 60 s kein Herzschlag) oder
     * {@code ohne_rueckmeldung} (die Box meldet keine bestätigten Ausgänge).
     */
    public record LueckeDto(Instant von, Instant bis, int vonMinute, int bisMinute, String art, boolean offen) {
    }

    /**
     * Ein Ereignis auf der Zeitachse. {@code art}: {@code hand_an}, {@code hand_aus}, {@code zurueck_zu_smart},
     * {@code pause}, {@code fortgesetzt}, {@code einstellung}, {@code befehl}, {@code gedeckelt}.
     * {@code herkunft}: {@code audit}, {@code befehlsprotokoll} oder {@code verlauf}.
     */
    public record EreignisDto(Instant zeit, Instant bis, String art, String herkunft, String modus, String urteil) {
    }

    /** Der laufende Handeingriff ({@code consumer_override}); {@code phasen} = gewünschte Phasen, null = Stufe der Box. */
    public record Handeingriff(String art, String kommando, Instant bis, List<Integer> phasen) {
    }

    /** Summen eines Tages oder des ganzen Fensters. Energie ist angenommen; {@code null} = nicht bekannt. */
    public record SummenDto(long geheiztSekunden, long keineDatenSekunden, BigDecimal energieKwh,
            boolean energieVollstaendig, List<PhasenSumme> jePhase, List<QuellenSumme> jeQuelle) {
    }

    public record PhasenSumme(int phase, long sekunden, BigDecimal energieKwh, List<QuellenSumme> jeQuelle) {
    }

    /** {@code quelle}: sonne, hand, plan oder unbekannt. */
    public record QuellenSumme(String quelle, long sekunden, BigDecimal energieKwh) {
    }
}
