package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Die Wahl von Netzbetreiber und Netzebene und die Prüfung der Hochlastzeiten einer Anlage. */
@Service
public class HochlastzeitenService {

    private final HochlastzeitenRepository repo;
    private final Clock uhr;

    @Autowired
    public HochlastzeitenService(HochlastzeitenRepository repo) {
        this(repo, Clock.systemUTC());
    }

    HochlastzeitenService(HochlastzeitenRepository repo, Clock uhr) {
        this.repo = repo;
        this.uhr = uhr;
    }

    public List<HochlastzeitenDto.Netzbetreiber> netzbetreiber() {
        return repo.netzbetreiber();
    }

    /** Die Uhrzeiten des laufenden Jahres, bevor eine Wahl gespeichert ist. */
    public HochlastzeitenDto.Vorschau vorschau(UUID netzbetreiberId, String netzebene) {
        int jahr = heute().getYear();
        return new HochlastzeitenDto.Vorschau(jahr,
                repo.veroeffentlichung(netzbetreiberId, netzebene, jahr).orElse(null));
    }

    public HochlastzeitenDto.AnlageWahl wahl(UUID siteId) {
        LocalDate heute = heute();
        HochlastzeitenRepository.Anlage a = anlage(siteId, heute);
        return new HochlastzeitenDto.AnlageWahl(a.netzbetreiberId(), a.netzbetreiber(), a.netzebene(), heute.getYear(),
                a.netzbetreiberId() == null || a.netzebene() == null ? null
                        : repo.veroeffentlichung(a.netzbetreiberId(), a.netzebene(), heute.getYear()).orElse(null));
    }

    public HochlastzeitenDto.AnlageWahl waehlen(UUID siteId, HochlastzeitenDto.Wahl wahl) {
        anlage(siteId, heute());
        String netzebene = wahl.netzebene() == null || wahl.netzebene().isBlank() ? null : wahl.netzebene();
        if (netzebene != null && !Netzebene.bekannt(netzebene)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Diese Netzebene gibt es nicht.");
        }
        if (wahl.netzbetreiberId() != null && !repo.netzbetreiberBekannt(wahl.netzbetreiberId())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Dieser Netzbetreiber steht nicht in der Liste.");
        }
        repo.waehlen(siteId, wahl.netzbetreiberId(), netzebene);
        return wahl(siteId);
    }

    /**
     * Gemessen wird das letzte ganze Kalenderjahr; hat es keinen einzigen Wert, das laufende bis jetzt. Die
     * Uhrzeiten sind immer die des laufenden Jahres.
     */
    public HochlastzeitenDto.Pruefung pruefung(UUID siteId, boolean mitRechnung) {
        LocalDate heute = heute();
        Instant jetzt = uhr.instant();
        HochlastzeitenRepository.Anlage a = anlage(siteId, heute);
        int jahr = heute.getYear();
        boolean leistungsmessung = "RLM".equals(a.messung())
                || (a.messung() == null && a.leistungspreisEurKw() != null);
        if (a.netzebene() == null || !leistungsmessung) {
            return new HochlastzeitenDto.Pruefung(false, null, null, null, null, jahr, jahr - 1, null, null, null,
                    null, null, null, null, null, null, null);
        }
        Netzebene ebene = Netzebene.von(a.netzebene()).orElseThrow();
        HochlastzeitenDto.Veroeffentlichung zeiten = a.netzbetreiberId() == null ? null
                : repo.veroeffentlichung(a.netzbetreiberId(), a.netzebene(), jahr).orElse(null);
        List<Fenster> fenster = zeiten == null ? List.of() : zeiten.zeiten();

        int messJahr = jahr - 1;
        List<HochlastzeitenRegel.Viertelstunde> werte = jahreswerte(siteId, messJahr);
        if (werte.isEmpty()) {
            messJahr = jahr;
            werte = jahreswerte(siteId, messJahr);
        }
        HochlastzeitenRegel.Spitzen s = HochlastzeitenRegel.spitzen(messJahr, jetzt, werte, fenster);

        if (zeiten == null) {
            String fehlt = a.netzbetreiberId() == null ? "netzbetreiber" : "veroeffentlichung";
            return new HochlastzeitenDto.Pruefung(true, HochlastzeitenRegel.Zustand.UHRZEITEN_FEHLEN.kennung(), fehlt,
                    a.netzbetreiber(), a.netzebene(), jahr, messJahr, s.jahresspitzeKw(), null, null, null,
                    ebene.prozent(), null, null, s.messwerte(), null, null);
        }
        HochlastzeitenRegel.Urteil u = HochlastzeitenRegel.urteil(s, ebene);
        return new HochlastzeitenDto.Pruefung(true, u.zustand().kennung(), null, a.netzbetreiber(), a.netzebene(), jahr,
                messJahr, s.jahresspitzeKw(), s.hochlastspitzeKw(), u.abstandKw(), u.noetigKw(), ebene.prozent(),
                u.hoechstensKw(), u.fehlenKw(), s.messwerte(), zeiten, mitRechnung ? rechnung(a, u) : null);
    }

    /** Nur mit Jahresleistungspreis: ein Monatspreis ist nicht der, den die atypische Netznutzung abrechnet. */
    private static HochlastzeitenDto.Rechnung rechnung(HochlastzeitenRepository.Anlage a, HochlastzeitenRegel.Urteil u) {
        if (u.abstandKw() == null || a.leistungspreisEurKw() == null || !"jahr".equals(a.abrechnung())) {
            return null;
        }
        BigDecimal abstand = u.abstandKw().max(u.noetigKw());
        return new HochlastzeitenDto.Rechnung(abstand, a.leistungspreisEurKw(),
                abstand.multiply(a.leistungspreisEurKw()).setScale(0, RoundingMode.HALF_UP));
    }

    private List<HochlastzeitenRegel.Viertelstunde> jahreswerte(UUID siteId, int jahr) {
        return repo.viertelstunden(siteId, LocalDate.of(jahr, 1, 1).atStartOfDay(HochlastzeitenRegel.ZONE).toInstant(),
                LocalDate.of(jahr + 1, 1, 1).atStartOfDay(HochlastzeitenRegel.ZONE).toInstant());
    }

    private HochlastzeitenRepository.Anlage anlage(UUID siteId, LocalDate heute) {
        return repo.anlage(siteId, heute)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden."));
    }

    private LocalDate heute() {
        return LocalDate.ofInstant(uhr.instant(), HochlastzeitenRegel.ZONE);
    }
}
