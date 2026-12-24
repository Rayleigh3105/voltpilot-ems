package com.voltpilot.api.biogasbefund;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.biogas.BiogasBild;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Jungster;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.erzeuger.EinheitName;
import com.voltpilot.api.erzeuger.ErzeugerRegisterbild;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.GeraetRepository.Teil;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Biogas-Lage einer Anlage für das Portal (VOE-293 Teil biogas-portal): die jüngsten Werte des Biogas-Bilds
 * (Gas, Behälter, Antriebe, Motorwerte) mit ihrem Alter, der Gasspeicher aus dem Erzeuger-Bild, die eingetragenen Namen
 * und die Motorgrenze für Schwefelwasserstoff. Nur lesend, bis auf {@link #einrichten} (Namen und Grenze, die der
 * Assistent einträgt). Ein Motor heißt wie seine Einheit ({@link EinheitName}), so wie seine Zeile, Befund und Meldung;
 * einen eigenen Motornamen gibt es nicht.
 *
 * <p>Unbekannt ist keine Null: ein Wert ohne Probe (Gültig-Bit 0, Bild nicht gelesen) kommt als {@code null}; ein Wert,
 * dessen Probe älter ist als die Frische des Bilds, bleibt mit seinem Alter sichtbar und gilt als nicht aktuell. Der
 * übliche Bereich einer Behältertemperatur ist eine Anzeige (die mittleren 90 % der letzten sieben Tage, erst ab einem
 * Tag Daten) und kein Befund; Befunde bildet der {@link BiogasBefundDienst}.
 */
@Service
public class BiogasLageDienst {

    /** Ein Wert mit Alter; {@code wert == null} = unbekannt (nie 0). */
    public record Wert(Double wert, Instant gemessenAm, boolean aktuell) {
        static final Wert UNBEKANNT = new Wert(null, null, false);
    }

    /** Die mittleren 90 % der letzten sieben Tage einer Messreihe. */
    public record Ueblich(double von, double bis) {}

    public record Gas(Wert methan, Wert co2, Wert sauerstoff, Wert schwefelwasserstoff, Wert analyseAlterS, Wert fackel,
            Wert fackelStunden, Wert fackelStarts, Wert gasBits, Wert speicherdruck, Wert gasspeicher) {}

    public record Behaelter(int nr, Integer art, String name, Wert temperatur, Wert sollTemperatur, Wert fuellstand,
            Wert volumen, Wert bits, Ueblich ueblich) {}

    public record Antrieb(int nr, Integer art, String name, Integer behaelter, Wert zustand, Wert strom,
            Wert laufzeitHeute) {}

    /** {@code name}: der Name der Einheit {@code einheit}; {@code null} nur, wenn das Bild keine Einheit nennt. */
    public record Motor(int nr, Integer einheit, String name, Wert kuehlwasser, Wert abgas, Wert oeldruck,
            Wert betriebsstunden, Wert starts, Wert energie, Wert wartung, List<Integer> fehler) {}

    /**
     * {@code vorhanden}: die Steuerung hat je ein Biogas-Bild gesendet. {@code stand}: {@code aktuell}, {@code veraltet}
     * (letzte Lesung älter als die Frische des Bilds) oder {@code keine_daten}.
     */
    public record Lage(UUID geraetId, boolean vorhanden, String stand, Instant gemessenAm, Integer h2sGrenzePpm,
            Gas gas, List<Behaelter> behaelter, List<Antrieb> antriebe, List<Motor> motoren) {}

    /**
     * Namen und Grenze, wie der Assistent sie einträgt; {@code namen} je Abschnitt (b, a) und Nummer ab 1. Den Abschnitt m
     * schicken nur Portale aus der Zeit vor dem einen Motornamen ({@link #pruefeMotornamen}).
     */
    public record Einrichten(Integer h2sGrenzePpm, Map<String, Map<String, String>> namen) {}

    static final int MAX_NAME = 60;
    /** Ein Tag Minutenwerte: davor gibt es keinen „üblichen" Bereich, nur „lernt noch". */
    static final int MIN_PROBEN_UEBLICH = 1440;
    static final Duration UEBLICH_RUECKBLICK = Duration.ofDays(7);
    static final Duration UEBLICH_GUELTIG = Duration.ofMinutes(5);
    private static final Map<String, Integer> MAX = Map.of("b", BiogasBild.MAX_BEHAELTER, "a", BiogasBild.MAX_ANTRIEBE,
            "m", BiogasBild.MAX_MOTOREN);

