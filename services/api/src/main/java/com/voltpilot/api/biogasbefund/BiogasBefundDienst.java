package com.voltpilot.api.biogasbefund;

import com.voltpilot.api.biogas.BiogasBild;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Eimer;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Jungster;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.erzeuger.EinheitName;
import com.voltpilot.api.erzeuger.ErzeugerRegisterbild;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.GeraetRepository.Teil;
import com.voltpilot.api.web.dto.LageDto;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.DoublePredicate;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Der Biogas-Befund-Dienst (VOE-293 Teile bhkw-befunde und biogas-befunde): bewertet je Anlage mit BHKW-Motor das
 * Erzeuger-Registerbild v1 - Motor steht, Gasspeicher voll oder fast leer, Sammelstörung - und das Biogas-Bild
 * (Über- und Unterdruck, Fackel, Gasqualität; {@link #gasBefunde}) und hält das Ergebnis in {@code biogas_befund}. Ein
 * Lauf gilt dem Kundenbereich des {@link TenantContext} (den {@link BiogasBefundLaeufer} setzt) und läuft jede Minute.
 *
 * <p>Den Datenstand liest der Dienst aus der Lage der Anlage ({@link LageDienst}) und aus dem Alter jedes Werts (zwei
 * Takte seines Felds, {@link ErzeugerRegisterbild#aktuellBisS}; beim Biogas-Bild {@link #gasFrischeS}): ist die Lage
 * nicht „aktuell" oder fehlt ein Wert, wird
 * nichts bewertet und nichts geschlossen - eine Datenlücke wird nie zum Fehler und nie zur Entwarnung. Der Dienst
 * schreibt nichts an die Steuerung und gibt keine Sicherheitsaussage ab.
 *
 * <p>Grenze: hängen mehrere Anlagensteuerungen an einer Anlage, bewertet der Dienst die erste mit einem BHKW-Motor; die
 * TE-Nummern zweier Steuerungen wären sonst nicht zu unterscheiden.
 */
@Service
public class BiogasBefundDienst {

    private static final Logger log = LoggerFactory.getLogger(BiogasBefundDienst.class);

    /** Der Takt des Dienstes. */
    public static final Duration TAKT = Duration.ofMinutes(1);
    /** So lange gilt ein Befund ohne neue Bestätigung als aktuell; danach liest ihn die Meldung als unbekannt (nie als erledigt). */
    public static final Duration VERALTET_NACH = Duration.ofHours(6);
    public static final String LAGE_AKTUELL = "aktuell";
    public static final String EINHEIT_MOTOR = "bhkw_motor";
    /** Die Reihen reichen bis zum Trendfenster des Gasspeichers zurück. */
    static final int RUECKBLICK_MIN = BiogasBefundRegel.TREND_MINUTEN + 5;
    /** Die Reihen des Biogas-Bilds reichen bis zur Stunde des Schwefelwasserstoffs zurück. */
    static final int RUECKBLICK_GAS_MIN = BiogasBefundRegel.H2S_MINUTEN + 5;
    static final String P = "biogas.gas.";

    private final BiogasBefundRepository repo;
    private final AnlagensteuerungRepository steuerungen;
    private final LageDienst lage;

    public BiogasBefundDienst(BiogasBefundRepository repo, AnlagensteuerungRepository steuerungen, LageDienst lage) {
        this.repo = repo;
        this.steuerungen = steuerungen;
        this.lage = lage;
    }

    /** Ein Lauf für den Kundenbereich im {@link TenantContext}; wirft nie je Anlage. */
    public void lauf(Instant jetzt) {
        UUID mandant = TenantContext.get();
        for (UUID siteId : repo.anlagenMitBhkw()) {
            try {
                anlage(mandant, siteId, jetzt);
            } catch (RuntimeException e) {
                log.warn("Biogas-Befunde: Anlage {} übersprungen: {}", siteId, e.toString());
            }
        }
    }

    /** Die aktuellen Werte einer Steuerung (Punktschlüssel → Zahl) und ihre Minutenreihen. */
    private static final class Bild {
        final Map<String, Double> jetzt = new HashMap<>();
        final Map<String, Map<Instant, Double>> reihen = new HashMap<>();
        final Instant minute;

        Bild(Instant minute) {
            this.minute = minute;
        }

        Long ganz(String key) {
            Double d = jetzt.get(key);
            return d == null ? null : d.longValue();
        }

        Integer zahlI(String key) {
            Double d = jetzt.get(key);
            return d == null ? null : d.intValue();
        }

        /** Der Wert am Ende der letzten {@code minuten} vollen Minuten, älteste zuerst; {@code null} = fehlt. */
        List<Double> reihe(String key, int minuten) {
            Map<Instant, Double> r = reihen.getOrDefault(key, Map.of());
            List<Double> out = new ArrayList<>(minuten);
            for (int k = minuten; k >= 1; k--) {
                out.add(r.get(minute.minus(k, ChronoUnit.MINUTES)));
            }
            return out;
        }
    }

    private void anlage(UUID mandant, UUID siteId, Instant jetzt) {
        LageDto l = lage == null ? null : lage.fuer(siteId);
        if (l == null || !LAGE_AKTUELL.equals(l.zustand())) {
            return;
        }
        Steuerung s = ersteMitMotor(steuerungen, siteId);
        if (s == null) {
            return;
        }
        List<Teil> motoren = steuerungen.einheiten(s.geraetId()).stream()
                .filter(t -> EINHEIT_MOTOR.equals(t.einheitArt()) && t.teNr() != null).toList();
        if (!motoren.isEmpty()) {
            steuerung(mandant, siteId, s, motoren, jetzt);
        }
    }

    /** Die Steuerung, die der Dienst bewertet: die erste der Anlage mit einem BHKW-Motor; Lage und Ursache lesen dieselbe. */
    public static Steuerung ersteMitMotor(AnlagensteuerungRepository steuerungen, UUID siteId) {
        for (Steuerung s : steuerungen.steuerungen(siteId)) {
            if (steuerungen.einheiten(s.geraetId()).stream()
                    .anyMatch(t -> EINHEIT_MOTOR.equals(t.einheitArt()) && t.teNr() != null)) {
                return s;
            }
        }
        return null;
    }

    private Bild lesen(UUID mandant, Steuerung s, List<Teil> motoren, int teAnzahl, Instant jetzt) {
        Instant minute = jetzt.truncatedTo(ChronoUnit.MINUTES);
        Bild b = new Bild(minute);
        for (Jungster j : steuerungen.juengste(mandant, s.entityId(), ErzeugerRegisterbild.punkte(teAnzahl))) {
            if (j.zeit() != null && j.zahl() != null && "good".equals(j.qualitaet())
                    && !j.zeit().isBefore(jetzt.minusSeconds(ErzeugerRegisterbild.aktuellBisS(j.pointKey())))) {
                b.jetzt.put(j.pointKey(), j.zahl().doubleValue());
            }
        }
        List<String> keys = new ArrayList<>(List.of("erzeuger.a.speicher_fuellstand", "erzeuger.a.a_bits"));
        motoren.forEach(t -> keys.add("erzeuger.te[" + t.teNr() + "].t_zustand"));
        for (Eimer e : steuerungen.verlauf(mandant, s.entityId(), keys, minute.minus(RUECKBLICK_MIN, ChronoUnit.MINUTES),
                minute, 1, false)) {
            BigDecimal last = e.last();
            if (last != null) {
                b.reihen.computeIfAbsent(e.pointKey(), k -> new HashMap<>()).put(e.start(), last.doubleValue());
            }
        }
        return b;
    }

    private void steuerung(UUID mandant, UUID siteId, Steuerung s, List<Teil> motoren, Instant jetzt) {
        int teAnzahl = Math.max(steuerungen.fassung(s.geraetId())
                .map(AnlagensteuerungRepository.Fassung::teAnzahl).orElse(1),
                motoren.stream().mapToInt(Teil::teNr).max().orElse(1));
        Bild b = lesen(mandant, s, motoren, Math.min(teAnzahl, ErzeugerRegisterbild.MAX_EINHEITEN), jetzt);
        Long aGueltig = b.ganz("erzeuger.a.a_gueltig");
        Long aBits = b.ganz("erzeuger.a.a_bits");
        boolean speicherGueltig = aGueltig != null && BiogasBefundRegel.bit(aGueltig, 4);
        Double fuellstand = speicherGueltig ? b.jetzt.get("erzeuger.a.speicher_fuellstand") : null;

        boolean motorSteht = false;
        boolean zustandUnbekannt = false;
        for (Teil t : motoren) {
            String p = "erzeuger.te[" + t.teNr() + "].";
            Integer zustand = b.zahlI(p + "t_zustand");
            Long tBits = b.ganz(p + "t_bits");
            BiogasBefundRegel.Motor m = motor(b.jetzt, p, b.reihe(p + "t_zustand", BiogasBefundRegel.STEHT_MINUTEN)
                    .stream().map(d -> d == null ? null : d.intValue()).toList());
            if (zustand == null) {
                zustandUnbekannt = true;
            } else if (!BiogasBefundRegel.istLaufzustand(zustand)) {
                motorSteht = true;
            }
            BiogasBefundRegel.MotorUrteil u = BiogasBefundRegel.motorSteht(true, m);
            log.debug("Biogas-Befund {} Motor {}: grund={} steht={} laeuft={}", siteId, t.teNr(), u.grund(), u.steht(),
                    u.laeuft());
            if (u.grund() != null) {
                continue; // nicht bewertet: ein offener Befund bleibt, wie er ist
            }
            if (u.laeuft()) {
                // Nur ein gesehener Lauf schließt; beide Arten, damit kein Befund der anderen Art stehen bleibt.
                schliessen(siteId, BiogasBefundRegel.ART_MOTOR_STEHT, t.teNr(), jetzt);
                schliessen(siteId, BiogasBefundRegel.ART_MOTOR_STEHT_OHNE_GRUND, t.teNr(), jetzt);
                continue;
            }
            String name = EinheitName.von(t, null);
            // Kippt das Gassignal, bleibt der Befund der anderen Art unberührt: er altert zu „unbekannt" und hält.
            String art = u.gasDa() ? BiogasBefundRegel.ART_MOTOR_STEHT : BiogasBefundRegel.ART_MOTOR_STEHT_OHNE_GRUND;
            Instant fenster = b.minute.minus(BiogasBefundRegel.STEHT_MINUTEN, ChronoUnit.MINUTES);
            boolean gestoert = zustand == BiogasBefundRegel.ZUSTAND_STOERUNG;
            Supplier<Instant> seit = () -> {
                Instant steht = belegt(mandant, s, p + "t_zustand",
                        z -> gestoert ? z == BiogasBefundRegel.ZUSTAND_STOERUNG
                                : BiogasBefundRegel.STEHT.contains((int) z), jetzt);
                return steht == null ? fenster : ohneHalt(mandant, s, p, b.jetzt, steht, fenster, jetzt);
            };
            anwenden(mandant, siteId, art, t.teNr(), name, jetzt, u.steht(), seit, u.sollKw(), fuellstand, null, false,
                    true);
        }

        Double vorTrend = null;
        List<Double> trend = b.reihe("erzeuger.a.speicher_fuellstand", BiogasBefundRegel.TREND_MINUTEN);
        for (int i = 0; i < Math.min(3, trend.size()) && vorTrend == null; i++) {
            vorTrend = speicherGueltig ? trend.get(i) : null;
        }
        BiogasBefundRepository.Befund vollOffen = repo.offener(siteId, BiogasBefundRegel.ART_GASSPEICHER_VOLL, null);
        // Ein unbekannter Motorzustand gilt nie als „läuft": ein offener Befund behält seine Dringlichkeit.
        boolean motorFlag = motorSteht || (zustandUnbekannt && vollOffen != null && vollOffen.motorSteht());
        BiogasBefundRegel.VollUrteil v = BiogasBefundRegel.gasspeicherVoll(true,
                new BiogasBefundRegel.Speicher(fuellstand, vorTrend, vollOffen != null, motorFlag));
        if (v.grund() == null) {
            anwenden(mandant, siteId, BiogasBefundRegel.ART_GASSPEICHER_VOLL, null, null, jetzt, v.voll(),
                    belegtOder(mandant, s, "erzeuger.a.speicher_fuellstand", w -> w >= BiogasBefundRegel.VOLL_PROZENT,
                            jetzt, jetzt),
                    null, fuellstand, v.vollInMin(), v.motorSteht(), false);
        }

        List<Double> leerReihe = speicherGueltig
                ? b.reihe("erzeuger.a.speicher_fuellstand", BiogasBefundRegel.LEER_MINUTEN) : List.of();
        boolean leerOffen = repo.offener(siteId, BiogasBefundRegel.ART_GASSPEICHER_FAST_LEER, null) != null;
        BiogasBefundRegel.LeerUrteil leer = BiogasBefundRegel.gasspeicherFastLeer(true, leerReihe, leerOffen);
        if (leer.grund() == null) {
            anwenden(mandant, siteId, BiogasBefundRegel.ART_GASSPEICHER_FAST_LEER, null, null, jetzt, leer.fastLeer(),
                    belegtOder(mandant, s, "erzeuger.a.speicher_fuellstand", w -> w < BiogasBefundRegel.LEER_PROZENT,
                            b.minute.minus(BiogasBefundRegel.LEER_MINUTEN, ChronoUnit.MINUTES), jetzt),
                    null, fuellstand, null, false,
                    false);
        }

        List<Long> sammelReihe = b.reihe("erzeuger.a.a_bits", BiogasBefundRegel.SAMMEL_MINUTEN).stream()
                .map(d -> d == null ? null : d.longValue()).toList();
        BiogasBefundRegel.SammelUrteil sammel = BiogasBefundRegel.sammelstoerung(true, sammelReihe);
        if (sammel.grund() == null) {
            anwenden(mandant, siteId, BiogasBefundRegel.ART_SAMMELSTOERUNG, null, null, jetzt,
                    sammel.sammelstoerung(),
                    belegtOder(mandant, s, "erzeuger.a.a_bits", w -> BiogasBefundRegel.bit((long) w, 2),
                            b.minute.minus(BiogasBefundRegel.SAMMEL_MINUTEN, ChronoUnit.MINUTES), jetzt),
                    null, null, null, false, false);
        }
        gasBefunde(mandant, siteId, s, jetzt);
        behaelterBefunde(mandant, siteId, s, jetzt);
    }

    /** Die Eingaben der Regel aus einem Stand der Werte (Punktschlüssel → Zahl). */
    private static BiogasBefundRegel.Motor motor(Map<String, Double> werte, String p, List<Integer> minuten) {
        Integer zustand = ganzzahl(werte, p + "t_zustand");
        Integer tBits = ganzzahl(werte, p + "t_bits");
        Integer aGueltig = ganzzahl(werte, "erzeuger.a.a_gueltig");
        Integer aBits = ganzzahl(werte, "erzeuger.a.a_bits");
        return new BiogasBefundRegel.Motor(zustand, tBits == null ? null : tBits.longValue(),
                aBits == null ? null : aBits.longValue(), ganzzahl(werte, "erzeuger.wirkung.quelle_p"),
                werte.get("erzeuger.wirkung.p_grenze_w"), werte.get("erzeuger.a.p_installiert_kw"),
                tBits != null && BiogasBefundRegel.bit(tBits, 1) ? werte.get(p + "t_p_soll_w") : null,
                aGueltig != null && BiogasBefundRegel.bit(aGueltig, 4) ? werte.get("erzeuger.a.speicher_fuellstand")
                        : null,
                minuten);
    }

    private static Integer ganzzahl(Map<String, Double> werte, String key) {
        Double d = werte.get(key);
        return d == null ? null : d.intValue();
    }

    /**
     * Der Beginn des Stillstands ohne die Zeit, in der etwas den Motor gehalten hat: die Regel beurteilt jeden Stand
     * seit {@code steht} wie den aktuellen, nach ihrem letzten Nein beginnt der Stillstand neu. Ein Wert ohne ältere
     * Probe gilt wie heute. Ohne Halt reicht der Beginn mindestens bis {@code fenster}.
     */
    private Instant ohneHalt(UUID mandant, Steuerung s, String p, Map<String, Double> heute, Instant steht,
            Instant fenster, Instant jetzt) {
        List<BiogasBefundRepository.PunktProbe> proben = repo.proben(mandant, s.entityId(),
                List.of(p + "t_zustand", p + "t_bits", p + "t_p_soll_w", "erzeuger.a.a_bits", "erzeuger.a.a_gueltig",
                        "erzeuger.a.speicher_fuellstand", "erzeuger.wirkung.quelle_p", "erzeuger.wirkung.p_grenze_w",
                        "erzeuger.a.p_installiert_kw"),
                steht.minusSeconds(BiogasBefundRepository.LUECKE_MIN * 60L), jetzt);
        Map<String, Double> werte = new HashMap<>(heute);
        Instant seit = steht;
        boolean gehalten = false;
        for (int i = 0; i < proben.size(); i++) {
            BiogasBefundRepository.PunktProbe probe = proben.get(i);
            werte.put(probe.pointKey(), probe.wert());
            // Erst mit allen Werten desselben Zeitpunkts urteilen.
            if (probe.zeit().isBefore(steht)
                    || i + 1 < proben.size() && proben.get(i + 1).zeit().equals(probe.zeit())) {
                continue;
            }
            Integer zustand = ganzzahl(werte, p + "t_zustand");
            BiogasBefundRegel.MotorUrteil u = BiogasBefundRegel.motorSteht(true,
                    motor(werte, p, Collections.nCopies(BiogasBefundRegel.STEHT_MINUTEN, zustand)));
            if (u.grund() != null) {
                seit = null;
                gehalten = true;
            } else if (seit == null) {
                seit = probe.zeit();
            }
        }
        if (!gehalten) {
            return frueher(steht, fenster);
        }
        return seit == null ? jetzt : seit;
    }

    /**
     * Die Befunde aus dem Biogas-Bild (Druck, Fackel, Gasqualität) einer Steuerung. Das Bild ist ein eigener Bereich
     * der Steuerung: liest die Box es nicht oder meldet die Steuerung einen Wert nicht gültig, gibt es kein Sample, und
     * der jeweilige Befund wird nicht bewertet - ein offener bleibt, wie er ist.
     */
    private void gasBefunde(UUID mandant, UUID siteId, Steuerung s, Instant jetzt) {
        Instant minute = jetzt.truncatedTo(ChronoUnit.MINUTES);
        Bild b = new Bild(minute);
        List<String> keys = new ArrayList<>();
        BiogasBild.FELDER.stream().filter(f -> "gas".equals(f.abschnitt())).forEach(f -> keys.add(f.punkt(0)));
        for (Jungster j : steuerungen.juengste(mandant, s.entityId(), keys)) {
            if (j.zeit() != null && j.zahl() != null && "good".equals(j.qualitaet())
                    && !j.zeit().isBefore(jetzt.minusSeconds(gasFrischeS(j.pointKey())))) {
                b.jetzt.put(j.pointKey(), j.zahl().doubleValue());
            }
        }
        Integer h2sGrenze = repo.h2sGrenzePpm(s.geraetId());
        List<String> reihen = new ArrayList<>(List.of(P + "fackel", P + "methan", P + "sauerstoff"));
        if (h2sGrenze != null) {
            reihen.add(P + "schwefelwasserstoff");
        }
        for (Eimer e : steuerungen.verlauf(mandant, s.entityId(), reihen, minute.minus(RUECKBLICK_GAS_MIN, ChronoUnit.MINUTES),
                minute, 1, false)) {
            if (e.last() != null) {
                b.reihen.computeIfAbsent(e.pointKey(), k -> new HashMap<>()).put(e.start(), e.last().doubleValue());
            }
        }

        BiogasBefundRegel.DruckUrteil druck = BiogasBefundRegel.druck(true, b.ganz(P + "gas_bits"));
        if (druck.grund() == null) {
            BiogasBefundRepository.Zahlen z = new BiogasBefundRepository.Zahlen(b.jetzt.get(P + "speicherdruck"), null,
                    null, null, null, null, null);
            anwenden(mandant, siteId, BiogasBefundRegel.ART_UEBERDRUCK, null, null, jetzt, druck.ueberdruck(),
                    belegtOder(mandant, s, P + "gas_bits",
                            w -> BiogasBefundRegel.bit((long) w, BiogasBefundRegel.BIT_UEBERDRUCK), jetzt, jetzt),
                    null, null, null, false, false, z);
            anwenden(mandant, siteId, BiogasBefundRegel.ART_UNTERDRUCK, null, null, jetzt, druck.unterdruck(),
                    belegtOder(mandant, s, P + "gas_bits",
                            w -> BiogasBefundRegel.bit((long) w, BiogasBefundRegel.BIT_UNTERDRUCK), jetzt, jetzt),
                    null, null, null, false, false, z);
        }

        boolean fackelOffen = repo.offener(siteId, BiogasBefundRegel.ART_FACKEL, null) != null;
        BiogasBefundRegel.FackelUrteil fackel = BiogasBefundRegel.fackel(true,
                b.reihe(P + "fackel", BiogasBefundRegel.FACKEL_MINUTEN), fackelOffen);
        if (fackel.grund() == null) {
            anwenden(mandant, siteId, BiogasBefundRegel.ART_FACKEL, null, null, jetzt, fackel.brennt(),
                    belegtOder(mandant, s, P + "fackel", w -> w >= 0.5,
                            minute.minus(BiogasBefundRegel.FACKEL_MINUTEN - 1, ChronoUnit.MINUTES), jetzt),
                    null, null, null, false,
                    false, new BiogasBefundRepository.Zahlen(null, b.jetzt.get(P + "fackel_stunden"), null, null, null,
                            null, null));
        }

        BiogasBefundRepository.Befund gasOffen = repo.offener(siteId, BiogasBefundRegel.ART_GASQUALITAET, null);
        List<String> offeneGruende = gasOffen == null ? List.of() : offeneGruende(gasOffen);
        BiogasBefundRegel.GasUrteil gas = BiogasBefundRegel.gasqualitaet(true, new BiogasBefundRegel.Analyse(
                b.jetzt.get(P + "analyse_alter_s"), b.jetzt.get(P + "methan"), b.jetzt.get(P + "sauerstoff"),
                b.jetzt.get(P + "schwefelwasserstoff"), h2sGrenze == null ? null : h2sGrenze.doubleValue(),
                b.reihe(P + "methan", BiogasBefundRegel.GAS_MINUTEN),
                b.reihe(P + "sauerstoff", BiogasBefundRegel.GAS_MINUTEN),
                h2sGrenze == null ? List.of() : b.reihe(P + "schwefelwasserstoff", BiogasBefundRegel.H2S_MINUTEN),
                offeneGruende));
        if (gas.grund() == null) {
            List<String> gruende = new ArrayList<>();
            if (gas.h2s()) {
                gruende.add("h2s");
            }
            if (gas.methan()) {
                gruende.add("methan");
            }
            if (gas.sauerstoff()) {
                gruende.add("sauerstoff");
            }
            Instant fenster = minute.minus(gas.h2s() ? BiogasBefundRegel.H2S_MINUTEN : BiogasBefundRegel.GAS_MINUTEN,
                    ChronoUnit.MINUTES);
            Supplier<Instant> seit = () -> {
                Instant frueh = fenster;
                if (gas.h2s()) {
                    frueh = frueher(belegt(mandant, s, P + "schwefelwasserstoff", w -> w > h2sGrenze, jetzt), frueh);
                }
                if (gas.methan()) {
                    frueh = frueher(belegt(mandant, s, P + "methan",
                            w -> w < BiogasBefundRegel.METHAN_MIN_PROZENT, jetzt), frueh);
                }
                if (gas.sauerstoff()) {
                    frueh = frueher(belegt(mandant, s, P + "sauerstoff",
                            w -> w > BiogasBefundRegel.SAUERSTOFF_MAX_PROZENT, jetzt), frueh);
                }
                return frueh;
            };
            anwenden(mandant, siteId, BiogasBefundRegel.ART_GASQUALITAET, null, null, jetzt, gas.schlecht(), seit,
                    null, null, null, false, false,
                    new BiogasBefundRepository.Zahlen(null, null, b.jetzt.get(P + "methan"),
                            b.jetzt.get(P + "sauerstoff"), b.jetzt.get(P + "schwefelwasserstoff"), h2sGrenze,
                            String.join(",", gruende)));
        }
    }

    /** Der Rückblick der Minutenreihen der Stufe 2: die Strecke der Temperatur („2 h") und der Störung. */
    static final int RUECKBLICK_BEHAELTER_MIN = BiogasBehaelterRegel.TEMPERATUR_MINUTEN + 5;
    /** Das Gelernte (üblicher Bereich, Anstieg, Stillstände) bewegt sich über Stunden und kostet je Abfrage eine Woche Messwerte. */
    static final Duration GELERNT_GUELTIG = Duration.ofMinutes(5);
    /** Mindestens so viele Minutenwerte (ein Tag), bevor ein Bereich oder ein Anstieg zählt. */
    static final int MIN_PROBEN_GELERNT = 1440;
    private static final com.fasterxml.jackson.databind.ObjectMapper JSON = new com.fasterxml.jackson.databind.ObjectMapper();

    private record Gelerntes(Instant berechnet, Map<String, BiogasBefundRepository.Gelernt> bereiche,
            Map<String, BiogasBefundRepository.Anstieg> anstiege,
            Map<String, BiogasBefundRepository.Stillstaende> stillstaende) {}

    private final Map<String, Gelerntes> gelerntes = new java.util.concurrent.ConcurrentHashMap<>();

    private Gelerntes gelernt(UUID mandant, Steuerung s, List<String> temperaturen, List<String> fuellstaende,
            List<String> zustaende, Instant jetzt) {
        String schluessel = mandant + "/" + s.entityId() + "/" + temperaturen + fuellstaende + zustaende;
        Gelerntes alt = gelerntes.get(schluessel);
        if (alt != null && !jetzt.isBefore(alt.berechnet()) && jetzt.isBefore(alt.berechnet().plus(GELERNT_GUELTIG))) {
            return alt;
        }
        Instant von = jetzt.minus(Duration.ofDays(BiogasBehaelterRegel.LERNEN_TAGE));
        Gelerntes neu = new Gelerntes(jetzt,
                // Das Ende liegt vor dem bewerteten Fenster: zwei Stunden außerhalb verschieben den Bereich nicht selbst.
                repo.gelernt(mandant, s.entityId(), temperaturen, von,
                        jetzt.minus(Duration.ofMinutes(BiogasBehaelterRegel.TEMPERATUR_MINUTEN)), MIN_PROBEN_GELERNT),
                repo.anstieg(mandant, s.entityId(), fuellstaende, von, MIN_PROBEN_GELERNT),
                repo.stillstaende(mandant, s.entityId(), zustaende, von));
        gelerntes.put(schluessel, neu);
        return neu;
    }

    private static String bp(String abschnitt, String feld, int n) {
        return "biogas." + abschnitt + "[" + n + "]." + feld;
    }

    private static final Map<Integer, String> BEHAELTER_ART = Map.of(1, "Fermenter", 2, "Nachgärer", 3, "Gärrestlager",
            4, "Faulturm");
    private static final Map<Integer, String> ANTRIEB_ART = Map.of(1, "Rührwerk", 2, "Pumpe", 3, "Gasgebläse", 4, "Eintrag");

    /** Wie das Portal einen Behälter nennt: der eingetragene Name, sonst die Art (mit Nummer, wenn es mehrere gibt), sonst „Behälter n". */
    static String behaelterName(Map<String, Map<String, String>> namen, int nr, Integer art, Map<Integer, Integer> arten) {
        String n = namen.getOrDefault("b", Map.of()).get(String.valueOf(nr));
        if (n != null && !n.isBlank()) {
            return n;
        }
        String wort = art == null ? null : BEHAELTER_ART.get(art);
        if (wort == null) {
            return "Behälter " + nr;
        }
        return arten.values().stream().filter(a -> a.equals(art)).count() > 1 ? wort + " " + nr : wort;
    }

    /** Wie das Portal einen Antrieb nennt: der eingetragene Name, sonst „Rührwerk 2", sonst „Antrieb n". */
    static String antriebName(Map<String, Map<String, String>> namen, int nr, Integer art) {
        String n = namen.getOrDefault("a", Map.of()).get(String.valueOf(nr));
        if (n != null && !n.isBlank()) {
            return n;
        }
        String wort = art == null ? null : ANTRIEB_ART.get(art);
        return wort == null ? "Antrieb " + nr : wort + " " + nr;
    }

    /**
     * Die Befunde der Stufe 2 aus dem Biogas-Bild: Temperatur und Füllstand je Behälter, Zustand je Rührwerk oder Pumpe.
     * Der Dienst liest nur; ein Antrieb wird nie angesprochen. Was VoltPilot noch lernt (die ersten sieben Tage einer
     * Messreihe) wird nicht bewertet, und ein Wert ohne frische Probe ist unbekannt, nie 0: der jeweilige Befund wird
     * dann nicht bewertet und ein offener bleibt, wie er ist.
     */
    private void behaelterBefunde(UUID mandant, UUID siteId, Steuerung s, Instant jetzt) {
        Instant minute = jetzt.truncatedTo(ChronoUnit.MINUTES);
        List<String> bau = new ArrayList<>();
        for (int n = 1; n <= BiogasBild.MAX_BEHAELTER; n++) {
            bau.add(bp("b", "art", n));
        }
        for (int n = 1; n <= BiogasBild.MAX_ANTRIEBE; n++) {
            bau.add(bp("a", "art", n));
        }
        Map<String, Jungster> da = new HashMap<>();
        for (Jungster j : steuerungen.juengste(mandant, s.entityId(), bau)) {
            if (j.zeit() != null && j.zahl() != null) {
                da.put(j.pointKey(), j);
            }
        }
        List<Integer> behaelter = new ArrayList<>();
        List<Integer> antriebe = new ArrayList<>();
        for (int n = 1; n <= BiogasBild.MAX_BEHAELTER; n++) {
            if (da.containsKey(bp("b", "art", n))) {
                behaelter.add(n);
            }
        }
        for (int n = 1; n <= BiogasBild.MAX_ANTRIEBE; n++) {
            if (da.containsKey(bp("a", "art", n))) {
                antriebe.add(n);
            }
        }
        if (behaelter.isEmpty() && antriebe.isEmpty()) {
            return;
        }
        List<String> temperaturen = behaelter.stream().map(n -> bp("b", "temperatur", n)).toList();
        List<String> fuellstaende = behaelter.stream().map(n -> bp("b", "fuellstand", n)).toList();
        List<String> zustaende = antriebe.stream().map(n -> bp("a", "zustand", n)).toList();

        Bild b = new Bild(minute);
        List<String> jetztKeys = new ArrayList<>(temperaturen);
        jetztKeys.addAll(fuellstaende);
        jetztKeys.addAll(zustaende);
        antriebe.forEach(n -> jetztKeys.add(bp("a", "behaelter", n)));
        for (Jungster j : steuerungen.juengste(mandant, s.entityId(), jetztKeys)) {
            if (j.zeit() != null && j.zahl() != null && "good".equals(j.qualitaet())
                    && !j.zeit().isBefore(jetzt.minusSeconds(gasFrischeS(j.pointKey())))) {
                b.jetzt.put(j.pointKey(), j.zahl().doubleValue());
            }
        }
        List<String> reihen = new ArrayList<>(temperaturen);
        reihen.addAll(zustaende);
        for (Eimer e : steuerungen.verlauf(mandant, s.entityId(), reihen,
                minute.minus(RUECKBLICK_BEHAELTER_MIN, ChronoUnit.MINUTES), minute, 1, false)) {
            if (e.last() != null) {
                b.reihen.computeIfAbsent(e.pointKey(), k -> new HashMap<>()).put(e.start(), e.last().doubleValue());
            }
        }

        Gelerntes g = gelernt(mandant, s, temperaturen, fuellstaende, zustaende, jetzt);
        Instant lernEnde = jetzt.minus(Duration.ofDays(BiogasBehaelterRegel.LERNEN_TAGE));
        Map<String, Map<String, String>> namen = BiogasLageDienst.namenAus(JSON, repo.biogasNamen(s.geraetId()));
        Map<Integer, Integer> arten = new HashMap<>();
        behaelter.forEach(n -> arten.put(n, da.get(bp("b", "art", n)).zahl().intValue()));

        for (int n : behaelter) {
            String name = behaelterName(namen, n, arten.get(n), arten);
            String tKey = bp("b", "temperatur", n);
            BiogasBefundRepository.Gelernt lern = g.bereiche().get(tKey);
            // Die Probewoche: erst wenn die Messreihe sieben Tage alt ist, gibt es einen Bereich, an dem sich messen lässt.
            BiogasBehaelterRegel.Bereich bereich = lern == null || lern.erste().isAfter(lernEnde) ? null
                    : new BiogasBehaelterRegel.Bereich(lern.von(), lern.bis());
            BiogasBefundRepository.Befund warmOffen = repo.offener(siteId, BiogasBefundRegel.ART_BEHAELTER_ZU_WARM, n);
            BiogasBefundRepository.Befund kaltOffen = repo.offener(siteId, BiogasBefundRegel.ART_BEHAELTER_ZU_KALT, n);
            // Ein offener Befund wird an dem Bereich gemessen, mit dem er aufging: ein anhaltendes Abweichen füllt sonst
            // nach rund zehn Stunden den gleitenden Bereich, und der Befund schlösse ohne Entwarnung des Behälters.
            // Nach sieben Tagen gilt wieder der gleitende Bereich: wer einen Behälter bewusst auf eine neue Temperatur
            // stellt, bekommt sonst nie ein Ende der Warnung.
            BiogasBefundRepository.Befund offenT = warmOffen != null ? warmOffen : kaltOffen;
            if (offenT != null && offenT.seit().isAfter(jetzt.minus(Duration.ofDays(BiogasBehaelterRegel.LERNEN_TAGE)))
                    && offenT.zahlen() != null && offenT.zahlen().ueblichVonC() != null
                    && offenT.zahlen().ueblichBisC() != null) {
                bereich = new BiogasBehaelterRegel.Bereich(offenT.zahlen().ueblichVonC(), offenT.zahlen().ueblichBisC());
            }
            BiogasBehaelterRegel.TemperaturUrteil t = BiogasBehaelterRegel.temperatur(true,
                    b.reihe(tKey, BiogasBehaelterRegel.TEMPERATUR_MINUTEN), bereich, warmOffen != null, kaltOffen != null);
            log.debug("Biogas-Befund {} Behälter {}: temperatur grund={} warm={} kalt={}", siteId, n, t.grund(),
                    t.warm(), t.kalt());
            if (t.grund() == null) {
                BiogasBefundRepository.Zahlen z = BiogasBefundRepository.Zahlen.temperatur(
                        b.jetzt.get(tKey), bereich == null ? null : bereich.von(), bereich == null ? null : bereich.bis());
                Instant fenster = minute.minus(BiogasBehaelterRegel.TEMPERATUR_MINUTEN - 1, ChronoUnit.MINUTES);
                BiogasBehaelterRegel.Bereich ueblich = bereich;
                anwenden(mandant, siteId, BiogasBefundRegel.ART_BEHAELTER_ZU_WARM, n, name, jetzt, t.warm(),
                        belegtOder(mandant, s, tKey,
                                w -> w > ueblich.bis() + BiogasBehaelterRegel.TEMPERATUR_SPIELRAUM_K, fenster, jetzt),
                        null, null, null, false, false, z);
                anwenden(mandant, siteId, BiogasBefundRegel.ART_BEHAELTER_ZU_KALT, n, name, jetzt, t.kalt(),
                        belegtOder(mandant, s, tKey,
                                w -> w < ueblich.von() - BiogasBehaelterRegel.TEMPERATUR_SPIELRAUM_K, fenster, jetzt),
                        null, null, null, false, false, z);
            }

            BiogasBefundRepository.Anstieg an = g.anstiege().get(bp("b", "fuellstand", n));
            Double proTag = an == null || an.erste().isAfter(lernEnde) ? null : an.proTag();
            BiogasBehaelterRegel.VollUrteil v = BiogasBehaelterRegel.fastVoll(true, new BiogasBehaelterRegel.Fuellung(
                    b.jetzt.get(bp("b", "fuellstand", n)), proTag,
                    repo.offener(siteId, BiogasBefundRegel.ART_BEHAELTER_FAST_VOLL, n) != null));
            if (v.grund() == null) {
                anwenden(mandant, siteId, BiogasBefundRegel.ART_BEHAELTER_FAST_VOLL, n, name, jetzt, v.fastVoll(),
                        belegtOder(mandant, s, bp("b", "fuellstand", n),
                                w -> w >= BiogasBehaelterRegel.VOLL_PROZENT, jetzt, jetzt),
                        null, b.jetzt.get(bp("b", "fuellstand", n)),
                        v.vollInTagen() == null ? null : v.vollInTagen() * 24 * 60, false, false);
            }
        }

        for (int n : antriebe) {
            String name = antriebName(namen, n, da.get(bp("a", "art", n)).zahl().intValue());
            String zKey = bp("a", "zustand", n);
            Double bh = b.jetzt.get(bp("a", "behaelter", n));
            Integer behaelterNr = bh == null || bh < 1 ? null : bh.intValue();
            boolean gestoertOffen = repo.offener(siteId, BiogasBefundRegel.ART_ANTRIEB_GESTOERT, n) != null;
            BiogasBehaelterRegel.StoerungUrteil st = BiogasBehaelterRegel.stoerung(true,
                    b.reihe(zKey, BiogasBehaelterRegel.STOERUNG_MINUTEN).stream()
                            .map(d -> d == null ? null : d.intValue()).toList(), gestoertOffen);
            if (st.grund() == null) {
                anwenden(mandant, siteId, BiogasBefundRegel.ART_ANTRIEB_GESTOERT, n, name, jetzt, st.gestoert(),
                        belegtOder(mandant, s, zKey, w -> w == BiogasBehaelterRegel.STOERUNG,
                                minute.minus(BiogasBehaelterRegel.STOERUNG_MINUTEN, ChronoUnit.MINUTES), jetzt),
                        null, null, null, false,
                        false, BiogasBefundRepository.Zahlen.antrieb(behaelterNr, null, null));
            }

            BiogasBefundRepository.Stillstaende sl = g.stillstaende().get(zKey);
            Integer zustand = b.zahlI(zKey);
            Instant stehtSeit = sl == null ? null : frischerStillstand(sl.stehtSeit(), b, zKey);
            Integer aktuell = stehtSeit == null ? null : (int) Duration.between(stehtSeit, jetzt).toMinutes();
            BiogasBehaelterRegel.StillstandUrteil u = BiogasBehaelterRegel.stehtLang(true,
                    new BiogasBehaelterRegel.Stillstand(zustand, aktuell, sl == null ? null : sl.laengsteMin(),
                            sl == null ? 0 : sl.abgeschlossen(), sl != null && !sl.erste().isAfter(lernEnde)));
            if (u.grund() == null) {
                anwenden(mandant, siteId, BiogasBefundRegel.ART_ANTRIEB_STEHT_LANG, n, name, jetzt, u.stehtLang(),
                        () -> stehtSeit != null ? stehtSeit : jetzt, null, null, null, false, false,
                        BiogasBefundRepository.Zahlen.antrieb(behaelterNr, u.minuten(), u.laengsteMin()));
            }
        }
    }

    /**
     * Seit wann ein Antrieb steht. Der gemerkte Beginn aus {@code gelernt} ist bis zu fünf Minuten alt: lief der Antrieb
     * danach noch einmal, zählt der Stillstand ab der Minute nach dem letzten Lauf der frischen Reihe. Eine Lücke ohne
     * Wert (mehr als {@link BiogasBefundRepository#LUECKE_MIN} Minuten) unterbricht ihn wie dort: nach ihr beginnt er neu.
     */
    private static Instant frischerStillstand(Instant gemerkt, Bild b, String key) {
        List<Double> reihe = b.reihe(key, RUECKBLICK_BEHAELTER_MIN);
        Instant fruehester = null;
        boolean unterbrochen = false;
        int ohneWert = 0;
        for (int i = reihe.size() - 1; i >= 0; i--) {
            Double z = reihe.get(i);
            Instant minute = b.minute.minus(reihe.size() - i, ChronoUnit.MINUTES);
            if (z == null) {
                if (++ohneWert > BiogasBefundRepository.LUECKE_MIN) {
                    unterbrochen = true;
                    break;
                }
            } else if (z.intValue() == 0 || z.intValue() == 2) {
                ohneWert = 0;
                fruehester = minute;
            } else {
                fruehester = minute.plus(1, ChronoUnit.MINUTES);
                unterbrochen = true;
                break;
            }
        }
        // Ohne Lauf und ohne Lücke reicht die Reihe nur 125 Minuten zurück; der gemerkte Beginn kann älter sein.
        return unterbrochen && fruehester != null && (gemerkt == null || fruehester.isAfter(gemerkt)) ? fruehester : gemerkt;
    }

    /** Die Werte, derentwegen der offene Befund steht; ohne Angabe (Zeile ohne {@code gruende}) gelten alle drei. */
    private static List<String> offeneGruende(BiogasBefundRepository.Befund offen) {
        String g = offen.zahlen() == null ? null : offen.zahlen().gruende();
        if (g == null || g.isBlank()) {
            return List.of(BiogasBefundRegel.GRUND_H2S, BiogasBefundRegel.GRUND_METHAN, BiogasBefundRegel.GRUND_SAUERSTOFF);
        }
        return List.of(g.split(","));
    }

    /**
     * Frische eines Werts des Biogas-Bilds (Gas, Behälter, Antriebe, Motoren): die Frische des Bilds (180 s) oder zwei
     * Takte des Felds, je nachdem, was länger ist. Die Nummer im Punktschlüssel zählt nicht: alle Behälter teilen den Takt.
     */
    public static long gasFrischeS(String pointKey) {
        String ohneNummer = pointKey.replaceAll("\\[\\d+]", "[1]");
        long takt = BiogasBild.FELDER.stream().filter(f -> ohneNummer.equals(f.punkt(1)))
                .mapToLong(f -> f.kadenzS()).findFirst().orElse(0);
        return Math.max(BiogasBild.FRISCHE_GRENZE_S, 2 * takt);
    }

    private Instant belegt(UUID mandant, Steuerung s, String punkt, DoublePredicate gilt, Instant jetzt) {
        return repo.belegtSeit(mandant, s.entityId(), punkt, gilt, jetzt, Duration.ofSeconds(
                Math.max(BiogasBefundRepository.LUECKE_MIN * 60L, gasFrischeS(punkt))));
    }

    /**
     * Der Beginn eines Befunds aus den aufbewahrten Proben; {@code fenster} gilt, wenn sie nicht weiter zurückreichen.
     * So steht ein Zustand, der schon vor dem ersten Lauf bestand, mit seinem echten Beginn in der Liste.
     */
    private Supplier<Instant> belegtOder(UUID mandant, Steuerung s, String punkt, DoublePredicate gilt, Instant fenster,
            Instant jetzt) {
        return () -> frueher(belegt(mandant, s, punkt, gilt, jetzt), fenster);
    }

    private static Instant frueher(Instant belegt, Instant fenster) {
        return belegt != null && belegt.isBefore(fenster) ? belegt : fenster;
    }

    private void schliessen(UUID siteId, String art, Integer nr, Instant jetzt) {
        BiogasBefundRepository.Befund offen = repo.offener(siteId, art, nr);
        if (offen != null) {
            repo.schliessen(offen.id(), jetzt);
        }
    }

    private void anwenden(UUID mandant, UUID siteId, String art, Integer nr, String name, Instant jetzt,
            boolean befund, Supplier<Instant> seit, Double sollKw, Double fuellstand, Integer vollInMin, boolean motorSteht,
            boolean mitVerlust) {
        anwenden(mandant, siteId, art, nr, name, jetzt, befund, seit, sollKw, fuellstand, vollInMin, motorSteht,
                mitVerlust, BiogasBefundRepository.Zahlen.LEER);
    }

    private void anwenden(UUID mandant, UUID siteId, String art, Integer nr, String name, Instant jetzt,
            boolean befund, Supplier<Instant> seit, Double sollKw, Double fuellstand, Integer vollInMin, boolean motorSteht,
            boolean mitVerlust, BiogasBefundRepository.Zahlen zahlen) {
        BiogasBefundRepository.Befund offen = repo.offener(siteId, art, nr);
        if (!befund) {
            if (offen != null) {
                repo.schliessen(offen.id(), jetzt);
            }
            return;
        }
        // Erst beim Öffnen: ein offener Befund behält den Beginn, mit dem er aufging.
        Instant beginn = offen == null ? seit.get() : offen.seit();
        Double verlust = mitVerlust
                ? BiogasBefundRegel.verlustKwh(sollKw, Duration.between(beginn, jetzt).toMinutes()) : null;
        if (offen == null) {
            repo.oeffnen(mandant, siteId, art, nr, name, beginn, jetzt, sollKw, fuellstand, vollInMin, motorSteht,
                    verlust, zahlen);
        } else {
            // Der Name geht mit jeder Bestätigung neu mit: ein umbenannter Motor heißt im offenen Befund ab dem
            // nächsten Lauf so wie im Portal.
            repo.bestaetigen(offen.id(), jetzt, name, sollKw, fuellstand, vollInMin, motorSteht, verlust, zahlen);
        }
    }
}
