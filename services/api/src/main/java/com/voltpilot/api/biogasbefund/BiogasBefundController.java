package com.voltpilot.api.biogasbefund;

import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.zugriff.Geltungsbereich;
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
     * einheitName} nur bei Befunden eines Motors, {@code sollKw} und {@code verlustKwh} nur bei „Motor steht",
     * {@code druckMbar} bei Über- und Unterdruck, {@code fackelStunden} bei der Fackel, die übrigen Zahlen bei
     * „Gas nicht in Ordnung" ({@code gruende}: kommagetrennt aus h2s, methan, sauerstoff). Bei den Befunden der Stufe 2
     * ist {@code einheitNr} die Nummer des Behälters oder Antriebs im Biogas-Bild (die Art sagt, welche), {@code
     * behaelterNr} bei einem Antrieb sein Behälter, {@code temperaturC} und der übliche Bereich bei „zu warm“ und „zu
     * kalt“, {@code dauerMin} und {@code ueblichMaxMin} beim langen Stillstand.
     */
    public record BefundDto(String art, String einheitName, Integer einheitNr, Instant seit, Double sollKw, Double fuellstandPct,
            Integer vollInMin, boolean motorSteht, Double verlustKwh, Double druckMbar, Double fackelStunden,
            Double methanPct, Double sauerstoffPct, Double h2sPpm, Integer h2sGrenzePpm, String gruende,
            Integer behaelterNr, Double temperaturC, Double ueblichVonC, Double ueblichBisC, Integer dauerMin,
            Integer ueblichMaxMin) {}

    public record BiogasBefundeDto(List<BefundDto> befunde) {}

    private final BiogasBefundRepository repo;
    private final Geltungsbereich geltungsbereich;
    private final ModulSperre modulSperre;

    public BiogasBefundController(BiogasBefundRepository repo, Geltungsbereich geltungsbereich,
            ModulSperre modulSperre) {
        this.repo = repo;
        this.geltungsbereich = geltungsbereich;
        this.modulSperre = modulSperre;
    }

    /** Was die Basis zeigt: nur „Motor steht“; alle anderen Befunde gehören zum Modul Erzeuger und Vermarktung. */
    private static final java.util.Set<String> IN_DER_BASIS = java.util.Set.of(BiogasBefundRegel.ART_MOTOR_STEHT,
            BiogasBefundRegel.ART_MOTOR_STEHT_OHNE_GRUND);

    @GetMapping("/biogas-befunde")
    public BiogasBefundeDto befunde(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        boolean modul = modulSperre.fehlendesModulLesen(TenantContext.get(), "erzeuger-vermarktung", false).isEmpty();
        List<BefundDto> l = repo.offene(siteId, Instant.now().minus(BiogasBefundDienst.VERALTET_NACH)).stream()
                .filter(b -> modul || IN_DER_BASIS.contains(b.art()))
                .map(b -> new BefundDto(b.art(), b.einheitName(), b.einheitNr(), b.seit(), b.sollKw(), b.fuellstandPct(),
                        b.vollInMin(), b.motorSteht(), b.verlustKwh(), b.zahlen().druckMbar(),
                        b.zahlen().fackelStunden(), b.zahlen().methanPct(), b.zahlen().sauerstoffPct(),
                        b.zahlen().h2sPpm(), b.zahlen().h2sGrenzePpm(), b.zahlen().gruende(), b.zahlen().behaelterNr(),
                        b.zahlen().temperaturC(), b.zahlen().ueblichVonC(), b.zahlen().ueblichBisC(),
                        b.zahlen().dauerMin(), b.zahlen().ueblichMaxMin()))
                .toList();
        return new BiogasBefundeDto(l);
    }
}
