package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.biogasbefund.BiogasBefundDienst;
import com.voltpilot.api.biogasbefund.BiogasBefundRegel;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository.Befund;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.web.dto.LageDto;
import java.text.NumberFormat;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Der {@code biogas_befund}-Leser (VOE-293 Teil bhkw-befunde): macht den Befund des {@link BiogasBefundDienst} zur
 * Wertart der Überwachung. Bezug ist die Anlage; sechs Felder, eins je Meldung. Der Zustand ist {@code ok}, sobald die
 * Lage „aktuell" sagt und kein Befund offen ist - sonst ist der Wert UNBEKANNT, nie „ok": eine Datenlücke ist keine
 * Entwarnung. Der Satz der Meldung nennt den Motor oder den Gasspeicher, seit wann, den Verlust in kWh und, wo er
 * bekannt ist, die Zahlen. Er verspricht keine Sicherheitsfunktion: VoltPilot meldet zusätzlich zum Störmelder der Anlage.
 */
@Component
public class BiogasBefundWerteLeser implements WerteLeser {

    public static final String FELD_MOTOR_STEHT = "motor_steht";
    public static final String FELD_MOTOR_STEHT_OHNE_GRUND = "motor_steht_ohne_grund";
    public static final String FELD_GASSPEICHER_VOLL = "gasspeicher_voll";
    public static final String FELD_GASSPEICHER_VOLL_MOTOR_STEHT = "gasspeicher_voll_motor_steht";
    public static final String FELD_GASSPEICHER_FAST_LEER = "gasspeicher_fast_leer";
    public static final String FELD_SAMMELSTOERUNG = "sammelstoerung";
    public static final String OK = "ok";

    private static final DateTimeFormatter UHR = DateTimeFormatter.ofPattern("HH:mm", Locale.GERMANY)
            .withZone(HistoryRange.ZONE);

    private static final com.fasterxml.jackson.databind.ObjectMapper JSON = new com.fasterxml.jackson.databind.ObjectMapper();

    private final BiogasBefundRepository repo;
    private LageDienst lage;

    public BiogasBefundWerteLeser(BiogasBefundRepository repo) {
        this.repo = repo;
    }

    @Autowired(required = false)
    void setLage(LageDienst lage) {
        this.lage = lage;
    }

    /** Grundlage der Aussaat der Biogas-Meldungen ab Werk. */
    List<UUID> anlagenMitBhkw() {
        return repo.anlagenMitBhkw();
    }

    /** Die Probewoche: so lange ab der Aussaat geht eine Meldung ab Werk nur an die Person, die die Anlage eingerichtet hat. */
    public static final java.time.Duration PROBEWOCHE = java.time.Duration.ofDays(7);

    /**
     * Die Empfängerliste einer Biogas-Meldung, die {@code jetzt} ab Werk gesät wird: sieben Tage ab der Aussaat nur die
     * Person, die die Anlagensteuerung eingerichtet hat, danach die Rollen ab Werk (Übergabe am achten Tag). Die Woche
     * beginnt mit der Aussaat, nicht mit der Einrichtung: auch eine Anlage, die schon länger läuft, bekommt die
     * Schwellen erst eine Woche lang unter Aufsicht. {@code null}: niemand eingerichtet, es gelten die Rollen ab Werk.
     */
    String probewoche(UUID siteId, Instant jetzt) {
        BiogasBefundRepository.Einrichtung e = repo.einrichtung(siteId);
        if (e == null) {
            return null;
        }
        Instant ende = jetzt.plus(PROBEWOCHE);
        com.fasterxml.jackson.databind.node.ArrayNode liste = JSON.createArrayNode();
        liste.addObject().put("person", e.person()).put("bis", ende.toString());
        try {
            // Die Rollen ab Werk wie bei jeder Meldung ab Werk; die Probewoche hängt ihnen nur den Beginn an.
            for (com.fasterxml.jackson.databind.JsonNode rolle : JSON.readTree(UeberwachungRepository.EMPFAENGER_AB_WERK)) {
                liste.add(((com.fasterxml.jackson.databind.node.ObjectNode) rolle).put("ab", ende.toString()));
            }
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
        return liste.toString();
    }

    @Override
    public Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
        if (!"anlage".equals(bezug.art())) {
            return Lesung.unbekannt();
        }
        String feld = eintrag.leser().feld();
        String art = switch (feld) {
            case FELD_MOTOR_STEHT -> BiogasBefundRegel.ART_MOTOR_STEHT;
            case FELD_MOTOR_STEHT_OHNE_GRUND -> BiogasBefundRegel.ART_MOTOR_STEHT_OHNE_GRUND;
            case FELD_GASSPEICHER_VOLL, FELD_GASSPEICHER_VOLL_MOTOR_STEHT -> BiogasBefundRegel.ART_GASSPEICHER_VOLL;
            case FELD_GASSPEICHER_FAST_LEER -> BiogasBefundRegel.ART_GASSPEICHER_FAST_LEER;
            case FELD_SAMMELSTOERUNG -> BiogasBefundRegel.ART_SAMMELSTOERUNG;
            default -> throw new IllegalArgumentException("BiogasBefundWerteLeser: unbekanntes Feld '" + feld + "'");
        };
        boolean nurMitMotor = FELD_GASSPEICHER_VOLL_MOTOR_STEHT.equals(feld);
        List<Befund> alle = repo.offene(bezug.id(), Instant.EPOCH).stream().filter(b -> art.equals(b.art())).toList();
        Instant frisch = jetzt.minus(BiogasBefundDienst.VERALTET_NACH);
        List<Befund> offene = alle.stream().filter(b -> !b.bewertetAm().isBefore(frisch)
                && (!nurMitMotor || b.motorSteht())).toList();
        if (!offene.isEmpty()) {
            Instant messzeit = offene.stream().map(Befund::bewertetAm).max(Instant::compareTo).orElse(jetzt);
            return Lesung.zustand(zustand(feld), messzeit, satz(feld, offene));
        }
        if (!alle.isEmpty() && (!nurMitMotor || alle.stream().anyMatch(Befund::motorSteht))) {
            // Seit Stunden nicht bewertet: das ist keine Entwarnung. Ein Befund endet nur, wenn der Dienst den Motor
            // laufen oder den Gasspeicher unter der Grenze sieht.
            return Lesung.unbekannt();
        }
        LageDto l = lage == null ? null : lage.fuer(bezug.id());
        if (l == null || !BiogasBefundDienst.LAGE_AKTUELL.equals(l.zustand())) {
            return Lesung.unbekannt();
        }
        return Lesung.zustand(OK, jetzt);
    }

