package com.voltpilot.api.hochlast;

import java.time.Clock;
import java.time.LocalDate;
import java.time.Month;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** VoltPilots Pflege: Netzbetreiber anlegen, Veröffentlichungen eintragen, Lücken nennen. */
@Service
public class HochlastzeitenPflege {

    /** Die Netzbetreiber müssen bis 31.10. veröffentlichen: ab November fehlt ein Folgejahr wirklich. */
    private static final Month MELDEN_AB = Month.NOVEMBER;
    private static final Pattern UHRZEIT = Pattern.compile("([01][0-9]|2[0-3]):(00|15|30|45)");

    private final HochlastzeitenAdminRepository repo;
    private final Clock uhr;

    @Autowired
    public HochlastzeitenPflege(HochlastzeitenAdminRepository repo) {
        this(repo, Clock.systemUTC());
    }

    HochlastzeitenPflege(HochlastzeitenAdminRepository repo, Clock uhr) {
        this.repo = repo;
        this.uhr = uhr;
    }

    public HochlastzeitenDto.AdminUebersicht uebersicht() {
        LocalDate heute = LocalDate.ofInstant(uhr.instant(), HochlastzeitenRegel.ZONE);
        var veroeffentlichungen = repo.veroeffentlichungen();
        var nutzung = repo.nutzung();
        List<HochlastzeitenDto.AdminBetreiber> betreiber = repo.netzbetreiber().stream()
                .map(b -> new HochlastzeitenDto.AdminBetreiber(b.id(), b.name(),
                        nutzung.getOrDefault(b.id(), List.of()),
                        veroeffentlichungen.getOrDefault(b.id(), List.of())))
                .toList();
        return new HochlastzeitenDto.AdminUebersicht(betreiber, fehlt(betreiber, heute), repo.unbekannt());
    }

    static List<HochlastzeitenDto.Fehlt> fehlt(List<HochlastzeitenDto.AdminBetreiber> betreiber, LocalDate heute) {
        List<Integer> jahre = heute.getMonth().compareTo(MELDEN_AB) >= 0
                ? List.of(heute.getYear(), heute.getYear() + 1) : List.of(heute.getYear());
        List<HochlastzeitenDto.Fehlt> out = new ArrayList<>();
        for (var b : betreiber) {
            for (var n : b.anlagen()) {
                if (n.netzebene() == null) {
                    continue;
                }
                for (int jahr : jahre) {
                    if (b.veroeffentlichungen().stream()
                            .noneMatch(v -> v.jahr() == jahr && v.netzebene().equals(n.netzebene()))) {
                        out.add(new HochlastzeitenDto.Fehlt(b.id(), b.name(), n.netzebene(), jahr));
                    }
                }
            }
        }
        return out;
    }

    public UUID anlegen(HochlastzeitenDto.NeuerNetzbetreiber neu, String wer) {
        String name = neu == null || neu.name() == null ? "" : neu.name().strip();
        if (name.isEmpty() || name.length() > 160) {
            throw ungueltig("Bitte einen Namen mit höchstens 160 Zeichen angeben.");
        }
        return repo.anlegen(name, wer).stream().findFirst().orElseThrow(
                () -> new ResponseStatusException(HttpStatus.CONFLICT, "Diesen Netzbetreiber gibt es schon."));
    }

    public void speichern(UUID netzbetreiberId, HochlastzeitenDto.Veroeffentlichung v, String wer) {
        HochlastzeitenDto.Veroeffentlichung geprueft = pruefen(v);
        if (!repo.besteht(netzbetreiberId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Netzbetreiber nicht gefunden.");
        }
        repo.speichern(netzbetreiberId, geprueft, wer);
    }

    public void loeschen(UUID netzbetreiberId, String netzebene, int jahr) {
        if (!repo.loeschen(netzbetreiberId, netzebene, jahr)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Eintrag nicht gefunden.");
        }
    }

    /**
     * Gibt die Veröffentlichung ohne Fenster der Länge null zurück: manche Netzbetreiber schreiben eine leere
     * Jahreszeit als „13:15 - 13:15“.
     */
    static HochlastzeitenDto.Veroeffentlichung pruefen(HochlastzeitenDto.Veroeffentlichung v) {
        if (v == null || !Netzebene.bekannt(v.netzebene())) {
            throw ungueltig("Bitte eine Netzebene wählen.");
        }
        if (v.jahr() < 2020 || v.jahr() > 2100) {
            throw ungueltig("Bitte ein gültiges Jahr angeben.");
        }
        if (v.quelleUrl() == null || !v.quelleUrl().matches("https?://\\S+") || v.quelleUrl().length() > 600) {
            throw ungueltig("Bitte den Link zur Veröffentlichung angeben.");
        }
        if (v.geprueftAm() == null) {
            throw ungueltig("Bitte das Prüfdatum angeben.");
        }
        if (v.zeiten() == null || v.zeiten().isEmpty()) {
            throw ungueltig("Bitte mindestens ein Zeitfenster angeben.");
        }
        for (Fenster f : v.zeiten()) {
            if (f == null || !HochlastzeitenRegel.JAHRESZEITEN.contains(f.jahreszeit()) || f.von() == null || f.bis() == null
                    || !UHRZEIT.matcher(f.von()).matches()
                    || !(UHRZEIT.matcher(f.bis()).matches() || "24:00".equals(f.bis()))
                    || HochlastzeitenRegel.minute(f.von()) > HochlastzeitenRegel.minute(f.bis())) {
                throw ungueltig("Zeitfenster brauchen Jahreszeit, Beginn und späteres Ende im Viertelstundenraster.");
            }
        }
        List<Fenster> zeiten = v.zeiten().stream().filter(f -> !f.von().equals(f.bis())).toList();
        if (zeiten.isEmpty()) {
            throw ungueltig("Bitte mindestens ein Zeitfenster angeben.");
        }
        return new HochlastzeitenDto.Veroeffentlichung(v.netzebene(), v.jahr(), zeiten, v.quelleUrl(),
                v.veroeffentlichtAm(), v.geprueftAm());
    }

    private static ResponseStatusException ungueltig(String satz) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, satz);
    }
}
