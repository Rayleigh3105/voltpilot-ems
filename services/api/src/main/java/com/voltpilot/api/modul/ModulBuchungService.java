package com.voltpilot.api.modul;

import com.voltpilot.api.modul.ModulAnfrageRepository.Anfrage;
import com.voltpilot.api.modul.ModulBuchungRepository.Buchung;
import com.voltpilot.api.repo.TenantRepository;
import com.voltpilot.api.web.dto.TenantDto;
import java.time.Clock;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Buchungen eines Kunden (VOE-156): anlegen mit Modulen, ein Modul buchen, zu einem Tag kündigen. Alle Regeln
 * stehen hier, nicht im Schema: Das Modul muss der Katalog kennen, fertig und für die Basis des Kunden gedacht
 * sein, und seine {@code braucht} müssen gebucht sein. Gerufen wird nur aus {@code platform-admin}-Routen.
 */
@Service
public class ModulBuchungService {

    public record Stand(String basis, LocalDate heute, List<Buchung> buchungen, List<String> buchbar,
            List<Anfrage> anfragen) {
    }

    private final ModulKatalog katalog;
    private final ModulBuchungRepository buchungen;
    private final ModulAnfrageRepository anfragen;
    private final TenantRepository tenants;
    private final Clock uhr;
    private final TransactionTemplate tx;
    private ModulSperre sperre;

    @Autowired
    public ModulBuchungService(ModulKatalog katalog, ModulBuchungRepository buchungen, ModulAnfrageRepository anfragen,
            TenantRepository tenants, @Qualifier("adminDataSource") DataSource adminDataSource) {
        this(katalog, buchungen, anfragen, tenants, adminDataSource, Clock.system(ModulLage.BETRIEBSZEIT));
    }

    ModulBuchungService(ModulKatalog katalog, ModulBuchungRepository buchungen, ModulAnfrageRepository anfragen,
            TenantRepository tenants, DataSource adminDataSource, Clock uhr) {
        this.katalog = katalog;
        this.buchungen = buchungen;
        this.anfragen = anfragen;
        this.tenants = tenants;
        this.uhr = uhr;
        this.tx = new TransactionTemplate(new DataSourceTransactionManager(adminDataSource));
    }

