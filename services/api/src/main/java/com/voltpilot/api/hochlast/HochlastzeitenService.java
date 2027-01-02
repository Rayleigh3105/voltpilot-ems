package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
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
        int jahr = heute().getYear();
        Grundlage g = grundlage(siteId, jahr).orElse(null);
        if (g == null) {
            return new HochlastzeitenDto.Pruefung(false, null, null, null, null, jahr, jahr - 1, null, null, null,
                    null, null, null, null, null, null, null);
        }
        HochlastzeitenRepository.Anlage a = g.anlage();
        HochlastzeitenRegel.Spitzen s = g.spitzen();
        if (g.zeiten() == null) {
            String fehlt = a.netzbetreiberId() == null ? "netzbetreiber" : "veroeffentlichung";
            return new HochlastzeitenDto.Pruefung(true, HochlastzeitenRegel.Zustand.UHRZEITEN_FEHLEN.kennung(), fehlt,
                    a.netzbetreiber(), a.netzebene(), jahr, g.messJahr(), s.jahresspitzeKw(), null, null, null,
                    g.ebene().prozent(), null, null, s.messwerte(), null, null);
        }
        HochlastzeitenRegel.Urteil u = g.urteil();
        return new HochlastzeitenDto.Pruefung(true, u.zustand().kennung(), null, a.netzbetreiber(), a.netzebene(), jahr,
                g.messJahr(), s.jahresspitzeKw(), s.hochlastspitzeKw(), u.abstandKw(), u.noetigKw(),
                g.ebene().prozent(), u.hoechstensKw(), u.fehlenKw(), s.messwerte(), g.zeiten(),
                mitRechnung ? rechnung(a, u) : null);
    }

    /** Die gemessene Grundlage eines Hochlastjahres; leer ohne Netzebene oder Leistungsmessung. */
    public Optional<Grundlage> grundlage(UUID siteId, int jahr) {
        HochlastzeitenRepository.Anlage a = anlage(siteId, heute());
        if (a.netzebene() == null || !leistungsmessung(a)) {
            return Optional.empty();
        }
        HochlastzeitenDto.Veroeffentlichung zeiten = zeiten(a, jahr);
        List<Fenster> fenster = zeiten == null ? List.of() : zeiten.zeiten();
        int messJahr = jahr - 1;
        List<HochlastzeitenRegel.Viertelstunde> werte = jahreswerte(siteId, messJahr);
        if (werte.isEmpty()) {
            messJahr = jahr;
            werte = jahreswerte(siteId, messJahr);
        }
        HochlastzeitenRegel.Spitzen s = HochlastzeitenRegel.spitzen(messJahr, uhr.instant(), werte, fenster);
        Netzebene ebene = Netzebene.von(a.netzebene()).orElseThrow();
        return Optional.of(new Grundlage(a, zeiten, messJahr, werte, s,
                zeiten == null ? null : HochlastzeitenRegel.urteil(s, ebene), ebene));
    }

    /** Netzbetreiber, Netzebene und Messart der Anlage, wie sie heute gewählt sind. */
    public HochlastzeitenRepository.Anlage heutigeWahl(UUID siteId) {
        return anlage(siteId, heute());
    }

    public static boolean hatLeistungsmessung(HochlastzeitenRepository.Anlage a) {
        return a.netzebene() != null && leistungsmessung(a);
    }

    public HochlastzeitenDto.Veroeffentlichung zeiten(UUID netzbetreiberId, String netzebene, int jahr) {
        return repo.veroeffentlichung(netzbetreiberId, netzebene, jahr).orElse(null);
    }

    /** Die Veröffentlichung eines Jahres für die heutige Wahl der Anlage, sonst {@code null}. */
    public HochlastzeitenDto.Veroeffentlichung zeiten(UUID siteId, int jahr) {
        return zeiten(anlage(siteId, heute()), jahr);
    }

    public record Grundlage(HochlastzeitenRepository.Anlage anlage, HochlastzeitenDto.Veroeffentlichung zeiten,
            int messJahr, List<HochlastzeitenRegel.Viertelstunde> werte, HochlastzeitenRegel.Spitzen spitzen,
            HochlastzeitenRegel.Urteil urteil, Netzebene ebene) {}

    public List<HochlastzeitenRegel.Viertelstunde> jahreswerte(UUID siteId, int jahr) {
        return repo.viertelstunden(siteId, LocalDate.of(jahr, 1, 1).atStartOfDay(HochlastzeitenRegel.ZONE).toInstant(),
                LocalDate.of(jahr + 1, 1, 1).atStartOfDay(HochlastzeitenRegel.ZONE).toInstant());
    }

    private HochlastzeitenDto.Veroeffentlichung zeiten(HochlastzeitenRepository.Anlage a, int jahr) {
        return a.netzbetreiberId() == null || a.netzebene() == null ? null
                : repo.veroeffentlichung(a.netzbetreiberId(), a.netzebene(), jahr).orElse(null);
    }

    private static boolean leistungsmessung(HochlastzeitenRepository.Anlage a) {
        return "RLM".equals(a.messung()) || (a.messung() == null && a.leistungspreisEurKw() != null);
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

    private HochlastzeitenRepository.Anlage anlage(UUID siteId, LocalDate heute) {
        return repo.anlage(siteId, heute)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden."));
    }

    private LocalDate heute() {
        return LocalDate.ofInstant(uhr.instant(), HochlastzeitenRegel.ZONE);
    }
}
