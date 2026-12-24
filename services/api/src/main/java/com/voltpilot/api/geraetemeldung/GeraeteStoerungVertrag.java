package com.voltpilot.api.geraetemeldung;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Die Wörter des Vertrags {@code docs/contracts/v2/geraete-stoerung.json}: welche Katalogpunkte die Box als Stör- und
 * Zustandswörter der Wechselrichter liest. Die Datei selbst liegt im Klassenpfad ({@code /uems}), keine Kopie.
 */
public final class GeraeteStoerungVertrag {

    /**
     * Ein Wort: Katalogpunkt, Familie und Wortname, Art ({@code bitfield} oder {@code state}). {@code tabellenwort}
     * ist der Name, unter dem die Klartext-Tabelle seine Codes führt: mehrere Wörter (die vier Fehlercodes eines
     * Motors) teilen eine Tabelle. Eine Vorlage ({@code vorlage}) steht im Katalog mit {@code [*]} und gilt für
     * Blöcke 1 bis {@code hoechstens}. {@code ruhewert}: der Wert eines Zustandswortes, der "keine Meldung" heißt, sonst
     * {@code null}.
     */
    public record Wort(String punkt, String familie, String katalogFamilie, String wort, String tabellenwort,
            String art, int breiteBit, boolean niedrigesWortZuerst, int taktS, boolean vorlage, int hoechstens, Integer ruhewert) {
        public boolean istBitfeld() {
            return "bitfield".equals(art);
        }

        /** Der konkrete Punkt eines Blocks (ab 1); bei einem Wort ohne Vorlage der Punkt selbst. */
        public String punktFuer(int block) {
            return vorlage ? punkt.replace(BLOCK_VORLAGE, "[" + block + "]") : punkt;
        }
    }

    private static final String BLOCK_VORLAGE = "[*]";
    private static final Pattern BLOCK = Pattern.compile("\\[(\\d+)\\]");

    private static final GeraeteStoerungVertrag INSTANZ = laden();

    private final List<Wort> woerter;
    private final Map<String, Wort> jePunkt;
    private final int weicheGrenzeJeMinute;
    private final Wort zuordnung;

    private GeraeteStoerungVertrag(List<Wort> woerter, Wort zuordnung, int weicheGrenzeJeMinute) {
        this.zuordnung = zuordnung;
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

    /** Das Wort zu einem Katalogpunkt, auch zu dem konkreten Punkt einer Vorlage ({@code biogas.m[2].fehler1}), sonst {@code null}. */
    public Wort wort(String punkt) {
        Wort w = jePunkt.get(punkt);
        if (w != null) {
            return w;
        }
        Wort vorlage = jePunkt.get(BLOCK.matcher(punkt).replaceFirst(Matcher.quoteReplacement(BLOCK_VORLAGE)));
        Integer block = block(punkt);
        return vorlage != null && vorlage.vorlage() && block != null && block >= 1 && block <= vorlage.hoechstens()
                ? vorlage : null;
    }

    /** Der Block (ab 1) im konkreten Punkt einer Vorlage, sonst {@code null}. */
    public static Integer block(String punkt) {
        Matcher m = BLOCK.matcher(punkt);
        return m.find() ? Integer.valueOf(m.group(1)) : null;
    }

    /** Der Punkt, der zu einem Block seine Einheit im Erzeuger-Bild nennt ({@code biogas.m[*].einheit}). */
    public Wort zuordnung() {
        return zuordnung;
    }

    public int weicheGrenzeJeMinute() {
        return weicheGrenzeJeMinute;
    }

    private static Wort wort(JsonNode n) {
        String wort = n.path("wort").asText();
        return new Wort(n.path("punkt").asText(), n.path("familie").asText(), n.path("katalog_familie").asText(), wort,
                n.path("tabelle_wort").asText(wort), n.path("art").asText(), n.path("breite_bit").asInt(),
                "little".equals(n.path("wortfolge").asText()), n.path("takt_s").asInt(),
                n.path("vorlage").asBoolean(false), n.path("hoechstens").asInt(1),
                n.has("ruhewert") ? n.path("ruhewert").asInt() : null);
    }

    private static GeraeteStoerungVertrag laden() {
        try (InputStream in = GeraeteStoerungVertrag.class.getResourceAsStream("/uems/geraete-stoerung.json")) {
            if (in == null) {
                throw new IllegalStateException("geraete-stoerung.json fehlt im Klassenpfad");
            }
            JsonNode root = new ObjectMapper().readTree(in);
            List<Wort> liste = new ArrayList<>();
            for (JsonNode n : root.path("woerter")) {
                liste.add(wort(n));
            }
            JsonNode z = root.path("zuordnung").path(0);
            return new GeraeteStoerungVertrag(liste, z.isMissingNode() ? null : wort(z),
                    root.path("weiche_grenze_je_minute").asInt());
        } catch (IOException e) {
            throw new IllegalStateException("geraete-stoerung.json unlesbar", e);
        }
    }
}
