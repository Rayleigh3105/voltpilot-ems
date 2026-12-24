package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenService;
import com.voltpilot.api.geraetemeldung.GeraeteStoerungVertrag;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;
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
     * Text. Eine Motorsteuerung nennt ihren Motor, sobald dessen Einheit bekannt ist, und den Rat der Tabelle; die
     * Meldungen der Wechselrichter bleiben beim Titel.
     */
    static String meldungsText(GeraeteMeldungenService.Zeile z) {
        String kopf = z.titel() != null ? z.titel() : z.wortAnzeige() + ", Code " + z.code();
        if (z.einheit() != null) {
            kopf = "Motor " + z.einheit() + ": " + kopf;
        }
        return z.block() == null || z.schritt() == null || z.schritt().isBlank() ? kopf : kopf + ". " + z.schritt();
    }

    /** Das Feld der Motorsteuerungen; das Feld {@code stoerung} liest die Wechselrichter. */
    static final String FELD_MOTOR = "motor_stoerung";

    @Override
    public Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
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
        for (GeraeteMeldungenRepository.Komponente k : komponenten.komponenten(bezug.id(), familien)) {
            if (k.motor() != motor) {
                continue;
            }
            GeraeteMeldungenService.Antwort a = meldungen.lesenAktuell(k.deviceId(), k.entityId(), jetzt);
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
            for (GeraeteMeldungenService.Zeile z : a.aktuell()) {
                if ("stoerung".equals(z.lage())) {
                    saetze.add(motor ? meldungsText(z)
                            : z.titel() != null ? z.titel() : z.wortAnzeige() + ", Code " + z.code());
                }
            }
        }
        if (!saetze.isEmpty()) {
            return Lesung.zustand("stoerung", juengste == null ? jetzt : juengste,
                    String.join(motor ? " " : "; ", saetze));
        }
        if (etwasGelesen && alleGelesen) {
            return Lesung.zustand("in_ordnung", juengste);
        }
        return Lesung.unbekannt();
    }
}
