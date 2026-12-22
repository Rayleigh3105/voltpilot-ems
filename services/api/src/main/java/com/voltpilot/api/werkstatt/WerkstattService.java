package com.voltpilot.api.werkstatt;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.fernwartung.Akteur;
import com.voltpilot.api.fernwartung.FernwartungProperties;
import com.voltpilot.api.fernwartung.FernwartungRepository.Fenster;
import com.voltpilot.api.fernwartung.FernwartungRepository.Zugang;
import com.voltpilot.api.fernwartung.FernwartungRueckmeldungRepository.FensterStand;
import com.voltpilot.api.fernwartung.FernwartungRueckmeldungService;
import com.voltpilot.api.fernwartung.FernwartungService;
import com.voltpilot.api.werkstatt.WerkstattRepository.Abnahme;
import com.voltpilot.api.werkstatt.WerkstattRepository.Box;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Regeln der Werkstatt (Bericht voltpilot-box-einrichtung-portal,
 * Abschnitt 3.5): das Register der Boxen, die Schritte des Ablaufs, das
 * LAN-Netz nach Entscheid 6a und die Abnahme nach der Werkstatt-Regel.
 *
 * <p>Die Seite ruft für Tunnel-Schlüssel und Fenster die Routen der
 * Fernwartung auf; hier entsteht nichts davon. Die Abnahme liest nur, was die
 * Fernwartung über das Fenster der Werkstatt-Probe weiß, und hält es fest.
 * Was der Tunnel-Dienst gemeldet hatte, steht im Protokoll als Anzeige und
 * entscheidet nichts - wie überall in der Fernwartung.
 *
 * <p>Die Abnahme beruht auf den Haken des Technikers: Ob ein Passwort gesetzt
 * ist und welcher Schlüssel auf der Box liegt, kann das Portal nicht prüfen.
 */
@Service
public class WerkstattService {

    public static final String EDGE_LIGHT = "edge-light";
    public static final String EDGE_APP = "edge-app";
    /** Der WAGO PFC200 im Register (Gerät {@code pfc200} der Werkstatt-Regel). */
    public static final String EDGE_INDUSTRIE = "edge-industrie";
    private static final List<String> BOX_ARTEN = List.of(EDGE_LIGHT, EDGE_APP, EDGE_INDUSTRIE);

    /** Das Gerät der Werkstatt-Regel zu einer Box-Art des Registers. */
    public static String geraet(String boxArt) {
        return EDGE_INDUSTRIE.equals(boxArt) ? WerkstattRegel.PFC200 : WerkstattRegel.MANGO;
    }

    /** Die Box-Art des Registers zu einem Gerät der Werkstatt-Regel. */
    public static String boxArt(String geraet) {
        return WerkstattRegel.PFC200.equals(geraet) ? EDGE_INDUSTRIE : EDGE_LIGHT;
    }

    private static final Pattern SCHRITT = Pattern.compile("^[a-z][a-z0-9_]{1,39}$");
    private static final int MAX_SCHRITTE = 40;
    private static final Pattern HOST_SCHLUESSEL = Pattern.compile("^SHA256:[A-Za-z0-9+/]{43}$");
    private static final Pattern FASSUNG = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$");
    /** So viele Fenster der Box liest die Abnahme, um das der Probe zu finden. */
    private static final int FENSTER_SUCHE = 200;

    /** Wann ein Schritt abgehakt wurde und von wem. */
    public record SchrittStand(String am, String von) {
    }

    /**
     * Eine Box des Registers mit ihren Schritten und Abnahmen (neueste zuerst).
     * {@code inGebrauch}: was das Löschen sperrt (Abnahme, Kopplung), in Worten; leer =
     * die Box lässt sich löschen ({@link #loeschen}). {@code loeschtMit}: was dabei mitgeht
     * (Tunnel-Schlüssel, Fenster, Codes, Geräteschlüssel, Zertifikatsanfrage), in Worten.
     * {@code kunde}: wer die Box eingerichtet hat (Claim), null = noch kein Kunde.
     */
    public record Stand(Box box, Map<String, SchrittStand> schritte, List<Abnahme> abnahmen,
            List<String> inGebrauch, List<String> loeschtMit, WerkstattRepository.Kunde kunde,
            String abgeloestDurch) {
    }