    static String zustand(String feld) {
        return switch (feld) {
            case FELD_MOTOR_STEHT_OHNE_GRUND -> "steht_ohne_grund";
            case FELD_GASSPEICHER_VOLL_MOTOR_STEHT -> "voll_motor_steht";
            case FELD_GASSPEICHER_VOLL -> "voll";
            case FELD_GASSPEICHER_FAST_LEER -> "fast_leer";
            case FELD_MOTOR_STEHT -> "steht";
            default -> FELD_SAMMELSTOERUNG;
        };
    }

    String satz(String feld, List<Befund> befunde) {
        Befund erster = befunde.get(0);
        switch (feld) {
            case FELD_MOTOR_STEHT, FELD_MOTOR_STEHT_OHNE_GRUND -> {
                boolean mehrere = befunde.size() > 1;
                StringBuilder s = new StringBuilder(aufzaehlen(befunde.stream().map(Befund::einheitName).toList()))
                        .append(mehrere ? " stehen" : " steht").append(" seit ").append(UHR.format(erster.seit()))
                        .append(" Uhr");
                if (FELD_MOTOR_STEHT.equals(feld)) {
                    s.append(", obwohl Gas da ist");
                    if (erster.fuellstandPct() != null) {
                        s.append(" (Gasspeicher ").append(zahl(erster.fuellstandPct())).append(" %)");
                    }
                    s.append('.');
                } else {
                    s.append(" ohne erkannten Grund. VoltPilot liegt kein Gasspeicher-Signal vor.");
                }
                double kwh = 0;
                boolean bekannt = true;
                for (Befund b : befunde) {
                    bekannt &= b.verlustKwh() != null;
                    kwh += b.verlustKwh() == null ? 0 : b.verlustKwh();
                }
                if (bekannt) {
                    s.append(" Bisher fehlen etwa ").append(zahl(kwh)).append(" kWh Strom.");
                }
                return s.toString();
            }
            case FELD_GASSPEICHER_VOLL, FELD_GASSPEICHER_VOLL_MOTOR_STEHT -> {
                StringBuilder s = new StringBuilder("Der Gasspeicher steht bei ")
                        .append(zahl(erster.fuellstandPct())).append(" %");
                if (erster.vollInMin() != null) {
                    s.append(" und steigt; er ist in etwa ").append(dauer(erster.vollInMin())).append(" voll");
                }
                s.append('.');
                if (erster.motorSteht()) {
                    s.append(" Ein Motor steht, das Gas wird nicht verbraucht.");
                }
                return s.toString();
            }
            case FELD_GASSPEICHER_FAST_LEER -> {
                return "Der Gasspeicher liegt seit " + UHR.format(erster.seit()) + " Uhr unter "
                        + zahl(BiogasBefundRegel.LEER_PROZENT) + " % (jetzt " + zahl(erster.fuellstandPct()) + " %).";
            }
            default -> {
                return "Die Anlagensteuerung meldet seit " + UHR.format(erster.seit()) + " Uhr eine Sammelstörung.";
            }
        }
    }

    /** „40 Minuten", „2 Stunden", „2,5 Stunden". */
    static String dauer(int minuten) {
        if (minuten < 60) {
            return minuten + " Minuten";
        }
        double h = Math.round(minuten / 30.0) / 2.0;
        return zahl(h) + (h == 1 ? " Stunde" : " Stunden");
    }

    private static String zahl(Double v) {
        return v == null ? "?" : zahl((double) v);
    }

    private static String zahl(double v) {
        NumberFormat f = NumberFormat.getNumberInstance(Locale.GERMANY);
        f.setMaximumFractionDigits(v < 10 ? 1 : 0);
        f.setMinimumFractionDigits(0);
        return f.format(v);
    }

    private static String aufzaehlen(List<String> l) {
        return l.size() == 1 ? l.get(0)
                : String.join(", ", l.subList(0, l.size() - 1)) + " und " + l.get(l.size() - 1);
    }
}
