package com.voltpilot.api.biogasbefund;

import com.voltpilot.api.biogas.BiogasBild;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Eimer;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Jungster;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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
            Double soll = tBits != null && BiogasBefundRegel.bit(tBits, 1) ? b.jetzt.get(p + "t_p_soll_w") : null;
            Integer quelle = b.zahlI("erzeuger.wirkung.quelle_p");
            BiogasBefundRegel.Motor m = new BiogasBefundRegel.Motor(zustand, tBits, aBits, quelle,
                    b.jetzt.get("erzeuger.wirkung.p_grenze_w"), b.jetzt.get("erzeuger.a.p_installiert_kw"), soll,
                    fuellstand, b.reihe(p + "t_zustand", BiogasBefundRegel.STEHT_MINUTEN).stream()
                            .map(d -> d == null ? null : d.intValue()).toList());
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
            String name = name(t);
            // Kippt das Gassignal, bleibt der Befund der anderen Art unberührt: er altert zu „unbekannt" und hält.
            String art = u.gasDa() ? BiogasBefundRegel.ART_MOTOR_STEHT : BiogasBefundRegel.ART_MOTOR_STEHT_OHNE_GRUND;
            Instant seit = b.minute.minus(BiogasBefundRegel.STEHT_MINUTEN, ChronoUnit.MINUTES);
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
                    jetzt, null, fuellstand, v.vollInMin(), v.motorSteht(), false);
        }

        List<Double> leerReihe = speicherGueltig
                ? b.reihe("erzeuger.a.speicher_fuellstand", BiogasBefundRegel.LEER_MINUTEN) : List.of();
        boolean leerOffen = repo.offener(siteId, BiogasBefundRegel.ART_GASSPEICHER_FAST_LEER, null) != null;
        BiogasBefundRegel.LeerUrteil leer = BiogasBefundRegel.gasspeicherFastLeer(true, leerReihe, leerOffen);
        if (leer.grund() == null) {
            anwenden(mandant, siteId, BiogasBefundRegel.ART_GASSPEICHER_FAST_LEER, null, null, jetzt, leer.fastLeer(),
                    b.minute.minus(BiogasBefundRegel.LEER_MINUTEN, ChronoUnit.MINUTES), null, fuellstand, null, false,
                    false);
        }

        List<Long> sammelReihe = b.reihe("erzeuger.a.a_bits", BiogasBefundRegel.SAMMEL_MINUTEN).stream()
                .map(d -> d == null ? null : d.longValue()).toList();
        BiogasBefundRegel.SammelUrteil sammel = BiogasBefundRegel.sammelstoerung(true, sammelReihe);
        if (sammel.grund() == null) {
            anwenden(mandant, siteId, BiogasBefundRegel.ART_SAMMELSTOERUNG, null, null, jetzt,
                    sammel.sammelstoerung(), b.minute.minus(BiogasBefundRegel.SAMMEL_MINUTEN, ChronoUnit.MINUTES), null,
                    null, null, false, false);
        }
        gasBefunde(mandant, siteId, s, jetzt);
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
            anwenden(mandant, siteId, BiogasBefundRegel.ART_UEBERDRUCK, null, null, jetzt, druck.ueberdruck(), jetzt,
                    null, null, null, false, false, z);
            anwenden(mandant, siteId, BiogasBefundRegel.ART_UNTERDRUCK, null, null, jetzt, druck.unterdruck(), jetzt,
                    null, null, null, false, false, z);
        }

        boolean fackelOffen = repo.offener(siteId, BiogasBefundRegel.ART_FACKEL, null) != null;
        BiogasBefundRegel.FackelUrteil fackel = BiogasBefundRegel.fackel(true,
                b.reihe(P + "fackel", BiogasBefundRegel.FACKEL_MINUTEN), fackelOffen);
        if (fackel.grund() == null) {
            anwenden(mandant, siteId, BiogasBefundRegel.ART_FACKEL, null, null, jetzt, fackel.brennt(),
                    minute.minus(BiogasBefundRegel.FACKEL_MINUTEN - 1, ChronoUnit.MINUTES), null, null, null, false,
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
            anwenden(mandant, siteId, BiogasBefundRegel.ART_GASQUALITAET, null, null, jetzt, gas.schlecht(),
                    minute.minus(gas.h2s() ? BiogasBefundRegel.H2S_MINUTEN : BiogasBefundRegel.GAS_MINUTEN,
                            ChronoUnit.MINUTES), null, null, null, false, false,
                    new BiogasBefundRepository.Zahlen(null, null, b.jetzt.get(P + "methan"),
                            b.jetzt.get(P + "sauerstoff"), b.jetzt.get(P + "schwefelwasserstoff"), h2sGrenze,
                            String.join(",", gruende)));
        }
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

    private void schliessen(UUID siteId, String art, Integer nr, Instant jetzt) {
        BiogasBefundRepository.Befund offen = repo.offener(siteId, art, nr);
        if (offen != null) {
            repo.schliessen(offen.id(), jetzt);
        }
    }

    private void anwenden(UUID mandant, UUID siteId, String art, Integer nr, String name, Instant jetzt,
            boolean befund, Instant seit, Double sollKw, Double fuellstand, Integer vollInMin, boolean motorSteht,
            boolean mitVerlust) {
        anwenden(mandant, siteId, art, nr, name, jetzt, befund, seit, sollKw, fuellstand, vollInMin, motorSteht,
                mitVerlust, BiogasBefundRepository.Zahlen.LEER);
    }

    private void anwenden(UUID mandant, UUID siteId, String art, Integer nr, String name, Instant jetzt,
            boolean befund, Instant seit, Double sollKw, Double fuellstand, Integer vollInMin, boolean motorSteht,
            boolean mitVerlust, BiogasBefundRepository.Zahlen zahlen) {
        BiogasBefundRepository.Befund offen = repo.offener(siteId, art, nr);
        if (!befund) {
            if (offen != null) {
                repo.schliessen(offen.id(), jetzt);
            }
            return;
        }
        Instant beginn = offen == null ? seit : offen.seit();
        Double verlust = mitVerlust
                ? BiogasBefundRegel.verlustKwh(sollKw, Duration.between(beginn, jetzt).toMinutes()) : null;
        if (offen == null) {
            repo.oeffnen(mandant, siteId, art, nr, name, seit, jetzt, sollKw, fuellstand, vollInMin, motorSteht,
                    verlust, zahlen);
        } else {
            repo.bestaetigen(offen.id(), jetzt, sollKw, fuellstand, vollInMin, motorSteht, verlust, zahlen);
        }
    }

    /** Wie das Portal einen Motor nennt: seine Bezeichnung, sonst der Name aus dem Bild, sonst „Motor n". */
    static String name(Teil t) {
        if (t.bezeichnung() != null && !t.bezeichnung().isBlank()) {
            return t.bezeichnung();
        }
        if (t.typBild() != null && !t.typBild().isBlank()) {
            return t.typBild();
        }
        return "Motor " + t.teNr();
    }
}