    private final AnlagensteuerungRepository steuerungen;
    private final BiogasBefundRepository repo;
    private final ObjectMapper json;
    private final Clock uhr;
    /**
     * Der übliche Bereich bewegt sich über Stunden, die Abfrage liest je Behälter rund eine Woche Minutenwerte: sie läuft je
     * Steuerung höchstens alle {@link #UEBLICH_GUELTIG}, nicht bei jedem Abruf der offenen Seiten (alle 10 s).
     */
    private final Map<String, GemerkterBereich> bereiche = new ConcurrentHashMap<>();

    private record GemerkterBereich(Instant berechnet, Map<String, Ueblich> bereich) {}

    @Autowired
    public BiogasLageDienst(AnlagensteuerungRepository steuerungen, BiogasBefundRepository repo, ObjectMapper json) {
        this(steuerungen, repo, json, Clock.systemUTC());
    }

    BiogasLageDienst(AnlagensteuerungRepository steuerungen, BiogasBefundRepository repo, ObjectMapper json,
            Clock uhr) {
        this.steuerungen = steuerungen;
        this.repo = repo;
        this.json = json;
        this.uhr = uhr;
    }

    private Map<String, Ueblich> ueblich(UUID mandant, UUID entitaet, List<String> temperaturen, Instant jetzt) {
        String schluessel = mandant + "/" + entitaet + "/" + temperaturen;
        GemerkterBereich alt = bereiche.get(schluessel);
        if (alt != null && !jetzt.isBefore(alt.berechnet()) && jetzt.isBefore(alt.berechnet().plus(UEBLICH_GUELTIG))) {
            return alt.bereich();
        }
        Map<String, Ueblich> neu = repo.ueblich(mandant, entitaet, temperaturen, jetzt.minus(UEBLICH_RUECKBLICK),
                MIN_PROBEN_UEBLICH);
        bereiche.put(schluessel, new GemerkterBereich(jetzt, neu));
        return neu;
    }

    private static ResponseStatusException status(HttpStatus s, String grund) {
        return new ResponseStatusException(s, grund);
    }

    /** Die Steuerung, die auch der Befund-Dienst bewertet (die erste mit BHKW-Motor), sonst die erste der Anlage. */
    private Steuerung steuerung(UUID siteId) {
        Steuerung s = BiogasBefundDienst.ersteMitMotor(steuerungen, siteId);
        if (s != null) {
            return s;
        }
        List<Steuerung> alle = steuerungen.steuerungen(siteId);
        return alle.isEmpty() ? null : alle.get(0);
    }

    /** Ein Wert der Tageskurve; ein Viertelstunden-Eimer ohne gute Probe fehlt, nie 0. */
    public record Punkt(Instant zeit, double wert) {}

    /** Temperatur und Füllstand eines Behälters seit Mitternacht (Berliner Zeit) in Viertelstunden. */
    public record BehaelterHeute(int nr, Instant von, Instant bis, List<Punkt> temperatur, List<Punkt> fuellstand) {}

    /**
     * Die Tageskurve für die Seite eines Behälters: Mittel je Viertelstunde seit Mitternacht. Nummer außerhalb des
     * Biogas-Bilds oder eine Anlage ohne Anlagensteuerung ist 404; ein Behälter ohne Werte liefert leere Listen.
     */
    @Transactional(readOnly = true)
    public BehaelterHeute heute(UUID siteId, int nr) {
        Steuerung s = steuerung(siteId);
        if (s == null || nr < 1 || nr > BiogasBild.MAX_BEHAELTER) {
            throw status(HttpStatus.NOT_FOUND, "behaelter_unbekannt");
        }
        Instant jetzt = uhr.instant();
        Instant von = jetzt.atZone(ZoneId.of("Europe/Berlin")).toLocalDate().atStartOfDay(ZoneId.of("Europe/Berlin")).toInstant();
        String temperatur = punkt("b", "temperatur", nr);
        String fuellstand = punkt("b", "fuellstand", nr);
        List<Punkt> t = new ArrayList<>();
        List<Punkt> f = new ArrayList<>();
        for (AnlagensteuerungRepository.Eimer e : steuerungen.verlauf(TenantContext.get(), s.entityId(),
                List.of(temperatur, fuellstand), von, jetzt, 15, false)) {
            if (e.avg() != null) {
                (temperatur.equals(e.pointKey()) ? t : f).add(new Punkt(e.start(), e.avg().doubleValue()));
            }
        }
        return new BehaelterHeute(nr, von, jetzt, t, f);
    }