    /** Ein Host-Schlüssel, den eine Referenz zu einem Zeitpunkt trug (aus Abnahme oder Einlösung). */
    public record HostBeleg(String edgeRef, String hostSchluessel, Instant am) {
    }

    /**
     * Welche Referenzen ein späterer Lauf desselben Geräts abgelöst hat. Das Gerät erkennt man am Host-Schlüssel:
     * Ein PFC200 ohne festen Lauf-Schlüssel (VOE-58) bekommt bei jedem Lauf eine neue Kennung, behält aber seinen
     * Host-Schlüssel. Unter den Referenzen mit demselben Schlüssel gilt die mit dem jüngsten Beleg; die übrigen
     * nennen sie als Nachfolger. Eine Referenz allein mit ihrem Schlüssel hat keinen Eintrag.
     */
    static Map<String, String> abgeloestDurch(Collection<HostBeleg> belege) {
        Map<String, Map<String, Instant>> jeSchluessel = new LinkedHashMap<>();
        for (HostBeleg b : belege) {
            if (b.hostSchluessel() == null || b.hostSchluessel().isBlank() || b.am() == null) {
                continue;
            }
            jeSchluessel.computeIfAbsent(b.hostSchluessel(), k -> new LinkedHashMap<>())
                    .merge(b.edgeRef(), b.am(), (x, y) -> x.isAfter(y) ? x : y);
        }
        Map<String, String> ergebnis = new LinkedHashMap<>();
        for (Map<String, Instant> refs : jeSchluessel.values()) {
            if (refs.size() < 2) {
                continue;
            }
            String neueste = refs.entrySet().stream()
                    .max((x, y) -> {
                        int c = x.getValue().compareTo(y.getValue());
                        return c != 0 ? c : x.getKey().compareTo(y.getKey());
                    }).orElseThrow().getKey();
            refs.keySet().stream().filter(r -> !r.equals(neueste)).forEach(r -> ergebnis.put(r, neueste));
        }
        return ergebnis;
    }

    private Map<String, String> abgeloestDurchAlle() {
        List<HostBeleg> belege = new ArrayList<>();
        for (Abnahme a : repo.abnahmen(null)) {
            belege.add(new HostBeleg(a.edgeRef(), a.hostSchluessel(), a.erfasstAm()));
        }
        belege.addAll(einloesungen.hostBelege());
        return abgeloestDurch(belege);
    }

    public record Angelegt(boolean neu, Stand stand) {
    }

    private final WerkstattRepository repo;
    private final FernwartungService fernwartung;
    private final FernwartungRueckmeldungService rueckmeldung;
    private final FernwartungProperties fernwartungProps;
    private final ObjectMapper json;
    private final EinloesungRepository einloesungen;

    public WerkstattService(WerkstattRepository repo, FernwartungService fernwartung,
            FernwartungRueckmeldungService rueckmeldung, FernwartungProperties fernwartungProps,
            ObjectMapper json, EinloesungRepository einloesungen) {
        this.repo = repo;
        this.fernwartung = fernwartung;
        this.rueckmeldung = rueckmeldung;
        this.fernwartungProps = fernwartungProps;
        this.json = json;
        this.einloesungen = einloesungen;
    }

    /** Was der Werkstatt-Dienst zur Abnahme einer Box schickt. */
    public record AbnahmeDesDienstes(String fassung, String hostSchluessel, String lanNetz, Map<String, String> belege,
            String passwortAge, String notiz, String geraet, Map<String, String> angaben) {

        /** Die Abnahme einer Mango, wie bisher. */
        public AbnahmeDesDienstes(String fassung, String hostSchluessel, String lanNetz, Map<String, String> belege,
                String passwortAge, String notiz) {
            this(fassung, hostSchluessel, lanNetz, belege, passwortAge, notiz, null, null);
        }
    }

    /** Höchstens so viele Angaben trägt eine Abnahme, und so lang ist jede. */
    static final int MAX_ANGABEN = 12;
    static final int MAX_ANGABE = 200;
    private static final java.util.regex.Pattern ANGABE_NAME = java.util.regex.Pattern.compile("^[a-z][a-z0-9_]{0,39}$");

