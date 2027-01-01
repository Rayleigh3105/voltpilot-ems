package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.erzeuger.EinheitName;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenService;
import com.voltpilot.api.geraetemeldung.GeraeteStoerungVertrag;
import com.voltpilot.api.uems.GeraetRepository.Teil;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Der {@code geraet_meldet}-Leser ("Gerät meldet Störung", {@code docs/contracts/v2/geraete-stoerung.md}): liest für
 * eine Anlage genau das, was die Karte „Das Gerät meldet“ zeigt ({@link GeraeteMeldungenService}), nie eine eigene
 * Abfrage.
 *
 * <p>Das Feld {@code stoerung} gilt den Wechselrichtern, {@code motor_stoerung} den Motorsteuerungen der
 * Anlagensteuerungen; jedes liest nur seine Art.
 *
 * <p>{@code stoerung}, sobald eine Komponente eine Meldung der Lage Störung hat (ein Hinweis allein löst nichts aus).
 * {@code in_ordnung} nur, wenn jede Komponente mit Wörtern im Plan gute, frische Wörter hat. Fehlt eines oder ist es
 * alt, ist die Lesung unbekannt: Unbekannt ist keine Null, und die Überwachung hält einen ausgelösten Alarm dann.
 */
@Component
public class GeraeteMeldetWerteLeser implements WerteLeser {

    private final GeraeteMeldungenRepository komponenten;
    private final GeraeteMeldungenService meldungen;

    public GeraeteMeldetWerteLeser(GeraeteMeldungenRepository komponenten, GeraeteMeldungenService meldungen) {
        this.komponenten = komponenten;
        this.meldungen = meldungen;
    }

    private AnlagensteuerungRepository steuerungen;

    /** Mit den Steuerungen trägt die Meldung einer Motorsteuerung die Bezeichnung des Motors; ohne sie „Motor n“. */
    @Autowired(required = false)
    void setSteuerungen(AnlagensteuerungRepository steuerungen) {
        this.steuerungen = steuerungen;
    }

    /** Die Familien, zu denen der Vertrag Wörter kennt; dieselbe Menge liest der Leser und sät die Aussaat. */
    private static Set<String> familien() {
        Set<String> familien = GeraeteStoerungVertrag.vertrag().woerter().stream()
                .map(w -> w.katalogFamilie().startsWith("sunspec.") ? "sunspec" : w.katalogFamilie())
                .collect(Collectors.toCollection(TreeSet::new));
        familien.add("sunspec_live");
        return familien;
    }

    /** Grundlage der Aussaat von {@code geraet.meldet_stoerung}: Anlagen mit einem Wechselrichter, den die Karte kennt. */
    List<UUID> anlagenMitGeraetemeldung() {
        // Nur Wechselrichter: die Motorsteuerung hat eine eigene Wertart, gesät in UeberwachungsService.aussaat an Anlagen mit BHKW-Motor.
        Set<String> ohneMotor = familien();
        ohneMotor.remove(GeraeteMeldungenRepository.MOTOR_FAMILIE);
        return komponenten.anlagenMitKomponente(ohneMotor);
    }

    /**
     * Der Satz einer Störung für die Meldung. Ohne Eintrag der Tabelle stehen nur Wort und Code, nie ein geratener
     * Text. Eine Motorsteuerung nennt ihren Motor, sobald dessen Einheit bekannt ist, mit dem Namen aus
     * {@code einheiten} (TE-Nummer → eingebaute Einheit), und den Rat der Tabelle; die Meldungen der Wechselrichter
     * bleiben beim Titel.
     */
    static String meldungsText(GeraeteMeldungenService.Zeile z, Map<Integer, Teil> einheiten) {
        String kopf = z.titel() != null ? z.titel() : z.wortAnzeige() + ", Code " + z.code();
        if (z.einheit() != null) {
            kopf = motorName(einheiten.get(z.einheit()), z.einheit()) + ": " + kopf;
        }
        return z.block() == null || z.schritt() == null || z.schritt().isBlank() ? kopf : kopf + ". " + z.schritt();
    }

    /**
     * Wie das Portal den Motor nennt ({@link EinheitName}). Die Motorsteuerung meldet für einen Motor: ohne Art in den
     * Stammdaten oder ohne eingebaute Einheit heißt er „Motor n“.
     */
    private static String motorName(Teil t, int teNr) {
        return t == null ? EinheitName.von(null, EinheitName.ART_MOTOR, null, teNr)
                : EinheitName.von(t.bezeichnung(), t.einheitArt() != null ? t.einheitArt() : EinheitName.ART_MOTOR, null,
                        teNr);
    }

