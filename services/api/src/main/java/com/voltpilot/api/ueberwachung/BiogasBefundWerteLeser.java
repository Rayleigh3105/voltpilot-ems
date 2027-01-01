package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.biogas.BiogasBild;
import com.voltpilot.api.biogasbefund.BiogasBefundDienst;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.biogasbefund.BiogasBefundRegel;
import com.voltpilot.api.biogasbefund.BiogasBehaelterRegel;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository.Befund;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenService;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.web.dto.LageDto;
import java.text.NumberFormat;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Der {@code biogas_befund}-Leser (VOE-293 Teil bhkw-befunde): macht den Befund des {@link BiogasBefundDienst} zur
 * Wertart der Überwachung. Bezug ist die Anlage; zehn Felder, eins je Meldung. Der Zustand ist {@code ok}, sobald die
 * Lage „aktuell" sagt und kein Befund offen ist - bei Druck, Fackel und Gas zusätzlich nur mit frischem Wert des
 * Biogas-Bilds (bei Gas auch einer Analyse, die nicht älter als zwei Stunden ist) - sonst ist der Wert UNBEKANNT, nie
 * „ok": eine Datenlücke ist keine Entwarnung. Der Satz der Meldung nennt den Motor oder den Gasspeicher, seit wann, den Verlust in kWh und, wo er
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
    public static final String FELD_UEBERDRUCK = "ueberdruck";
    public static final String FELD_UNTERDRUCK = "unterdruck";
    public static final String FELD_FACKEL = "fackel";
    public static final String FELD_GASQUALITAET = "gasqualitaet";
    public static final String FELD_BEHAELTER_ZU_WARM = "behaelter_zu_warm";
    public static final String FELD_BEHAELTER_ZU_KALT = "behaelter_zu_kalt";
    public static final String FELD_BEHAELTER_FAST_VOLL = "behaelter_fast_voll";
    public static final String FELD_ANTRIEB_GESTOERT = "antrieb_gestoert";
    public static final String FELD_ANTRIEB_STEHT_LANG = "antrieb_steht_lang";
    public static final String OK = "ok";
    private static final String ANALYSE_ALTER = "biogas.gas.analyse_alter_s";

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

    private GeraeteMeldungenRepository komponenten;
    private GeraeteMeldungenService meldungen;
    private AnlagensteuerungRepository steuerungen;

    /** Die Motorsteuerung nennt die Ursache eines stehenden Motors; ohne sie bleibt der Satz wie er war. */
    @Autowired(required = false)
    void setMotorMeldungen(GeraeteMeldungenRepository komponenten, GeraeteMeldungenService meldungen,
            AnlagensteuerungRepository steuerungen) {
        this.komponenten = komponenten;
        this.meldungen = meldungen;
        this.steuerungen = steuerungen;
    }

    /**
     * Was die Motorsteuerung zu den stehenden Motoren meldet, je Motor der Titel der Störung aus der Tabelle des
     * Servers (dieselbe Zeile wie „Das Gerät meldet“ auf der Motorseite). Ein Motor ohne anliegende Störung, ohne frische
     * Probe oder ohne bekannte Einheit bekommt keine Ursache: VoltPilot rät nie.
     */
    private Map<Integer, String> ursachen(UUID siteId, Instant jetzt) {
        if (komponenten == null || meldungen == null || steuerungen == null) {
            return Map.of();
        }
        Map<Integer, String> out = new LinkedHashMap<>();
        try {
            // Die TE-Nummern zweier Steuerungen sind nicht zu unterscheiden: nur die Steuerung, die der Befund bewertet.
            var bewertet = BiogasBefundDienst.ersteMitMotor(steuerungen, siteId);
            if (bewertet == null) {
                return Map.of();
            }
            for (GeraeteMeldungenRepository.Komponente k
                    : komponenten.komponenten(siteId, Set.of(GeraeteMeldungenRepository.MOTOR_FAMILIE))) {
                if (!k.entityId().equals(bewertet.entityId())) {
                    continue;
                }
                for (GeraeteMeldungenService.Zeile z : meldungen.lesenAktuell(k.deviceId(), k.entityId(), jetzt).aktuell()) {
                    if ("stoerung".equals(z.lage()) && z.einheit() != null && z.titel() != null) {
                        out.putIfAbsent(z.einheit(), z.titel());
                    }
                }
            }
        } catch (RuntimeException e) {
            return Map.of();
        }
        return out;
    }

    /** Grundlage der Aussaat der Biogas-Meldungen ab Werk. */
    List<UUID> anlagenMitBhkw() {
        return repo.anlagenMitBhkw();
    }

    /**
     * Grundlage der Aussaat der Meldungen zu Behältern und Antrieben: nur Anlagen mit einem BHKW-Motor, deren
     * Steuerung irgendeinen Behälter beziehungsweise Antrieb des Biogas-Bilds gesendet hat. Eine Anlage ohne Behälter bekäme
     * sonst eine Meldung, die nie etwas anderes als „unbekannt“ sagen kann.
     */
    List<UUID> anlagenMitBehaeltern(String feld) {
        boolean antrieb = feld.startsWith("antrieb");
        int max = antrieb ? BiogasBild.MAX_ANTRIEBE : BiogasBild.MAX_BEHAELTER;
        List<UUID> mitBhkw = repo.anlagenMitBhkw();
        return java.util.stream.IntStream.rangeClosed(1, max)
                .mapToObj(n -> repo.anlagenMitPunkt("biogas." + (antrieb ? "a" : "b") + "[" + n + "].art"))
                .flatMap(List::stream).distinct().filter(mitBhkw::contains).toList();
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
            case FELD_UEBERDRUCK -> BiogasBefundRegel.ART_UEBERDRUCK;
            case FELD_UNTERDRUCK -> BiogasBefundRegel.ART_UNTERDRUCK;
            case FELD_FACKEL -> BiogasBefundRegel.ART_FACKEL;
            case FELD_GASQUALITAET -> BiogasBefundRegel.ART_GASQUALITAET;
            case FELD_BEHAELTER_ZU_WARM -> BiogasBefundRegel.ART_BEHAELTER_ZU_WARM;
            case FELD_BEHAELTER_ZU_KALT -> BiogasBefundRegel.ART_BEHAELTER_ZU_KALT;
            case FELD_BEHAELTER_FAST_VOLL -> BiogasBefundRegel.ART_BEHAELTER_FAST_VOLL;
            case FELD_ANTRIEB_GESTOERT -> BiogasBefundRegel.ART_ANTRIEB_GESTOERT;
            case FELD_ANTRIEB_STEHT_LANG -> BiogasBefundRegel.ART_ANTRIEB_STEHT_LANG;
            default -> throw new IllegalArgumentException("BiogasBefundWerteLeser: unbekanntes Feld '" + feld + "'");
        };
        boolean nurMitMotor = FELD_GASSPEICHER_VOLL_MOTOR_STEHT.equals(feld);
        List<Befund> alle = repo.offene(bezug.id(), Instant.EPOCH).stream().filter(b -> art.equals(b.art()))
                .filter(b -> bezug.ding() == null
                        || bezug.ding().equals(Dinge.schluessel(Fertigmeldungen.MOTOR, b.einheitNr())))
                .toList();
        Instant frisch = jetzt.minus(BiogasBefundDienst.VERALTET_NACH);
        List<Befund> offene = alle.stream().filter(b -> !b.bewertetAm().isBefore(frisch)
                && (!nurMitMotor || b.motorSteht())).toList();
        if (!offene.isEmpty()) {
            Instant messzeit = offene.stream().map(Befund::bewertetAm).max(Instant::compareTo).orElse(jetzt);
            return Lesung.zustand(zustand(feld), messzeit, satz(feld, offene, jetzt))
                    .seit(offene.stream().map(Befund::seit).min(Instant::compareTo).orElse(null));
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
        String beleg = beleg(bezug.id(), feld);
        if (beleg != null) {
            // Das Biogas-Bild ist ein eigener Bereich der Steuerung: ohne frischen Wert (Bild nicht gelesen, Gültig-Bit
            // 0) weiß VoltPilot nichts, und unbekannt ist kein „in Ordnung".
            BiogasBefundRepository.Probe probe = repo.letzterWert(bezug.id(), beleg);
            if (probe == null || probe.zeit().isBefore(jetzt.minusSeconds(BiogasBefundDienst.gasFrischeS(beleg)))) {
                return Lesung.unbekannt();
            }
        }
        if (lernt(bezug.id(), feld, jetzt)) {
            // Die Probewoche: solange VoltPilot den üblichen Bereich noch lernt, bewertet es nichts und sagt nicht „in Ordnung“.
            return Lesung.unbekannt();
        }
        if (FELD_GASQUALITAET.equals(feld)) {
            // Eine Analyse über zwei Stunden bewertet der Dienst nicht; dann ist der Zustand unbekannt, nicht „ok".
            BiogasBefundRepository.Probe alter = repo.letzterWert(bezug.id(), ANALYSE_ALTER);
            if (alter == null || alter.zahl() == null
                    || alter.zeit().isBefore(jetzt.minusSeconds(BiogasBefundDienst.gasFrischeS(ANALYSE_ALTER)))
                    || alter.zahl() > BiogasBefundRegel.ANALYSE_MAX_ALTER_S) {
                return Lesung.unbekannt();
            }
        }
        return Lesung.zustand(OK, jetzt);
    }

    /** Ob die Messreihe, an der sich die Art misst, jünger als die Lernzeit ist (Temperatur, Stillstand). */
    private boolean lernt(UUID siteId, String feld, Instant jetzt) {
        String punkt = switch (feld) {
            case FELD_BEHAELTER_ZU_WARM, FELD_BEHAELTER_ZU_KALT -> erster(siteId, "biogas.b[%d].temperatur",
                    BiogasBild.MAX_BEHAELTER);
            case FELD_ANTRIEB_STEHT_LANG -> erster(siteId, "biogas.a[%d].zustand", BiogasBild.MAX_ANTRIEBE);
            default -> null;
        };
        if (punkt == null) {
            return false;
        }
        Instant erste = repo.ersteProbe(siteId, punkt);
        return erste == null || erste.isAfter(jetzt.minus(java.time.Duration.ofDays(BiogasBehaelterRegel.LERNEN_TAGE)));
    }

    /**
     * Der erste Behälter oder Antrieb, der diesen Punkt je gesendet hat; sonst Nummer 1. Sendet der erste Behälter
     * keine Temperatur, stünde die Art sonst für immer auf „unbekannt“.
     */
    private String erster(UUID siteId, String muster, int max) {
        for (int n = 1; n <= max; n++) {
            String punkt = String.format(muster, n);
            if (repo.ersteProbe(siteId, punkt) != null) {
                return punkt;
            }
        }
        return String.format(muster, 1);
    }

    /** Der Punkt des Biogas-Bilds, ohne dessen frischen Wert die Art nicht „in Ordnung" sagen darf; {@code null} bei den Arten aus dem Erzeuger-Bild. */
    private String beleg(UUID siteId, String feld) {
        return switch (feld) {
            case FELD_BEHAELTER_ZU_WARM, FELD_BEHAELTER_ZU_KALT -> erster(siteId, "biogas.b[%d].temperatur",
                    BiogasBild.MAX_BEHAELTER);
            case FELD_BEHAELTER_FAST_VOLL -> erster(siteId, "biogas.b[%d].fuellstand", BiogasBild.MAX_BEHAELTER);
            case FELD_ANTRIEB_GESTOERT, FELD_ANTRIEB_STEHT_LANG -> erster(siteId, "biogas.a[%d].zustand",
                    BiogasBild.MAX_ANTRIEBE);
            default -> beleg(feld);
        };
    }

    static String beleg(String feld) {
        return switch (feld) {
            case FELD_UEBERDRUCK, FELD_UNTERDRUCK -> "biogas.gas.gas_bits";
            case FELD_FACKEL -> "biogas.gas.fackel";
            case FELD_GASQUALITAET -> "biogas.gas.methan";
            default -> null;
        };
    }

    static String zustand(String feld) {
        return switch (feld) {
            case FELD_MOTOR_STEHT_OHNE_GRUND -> "steht_ohne_grund";
            case FELD_GASSPEICHER_VOLL_MOTOR_STEHT -> "voll_motor_steht";
            case FELD_GASSPEICHER_VOLL -> "voll";
            case FELD_GASSPEICHER_FAST_LEER -> "fast_leer";
            case FELD_MOTOR_STEHT -> "steht";
            case FELD_UEBERDRUCK, FELD_UNTERDRUCK -> feld;
            case FELD_FACKEL -> "brennt";
            case FELD_GASQUALITAET -> "nicht_in_ordnung";
            case FELD_BEHAELTER_ZU_WARM -> "zu_warm";
            case FELD_BEHAELTER_ZU_KALT -> "zu_kalt";
            case FELD_BEHAELTER_FAST_VOLL -> "fast_voll";
            case FELD_ANTRIEB_GESTOERT -> "gestoert";
            case FELD_ANTRIEB_STEHT_LANG -> "steht_lang";
            default -> FELD_SAMMELSTOERUNG;
        };
    }

    String satz(String feld, List<Befund> befunde) {
        return satz(feld, befunde, null);
    }

    String satz(String feld, List<Befund> befunde, Instant jetzt) {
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
                if (jetzt != null) {
                    Map<Integer, String> grund = ursachen(erster.siteId(), jetzt);
                    List<String> meldet = new java.util.ArrayList<>();
                    for (Befund b : befunde) {
                        String u = b.einheitNr() == null ? null : grund.get(b.einheitNr());
                        if (u != null) {
                            meldet.add((befunde.size() > 1 ? b.einheitName() : "Der Motor") + " meldet „" + u + "“");
                        }
                    }
                    if (!meldet.isEmpty()) {
                        s.append(' ').append(String.join(", ", meldet)).append('.');
                    }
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
            case FELD_UEBERDRUCK, FELD_UNTERDRUCK -> {
                String wort = FELD_UEBERDRUCK.equals(feld) ? "Überdruck" : "Unterdruck";
                Double mbar = erster.zahlen().druckMbar();
                return "Die Anlage meldet seit " + UHR.format(erster.seit()) + " Uhr " + wort + " im Gassystem"
                        + (mbar == null ? "." : " (Druck im Gasspeicher " + zahl(mbar) + " mbar).");
            }
            case FELD_FACKEL -> {
                Double h = erster.zahlen().fackelStunden();
                return "Die Fackel brennt seit " + UHR.format(erster.seit()) + " Uhr."
                        + (h == null ? "" : " Zählerstand: " + zahl1(h) + " Fackelstunden.");
            }
            case FELD_GASQUALITAET -> {
                return gasSatz(erster);
            }
            case FELD_BEHAELTER_ZU_WARM, FELD_BEHAELTER_ZU_KALT -> {
                List<String> teile = befunde.stream().map(BiogasBefundWerteLeser::temperaturTeil).toList();
                return aufzaehlen(teile) + (befunde.size() > 1 ? " sind" : " ist") + " seit " + UHR.format(erster.seit())
                        + " Uhr " + (FELD_BEHAELTER_ZU_WARM.equals(feld) ? "zu warm" : "zu kalt") + ".";
            }
            case FELD_BEHAELTER_FAST_VOLL -> {
                List<String> teile = befunde.stream().map(b -> b.einheitName() + " (" + zahl(b.fuellstandPct())
                        + " %" + (b.vollInMin() == null ? "" : ", voll in etwa " + tage(b.vollInMin())) + ")").toList();
                return aufzaehlen(teile) + (befunde.size() > 1 ? " sind" : " ist") + " fast voll.";
            }
            case FELD_ANTRIEB_GESTOERT -> {
                return aufzaehlen(befunde.stream().map(Befund::einheitName).toList())
                        + (befunde.size() > 1 ? " melden" : " meldet") + " seit " + UHR.format(erster.seit())
                        + " Uhr eine Störung.";
            }
            case FELD_ANTRIEB_STEHT_LANG -> {
                List<String> teile = befunde.stream().map(b -> b.einheitName() + (b.zahlen().dauerMin() == null ? ""
                        : " (" + dauer(b.zahlen().dauerMin()) + (b.zahlen().ueblichMaxMin() == null ? ""
                                : ", sonst längstens " + dauer(b.zahlen().ueblichMaxMin())) + ")")).toList();
                return aufzaehlen(teile) + (befunde.size() > 1 ? " stehen" : " steht") + " seit "
                        + UHR.format(erster.seit()) + " Uhr, länger als in den letzten 7 Tagen.";
            }
            default -> {
                return "Die Anlagensteuerung meldet seit " + UHR.format(erster.seit()) + " Uhr eine Sammelstörung.";
            }
        }
    }

    /** „Fermenter (44,1 °C, üblich 41,5 bis 42,2 °C)“; ein unbekannter Wert wird nicht genannt. */
    private static String temperaturTeil(Befund b) {
        BiogasBefundRepository.Zahlen z = b.zahlen();
        List<String> in = new java.util.ArrayList<>();
        if (z.temperaturC() != null) {
            in.add(temp(z.temperaturC()) + " °C");
        }
        if (z.ueblichVonC() != null && z.ueblichBisC() != null) {
            in.add("üblich " + temp(z.ueblichVonC()) + " bis " + temp(z.ueblichBisC()) + " °C");
        }
        return b.einheitName() + (in.isEmpty() ? "" : " (" + String.join(", ", in) + ")");
    }

    /** „20 Tagen“, „1 Tag“ aus Minuten. */
    static String tage(int minuten) {
        long t = Math.max(1, Math.round(minuten / 1440.0));
        return t + (t == 1 ? " Tag" : " Tagen");
    }

    /** Nennt nur die Werte, die außerhalb stehen, mit ihrer Grenze; ein unbekannter Wert wird nicht genannt. */
    private static String gasSatz(Befund b) {
        BiogasBefundRepository.Zahlen z = b.zahlen();
        List<String> teile = new java.util.ArrayList<>();
        String gruende = z.gruende() == null ? "" : z.gruende();
        // Ein offener Befund bleibt, bis der Wert die Rückkehrgrenze erreicht: liegt er schon wieder innerhalb der
        // Öffnungsgrenze, nennt der Satz die Rückkehrgrenze und nicht die Grenze, die er nicht mehr verletzt.
        if (gruende.contains("h2s") && z.h2sPpm() != null) {
            String grenze = "";
            if (z.h2sGrenzePpm() != null) {
                grenze = z.h2sPpm() > z.h2sGrenzePpm()
                        ? " (Motorgrenze " + z.h2sGrenzePpm() + " ppm, seit über einer Stunde)"
                        : " (Motorgrenze " + z.h2sGrenzePpm() + " ppm, wieder in Ordnung bis "
                                + zahl(z.h2sGrenzePpm() * BiogasBefundRegel.H2S_SCHLIESSEN_ANTEIL) + " ppm)";
            }
            teile.add("Schwefelwasserstoff " + zahl(z.h2sPpm()) + " ppm" + grenze);
        }
        if (gruende.contains("methan") && z.methanPct() != null) {
            teile.add("Methan " + zahl1(z.methanPct()) + " % ("
                    + (z.methanPct() < BiogasBefundRegel.METHAN_MIN_PROZENT
                            ? "unter " + zahl(BiogasBefundRegel.METHAN_MIN_PROZENT)
                            : "wieder in Ordnung ab " + zahl(BiogasBefundRegel.METHAN_SCHLIESSEN_PROZENT)) + " %)");
        }
        if (gruende.contains("sauerstoff") && z.sauerstoffPct() != null) {
            teile.add("Sauerstoff " + zahl2(z.sauerstoffPct()) + " % ("
                    + (z.sauerstoffPct() > BiogasBefundRegel.SAUERSTOFF_MAX_PROZENT
                            ? "über " + zahl(BiogasBefundRegel.SAUERSTOFF_MAX_PROZENT)
                            : "wieder in Ordnung bis " + zahl(BiogasBefundRegel.SAUERSTOFF_SCHLIESSEN_PROZENT)) + " %)");
        }
        return "Das Biogas ist seit " + UHR.format(b.seit()) + " Uhr nicht in Ordnung"
                + (teile.isEmpty() ? "." : ": " + aufzaehlen(teile) + ".");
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

    /** Eine Nachkommastelle auch ab 10: bei Methan würde 44,6 sonst als „45" neben der Grenze 45 stehen. */
    private static String zahl1(double v) {
        NumberFormat f = NumberFormat.getNumberInstance(Locale.GERMANY);
        f.setMaximumFractionDigits(1);
        f.setMinimumFractionDigits(0);
        return f.format(v);
    }

    /** Temperaturen immer mit einer Stelle: der Fühler löst 0,1 °C auf, „44 °C" neben „41,5 bis 42,5" läse sich wie eine ganze Zahl. */
    private static String temp(double v) {
        NumberFormat f = NumberFormat.getNumberInstance(Locale.GERMANY);
        f.setMaximumFractionDigits(1);
        f.setMinimumFractionDigits(1);
        return f.format(v);
    }

    /** Zwei Nachkommastellen: Sauerstoff löst auf 0,01 % auf, 1,04 % darf nicht als „1" neben der Grenze 1 stehen. */
    private static String zahl2(double v) {
        NumberFormat f = NumberFormat.getNumberInstance(Locale.GERMANY);
        f.setMaximumFractionDigits(2);
        f.setMinimumFractionDigits(0);
        return f.format(v);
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
