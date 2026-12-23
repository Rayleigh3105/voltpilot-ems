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
        return komponenten.anlagenMitKomponente(familien());
    }

    @Override
    public Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
        if (!"anlage".equals(bezug.art())) {
            return Lesung.unbekannt();
        }
        Set<String> familien = familien();
        boolean alleGelesen = true;
        boolean etwasGelesen = false;
        Instant juengste = null;
        List<String> titel = new java.util.ArrayList<>();
        for (GeraeteMeldungenRepository.Komponente k : komponenten.komponenten(bezug.id(), familien)) {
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
                    titel.add(z.titel() != null ? z.titel() : z.wortAnzeige() + ", Code " + z.code());
                }
            }
        }
        if (!titel.isEmpty()) {
            return Lesung.zustand("stoerung", juengste == null ? jetzt : juengste, String.join("; ", titel));
        }
        if (etwasGelesen && alleGelesen) {
            return Lesung.zustand("in_ordnung", juengste);
        }
        return Lesung.unbekannt();
    }
}
