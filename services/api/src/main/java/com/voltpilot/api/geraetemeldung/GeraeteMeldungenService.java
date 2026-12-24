package com.voltpilot.api.geraetemeldung;

import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository.Probe;
import com.voltpilot.api.geraetemeldung.GeraeteStoerung.Meldung;
import com.voltpilot.api.geraetemeldung.GeraeteStoerungVertrag.Wort;
import com.voltpilot.api.measurement.MeasurementSelectionRepository;
import com.voltpilot.api.measurement.MeasurementSelectionRepository.DeviceScope;
import java.math.BigInteger;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Karte „Das Gerät meldet“: was ein Wechselrichter oder eine Motorsteuerung über ihre Stör- und Zustandswörter
 * meldet, in Klartext, mit Zeitraum. Nur lesend; ein Wert ohne gute, frische Probe ist unbekannt und nie „keine Störung“.
 */
@Service
public class GeraeteMeldungenService {

    /** Wie alt die jüngste Probe eines Worts höchstens sein darf (Takt 60 s, dazu Verzögerung von Plan und Weg). */
    static final Duration FRISCH = Duration.ofMinutes(10);
    static final Duration RUECKBLICK = Duration.ofDays(7);
    static final int VERLAUF_HOECHSTENS = 30;

    /** {@code nicht_gelesen}: kein Wort im Messplan; {@code wartet_auf_box}: Wörter im Plan, aber noch keines von der Box angewendet; {@code unbekannt}: kein gutes, frisches Wort; sonst {@code meldet} oder {@code keine}. */
    public record Antwort(String status, Instant gelesenAm, List<Zeile> aktuell, List<Zeile> verlauf) {}

    /**
     * Eine Meldung mit Zeitraum; {@code bis} ist {@code null}, solange sie anliegt. {@code block} ist bei einer
     * Motorsteuerung der Block der Motorwerte (ab 1), {@code einheit} die Einheit des Motors im Erzeuger-Bild, die der
     * Block nennt; beide sind {@code null}, wo das Wort zu keinem Block gehört oder die Einheit unbekannt ist.
     */
    public record Zeile(UUID entityId, String familie, String wort, String wortAnzeige, int code, String titel,
            String ursache, String schritt, String lage, String herstellertext, String herkunft, Instant von,
            Instant bis, Integer block, Integer einheit) {}

    private final MeasurementSelectionRepository selections;
    private final GeraeteMeldungenRepository proben;

    public GeraeteMeldungenService(MeasurementSelectionRepository selections, GeraeteMeldungenRepository proben) {
        this.selections = selections;
        this.proben = proben;
    }

    /** Die Karte einer Komponente an einer Box; ein fremdes oder unbekanntes Gerät ist 404. */
    public Antwort lesen(UUID deviceId, UUID entityId) {
        return lesen(deviceId, entityId, Instant.now());
    }

    public Antwort lesen(UUID deviceId, UUID entityId, Instant jetzt) {
        return lesen(deviceId, entityId, jetzt, true);
    }

    /**
     * Nur der heutige Stand aus den jüngsten Proben, ohne die Wechsel der sieben Tage: für die Zustandsquelle des
     * Werte-Katalogs, die jeden Takt liest und weder Zeiträume noch Verlauf braucht ({@code von} ist dann die Zeit der
     * Probe).
     */
    public Antwort lesenAktuell(UUID deviceId, UUID entityId, Instant jetzt) {
        return lesen(deviceId, entityId, jetzt, false);
    }

    private Antwort lesen(UUID deviceId, UUID entityId, Instant jetzt, boolean mitVerlauf) {
        DeviceScope scope = selections.deviceScope(deviceId);
        if (scope == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Gerät nicht gefunden.");
        }
        List<MeasurementSelectionRepository.Row> worte = selections.current(deviceId).stream()
                .filter(r -> r.enabled() && entityId.equals(r.entityId())
                        && GeraeteStoerungVertrag.vertrag().wort(r.pointKey()) != null)
                .toList();
        Set<String> gewaehlt = worte.stream().map(MeasurementSelectionRepository.Row::pointKey)
                .collect(Collectors.toCollection(java.util.LinkedHashSet::new));
        // Der Takt liest nur, was noch frisch ist: eine ältere Probe machte den Stand ohnehin unbekannt.
        List<Probe> neueste = proben.neueste(deviceId, entityId, gewaehlt, mitVerlauf ? null : jetzt.minus(FRISCH));
        Map<Integer, Integer> einheiten = einheiten(deviceId, entityId, gewaehlt, jetzt);
        // Die Box nimmt neue Wörter erst mit ihrem Update an und lehnt sie davor als unsupported_catalog oder
        // edge_too_old ab. Nur solange alle Wörter so auf das Update warten und keine Probe vorliegt, wird das Gerät
        // noch nicht gelesen; eine Ablehnung, die ein Update nicht behebt (Budget, Anbindung), bleibt unbekannt.
        if (!gewaehlt.isEmpty() && neueste.isEmpty() && worte.stream().allMatch(GeraeteMeldungenService::wartetAufUpdate)) {
            return new Antwort("wartet_auf_box", null, List.of(), List.of());
        }
        return auswerten(entityId, gewaehlt, neueste,
                mitVerlauf ? proben.wechsel(deviceId, entityId, gewaehlt, jetzt.minus(RUECKBLICK)) : null, jetzt,
                einheiten);
    }

