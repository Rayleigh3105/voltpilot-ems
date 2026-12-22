package com.voltpilot.api.geraetemeldung;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Die Wörter des Vertrags {@code docs/contracts/v2/geraete-stoerung.json}: welche Katalogpunkte die Box als Stör- und
 * Zustandswörter der Wechselrichter liest. Die Datei selbst liegt im Klassenpfad ({@code /uems}), keine Kopie.
 */
public final class GeraeteStoerungVertrag {

    /** Ein Wort: Katalogpunkt, Familie und Wortname der Tabelle, Art ({@code bitfield} oder {@code state}). */
    public record Wort(String punkt, String familie, String katalogFamilie, String wort, String art, int breiteBit,
            boolean niedrigesWortZuerst, int taktS) {
        public boolean istBitfeld() {
            return "bitfield".equals(art);
        }
    }

    private static final GeraeteStoerungVertrag INSTANZ = laden();

    private final List<Wort> woerter;
    private final Map<String, Wort> jePunkt;
    private final int weicheGrenzeJeMinute;

    private GeraeteStoerungVertrag(List<Wort> woerter, int weicheGrenzeJeMinute) {
        this.woerter = List.copyOf(woerter);
        this.jePunkt = woerter.stream().collect(Collectors.toUnmodifiableMap(Wort::punkt, w -> w));
        this.weicheGrenzeJeMinute = weicheGrenzeJeMinute;
    }

    public static GeraeteStoerungVertrag vertrag() {
        return INSTANZ;
    }

    public List<Wort> woerter() {
        return woerter;
    }

    /** Das Wort zu einem Katalogpunkt, sonst {@code null}. */
    public Wort wort(String punkt) {
        return jePunkt.get(punkt);
    }

    public int weicheGrenzeJeMinute() {
        return weicheGrenzeJeMinute;
    }

    private static GeraeteStoerungVertrag laden() {
        try (InputStream in = GeraeteStoerungVertrag.class.getResourceAsStream("/uems/geraete-stoerung.json")) {
            if (in == null) {
                throw new IllegalStateException("geraete-stoerung.json fehlt im Klassenpfad");
            }
            JsonNode root = new ObjectMapper().readTree(in);
            List<Wort> liste = new ArrayList<>();
            for (JsonNode n : root.path("woerter")) {
                liste.add(new Wort(n.path("punkt").asText(), n.path("familie").asText(),
                        n.path("katalog_familie").asText(), n.path("wort").asText(), n.path("art").asText(),
                        n.path("breite_bit").asInt(), "little".equals(n.path("wortfolge").asText()),
                        n.path("takt_s").asInt()));
            }
            return new GeraeteStoerungVertrag(liste, root.path("weiche_grenze_je_minute").asInt());
        } catch (IOException e) {
            throw new IllegalStateException("geraete-stoerung.json unlesbar", e);
        }
    }
}