    /** Höchstens so lang ist ein Beleg einer Prüfung. */
    static final int MAX_BELEG = 2000;
    private static final String AGE_ANFANG = "-----BEGIN AGE ENCRYPTED FILE-----";
    private static final String AGE_ENDE = "-----END AGE ENCRYPTED FILE-----";

    // ── Lesen ─────────────────────────────────────────────────────────────

    public List<Stand> boxen() {
        Map<UUID, List<Abnahme>> jeBox = new LinkedHashMap<>();
        for (Abnahme a : repo.abnahmen(null)) {
            jeBox.computeIfAbsent(a.boxId(), k -> new ArrayList<>()).add(a);
        }
        Map<String, String> abgeloest = abgeloestDurchAlle();
        return repo.boxen().stream()
                .map(b -> new Stand(b, schritte(b), jeBox.getOrDefault(b.id(), List.of()),
                        repo.inGebrauch(b.id(), b.edgeRef()), loeschtMit(repo.mitgeloescht(b.edgeRef())),
                        repo.kunde(b.edgeRef()).orElse(null), abgeloest.get(b.edgeRef())))
                .toList();
    }

    public Stand box(String edgeRef) {
        Box b = repo.box(edgeRef).orElseThrow(() -> nichtImRegister(edgeRef));
        return stand(b);
    }

    /** Ist die Referenz abgenommen, ist sie gekoppelt? (für den Werkstatt-Dienst, {@code GET …/einloesungen/{ref}}) */
    public record Gebrauch(boolean abgenommen, boolean gekoppelt) {
    }

    public Gebrauch gebrauch(String edgeRef) {
        boolean[] g = repo.abgenommenGekoppelt(edgeRef);
        return new Gebrauch(g[0], g[1]);
    }

    /** Für Referenzen ohne Prüfzeichen: kennt die Plattform sie schon? */
    public boolean referenzBekannt(String edgeRef) {
        return fernwartung.referenzBekannt(edgeRef) || fernwartung.box(edgeRef).isPresent();
    }

    // ── Register ──────────────────────────────────────────────────────────

