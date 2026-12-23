package com.voltpilot.api.pvbefund;

import com.voltpilot.api.zugriff.Geltungsbereich;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Die aktuellen PV-Befunde einer Anlage für die Cockpit-Kachel „Solaranlage". Mandantenbezogen wie jede
 * {@code /sites/**}-Lese-Route: RLS plus {@code requireSite}, eine fremde Anlage ist 404. Nur lesend; ein Befund
 * gilt als aktuell, solange der Dienst ihn in den letzten {@link PvBefundDienst#VERALTET_NACH} bestätigt hat.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}")
public class PvBefundController {

    /**
     * Der Weg zum Gerät: die Geräteseite der Box der Anlage. Die Messreihe einer Einheit (Messpunkt oder Komponente)
     * ist nicht die Gerätekennung des Portals, deshalb führt der Link auf die Box und nicht auf ein geratenes Gerät;
     * {@code boxRef} fehlt, wenn die Box nicht eindeutig ist.
     */
    public record GeraetDto(String boxRef) {}

    public record BefundDto(String art, String einheitName, Instant seit, Double erwartetKw, Double verlustKwh,
            Double verlustEur, List<String> ursachen, GeraetDto geraet) {}

    public record PvBefundeDto(List<BefundDto> befunde) {}

    private final PvBefundRepository repo;
    private final Geltungsbereich geltungsbereich;
    private Clock clock = Clock.systemUTC();

    public PvBefundController(PvBefundRepository repo, Geltungsbereich geltungsbereich) {
        this.repo = repo;
        this.geltungsbereich = geltungsbereich;
    }

    /** Für Tests, deren Messreihen an einem festen Tag liegen (wie {@code uhrStellen} der Berichtsbildung). */
    void uhrStellen(Clock uhr) {
        this.clock = uhr;
    }

    @GetMapping("/pv-befunde")
    public PvBefundeDto befunde(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        String box = repo.einzigeBoxRef(siteId);
        List<BefundDto> l = repo.offene(siteId, clock.instant().minus(PvBefundDienst.VERALTET_NACH)).stream()
                .map(b -> new BefundDto(b.art(), b.einheitName(), b.seit(), b.erwartetKw(), b.verlustKwh(),
                        b.verlustEur(), b.ursachen(),
                        box == null ? null : new GeraetDto(box)))
                .toList();
        return new PvBefundeDto(l);
    }
}