    /**
     * Welche Einheit im Erzeuger-Bild zu welchem Block der Motorwerte gehört, aus der jüngsten guten, frischen Probe
     * von {@code biogas.m[k].einheit}. Eine fehlende, schlechte oder alte Probe lässt den Block ohne Einheit: eine
     * Meldung wird dann keinem Motor zugeschrieben, nie dem falschen.
     */
    private Map<Integer, Integer> einheiten(UUID deviceId, UUID entityId, Set<String> gewaehlt, Instant jetzt) {
        GeraeteStoerungVertrag vertrag = GeraeteStoerungVertrag.vertrag();
        Wort zuordnung = vertrag.zuordnung();
        if (zuordnung == null) {
            return Map.of();
        }
        Map<String, Integer> jeBlock = new HashMap<>();
        for (String punkt : gewaehlt) {
            Integer block = GeraeteStoerungVertrag.block(punkt);
            if (block != null && vertrag.wort(punkt).vorlage()) {
                jeBlock.put(zuordnung.punktFuer(block), block);
            }
        }
        if (jeBlock.isEmpty()) {
            return Map.of();
        }
        Map<Integer, Integer> out = new HashMap<>();
        for (Probe p : proben.neueste(deviceId, entityId, jeBlock.keySet(), jetzt.minus(FRISCH))) {
            if (!jeBlock.containsKey(p.punkt())) {
                continue;
            }
            BigInteger wert = "good".equals(p.guete()) && !p.zeit().isBefore(jetzt.minus(FRISCH))
                    ? wertVon(zuordnung, p) : null;
            if (wert != null && wert.signum() > 0 && wert.bitLength() < 31) {
                out.put(jeBlock.get(p.punkt()), wert.intValueExact());
            }
        }
        return out;
    }

    private static boolean wartetAufUpdate(MeasurementSelectionRepository.Row r) {
        return "pending_edge".equals(r.applyStatus())
                || "rejected".equals(r.applyStatus())
                        && ("unsupported_catalog".equals(r.applyReason()) || "edge_too_old".equals(r.applyReason()));
    }

    /** {@code wechsel == null}: nur der heutige Stand, {@code von} ist die Zeit der jüngsten Probe des Worts. */
    static Antwort auswerten(UUID entityId, Set<String> gewaehlt, List<Probe> neueste, List<Probe> wechsel,
            Instant jetzt) {
        return auswerten(entityId, gewaehlt, neueste, wechsel, jetzt, Map.of());
    }