    /**
     * Eine Box ins Register aufnehmen. Gibt es sie schon, bleibt alles, wie es
     * ist ({@code neu = false}): Ein zweiter Klick legt keine zweite Zeile an
     * und setzt keinen Haken zurück. {@code schritte}: was vor dem Aufnehmen
     * schon erledigt war (die Referenz entsteht erst mit dem ersten Start).
     */
    public Angelegt anlegen(String edgeRef, String boxArt, Collection<String> schritte, String notiz,
            Akteur akteur) {
        String art = boxArt == null || boxArt.isBlank() ? EDGE_LIGHT : boxArt.trim();
        if (!BOX_ARTEN.contains(art)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Unbekannte Box-Art „" + art + "“; erlaubt sind " + String.join(", ", BOX_ARTEN) + ".");
        }
        List<String> erledigt = schritte == null ? List.of() : List.copyOf(new LinkedHashSet<>(schritte));
        erledigt.forEach(WerkstattService::schrittPruefen);
        if (erledigt.size() > MAX_SCHRITTE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Zu viele Schritte.");
        }
        String text = notiz(notiz);
        return repo.schreibend(() -> {
            Optional<Box> da = repo.box(edgeRef);
            if (da.isPresent()) {
                return new Angelegt(false, stand(da.get()));
            }
            Map<String, SchrittStand> anfang = new LinkedHashMap<>();
            String jetzt = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS).toString();
            for (String s : erledigt) {
                anfang.put(s, new SchrittStand(jetzt, name(akteur)));
            }
            repo.boxAnlegen(edgeRef, art, schreibe(anfang), text, akteur.sub(), akteur.name());
            return new Angelegt(true, stand(repo.box(edgeRef).orElseThrow()));
        });
    }

    /** Einen Schritt abhaken oder den Haken wieder entfernen (idempotent). */
    public Stand schritt(String edgeRef, String schritt, boolean erledigt, Akteur akteur) {
        schrittPruefen(schritt);
        return repo.schreibend(() -> {
            Box b = repo.box(edgeRef).orElseThrow(() -> nichtImRegister(edgeRef));
            Map<String, SchrittStand> da = schritte(b);
            if (erledigt && !da.containsKey(schritt)) {
                if (da.size() >= MAX_SCHRITTE) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Zu viele Schritte.");
                }
                repo.schrittSetzen(b.id(), schritt, name(akteur), akteur.sub());
            } else if (!erledigt && da.containsKey(schritt)) {
                repo.schrittEntfernen(b.id(), schritt, akteur.sub());
            }
            return stand(repo.box(edgeRef).orElseThrow());
        });
    }

    /** Das LAN-Netz der Box festhalten (Entscheid 6a); geprüft wie in {@link LanNetz}. */
    public Stand lanNetz(String edgeRef, String text, Akteur akteur) {
        LanNetz lan;
        try {
            lan = LanNetz.parse(text, List.of(fernwartungProps.boxNetzwerk(), fernwartungProps.technikerNetzwerk()));
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, e.getMessage());
        }
        return repo.schreibend(() -> {
            Box b = repo.box(edgeRef).orElseThrow(() -> nichtImRegister(edgeRef));
            repo.lanNetzSetzen(b.id(), lan.text(), akteur.sub());
            return stand(repo.box(edgeRef).orElseThrow());
        });
    }

    /**
     * Eine Box löschen, etwa einen Fehlversuch (Wunsch des Kapitäns 05.11.2026: „nenn es wirklich löschen“).
     * Erlaubt, solange sie weder abgenommen noch gekoppelt ist ({@link WerkstattRepository#inGebrauch}: kein
     * ausgestelltes Zertifikat, kein Gerät eines Kunden, keine vorbereitete Anlage); sonst 409 mit dem Grund.
     *
     * <p>Mit ihr geht, was nur ihr gehört: ihr Tunnel-Zugang ({@link FernwartungService#boxLoeschen}: offene
     * Fenster schließen, der Peer fällt aus dem Soll-Stand), die nicht eingelösten Codes, der festgehaltene
     * Geräteschlüssel und eine offene Zertifikatsanfrage. Läufe des Werkstatt-Dienstes und Einlösungen bleiben
     * als Verlauf. Die ganze Lage steht vorher mit wer und wann in {@code werkstatt_box_entfernt}. Alles unter der
     * Werkstatt-Sperre in EINER Transaktion; die Fernwartung nimmt ihre Sperre darin (immer in dieser Reihenfolge).
     */
    public void loeschen(String edgeRef, Akteur akteur) {
        repo.schreibend(() -> {
            Box b = repo.box(edgeRef).orElseThrow(() -> nichtImRegister(edgeRef));
            List<String> gesperrt = repo.inGebrauch(b.id(), edgeRef);
            if (!gesperrt.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, edgeRef
                        + " lässt sich nicht löschen: " + String.join("; ", gesperrt) + ".");
            }
            Optional<FernwartungService.BoxGeloescht> tunnel = fernwartung.boxLoeschen(edgeRef,
                    "In der Werkstatt gelöscht", akteur);
            repo.fehlversuchLoeschen(b.id(), edgeRef, tunnel.map(this::tunnelJson).orElse(null), akteur.sub(),
                    akteur.name());
            return null;
        });
    }

    private String tunnelJson(FernwartungService.BoxGeloescht g) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", g.zugang().id().toString());
        m.put("adresse", g.zugang().adresse());
        m.put("publicKey", g.zugang().publicKey());
        m.put("statusVorher", g.zugang().status());
        m.put("angelegtAm", g.zugang().angelegtAm().toString());
        m.put("geschlosseneFenster", g.geschlosseneFenster().stream().map(f -> f.id().toString()).toList());
        try {
            return json.writeValueAsString(m);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** {@link WerkstattRepository.Mitgeloescht} in Worten, für die Bestätigung im Portal. */
    static List<String> loeschtMit(WerkstattRepository.Mitgeloescht m) {
        List<String> w = new ArrayList<>();
        if (m.tunnelAdresse() != null) {
            w.add("der Tunnel-Schlüssel (Adresse " + m.tunnelAdresse() + ")");
        }
        if (m.fenster() > 0) {
            w.add(m.fenster() == 1 ? "1 offenes Fernwartungs-Fenster" : m.fenster() + " offene Fernwartungs-Fenster");
        }
        if (m.codes() > 0) {
            w.add(m.codes() == 1 ? "1 Code des Werkstatt-Dienstes" : m.codes() + " Codes des Werkstatt-Dienstes");
        }
        if (m.geraeteschluessel()) {
            w.add("der festgehaltene Geräteschlüssel");
        }
        if (m.zertifikatsanfrage()) {
            w.add("die offene Zertifikatsanfrage");
        }
        return w;
    }

    // ── Abnahme ───────────────────────────────────────────────────────────

    /**
     * Das Abnahmeprotokoll anlegen. Verlangt: die Box im Register, als Edge
     * Light; jede Prüfung der Regel abgehakt; Host-Schlüssel und Fassung in
     * ihrer Form; ein LAN-Netz; einen Tunnel; und das Fenster der
     * Werkstatt-Probe an dieser Box, das offen war und jetzt zu ist
     * (Werkstatt-Regel 6: erst schließen, dann der abgewiesene Versuch).
     */
    public Abnahme abnahme(String edgeRef, String hostSchluessel, String fassung, Collection<String> pruefungen,
            UUID probeFensterId, String notiz, Akteur akteur) {
        List<String> abgehakt = pruefungen == null ? List.of() : List.copyOf(new LinkedHashSet<>(pruefungen));
        List<String> unbekannt = WerkstattPruefungen.unbekannt(abgehakt);
        if (!unbekannt.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Unbekannte Prüfung: " + String.join(", ", unbekannt) + ".");
        }
        List<String> fehlend = WerkstattPruefungen.fehlend(abgehakt);
        if (!fehlend.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Abnahme braucht jede Prüfung der Werkstatt-Regel. Es fehlt: " + String.join(", ", fehlend)
                            + ".");
        }
        String host = hostSchluessel == null ? "" : hostSchluessel.trim();
        if (!HOST_SCHLUESSEL.matcher(host).matches()) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Der Host-Schlüssel ist ein Fingerabdruck wie ssh-keygen -lf ihn zeigt: SHA256: und 43 Zeichen.");
        }
        String stand = fassung == null ? "" : fassung.trim();
        if (!FASSUNG.matcher(stand).matches()) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Fassung ist der Name des Programms auf der Box, etwa edge-light-g9c3368e3a.");
        }
        if (probeFensterId == null) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Abnahme braucht das Fenster der Werkstatt-Probe.");
        }
        String text = notiz(notiz);
        Box b = repo.box(edgeRef).orElseThrow(() -> nichtImRegister(edgeRef));
        if (EDGE_INDUSTRIE.equals(b.boxArt())) {
            // Die Prüfliste von Hand ist die der Mango; die des PFC200 belegt nur der Dienst.
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Abnahme eines PFC200 (Edge Industrie) schreibt nur der Werkstatt-Dienst, mit einem Beleg je "
                            + "Prüfung. Von Hand gibt es sie nicht.");
        }
        if (!EDGE_LIGHT.equals(b.boxArt())) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Eine Abnahme gibt es bisher nur für das Edge Light. Für die Docker-Box fehlt der Wartungstunnel "
                            + "für Linux und damit die Anmeldeprobe.");
        }
        if (b.lanNetz() == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Für " + edgeRef + " ist noch kein LAN-Netz festgehalten (Entscheid 6a).");
        }
        Zugang tunnel = fernwartung.box(edgeRef).orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT,
                "Für " + edgeRef + " ist kein Tunnel-Schlüssel hinterlegt."));
        Fenster probe = probeFensterZu(edgeRef, probeFensterId);
        String probeJson = schreibe(probeBeleg(probe));
        String pruefungenJson = schreibe(WerkstattPruefungen.ALLE);
        return repo.schreibend(() -> {
            UUID id = repo.abnahmeAnlegen(b.id(), edgeRef, host, stand, tunnel.adresse(), b.lanNetz(),
                    pruefungenJson, probeJson, text, akteur.sub(), akteur.name());
            return repo.abnahme(id).orElseThrow();
        });
    }

    /**
     * Die Abnahme des Werkstatt-Dienstes (WI-7 A): je Prüfung der Regel sein
     * Beleg, dazu das Root-Passwort verschlüsselt für den age-Schlüssel
     * „Box-Passwörter“ (WI-6 A). Sie bezieht sich auf die letzte Einlösung der
     * Box: Host-Schlüssel und Fassung müssen die sein, die die Box beim
     * Einlösen meldete, der Tunnel-Schlüssel der, den die Einlösung hinterlegt
     * hat, und das Probe-Fenster der Einlösung muss offen gewesen und jetzt zu
     * sein (Werkstatt-Regel 6). Das LAN-Netz wird wie im Register geprüft und
     * dort festgehalten.
     */
    public Abnahme abnahmeDesDienstes(String edgeRef, AbnahmeDesDienstes a, Akteur dienst) {
        // Das Gerät sagt das Register (dort trug der Dienst die Box beim Code ein).
        // Die Prüfliste ist die dieses Geräts; nennt der Dienst ein anderes, stimmt etwas nicht.
        Box b = repo.box(edgeRef).orElseThrow(() -> nichtImRegister(edgeRef));
        if (!EDGE_LIGHT.equals(b.boxArt()) && !EDGE_INDUSTRIE.equals(b.boxArt())) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Eine Abnahme gibt es bisher nur für das Edge Light und für Edge Industrie.");
        }
        String geraet = geraet(b.boxArt());
        if (a.geraet() != null && !a.geraet().isBlank() && !geraet.equals(a.geraet().trim())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Der Dienst nennt das Gerät " + a.geraet().trim()
                    + ", im Register steht " + edgeRef + " als " + b.boxArt() + ".");
        }
        List<String> liste = WerkstattPruefungen.fuer(geraet);
        Map<String, String> belege = a.belege() == null ? Map.of() : a.belege();
        List<String> unbekannt = WerkstattPruefungen.unbekannt(geraet, List.copyOf(belege.keySet()));
        if (!unbekannt.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Unbekannte Prüfung: " + String.join(", ", unbekannt) + ".");
        }
        List<String> leer = liste.stream()
                .filter(p -> belege.get(p) == null || belege.get(p).isBlank()).toList();
        // Übergangsfristen (Muster des Entscheids vom 15.11.2026 zu PR #1885): ein Dienst vor
        // Einrichtungs-WLAN bzw. vor der Direktvermarktung (Stufe 5) liefert alle Belege außer
        // den jüngsten; bis zur jeweiligen Frist geht die Abnahme trotzdem durch (die
        // Kennzeichnung je Prüfung rechnet das Portal aus pruefungen und belege aus). Welche
        // Prüfungen das Gerät kennt, bestimmt die Liste oben - einrichtung_wlan_bereit gibt es
        // nur an der Mango, direktvermarktung_bereit an beiden.
        boolean uebergang = WerkstattPruefungen.uebergangGiltFuer(leer, fernwartung.jetzt());
        if (!leer.isEmpty() && !uebergang) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Abnahme braucht für jede Prüfung der Werkstatt-Regel einen Beleg. Es fehlt: "
                            + String.join(", ", leer) + ".");
        }
        String angabenJson = angaben(a.angaben());
        Map<String, String> geordnet = new LinkedHashMap<>();
        for (String p : liste) {
            String roh = belege.get(p);
            if (roh == null) {
                continue; // nur einrichtung_wlan_bereit kann hier fehlen (s.o., Übergangsfrist)
            }
            String text = roh.trim();
            if (text.length() > MAX_BELEG) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                        "Der Beleg von " + p + " ist länger als " + MAX_BELEG + " Zeichen.");
            }
            geordnet.put(p, text);
        }
        String passwort = ageText(a.passwortAge());
        LanNetz lan;
        try {
            lan = LanNetz.parse(a.lanNetz(), List.of(fernwartungProps.boxNetzwerk(), fernwartungProps.technikerNetzwerk()));
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, e.getMessage());
        }
        String text = notiz(a.notiz());
        EinloesungRepository.Einloesung e = einloesungen.einloesungen(edgeRef).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT,
                        edgeRef + " hat keinen Einmal-Code eingelöst; ohne Einlösung keine Abnahme des Dienstes."));
        if (!e.hostSchluessel().equals(a.hostSchluessel())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Der Host-Schlüssel " + a.hostSchluessel()
                    + " ist nicht der, den die Box beim Einlösen meldete (" + e.hostSchluessel() + ").");
        }
        if (!e.fassung().equals(a.fassung())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Die Fassung " + a.fassung()
                    + " ist nicht die, die die Box beim Einlösen meldete (" + e.fassung() + ").");
        }
        Zugang tunnel = fernwartung.box(edgeRef).orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT,
                "Für " + edgeRef + " ist kein Tunnel-Schlüssel hinterlegt."));
        if (!tunnel.publicKey().equals(e.wireguardSchluessel())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Der Tunnel-Schlüssel von " + edgeRef + " ist nicht mehr der aus der Einlösung.");
        }
        Fenster probe = probeFensterZu(edgeRef, e.fensterId());
        String probeJson = schreibe(probeBeleg(probe));
        String pruefungenJson = schreibe(liste);
        String belegeJson = schreibe(geordnet);
        return repo.schreibend(() -> {
            if (!lan.text().equals(b.lanNetz())) {
                repo.lanNetzSetzen(b.id(), lan.text(), dienst.sub());
            }
            UUID id = repo.abnahmeDesDienstesAnlegen(b.id(), edgeRef, a.hostSchluessel(), a.fassung(),
                    tunnel.adresse(), lan.text(), pruefungenJson, probeJson, belegeJson, e.freigabeId(), e.id(),
                    passwort, angabenJson, text, dienst.sub(), dienst.name());
            return repo.abnahme(id).orElseThrow();
        });
    }

    /**
     * Das Fenster der Werkstatt-Probe an dieser Box: Es muss zu ihr gehören,
     * offen gewesen sein und jetzt zu sein (Werkstatt-Regel 6: erst schließen,
     * dann der abgewiesene Versuch).
     */
    private Fenster probeFensterZu(String edgeRef, UUID probeFensterId) {
        Fenster probe = fernwartung.fenster(edgeRef, null, FENSTER_SUCHE).stream()
                .filter(f -> f.id().equals(probeFensterId))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                        "Dieses Fenster gehört nicht zu " + edgeRef + "."));
        Instant jetzt = fernwartung.jetzt();
        if (probe.geschlossenAm() == null && probe.ende().isAfter(jetzt)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Das Fenster der Probe ist noch offen. Erst schließen und den Versuch wiederholen "
                            + "(Werkstatt-Regel 6).");
        }
        if (probe.geschlossenAm() != null && !probe.geschlossenAm().isAfter(probe.beginn())) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Dieses Fenster wurde abgesagt, bevor es begann; es war nie offen.");
        }
        return probe;
    }

    /**
     * Ein mit age verschlüsselter Text (ASCII-Hülle), sonst 422. Die Hülle muss
     * ein age-Kopf sein: So kann kein Klartext als „verschlüsselt“ durchgehen.
     */
    static String ageText(String text) {
        String t = text == null ? "" : text.trim();
        int anfang = t.indexOf(AGE_ANFANG);
        int ende = t.indexOf(AGE_ENDE);
        if (anfang != 0 || ende < 0 || t.length() > 4000 || !t.endsWith(AGE_ENDE)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Das Passwort muss mit age verschlüsselt sein (ASCII-Hülle, höchstens 4000 Zeichen).");
        }
        String rumpf = t.substring(AGE_ANFANG.length(), ende).replaceAll("\\s+", "");
        byte[] roh;
        try {
            roh = java.util.Base64.getDecoder().decode(rumpf);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Das Passwort muss mit age verschlüsselt sein: der Rumpf ist kein Base64.");
        }
        String kopf = "age-encryption.org/v1\n";
        if (roh.length <= kopf.length()
                || !new String(roh, 0, kopf.length(), java.nio.charset.StandardCharsets.US_ASCII).equals(kopf)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Das Passwort muss mit age verschlüsselt sein: kein age-Kopf.");
        }
        return t;
    }

    /**
     * Was das Portal über das Fenster der Probe weiß: wann es offen war, für
     * wen, wer es geschlossen hat, und was der Tunnel-Dienst dazu zuletzt
     * gemeldet hatte (null = keine Meldung nannte es).
     */
    private Map<String, Object> probeBeleg(Fenster f) {
        FensterStand gemeldet = rueckmeldung.fenster(List.of(f.id())).get(f.id());
        Map<String, Object> beleg = new LinkedHashMap<>();
        beleg.put("fensterId", f.id().toString());
        beleg.put("technikerName", f.technikerName());
        beleg.put("grund", f.grund());
        beleg.put("beginn", f.beginn().toString());
        beleg.put("ende", f.wirksamesEnde().toString());
        beleg.put("geschlossenAm", f.geschlossenAm() == null ? null : f.geschlossenAm().toString());
        beleg.put("geschlossenVon", f.geschlossenAm() == null ? null
                : f.geschlossenVonName() == null ? f.geschlossenVon() : f.geschlossenVonName());
        beleg.put("schluesselAbgeholtUm", gemeldet == null || gemeldet.schluesselAbgeholtUm() == null ? null
                : gemeldet.schluesselAbgeholtUm().toString());
        beleg.put("gemeldetAm", gemeldet == null ? null : gemeldet.angenommenAm().toString());
        return beleg;
    }

    // ── intern ────────────────────────────────────────────────────────────

    private Stand stand(Box b) {
        return new Stand(b, schritte(b), repo.abnahmen(b.id()), repo.inGebrauch(b.id(), b.edgeRef()),
                loeschtMit(repo.mitgeloescht(b.edgeRef())), repo.kunde(b.edgeRef()).orElse(null),
                abgeloestDurchAlle().get(b.edgeRef()));
    }

    private Map<String, SchrittStand> schritte(Box b) {
        try {
            Map<String, SchrittStand> m = json.readValue(b.schritteJson() == null ? "{}" : b.schritteJson(),
                    new TypeReference<LinkedHashMap<String, SchrittStand>>() { });
            return m == null ? Map.of() : m;
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("schritte von " + b.edgeRef() + " ist kein JSON-Objekt", e);
        }
    }

    /**
     * Die Angaben einer Abnahme als JSON ({@code null}, wenn es keine gibt):
     * was an der Abnahme steht, ohne eine Prüfung zu sein (beim PFC200
     * Bestellnummer, Firmware, Seriennummer). Wenige kurze Werte unter
     * einfachen Namen; kein Schlüsselmaterial.
     */
    private String angaben(Map<String, String> roh) {
        if (roh == null || roh.isEmpty()) {
            return null;
        }
        if (roh.size() > MAX_ANGABEN) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Eine Abnahme trägt höchstens " + MAX_ANGABEN + " Angaben.");
        }
        Map<String, String> geordnet = new java.util.TreeMap<>();
        for (Map.Entry<String, String> e : roh.entrySet()) {
            String wert = e.getValue() == null ? "" : e.getValue().trim();
            if (e.getKey() == null || !ANGABE_NAME.matcher(e.getKey()).matches() || wert.length() > MAX_ANGABE
                    || wert.contains("PRIVATE KEY") || wert.contains("AGE-SECRET-KEY") || wert.contains("-----BEGIN")) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Die Angabe „" + e.getKey()
                        + "“ hat keinen einfachen Namen, ist länger als " + MAX_ANGABE
                        + " Zeichen oder trägt Schlüsselmaterial.");
            }
            if (!wert.isEmpty()) {
                geordnet.put(e.getKey(), wert);
            }
        }
        return geordnet.isEmpty() ? null : schreibe(geordnet);
    }

    private String schreibe(Object wert) {
        try {
            return json.writeValueAsString(wert);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void schrittPruefen(String schritt) {
        if (schritt == null || !SCHRITT.matcher(schritt).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Ein Schritt heißt aus Kleinbuchstaben, Ziffern und _ (2 bis 40 Zeichen).");
        }
    }

    private static String notiz(String notiz) {
        if (notiz == null || notiz.isBlank()) {
            return null;
        }
        String t = notiz.trim();
        if (t.length() > 500) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Die Notiz hat höchstens 500 Zeichen.");
        }
        return t;
    }

    private static String name(Akteur a) {
        return a.name() == null || a.name().isBlank() ? a.sub() : a.name();
    }

    private static ResponseStatusException nichtImRegister(String edgeRef) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, edgeRef + " steht nicht im Werkstatt-Register.");
    }
}
