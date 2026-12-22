package com.voltpilot.api.geraetemeldung;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Die Klartext-Tabelle je Herstellerfamilie ({@code geraetemeldungen/tabelle.json}): Titel, Ursache, nächster Schritt
 * und Lage je Code eines Worts, dazu die Herkunft der Familie. Was dort nicht steht, wird nie geraten.
 */
public final class GeraeteMeldungTabelle {

    /** Ein Code der Tabelle. {@code lage}: {@code ok}, {@code hinweis} oder {@code stoerung}. */
    public record Eintrag(String herstellertext, String titel, String ursache, String schritt, String lage) {}

    private record Wortzeile(String anzeige, Map<Integer, Eintrag> codes) {}

    private static final GeraeteMeldungTabelle INSTANZ = laden();

    private final Map<String, String> herkunft;
    private final Map<String, Wortzeile> woerter;

    private GeraeteMeldungTabelle(Map<String, String> herkunft, Map<String, Wortzeile> woerter) {
        this.herkunft = herkunft;
        this.woerter = woerter;
    }

    public static GeraeteMeldungTabelle tabelle() {
        return INSTANZ;
    }

    /** Der Eintrag zu Familie, Wort und Code, sonst {@code null}. */
    public Eintrag eintrag(String familie, String wort, int code) {
        Wortzeile z = woerter.get(familie + "/" + wort);
        return z == null ? null : z.codes().get(code);
    }

    /** Ob die Tabelle zu diesem Wort überhaupt Codes kennt. */
    public boolean kenntCodes(String familie, String wort) {
        Wortzeile z = woerter.get(familie + "/" + wort);
        return z != null && !z.codes().isEmpty();
    }

    public boolean kenntWort(String familie, String wort) {
        return woerter.containsKey(familie + "/" + wort);
    }

    public String anzeige(String familie, String wort) {
        Wortzeile z = woerter.get(familie + "/" + wort);
        return z == null ? wort : z.anzeige();
    }

    public String herkunft(String familie) {
        return herkunft.get(familie);
    }

    private static GeraeteMeldungTabelle laden() {
        try (InputStream in = GeraeteMeldungTabelle.class.getResourceAsStream("/geraetemeldungen/tabelle.json")) {
            if (in == null) {
                throw new IllegalStateException("tabelle.json der Gerätemeldungen fehlt im Klassenpfad");
            }
            JsonNode root = new ObjectMapper().readTree(in);
            Map<String, String> herkunft = new HashMap<>();
            Map<String, Wortzeile> woerter = new HashMap<>();
            root.path("familien").fields().forEachRemaining(f -> {
                herkunft.put(f.getKey(), f.getValue().path("herkunft").asText());
                f.getValue().path("woerter").fields().forEachRemaining(w -> {
                    Map<Integer, Eintrag> codes = new HashMap<>();
                    w.getValue().path("codes").fields().forEachRemaining(c -> codes.put(Integer.valueOf(c.getKey()),
                            new Eintrag(c.getValue().path("hersteller").asText(), c.getValue().path("titel").asText(),
                                    c.getValue().path("ursache").asText(), c.getValue().path("schritt").asText(),
                                    c.getValue().path("lage").asText())));
                    woerter.put(f.getKey() + "/" + w.getKey(),
                            new Wortzeile(w.getValue().path("anzeige").asText(), Map.copyOf(codes)));
                });
            });
            return new GeraeteMeldungTabelle(Map.copyOf(herkunft), Map.copyOf(woerter));
        } catch (IOException e) {
            throw new IllegalStateException("tabelle.json der Gerätemeldungen unlesbar", e);
        }
    }
}
