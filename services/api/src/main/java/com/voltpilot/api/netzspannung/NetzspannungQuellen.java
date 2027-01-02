package com.voltpilot.api.netzspannung;

import com.voltpilot.api.entities.EinmalAuftragZiel;
import com.voltpilot.api.measurement.MeasurementSelectionRepository;
import com.voltpilot.api.netzspannung.NetzspannungRegeln.Punkte;
import com.voltpilot.api.netzspannung.NetzspannungRegeln.Quelle;
import com.voltpilot.api.uems.BoxFaehigkeiten;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Welche Komponenten einer Anlage die Netzspannung liefern können, die beste Quelle zuerst. */
@Component
class NetzspannungQuellen {

    private static final Pattern KARTE_495 = Pattern.compile("750-495(?!\\d)");

    /** {@code deviceId}: die Box, die die Komponente heute liest. */
    record Lieferant(Quelle quelle, UUID entityId, UUID deviceId, Punkte punkte) {

        /** Meldet die Komponente ihre Spannung selbst, statt über Messpunkte der Box? */
        boolean eigeneKanaele() {
            return punkte == NetzspannungRegeln.EIGENE_KANAELE;
        }
    }

    private final NetzspannungRepository repo;
    private final EinmalAuftragZiel ziel;
    private final MeasurementSelectionRepository selections;
    private final BoxFaehigkeiten faehigkeiten;

    NetzspannungQuellen(NetzspannungRepository repo, EinmalAuftragZiel ziel,
            MeasurementSelectionRepository selections, BoxFaehigkeiten faehigkeiten) {
        this.faehigkeiten = faehigkeiten;
        this.repo = repo;
        this.ziel = ziel;
        this.selections = selections;
    }

    List<Lieferant> der(UUID siteId) {
        List<Lieferant> out = new ArrayList<>();
        for (NetzspannungRepository.Komponente k : repo.komponenten(siteId)) {
            Quelle quelle = switch (k.art()) {
                case "grid-meter" -> Quelle.NETZZAEHLER;
                case "battery-hybrid" -> Quelle.HYBRID;
                default -> Quelle.SOLAR;
            };
            if (quelle == Quelle.NETZZAEHLER && k.zusammengesetzt()) {
                continue;
            }
            UUID box;
            try {
                box = ziel.komponente(siteId, k.entityId()).id();
            } catch (ResponseStatusException e) {
                continue; // Gerade liest keine Box die Quelle (Übergabe, keine führende Box).
            }
            Punkte punkte = punkte(quelle, box, k.entityId());
            if (punkte != null) {
                out.add(new Lieferant(quelle, k.entityId(), box, punkte));
            } else if (repo.letzterKanal(siteId, k.entityId(), NetzspannungRegeln.EIGENE_KANAELE.alle(),
                    Instant.now().minus(NetzspannungController.ZURUECK)) != null) {
                out.add(new Lieferant(quelle, k.entityId(), box, NetzspannungRegeln.EIGENE_KANAELE));
            }
        }
        out.sort(Comparator.comparing(Lieferant::quelle));
        return out;
    }

    private Punkte punkte(Quelle quelle, UUID box, UUID entityId) {
        if (quelle == Quelle.NETZZAEHLER) {
            var karte = selections.wagoKarte(entityId);
            if (karte != null) {
                boolean pm495 = karte.typ() != null && KARTE_495.matcher(karte.typ()).find();
                return pm495 ? NetzspannungRegeln.wago495(karte.index()) : null;
            }
        }
        Punkte punkte = NetzspannungRegeln.punkte(quelle, selections.availableFamilies(box, entityId));
        // Eine Box ohne dieses Wort liest SunSpec-Punkte zwei Register zu weit: keine Quelle statt falscher Volt.
        if (punkte != null && punkte.alle().get(0).startsWith("sunspec.")
                && !faehigkeiten.kann(box, "sunspec_modellbeginn")) {
            return null;
        }
        return punkte;
    }
}
