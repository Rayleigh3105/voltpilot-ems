package com.voltpilot.api.modul;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** Basis, gebuchte und buchbare Module eines Kunden, wie {@code GET /tenant-context} sie meldet. */
@Service
public class ModulLage {

    /** Der Tag einer Buchung ist ein Kalendertag des Betriebs, nicht der des Servers. */
    static final ZoneId BETRIEBSZEIT = ZoneId.of("Europe/Berlin");

    public record Lage(String basis, boolean durchsetzung, List<String> gebucht, List<String> buchbar) {
    }

    private final ModulKatalog katalog;
    private final ModulRepository buchungen;
    private final ModulProperties einstellungen;
    private final Clock uhr;

    @Autowired
    public ModulLage(ModulKatalog katalog, ModulRepository buchungen, ModulProperties einstellungen) {
        this(katalog, buchungen, einstellungen, Clock.system(BETRIEBSZEIT));
    }

    ModulLage(ModulKatalog katalog, ModulRepository buchungen, ModulProperties einstellungen, Clock uhr) {
        this.katalog = katalog;
        this.buchungen = buchungen;
        this.einstellungen = einstellungen;
        this.uhr = uhr;
    }

    private ModulUmstellung umstellung;

    @Autowired(required = false)
    void setModulUmstellung(ModulUmstellung umstellung) {
        this.umstellung = umstellung;
    }

    private boolean durchsetzung() {
        return einstellungen.durchsetzung() || (umstellung != null && umstellung.laeuft());
    }

    public Lage fuer(String segment) {
        var basis = katalog.basisFuerSegment(segment);
        if (basis.isEmpty()) {
            return new Lage(null, durchsetzung(), List.of(), List.of());
        }
        Set<String> gebucht = buchungen.gebuchtAm(LocalDate.now(uhr));
        // Nur Module, die der Katalog kennt: eine entfernte Kennung in der Tabelle gilt nirgends.
        List<String> bekannt = gebucht.stream().filter(m -> katalog.modul(m).isPresent()).toList();
        List<String> buchbar = katalog.buchbar(basis.get().id(), Set.copyOf(bekannt)).stream()
                .map(ModulKatalog.Modul::id).toList();
        return new Lage(basis.get().id(), durchsetzung(), bekannt, buchbar);
    }
}