    /**
     * Legt den Kunden samt gebuchter Module in EINER Transaktion an: scheitert ein Modul, entsteht der Kunde
     * nicht. Die Basis folgt aus dem Segment; {@code basis} und {@code segment} dürfen sich nicht widersprechen.
     */
    public TenantDto anlegen(String name, String segment, String basisId, List<String> module, String von) {
        String basis = basisId;
        String segmentWert = segment;
        if (basisId != null) {
            String ausBasis = katalog.basen().stream().filter(b -> b.id().equals(basisId)).findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unbekannte Basis"))
                    .segment();
            if (segment != null && !segment.isBlank() && !segment.equals(ausBasis)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "segment und basis widersprechen sich");
            }
            segmentWert = ausBasis;
        } else {
            segmentWert = segment == null || segment.isBlank() ? "CI" : segment;
            basis = katalog.basisFuerSegment(segmentWert).map(ModulKatalog.Basis::id).orElse(null);
        }
        Set<String> gewaehlt = new LinkedHashSet<>(module == null ? List.of() : module);
        pruefeAuswahl(basis, gewaehlt);
        String segmentFinal = segmentWert;
        LocalDate heute = LocalDate.now(uhr);
        return tx.execute(status -> {
            TenantDto kunde = tenants.create(name, segmentFinal);
            gewaehlt.forEach(m -> buchungen.buchen(kunde.id(), m, heute, von));
            return kunde;
        });
    }

    /** Jedes gewählte Modul ist buchbar, und was es braucht, ist in derselben Auswahl. */
    private void pruefeAuswahl(String basis, Set<String> gewaehlt) {
        for (String id : gewaehlt) {
            ModulKatalog.Modul m = katalog.modul(id)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unbekanntes Modul " + id));
            pruefeBuchbar(basis, m, gewaehlt);
        }
    }

    private void pruefeBuchbar(String basis, ModulKatalog.Modul m, Set<String> gebucht) {
        if (!m.fertig()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, m.id() + " ist noch nicht fertig und nicht buchbar");
        }
        if (basis == null || !m.fuer().contains(basis)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, m.id() + " gibt es für diese Basis nicht");
        }
        List<String> fehlt = m.braucht().stream().filter(b -> !gebucht.contains(b)).toList();
        if (!fehlt.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, m.id() + " braucht " + String.join(", ", fehlt));
        }
    }

    public Stand stand(UUID tenantId) {
        TenantDto kunde = kunde(tenantId);
        LocalDate heute = LocalDate.now(uhr);
        String basis = katalog.basisFuerSegment(kunde.segment()).map(ModulKatalog.Basis::id).orElse(null);
        List<Buchung> alle = buchungen.liste(tenantId);
        List<String> buchbar = basis == null ? List.of()
                : katalog.buchbar(basis, laufende(alle, heute)).stream().map(ModulKatalog.Modul::id).toList();
        return new Stand(basis, heute, alle, buchbar, anfragen.liste(tenantId));
    }

    /** Bucht ab heute. Ein schon laufendes Modul (auch ein gekündigtes bis zu seinem Enddatum) ist ein 409. */
    public Stand buchen(UUID tenantId, String modulId, String von) {
        TenantDto kunde = kunde(tenantId);
        LocalDate heute = LocalDate.now(uhr);
        String basis = katalog.basisFuerSegment(kunde.segment()).map(ModulKatalog.Basis::id).orElse(null);
        ModulKatalog.Modul m = katalog.modul(modulId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unbekanntes Modul"));
        Set<String> gebucht = laufende(buchungen.liste(tenantId), heute);
        if (gebucht.contains(modulId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, modulId + " ist schon gebucht");
        }
        pruefeBuchbar(basis, m, gebucht);
        try {
            // Buchung und Entscheidung zusammen: eine gebuchte Anfrage bleibt nie als "angefragt" stehen.
            tx.executeWithoutResult(status -> {
                buchungen.buchen(tenantId, modulId, heute, von);
                anfragen.entscheiden(tenantId, modulId, ModulAnfrageRepository.GEBUCHT, von);
            });
        } catch (DataIntegrityViolationException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, modulId + " ist schon gebucht");
        }
        vergessen();
        return stand(tenantId);
    }

    /** Lehnt die offene Anfrage zu einem Modul ab; der Kunde sieht danach wieder das Angebot, die Akte den Verlauf. */
    public Stand ablehnen(UUID tenantId, String modulId, String von) {
        kunde(tenantId);
        if (anfragen.entscheiden(tenantId, modulId, ModulAnfrageRepository.ABGELEHNT, von) == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Zu " + modulId + " liegt keine offene Anfrage vor");
        }
        return stand(tenantId);
    }

    /**
     * Kündigt zu einem Tag: {@code endetAm} ist der letzte Tag, an dem das Modul gilt, heute oder später. Ein
     * Modul, das ein anderes noch braucht, lässt sich erst kündigen, wenn das andere vorher endet.
     */
    public Stand kuendigen(UUID tenantId, String modulId, LocalDate endetAm) {
        kunde(tenantId);
        LocalDate heute = LocalDate.now(uhr);
        if (endetAm == null || endetAm.isBefore(heute)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Das Enddatum liegt in der Vergangenheit");
        }
        List<Buchung> alle = buchungen.liste(tenantId);
        if (!laufende(alle, heute).contains(modulId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, modulId + " läuft nicht");
        }
        Set<String> abhaengig = new HashSet<>();
        for (Buchung b : alle) {
            boolean laeuftNach = b.endetAm() == null || b.endetAm().isAfter(endetAm);
            boolean braucht = katalog.modul(b.modul()).map(x -> x.braucht().contains(modulId)).orElse(false);
            if (braucht && laeuftNach && !b.gebuchtAb().isAfter(endetAm)) {
                abhaengig.add(b.modul());
            }
        }
        if (!abhaengig.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    String.join(", ", abhaengig) + " braucht " + modulId + " und läuft länger");
        }
        if (buchungen.beenden(tenantId, modulId, heute, endetAm) == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Das Enddatum liegt vor dem Beginn der Buchung");
        }
        vergessen();
        return stand(tenantId);
    }

    /** Nach jeder Änderung: der Server liest die Buchung sofort neu, nicht erst, wenn der gehaltene Stand abläuft. */
    private void vergessen() {
        if (sperre != null) {
            sperre.vergessen();
        }
    }

    @Autowired(required = false)
    void setModulSperre(ModulSperre sperre) {
        this.sperre = sperre;
    }

    private TenantDto kunde(UUID tenantId) {
        TenantDto kunde = tenants.findById(tenantId);
        if (kunde == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Tenant not found");
        }
        return kunde;
    }

    /** Die Module, die an {@code tag} gelten; {@code endet_am} zählt noch mit. Nur dem Katalog bekannte. */
    private Set<String> laufende(List<Buchung> alle, LocalDate tag) {
        Set<String> out = new LinkedHashSet<>();
        for (Buchung b : alle) {
            boolean laeuft = !b.gebuchtAb().isAfter(tag) && (b.endetAm() == null || !b.endetAm().isBefore(tag));
            if (laeuft && katalog.modul(b.modul()).isPresent()) {
                out.add(b.modul());
            }
        }
        return out;
    }
}
