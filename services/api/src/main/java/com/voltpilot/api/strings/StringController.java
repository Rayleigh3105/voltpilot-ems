package com.voltpilot.api.strings;

import com.voltpilot.api.modul.ModulLesen;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.zugriff.Geltungsbereich;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Strings und Anomalien im Portal: die Eingänge je Wechselrichter einer Anlage (Geräteseite) und die offenen
 * Auffälligkeiten aller sichtbaren Anlagen (Cockpit, Übersicht). Nur lesend, nur Industrie; fremde Anlage 404.
 */
@RestController
@RequestMapping("/api/v1")
@ModulLesen("strings-anomalien")
public class StringController {

    public record GeraeteDto(List<StringAnsicht.Geraet> geraete) {}

    public record Hinweis(UUID siteId, String boxRef, String geraetId, String geraetName, String wort, int eingang,
            String art, Instant seit, double defizitProzent) {}

    public record HinweiseDto(List<Hinweis> befunde) {}

    private final StringRepository repo;
    private final StringAnsicht ansicht;
    private final StringDienst dienst;
    private final Geltungsbereich geltungsbereich;

    public StringController(StringRepository repo, StringAnsicht ansicht, StringDienst dienst,
            Geltungsbereich geltungsbereich) {
        this.repo = repo;
        this.ansicht = ansicht;
        this.dienst = dienst;
        this.geltungsbereich = geltungsbereich;
    }

    @GetMapping("/sites/{siteId}/strings")
    public GeraeteDto geraete(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        if (!dienst.aktiv(TenantContext.get())) {
            return new GeraeteDto(List.of());
        }
        Instant jetzt = Instant.now();
        return new GeraeteDto(repo.derAnlage(siteId).stream().map(k -> ansicht.geraet(k, jetzt))
                .filter(Objects::nonNull).toList());
    }

    @GetMapping("/strings/befunde")
    public HinweiseDto befunde() {
        if (!dienst.aktiv(TenantContext.get())) {
            return new HinweiseDto(List.of());
        }
        return new HinweiseDto(repo.alle().stream()
                .filter(k -> geltungsbereich.siteVisible(k.siteId()))
                .flatMap(k -> repo.befunde(k.entityId(), Instant.now()).stream()
                        .filter(b -> b.behobenAm() == null)
                        .map(b -> new Hinweis(k.siteId(), k.boxRef(), k.geraetId(), k.name(),
                                StringVertrag.vertrag().familie(k.familie()).wort(), b.eingang(), b.art(), b.seit(),
                                b.defizitProzent())))
                .toList());
    }
}
