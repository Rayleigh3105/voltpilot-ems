package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.pvbefund.PvBefundDienst;
import com.voltpilot.api.pvbefund.PvBefundRegel;
import com.voltpilot.api.pvbefund.PvBefundRepository;
import com.voltpilot.api.pvbefund.PvBefundRepository.Befund;
import com.voltpilot.api.web.dto.LageDto;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.NumberFormat;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Der {@code pv_befund}-Leser (VOE-280 Teil pv-befunde): macht den Befund des {@link PvBefundDienst} zur Wertart der
 * Überwachung. Bezug ist die Anlage; zwei Felder: {@code liefert_nichts} (Wechselrichter liefert nichts bei Sonne) und
 * {@code unter_erwartung}. Ein offener Befund gilt, gleich wann der Dienst ihn zuletzt bestätigt hat, denn nur der
 * Dienst schließt ihn auf einen Beleg. Der Zustand ist {@code ok}, sobald die Lage „aktuell" sagt und kein Befund offen
 * ist - sonst ist der Wert UNBEKANNT, nie „ok", und die Überwachung hält eine ausgelöste Meldung: eine Datenlücke ist
 * keine Entwarnung. Der Satz der Meldung nennt die Einheiten, seit wann, den Verlust in kWh und Euro, mögliche Ursachen
 * und den Weg zum Gerät.
 */
@Component
public class PvBefundWerteLeser implements WerteLeser {

    public static final String FELD_LIEFERT_NICHTS = "liefert_nichts";
    public static final String FELD_UNTER_ERWARTUNG = "unter_erwartung";
    public static final String OK = "ok";

    private static final Map<String, String> URSACHE = Map.of(
            "netz_oder_sicherung", "ein Netzfehler oder eine ausgelöste Sicherung",
            "geraet_stoerung", "eine Störung des Wechselrichters",
            "isolationsfehler", "ein Isolationsfehler auf der Gleichstromseite",
            "ac_trenner", "ein ausgeschalteter Trenner",
            "verschmutzung_verschattung", "Verschmutzung oder Verschattung",
            "string_ausfall", "ein ausgefallener String",
            "modulschaden", "ein Modulschaden",
            "wechselrichter_begrenzt", "ein Wechselrichter, der abregelt");

    private static final DateTimeFormatter UHR = DateTimeFormatter.ofPattern("HH:mm", Locale.GERMANY)
            .withZone(HistoryRange.ZONE);
    private static final DateTimeFormatter TAG = DateTimeFormatter.ofPattern("d.M.", Locale.GERMANY)
            .withZone(HistoryRange.ZONE);

    private final PvBefundRepository repo;
    private LageDienst lage;
    private String basisUrl = "http://localhost:5173";

    public PvBefundWerteLeser(PvBefundRepository repo) {
        this.repo = repo;
    }

    @Autowired(required = false)
    void setLage(LageDienst lage) {
        this.lage = lage;
    }

    @Autowired
    void setBasisUrl(@Value("${voltpilot.versand.bestaetigung-basis-url:http://localhost:5173}") String basisUrl) {
        this.basisUrl = basisUrl;
    }

    /** Grundlage der Aussaat der zwei PV-Meldungen ab Werk. */
    List<UUID> anlagenMitPvEinheiten() {
        return repo.anlagenMitPvEinheiten();
    }