    @Transactional(readOnly = true)
    public Lage lage(UUID siteId) {
        Steuerung s = steuerung(siteId);
        if (s == null) {
            return leer(null, null);
        }
        UUID mandant = TenantContext.get();
        Instant jetzt = uhr.instant();
        Integer grenze = repo.h2sGrenzePpm(s.geraetId());
        Map<String, Map<String, String>> namen = namen(s.geraetId());

        // Erst, welche Blöcke das Bild trägt (Art, Einheit), dann nur deren Werte: höchstens 28 Schlüssel statt 250.
        List<String> bau = new ArrayList<>();
        for (int n = 1; n <= BiogasBild.MAX_BEHAELTER; n++) {
            bau.add(punkt("b", "art", n));
        }
        for (int n = 1; n <= BiogasBild.MAX_ANTRIEBE; n++) {
            bau.add(punkt("a", "art", n));
        }
        for (int n = 1; n <= BiogasBild.MAX_MOTOREN; n++) {
            bau.add(punkt("m", "einheit", n));
        }
        Map<String, Jungster> da = new HashMap<>();
        for (Jungster j : steuerungen.juengste(mandant, s.entityId(), bau)) {
            if (j.zeit() != null) {
                da.put(j.pointKey(), j);
            }
        }
        List<Teil> einheiten = steuerungen.einheiten(s.geraetId());
        List<String> keys = new ArrayList<>();
        BiogasBild.FELDER.stream().filter(f -> "gas".equals(f.abschnitt())).forEach(f -> keys.add(f.punkt(0)));
        List<Integer> bn = vorhandene("b", "art", da), an = vorhandene("a", "art", da), mn = vorhandene("m", "einheit", da);
        for (BiogasBild.Feld f : BiogasBild.FELDER) {
            List<Integer> nr = switch (f.abschnitt()) {
                case "b" -> bn;
                case "a" -> an;
                case "m" -> mn;
                default -> List.of();
            };
            nr.forEach(n -> keys.add(f.punkt(n)));
        }
        keys.add("erzeuger.a.a_gueltig");
        keys.add("erzeuger.a.speicher_fuellstand");
        for (int n : mn) {
            Integer te = ganz(da.get(punkt("m", "einheit", n)));
            if (te != null) {
                keys.add(tArtPunkt(te));
            }
        }
        Map<String, Jungster> j = new HashMap<>();
        Map<String, Jungster> arten = new HashMap<>();
        Instant juengste = null;
        for (Jungster x : steuerungen.juengste(mandant, s.entityId(), keys)) {
            if (x.pointKey().endsWith(".t_art")) {
                // Die Art zählt wie im Portal auch alt; sie benennt nur, sie misst nichts.
                arten.put(x.pointKey(), x);
            } else if (x.zeit() != null && x.zahl() != null && "good".equals(x.qualitaet())) {
                j.put(x.pointKey(), x);
                if (x.pointKey().startsWith("biogas.") && (juengste == null || x.zeit().isAfter(juengste))) {
                    juengste = x.zeit();
                }
            }
        }
        boolean vorhanden = !da.isEmpty() || juengste != null;
        if (!vorhanden) {
            return leer(s.geraetId(), grenze);
        }

        List<String> temperaturen = bn.stream().map(n -> punkt("b", "temperatur", n)).toList();
        Map<String, Ueblich> ueblich = ueblich(mandant, s.entityId(), temperaturen, jetzt);

        Gas gas = new Gas(g(j, "methan", jetzt), g(j, "co2", jetzt), g(j, "sauerstoff", jetzt),
                g(j, "schwefelwasserstoff", jetzt), g(j, "analyse_alter_s", jetzt), g(j, "fackel", jetzt),
                g(j, "fackel_stunden", jetzt), g(j, "fackel_starts", jetzt), g(j, "gas_bits", jetzt),
                g(j, "speicherdruck", jetzt), gasspeicher(j, jetzt));
        List<Behaelter> behaelter = new ArrayList<>();
        for (int n : bn) {
            behaelter.add(new Behaelter(n, ganz(da.get(punkt("b", "art", n))), name(namen, "b", n),
                    w(j, punkt("b", "temperatur", n), jetzt), w(j, punkt("b", "soll_temperatur", n), jetzt),
                    w(j, punkt("b", "fuellstand", n), jetzt), w(j, punkt("b", "volumen", n), jetzt),
                    w(j, punkt("b", "bits", n), jetzt), ueblich.get(punkt("b", "temperatur", n))));
        }
        List<Antrieb> antriebe = new ArrayList<>();
        for (int n : an) {
            Wert bh = w(j, punkt("a", "behaelter", n), jetzt);
            antriebe.add(new Antrieb(n, ganz(da.get(punkt("a", "art", n))), name(namen, "a", n),
                    bh.wert() == null || bh.wert() < 1 ? null : bh.wert().intValue(),
                    w(j, punkt("a", "zustand", n), jetzt), w(j, punkt("a", "strom", n), jetzt),
                    w(j, punkt("a", "laufzeit_heute", n), jetzt)));
        }
        List<Motor> motoren = new ArrayList<>();
        for (int n : mn) {
            List<Integer> fehler = new ArrayList<>();
            for (int k = 1; k <= 4; k++) {
                Wert f = w(j, punkt("m", "fehler" + k, n), jetzt);
                if (f.wert() != null && f.wert() != 0) {
                    fehler.add(f.wert().intValue());
                }
            }
            Integer te = ganz(da.get(punkt("m", "einheit", n)));
            Jungster art = te == null ? null : arten.get(tArtPunkt(te));
            String name = te == null ? null
                    : EinheitName.von(einheiten, art == null ? null : EinheitName.artAusBild(art.zahl(), art.qualitaet()), te);
            motoren.add(new Motor(n, te, name,
                    w(j, punkt("m", "kuehlwasser", n), jetzt), w(j, punkt("m", "abgas", n), jetzt),
                    w(j, punkt("m", "oeldruck", n), jetzt), w(j, punkt("m", "betriebsstunden", n), jetzt),
                    w(j, punkt("m", "starts", n), jetzt), w(j, punkt("m", "energie", n), jetzt),
                    w(j, punkt("m", "wartung", n), jetzt), fehler));
        }
        boolean aktuell = juengste != null && BiogasBild.istAktuell(Duration.between(juengste, jetzt).toSeconds());
        return new Lage(s.geraetId(), true, juengste == null ? "keine_daten" : aktuell ? "aktuell" : "veraltet",
                juengste, grenze, gas, behaelter, antriebe, motoren);
    }

