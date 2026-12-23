package com.voltpilot.api.biogasbefund;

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
 * Die aktuellen Biogas-Befunde einer Anlage für die Cockpit-Kachel „Motoren". Mandantenbezogen wie jede
 * {@code /sites/**}-Lese-Route: RLS plus {@code requireSite}, eine fremde Anlage ist 404. Nur lesend; ein Befund gilt
 * als aktuell, solange der Dienst ihn in den letzten {@link BiogasBefundDienst#VERALTET_NACH} bestätigt hat.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}")
public class BiogasBefundController {

    /**
     * Ein Befund; die Felder, die zur Art nicht gehören, sind {@code null} - unbekannt ist keine Null. {@code
     * einheitName} nur bei Befunden eines Motors, {@code sollKw} und {@code verlustKwh} nur bei „Motor steht".
     */
    public record BefundDto(String art, String einheitName, Instant seit, Double sollKw, Double fuellstandPct,
            Integer vollInMin, boolean motorSteht, Double verlustKwh) {}

    public record BiogasBefundeDto(List<BefundDto> befunde) {}

    private final BiogasBefundRepository repo;
    private final Geltungsbereich geltungsbereich;
    private Clock clock = Clock.systemUTC();

    public BiogasBefundController(BiogasBefundRepository repo, Geltungsbereich geltungsbereich) {
        this.repo = repo;
        this.geltungsbereich = geltungsbereich;
    }

    /** Für Tests, deren Befunde an einem festen Tag liegen. */
    void uhrStellen(Clock uhr) {
        this.clock = uhr;
    }

    @GetMapping("/biogas-befunde")
    public BiogasBefundeDto befunde(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        List<BefundDto> l = repo.offene(siteId, clock.instant().minus(BiogasBefundDienst.VERALTET_NACH)).stream()
                .map(b -> new BefundDto(b.art(), b.einheitName(), b.seit(), b.sollKw(), b.fuellstandPct(),
                        b.vollInMin(), b.motorSteht(), b.verlustKwh()))
                .toList();
        return new BiogasBefundeDto(l);
    }
}