    @Override
    public Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
        if (!"anlage".equals(bezug.art())) {
            return Lesung.unbekannt();
        }
        String art = switch (eintrag.leser().feld()) {
            case FELD_LIEFERT_NICHTS -> PvBefundRegel.ART_LIEFERT_NICHTS;
            case FELD_UNTER_ERWARTUNG -> PvBefundRegel.ART_UNTER_ERWARTUNG;
            default -> throw new IllegalArgumentException(
                    "PvBefundWerteLeser: unbekanntes Feld '" + eintrag.leser().feld() + "'");
        };
        List<Befund> offene = repo.offene(bezug.id()).stream().filter(b -> art.equals(b.art()))
                .filter(b -> bezug.ding() == null
                        || bezug.ding().equals(Dinge.schluessel(Fertigmeldungen.WECHSELRICHTER, b.entityId())))
                .toList();
        if (!offene.isEmpty()) {
            Instant messzeit = offene.stream().map(Befund::bewertetAm).max(Instant::compareTo).orElse(jetzt);
            return Lesung.zustand(art, messzeit, satz(art, offene, jetzt))
                    .seit(offene.stream().map(Befund::seit).min(Instant::compareTo).orElse(null));
        }
        LageDto l = lage == null ? null : lage.fuer(bezug.id());
        if (l == null || !PvBefundDienst.LAGE_AKTUELL.equals(l.zustand())) {
            return Lesung.unbekannt();
        }
        return Lesung.zustand(OK, jetzt);
    }

    String satz(String art, List<Befund> befunde, Instant jetzt) {
        boolean nichts = PvBefundRegel.ART_LIEFERT_NICHTS.equals(art);
        Befund erster = befunde.get(0);
        StringBuilder s = new StringBuilder(aufzaehlen(befunde.stream().map(Befund::einheitName).toList()));
        boolean mehrere = befunde.size() > 1;
        if (nichts) {
            s.append(mehrere ? " liefern" : " liefert").append(" seit dem ").append(beginn(erster.seit(), jetzt))
                    .append(" nichts, obwohl die Sonne scheint und andere Einheiten einspeisen.");
        } else {
            s.append(mehrere ? " liegen" : " liegt").append(" seit dem ").append(TAG.format(erster.seit()))
                    .append(" unter der Erwartung.");
        }
        double kwh = 0;
        double eur = 0;
        boolean kwhBekannt = true;
        boolean eurBekannt = true;
        for (Befund b : befunde) {
            kwhBekannt &= b.verlustKwh() != null;
            eurBekannt &= b.verlustEur() != null;
            kwh += b.verlustKwh() == null ? 0 : b.verlustKwh();
            eur += b.verlustEur() == null ? 0 : b.verlustEur();
        }
        if (kwhBekannt) {
            s.append(nichts ? " Bisher fehlen etwa " : " Im Vergleichszeitraum fehlen etwa ").append(zahl(kwh))
                    .append(" kWh");
            if (eurBekannt) {
                s.append(", rund ").append(euro(eur)).append(" €");
            }
            s.append('.');
        }
        s.append(" Häufige Ursachen: ").append(aufzaehlenOder(erster.ursachen().stream()
                .map(k -> URSACHE.getOrDefault(k, k)).toList())).append('.');
        s.append(" Gerät ansehen: ").append(geraetLink(erster)).append('.');
        return s.toString();
    }

    /**
     * „21.6., 10:30 Uhr", in einem anderen Jahr als {@code jetzt} mit Jahr. Immer mit Tag, auch am selben Tag: die
     * Überwachung schreibt den Satz beim Auslösen fest, und Erinnerung und Tageszusammenfassung lesen ihn an späteren
     * Tagen wieder vor.
     */
    static String beginn(Instant seit, Instant jetzt) {
        int jahr = seit.atZone(HistoryRange.ZONE).getYear();
        String tag = TAG.format(seit) + (jahr == jetzt.atZone(HistoryRange.ZONE).getYear() ? "" : jahr);
        return tag + ", " + UHR.format(seit) + " Uhr";
    }

    /**
     * Der Weg zur Geräteseite der Box im Portal; ohne eindeutige Box die Anlage. Die Messreihe der Einheit ist keine
     * Gerätekennung des Portals, deshalb kein Weg auf ein einzelnes Gerät.
     */
    String geraetLink(Befund b) {
        String basis = basisUrl.replaceAll("/+$", "");
        String box = repo.einzigeBoxRef(b.siteId());
        if (box == null) {
            return basis + "/#/anlage/" + b.siteId();
        }
        return basis + "/#/anlage/" + b.siteId() + "/geraet/" + enc(box);
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static String zahl(double v) {
        NumberFormat f = NumberFormat.getNumberInstance(Locale.GERMANY);
        f.setMaximumFractionDigits(v < 10 ? 1 : 0);
        f.setMinimumFractionDigits(0);
        return f.format(v);
    }

    private static String euro(double v) {
        NumberFormat f = NumberFormat.getNumberInstance(Locale.GERMANY);
        f.setMaximumFractionDigits(v < 10 ? 2 : 0);
        f.setMinimumFractionDigits(v < 10 ? 2 : 0);
        return f.format(v);
    }

    private static String aufzaehlen(List<String> l) {
        return l.size() == 1 ? l.get(0)
                : String.join(", ", l.subList(0, l.size() - 1)) + " und " + l.get(l.size() - 1);
    }

    private static String aufzaehlenOder(List<String> l) {
        return l.size() == 1 ? l.get(0)
                : String.join(", ", l.subList(0, l.size() - 1)) + " oder " + l.get(l.size() - 1);
    }
}
