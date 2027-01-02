package com.voltpilot.api.netzspannung;

import com.voltpilot.api.netzspannung.NetzspannungRepository.Lesestelle;
import com.voltpilot.api.netzspannung.NetzspannungRepository.Wert;
import com.voltpilot.api.zugriff.Geltungsbereich;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Netzspannung je Phase (Vertrag {@code docs/contracts/netzspannung-v1.md}); Lesen wie die Anlage selbst. */
@RestController
@RequestMapping("/api/v1/sites/{siteId}/netzspannung")
public class NetzspannungController {

    /** Älter zeigt das Portal auch mit Altersangabe nicht mehr. */
    static final Duration ZURUECK = Duration.ofDays(30);
    private static final Duration FRISCH = Duration.ofSeconds(900);
    private static final ZoneId ZONE = ZoneId.of("Europe/Berlin");

    private final NetzspannungQuellen quellen;
    private final NetzspannungRepository repo;
    private final Geltungsbereich geltungsbereich;

    NetzspannungController(NetzspannungQuellen quellen, NetzspannungRepository repo,
            Geltungsbereich geltungsbereich) {
        this.quellen = quellen;
        this.repo = repo;
        this.geltungsbereich = geltungsbereich;
    }

    private record Stand(NetzspannungQuellen.Lieferant lieferant, List<Wert> phasen, Instant neuester) {}

    @GetMapping
    @Transactional(readOnly = true)
    public NetzspannungDto get(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        Instant jetzt = Instant.now();
        // Die beste Quelle mit frischen Werten; schweigen alle, die beste mit überhaupt welchen.
        Stand stand = null;
        for (NetzspannungQuellen.Lieferant l : quellen.der(siteId)) {
            List<Wert> phasen = new ArrayList<>();
            for (List<String> punkte : l.punkte().jePhase()) {
                phasen.add(l.eigeneKanaele()
                        ? repo.letzterKanal(siteId, l.entityId(), punkte, jetzt.minus(ZURUECK))
                        : repo.letzter(stelle(siteId, l, punkte), jetzt.minus(ZURUECK)));
            }
            Instant neuester = phasen.stream().filter(w -> w != null).map(Wert::zeit)
                    .max(Instant::compareTo).orElse(null);
            if (neuester == null) continue;
            boolean frisch = !neuester.isBefore(jetzt.minus(FRISCH));
            if (stand == null || frisch) {
                stand = new Stand(l, phasen, neuester);
            }
            if (frisch) break;
        }
        if (stand == null) {
            return NetzspannungDto.OHNE;
        }
        List<NetzspannungDto.Phase> phasen = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            Wert w = stand.phasen().get(i);
            phasen.add(new NetzspannungDto.Phase("L" + (i + 1), w == null ? null : w.volt(),
                    w == null ? null : w.zeit(), w == null ? null : NetzspannungRegeln.stufe(w.volt())));
        }
        Instant mitternacht = jetzt.atZone(ZONE).toLocalDate().atStartOfDay(ZONE).toInstant();
        var beste = stand.lieferant();
        List<NetzspannungDto.Punkt> tag = (beste.eigeneKanaele()
                ? repo.hoechsteKanaele(siteId, beste.entityId(), beste.punkte().alle(), mitternacht)
                : repo.hoechste(stelle(siteId, beste, beste.punkte().alle()), mitternacht))
                .stream().map(w -> new NetzspannungDto.Punkt(w.zeit(), w.volt())).toList();
        return new NetzspannungDto(stand.lieferant().quelle().wort(), phasen, tag);
    }

    /** Die Box meldet einen Punkt der Vorlage {@code em[*]} mit seinem Index; ein Pro 3EM hat nur {@code em[0]}. */
    private static Lesestelle stelle(UUID siteId, NetzspannungQuellen.Lieferant l, List<String> auswahl) {
        return new Lesestelle(siteId, l.deviceId(), l.entityId(),
                auswahl.stream().map(p -> p.replace("[*]", "[0]")).toList(), auswahl);
    }
}
