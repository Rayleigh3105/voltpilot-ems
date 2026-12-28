package com.voltpilot.api.strings;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Der Vertrag der Messeingänge ({@code docs/contracts/v2/messeingaenge.json}), byte-gleich als Ressource. */
public final class StringVertrag {

    /**
     * Die Messeingänge einer Familie. {@code bis} fehlt, wo nur die Erkennung die Zahl kennt; dann gilt
     * {@code ohneAnzahlBis}, solange kein Zählpunkt ({@code anzahl}) etwas sagt. {@code leistung} fehlt, wo das Gerät
     * kein Leistungsregister hat (dann Spannung mal Strom).
     */
    public record Familie(String familie, String wort, int von, Integer bis, Integer ohneAnzahlBis, String spannung,
            String strom, String leistung, List<String> anzahl) {

        public String punkt(String vorlage, int roh) {
            return vorlage.replace("{n}", Integer.toString(roh));
        }

        /** Die Nummer, die der Kunde liest: immer ab 1. */
        public int nummer(int roh) {
            return roh - von + 1;
        }
    }

    private static final StringVertrag VERTRAG = lade();

    private final Map<String, Familie> familien;
    private final List<String> nurSumme;
    private final int taktS;

    private StringVertrag(Map<String, Familie> familien, List<String> nurSumme, int taktS) {
        this.familien = familien;
        this.nurSumme = nurSumme;
        this.taktS = taktS;
    }

    public static StringVertrag vertrag() {
        return VERTRAG;
    }

    public int taktS() {
        return taktS;
    }

    /**
     * Die Familie mit Eingängen zu einer Komponente. SunSpec: die Box erkennt ihre Modelle selbst, die Eingänge stehen
     * im Modell 160.
     */
    public Familie familie(String komponentenFamilie) {
        if (komponentenFamilie == null) {
            return null;
        }
        boolean sunspec = komponentenFamilie.equals("sunspec") || komponentenFamilie.equals("sunspec_live");
        return familien.get(sunspec ? "sunspec.model_160" : komponentenFamilie);
    }

    public boolean nurSumme(String komponentenFamilie) {
        return nurSumme.contains(komponentenFamilie);
    }

    /** Alle Komponenten-Familien, für die die Fläche etwas zu sagen hat. */
    public List<String> komponentenFamilien() {
        List<String> out = new ArrayList<>(familien.keySet());
        out.addAll(nurSumme);
        out.add("sunspec");
        out.add("sunspec_live");
        return out;
    }

    private static StringVertrag lade() {
        try (InputStream in = StringVertrag.class.getResourceAsStream("/messeingaenge.json")) {
            JsonNode n = new ObjectMapper().readTree(in);
            Map<String, Familie> familien = new LinkedHashMap<>();
            for (JsonNode f : n.path("je_eingang")) {
                List<String> anzahl = new ArrayList<>();
                f.path("anzahl").forEach(a -> anzahl.add(a.asText()));
                familien.put(f.path("familie").asText(), new Familie(f.path("familie").asText(),
                        f.path("wort").asText(), f.path("von").asInt(),
                        f.path("bis").isInt() ? f.path("bis").asInt() : null,
                        f.path("ohne_anzahl_bis").isInt() ? f.path("ohne_anzahl_bis").asInt() : null,
                        f.path("spannung").asText(), f.path("strom").asText(),
                        f.path("leistung").isTextual() ? f.path("leistung").asText() : null, List.copyOf(anzahl)));
            }
            List<String> nurSumme = new ArrayList<>();
            n.path("nur_summe").forEach(x -> nurSumme.add(x.path("familie").asText()));
            return new StringVertrag(familien, List.copyOf(nurSumme), n.path("takt_s").asInt());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
