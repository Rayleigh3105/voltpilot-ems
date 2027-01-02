package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.repo.HochlastStandRepository;
import com.voltpilot.api.repo.HochlastStandRepository.Stand;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Component;

/**
 * Der {@code hochlast}-Leser: ob die Bezugsgrenze im laufenden Hochlastzeitfenster hält, so wie die Box es im
 * Herzschlag meldet. Bei mehreren Boxen zählt der schlechteste Stand.
 *
 * <p>Eine stumme Box (kein Stand jünger als {@link #SPIEGEL_FRISCH}) ist unbekannt: Ein aktiver Alarm bleibt
 * dann aktiv, auslösen kann Unbekannt nie. {@code wartet} (vor dem nächsten Fenster) liest sich als
 * {@code haelt}, damit eine Meldung aus dem vergangenen Fenster sich erholt; dasselbe gilt, wenn jedes
 * gemeldete Fenster vorbei ist.
 */
@Component
public class HochlastWerteLeser implements WerteLeser {

    static final Duration SPIEGEL_FRISCH = Duration.ofMinutes(10);
    /** Vom schlechtesten zum besten. */
    private static final List<String> RANG = List.of("gerissen", "nicht_aktiv", "knapp", "haelt");
    private static final DateTimeFormatter UHR =
            DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.of("Europe/Berlin"));

    private final HochlastStandRepository repo;

    public HochlastWerteLeser(HochlastStandRepository repo) {
        this.repo = repo;
    }

    @Override
    public Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
        if (!"anlage".equals(bezug.art())) {
            return Lesung.unbekannt();
        }
        List<Stand> staende = repo.staende(bezug.id());
        // Eine Warnung zu einem beendeten Fenster hat keinen Nutzen mehr - auch dann, wenn die Box danach
        // keinen Block mehr sendet (kein weiteres Fenster in Sicht).
        if (!staende.isEmpty() && staende.stream().allMatch(s -> !s.ende().isAfter(jetzt))) {
            return Lesung.zustand("haelt", jetzt, null);
        }
        return staende.stream()
                .filter(s -> s.ende().isAfter(jetzt))
                .filter(s -> !jetzt.minus(SPIEGEL_FRISCH).isAfter(s.gemeldetAm()))
                .filter(s -> !"unbekannt".equals(s.zustand()))
                .min(Comparator.comparingInt(s -> RANG.indexOf(wort(s))))
                .map(s -> Lesung.zustand(wort(s), s.gemeldetAm(), satz(s)))
                .orElseGet(Lesung::unbekannt);
    }

    private static String wort(Stand stand) {
        return "wartet".equals(stand.zustand()) ? "haelt" : stand.zustand();
    }

    private static String satz(Stand stand) {
        String kw = String.format(Locale.GERMANY, "%,.0f kW", stand.grenzeKw());
        String bis = UHR.format(stand.ende());
        return switch (stand.zustand()) {
            case "gerissen" -> "In der Hochlastzeit bis " + bis + " Uhr lag der Netzbezug über der Grenze von "
                    + kw + ".";
            case "knapp" -> "Der Speicher hält die Grenze von " + kw + " voraussichtlich nicht bis " + bis + " Uhr.";
            case "nicht_aktiv" -> "In der Hochlastzeit bis " + bis + " Uhr steuert die Box den Speicher nicht; die "
                    + "Grenze von " + kw + " wird nicht gehalten.";
            default -> null;
        };
    }
}