    private static Lage leer(UUID geraetId, Integer grenze) {
        return new Lage(geraetId, false, "keine_daten", null, grenze, null, List.of(), List.of(), List.of());
    }

    private static String punkt(String abschnitt, String feld, int n) {
        return "biogas." + abschnitt + "[" + n + "]." + feld;
    }

    private static String tArtPunkt(int teNr) {
        return "erzeuger.te[" + teNr + "].t_art";
    }

    private static List<Integer> vorhandene(String abschnitt, String feld, Map<String, Jungster> da) {
        List<Integer> out = new ArrayList<>();
        for (int n = 1; n <= MAX.get(abschnitt); n++) {
            if (da.containsKey(punkt(abschnitt, feld, n))) {
                out.add(n);
            }
        }
        return out;
    }

    private static Integer ganz(Jungster j) {
        return j == null || j.zahl() == null ? null : j.zahl().intValue();
    }

    private static Wert w(Map<String, Jungster> j, String key, Instant jetzt) {
        Jungster x = j.get(key);
        if (x == null) {
            return Wert.UNBEKANNT;
        }
        long alter = Math.max(0, Duration.between(x.zeit(), jetzt).toSeconds());
        return new Wert(x.zahl().doubleValue(), x.zeit(), alter <= BiogasBefundDienst.gasFrischeS(x.pointKey()));
    }

    private static Wert g(Map<String, Jungster> j, String feld, Instant jetzt) {
        return w(j, "biogas.gas." + feld, jetzt);
    }

    /** Der Gasspeicher steht im Erzeuger-Bild; er zählt nur, solange die Steuerung ihn gültig meldet (Bit 4). */
    private static Wert gasspeicher(Map<String, Jungster> j, Instant jetzt) {
        Jungster gueltig = j.get("erzeuger.a.a_gueltig");
        Jungster x = j.get("erzeuger.a.speicher_fuellstand");
        if (gueltig == null || x == null || !BiogasBefundRegel.bit(gueltig.zahl().longValue(), 4)) {
            return Wert.UNBEKANNT;
        }
        long alter = Math.max(0, Duration.between(x.zeit(), jetzt).toSeconds());
        return new Wert(x.zahl().doubleValue(), x.zeit(),
                alter <= ErzeugerRegisterbild.aktuellBisS("erzeuger.a.speicher_fuellstand"));
    }

    private static String name(Map<String, Map<String, String>> namen, String abschnitt, int n) {
        return namen.getOrDefault(abschnitt, Map.of()).get(String.valueOf(n));
    }

    private Map<String, Map<String, String>> namen(UUID geraetId) {
        return namenAus(json, repo.biogasNamen(geraetId));
    }