    static Antwort auswerten(UUID entityId, Set<String> gewaehlt, List<Probe> neueste, List<Probe> wechsel,
            Instant jetzt, Map<Integer, Integer> einheiten) {
        if (gewaehlt.isEmpty()) {
            return new Antwort("nicht_gelesen", null, List.of(), List.of());
        }
        GeraeteStoerungVertrag vertrag = GeraeteStoerungVertrag.vertrag();
        GeraeteMeldungTabelle tabelle = GeraeteMeldungTabelle.tabelle();
        Instant juengste = neueste.stream().map(Probe::zeit).max(Comparator.naturalOrder()).orElse(null);

        // Alle Wörter lesbar und frisch? Ein altes oder schlechtes Wort macht den Stand unbekannt, nie „in Ordnung“.
        Map<String, BigInteger> jetztWert = new HashMap<>();
        boolean luecke = false;
        for (String punkt : gewaehlt) {
            Probe p = neueste.stream().filter(x -> x.punkt().equals(punkt)).findFirst().orElse(null);
            BigInteger wert = p == null || !"good".equals(p.guete()) || p.zeit().isBefore(jetzt.minus(FRISCH))
                    ? null : wertVon(vertrag.wort(punkt), p);
            if (wert == null) {
                luecke = true;
            } else {
                jetztWert.put(punkt, wert);
            }
        }

        List<Zeile> aktuell = new ArrayList<>();
        List<Zeile> verlauf = new ArrayList<>();
        Map<String, List<Probe>> jeWort = (wechsel == null ? List.<Probe>of() : wechsel).stream().collect(Collectors.groupingBy(Probe::punkt,
                LinkedHashMap::new, Collectors.toList()));
        for (String punkt : gewaehlt) {
            Wort wort = vertrag.wort(punkt);
            // Je Code: seit wann liegt er an (offene Zeit) und wie lange lag er an (geschlossene Zeiträume).
            Map<Integer, Instant> offen = new TreeMap<>();
            Map<Integer, Meldung> bekannt = new HashMap<>();
            for (Probe p : jeWort.getOrDefault(punkt, List.of())) {
                BigInteger wert = "good".equals(p.guete()) ? wertVon(wort, p) : null;
                Map<Integer, Meldung> jetztCodes = new HashMap<>();
                if (wert != null) {
                    for (Meldung m : GeraeteStoerung.aktiv(wort, wert, tabelle)) {
                        jetztCodes.put(m.code(), m);
                    }
                }
                // Ein unlesbarer Wert beendet nichts: ohne gute Probe ist unbekannt, ob die Meldung noch anliegt.
                for (var it = offen.entrySet().iterator(); it.hasNext(); ) {
                    var e = it.next();
                    if (wert != null && !jetztCodes.containsKey(e.getKey())) {
                        verlauf.add(zeile(entityId, punkt, wort, bekannt.get(e.getKey()), e.getValue(), p.zeit(), tabelle, einheiten));
                        it.remove();
                    }
                }
                for (var m : jetztCodes.entrySet()) {
                    offen.putIfAbsent(m.getKey(), p.zeit());
                    bekannt.put(m.getKey(), m.getValue());
                }
            }
            BigInteger heute = jetztWert.get(punkt);
            if (wechsel == null && heute != null) {
                Instant zeit = neueste.stream().filter(x -> x.punkt().equals(punkt)).findFirst().orElseThrow().zeit();
                for (Meldung m : GeraeteStoerung.aktiv(wort, heute, tabelle)) {
                    aktuell.add(zeile(entityId, punkt, wort, m, zeit, null, tabelle, einheiten));
                }
            }
            for (var e : offen.entrySet()) {
                Zeile z = zeile(entityId, punkt, wort, bekannt.get(e.getKey()), e.getValue(), null, tabelle, einheiten);
                if (heute != null) {
                    aktuell.add(z);
                } else {
                    verlauf.add(z); // der Stand ist unbekannt: die Meldung steht im Verlauf, nicht als „jetzt“
                }
            }
        }
        // Meldet eine Motorsteuerung denselben Code in zwei ihrer vier Codeworte, ist es eine Meldung.
        aktuell = ohneDoppelte(aktuell, false);
        verlauf = ohneDoppelte(verlauf, true);
        verlauf.sort(Comparator.comparing(Zeile::von).reversed());
        if (verlauf.size() > VERLAUF_HOECHSTENS) {
            verlauf = new ArrayList<>(verlauf.subList(0, VERLAUF_HOECHSTENS));
        }
        aktuell.sort(Comparator.comparing((Zeile z) -> !"stoerung".equals(z.lage())).thenComparing(Zeile::von));
        String status = luecke && aktuell.isEmpty() ? "unbekannt" : aktuell.isEmpty() ? "keine" : "meldet";
        return new Antwort(status, juengste, aktuell, verlauf);
    }

    /** Im Verlauf zählt der Zeitraum mit; was jetzt anliegt, ist je Motorblock und Code eine Meldung. */
    private static List<Zeile> ohneDoppelte(List<Zeile> zeilen, boolean mitZeitraum) {
        Map<String, Zeile> je = new LinkedHashMap<>();
        for (Zeile z : zeilen) {
            if (z.block() == null) {
                // Nur die vier Codeworte eines Motors sind ein Wort; zwei Herstellerereignisse eines Wechselrichters bleiben zwei.
                je.put("zeile|" + je.size(), z);
                continue;
            }
            je.putIfAbsent(z.entityId() + "|" + z.familie() + "|" + z.wortAnzeige() + "|" + z.block() + "|" + z.code()
                    + (mitZeitraum ? "|" + z.von() + "|" + z.bis() : ""), z);
        }
        return new ArrayList<>(je.values());
    }

    private static Zeile zeile(UUID entityId, String punkt, Wort wort, Meldung m, Instant von, Instant bis,
            GeraeteMeldungTabelle tabelle, Map<Integer, Integer> einheiten) {
        Integer block = wort.vorlage() ? GeraeteStoerungVertrag.block(punkt) : null;
        return new Zeile(entityId, wort.familie(), wort.wort(),
                tabelle.anzeige(wort.familie(), wort.tabellenwort()), m.code(), m.titel(), m.ursache(), m.schritt(),
                m.lage(), m.herstellertext(), tabelle.herkunft(wort.familie()), von, bis, block,
                block == null ? null : einheiten.get(block));
    }

    /** Der Wert einer Probe, oder {@code null}, wenn sie nicht als Wort lesbar ist. */
    static BigInteger wertVon(Wort wort, Probe p) {
        if (p.zahl() != null) {
            return GeraeteStoerung.wertAusZahl(p.zahl());
        }
        return GeraeteStoerung.wertAusHex(p.hex(), wort.niedrigesWortZuerst());
    }
}
