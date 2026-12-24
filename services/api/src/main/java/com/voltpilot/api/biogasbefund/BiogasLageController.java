package com.voltpilot.api.biogasbefund;

import com.voltpilot.api.modul.ModulLesen;
import com.voltpilot.api.modul.ModulSchreiben;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * Die Biogas-Lage einer Anlage (Cockpit-Kachel „Gas und Behälter“, Abschnitt Biogas der Anlagensteuerung, Motorwerte)
 * und die Einrichtung im Assistenten (Namen, Motorgrenze für Schwefelwasserstoff). Mandantenbezogen wie jede
 * {@code /sites/**}-Route: eine fremde Anlage ist 404.
 *
 * Gas, Behälter, Antriebe und Motorwerte gehören zum Modul Erzeuger und Vermarktung; in der Basis liegt nur der Befund
 * „Motor steht“. Deshalb trägt die Klasse das Modultor fürs Lesen und die Einrichtung (deren Antwort die ganze Lage
 * enthält und deren Namen nur das Modul nutzt) nennt es mit {@link ModulSchreiben}, obwohl {@code geraet.einrichten} ein Recht der Basis ist.
 */
@RestController
@ModulLesen("erzeuger-vermarktung")
public class BiogasLageController {

    private final BiogasLageDienst dienst;
    private final Geltungsbereich geltungsbereich;

    public BiogasLageController(BiogasLageDienst dienst, Geltungsbereich geltungsbereich) {
        this.dienst = dienst;
        this.geltungsbereich = geltungsbereich;
    }

    @GetMapping("/api/v1/sites/{siteId}/biogas")
    public BiogasLageDienst.Lage lage(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        return dienst.lage(siteId);
    }

    /** Die Tageskurve eines Behälters für seine Geräteseite; nur lesen. */
    @GetMapping("/api/v1/sites/{siteId}/biogas/behaelter/{nr}/heute")
    public BiogasLageDienst.BehaelterHeute heute(@PathVariable UUID siteId, @PathVariable int nr) {
        geltungsbereich.requireSite(siteId);
        return dienst.heute(siteId, nr);
    }

    /** Recht {@code geraet.einrichten}; antwortet mit der frischen Lage. */
    @PutMapping("/api/v1/geraete/{id}/anlagensteuerung/biogas")
    @ModulSchreiben("erzeuger-vermarktung")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.GERAET)
    public BiogasLageDienst.Lage einrichten(@PathVariable UUID id, @RequestBody BiogasLageDienst.Einrichten in) {
        return dienst.einrichten(id, in);
    }
}