    /** Die eingetragenen Namen je Abschnitt (b, a, m) und Nummer ab 1; leer, wo nichts eingetragen ist. */
    static Map<String, Map<String, String>> namenAus(ObjectMapper json, String roh) {
        if (roh == null) {
            return Map.of();
        }
        try {
            Map<String, Map<String, String>> out = new HashMap<>();
            JsonNode n = json.readTree(roh);
            n.fields().forEachRemaining(e -> {
                Map<String, String> je = new HashMap<>();
                e.getValue().fields().forEachRemaining(x -> je.put(x.getKey(), x.getValue().asText()));
                out.put(e.getKey(), je);
            });
            return out;
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * Trägt Namen und Motorgrenze der Anlagensteuerung ein (der Schritt Biogas im Assistenten). Eine Grenze von 1 bis
     * 100000 ppm oder {@code null} (löschen, dann bewertet VoltPilot den Schwefelwasserstoff nicht); ein Name ist
     * höchstens {@value #MAX_NAME} Zeichen lang, ein leerer Name löscht ihn. Nummern außerhalb des Bilds sind ein
     * Fehler, nie still verworfen; ebenso ein neuer Motorname, denn er gehört der Einheit.
     */
    @Transactional
    public Lage einrichten(UUID geraetId, Einrichten in) {
        Steuerung s = steuerungen.steuerung(geraetId)
                .orElseThrow(() -> status(HttpStatus.NOT_FOUND, "Anlagensteuerung nicht gefunden."));
        if (in.h2sGrenzePpm() != null && (in.h2sGrenzePpm() < 1 || in.h2sGrenzePpm() > 100000)) {
            throw status(HttpStatus.BAD_REQUEST, "h2sGrenzePpm liegt zwischen 1 und 100000 ppm.");
        }
        ObjectNode namen = json.createObjectNode();
        for (Map.Entry<String, Map<String, String>> abschnitt
                : (in.namen() == null ? Map.<String, Map<String, String>>of() : in.namen()).entrySet()) {
            if ("m".equals(abschnitt.getKey())) {
                pruefeMotornamen(s, abschnitt.getValue());
                continue;
            }
            Integer max = MAX.get(abschnitt.getKey());
            if (max == null) {
                throw status(HttpStatus.BAD_REQUEST, "namen kennt die Abschnitte b und a.");
            }
            ObjectNode je = json.createObjectNode();
            for (Map.Entry<String, String> e : abschnitt.getValue().entrySet()) {
                int nr;
                try {
                    nr = Integer.parseInt(e.getKey());
                } catch (NumberFormatException x) {
                    nr = 0;
                }
                if (nr < 1 || nr > max) {
                    throw status(HttpStatus.BAD_REQUEST,
                            "Nummer " + e.getKey() + " liegt außerhalb des Biogas-Bilds (1 bis " + max + ").");
                }
                String name = e.getValue() == null ? "" : e.getValue().strip();
                if (name.length() > MAX_NAME) {
                    throw status(HttpStatus.BAD_REQUEST, "Ein Name ist höchstens " + MAX_NAME + " Zeichen lang.");
                }
                if (!name.isEmpty()) {
                    je.put(String.valueOf(nr), name);
                }
            }
            if (!je.isEmpty()) {
                namen.set(abschnitt.getKey(), je);
            }
        }
        repo.biogasEinrichten(s.geraetId(), in.h2sGrenzePpm(), namen.isEmpty() ? null : namen.toString());
        return lage(s.siteId());
    }

    /**
     * Ein Portal aus der Zeit vor dem einen Motornamen, das noch offen ist, schickt im Abschnitt m den Namen zurück, den
     * ihm die Lage gab: leer oder gleich dem Namen der Einheit ändert er nichts. Ein anderer Name ginge still verloren
     * und ist darum ein Fehler.
     */
    private void pruefeMotornamen(Steuerung s, Map<String, String> m) {
        if (m == null || m.values().stream().allMatch(v -> v == null || v.isBlank())) {
            return;
        }
        Lage lage = lage(s.siteId());
        Map<String, String> heute = new HashMap<>();
        if (s.geraetId().equals(lage.geraetId())) {
            for (Motor x : lage.motoren()) {
                heute.put(String.valueOf(x.nr()), x.name());
            }
        }
        for (Map.Entry<String, String> e : m.entrySet()) {
            String name = e.getValue() == null ? "" : e.getValue().strip();
            if (!name.isEmpty() && !name.equals(heute.get(e.getKey()))) {
                throw status(HttpStatus.BAD_REQUEST,
                        "Ein Motor heißt wie seine Einheit; seinen Namen ändern Sie an der Einheit.");
            }
        }
    }
}