    /** Die eingebauten Einheiten der Anlagensteuerung hinter einer Komponente, je TE-Nummer; leer ohne Steuerungen. */
    private Map<Integer, Teil> einheiten(UUID siteId, UUID entityId) {
        if (steuerungen == null) {
            return Map.of();
        }
        for (Steuerung s : steuerungen.steuerungen(siteId)) {
            if (entityId.equals(s.entityId())) {
                Map<Integer, Teil> out = new HashMap<>();
                for (Teil t : steuerungen.einheiten(s.geraetId())) {
                    if (t.teNr() != null) {
                        out.put(t.teNr(), t);
                    }
                }
                return out;
            }
        }
        return Map.of();
    }

    /** Das Feld der Motorsteuerungen; das Feld {@code stoerung} liest die Wechselrichter. */
    static final String FELD_MOTOR = "motor_stoerung";

    @Override
    public Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
        return lese(eintrag, bezug, jetzt, false);
    }

    /**
     * Seit wann die anliegende Störung in den aufbewahrten Proben steht. Liest sieben Tage Wechsel und ist darum nicht
     * Teil des Takts: die jüngsten Proben nennen nur ihre eigene Zeit.
     */
    Instant beginn(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
        return lese(eintrag, bezug, jetzt, true).begonnen();
    }

    private Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt, boolean mitVerlauf) {
        if (!"anlage".equals(bezug.art())) {
            return Lesung.unbekannt();
        }
        // Zwei Wertarten, zwei Arten Gerät: eine anliegende Störung des einen hält die Meldung des anderen nicht auf.
        boolean motor = FELD_MOTOR.equals(eintrag.leser().feld());
        Set<String> familien = familien();
        boolean alleGelesen = true;
        boolean etwasGelesen = false;
        Instant juengste = null;
        List<String> saetze = new java.util.ArrayList<>();
        Instant beginn = null;
        String ding = bezug.ding();
        // Ein Wechselrichter ist seine Komponente, ein Motor die Nummer seiner Erzeugungseinheit an der Steuerung.
        String nurKomponente = ding == null || motor ? null : Dinge.kennung(ding);
        Integer nurMotor = ding == null || !motor ? null : Integer.valueOf(Dinge.kennung(ding));
        for (GeraeteMeldungenRepository.Komponente k : komponenten.komponenten(bezug.id(), familien)) {
            if (k.motor() != motor || nurKomponente != null && !nurKomponente.equals(k.entityId().toString())) {
                continue;
            }
            GeraeteMeldungenService.Antwort a = mitVerlauf ? meldungen.lesen(k.deviceId(), k.entityId(), jetzt)
                    : meldungen.lesenAktuell(k.deviceId(), k.entityId(), jetzt);
            if ("nicht_gelesen".equals(a.status())) {
                continue;
            }
            if ("unbekannt".equals(a.status()) || "wartet_auf_box".equals(a.status())) {
                alleGelesen = false;
                continue;
            }
            etwasGelesen = true;
            if (a.gelesenAm() != null && (juengste == null || a.gelesenAm().isAfter(juengste))) {
                juengste = a.gelesenAm();
            }
            Map<Integer, Teil> einheiten = null;
            for (GeraeteMeldungenService.Zeile z : a.aktuell()) {
                if (!"stoerung".equals(z.lage())) {
                    continue;
                }
                if (nurMotor != null && z.einheit() == null) {
                    // Die Störung kann jedem Motor gehören: sie wird keinem zugeschrieben und keiner gilt als gesund.
                    alleGelesen = false;
                } else if (nurMotor == null || nurMotor.equals(z.einheit())) {
                    if (motor && einheiten == null) {
                        einheiten = einheiten(bezug.id(), k.entityId());
                    }
                    if (z.von() != null && (beginn == null || z.von().isBefore(beginn))) {
                        beginn = z.von();
                    }
                    saetze.add(motor ? meldungsText(z, einheiten)
                            : z.titel() != null ? z.titel() : z.wortAnzeige() + ", Code " + z.code());
                }
            }
        }
        if (!saetze.isEmpty()) {
            return Lesung.zustand("stoerung", juengste == null ? jetzt : juengste,
                    String.join(motor ? " " : "; ", saetze)).seit(beginn);
        }
        if (etwasGelesen && alleGelesen) {
            return Lesung.zustand("in_ordnung", juengste);
        }
        return Lesung.unbekannt();
    }
}
