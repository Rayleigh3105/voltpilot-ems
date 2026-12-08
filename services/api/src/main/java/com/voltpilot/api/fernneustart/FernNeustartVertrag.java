package com.voltpilot.api.fernneustart;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Der Vertrag des Fern-Neustarts auf der Seite der Cloud ({@code docs/contracts/v2/mqtt-fern-neustart.md}, Fälle
 * {@code fern-neustart-vectors.json}): die drei festen Stufen, ihre Grenzen, der Auftrag, den die Cloud baut, der
 * Leser der Quittung, die Übergänge und der Lesezustand. Dieselben Zahlen und Wörter liest die Box (Go
 * {@code internal/fernneustart}) und das Portal ({@code fernNeustart.ts}); {@code FernNeustartVertragTest} hält alle
 * an den Vektoren.
 *
 * <p>Der Auftrag trägt nur das WORT einer Stufe. Was eine Stufe auf der Box tut, steht allein im Programm der Box -
 * kein Feld dieses Vertrags ist je ein Befehl, ein Argument oder ein Pfad.
 */
public final class FernNeustartVertrag {

    public static final String SCHEMA_VERSION = "1.0";
    public static final String FAEHIGKEIT = "fern_neustart";
    public static final String TOPIC_AUFTRAG = "fern-neustart";
    public static final String TOPIC_QUITTUNG = "fern-neustart-quittung";

    public static final String PROGRAMM = "programm";
    public static final String TUNNEL = "tunnel";
    public static final String BOX = "box";
    /** Das geschlossene Vokabular in der Reihenfolge der Vektoren. */
    public static final List<String> STUFEN = List.of(PROGRAMM, TUNNEL, BOX);

    public static final String GESENDET = "gesendet";
    public static final String ANGENOMMEN = "angenommen";
    public static final String AUSGEFUEHRT = "ausgefuehrt";
    public static final String ABGELEHNT = "abgelehnt";
    public static final String FEHLGESCHLAGEN = "fehlgeschlagen";
    public static final String KEINE_ANTWORT = "keine_antwort";
    public static final String KEINE_RUECKMELDUNG = "keine_rueckmeldung";

    /** Die Gründe je Zustand einer Quittung (zustaende der Vektoren). */
    public static final Map<String, List<String>> GRUENDE = Map.of(
            ANGENOMMEN, List.of(),
            AUSGEFUEHRT, List.of(),
            ABGELEHNT, List.of("abgelaufen", "zu_oft", "nicht_unterstuetzt", "update_laeuft", "laeuft_schon",
                    "ungueltig"),
            FEHLGESCHLAGEN, List.of("befehl_fehlgeschlagen", "kein_neustart", "unterbrochen"));

    /** Was das Portal zeigt: gespeicherte Zustände und die zwei gelesenen. */
    public static final List<String> LESEZUSTAENDE = List.of(GESENDET, ANGENOMMEN, AUSGEFUEHRT, ABGELEHNT,
            FEHLGESCHLAGEN, KEINE_ANTWORT, KEINE_RUECKMELDUNG);

    /** gueltig_bis liegt so weit nach ausgeloest_am; die Box lehnt einen späteren Auftrag als abgelaufen ab. */
    public static final Duration FRIST = Duration.ofSeconds(120);
    /** So lange darf eine Quittung „angenommen" ausbleiben, bevor die Cloud keine_antwort liest. */
    public static final Duration ANTWORT = Duration.ofSeconds(60);
    /** Ohne Status-Herzschlag so lange gilt eine Box als offline: kein Auftrag. */
    public static final Duration OFFLINE_NACH = Duration.ofSeconds(300);

    private FernNeustartVertrag() {
    }

    /** Kleinster Abstand zweier Aufträge derselben Stufe: höchstens ein Box-Neustart je 15 min. */
    public static Duration abstand(String stufe) {
        return switch (stufe) {
            case BOX -> Duration.ofMinutes(15);
            case PROGRAMM, TUNNEL -> Duration.ofMinutes(5);
            default -> throw new IllegalArgumentException("stufe " + stufe);
        };
    }

    /** So lange nach der Annahme darf die Ausführung ausbleiben, bevor die Cloud keine_rueckmeldung liest. */
    public static Duration rueckmeldung(String stufe) {
        return switch (stufe) {
            case PROGRAMM -> Duration.ofMinutes(5);
            case TUNNEL -> Duration.ofMinutes(3);
            case BOX -> Duration.ofMinutes(10);
            default -> throw new IllegalArgumentException("stufe " + stufe);
        };
    }

    public static boolean endzustand(String zustand) {
        return AUSGEFUEHRT.equals(zustand) || ABGELEHNT.equals(zustand) || FEHLGESCHLAGEN.equals(zustand);
    }

    /**
     * Schreibt einen Auftrag nur vorwärts fort (uebergaenge der Vektoren): {@code null} = die Meldung wird
     * verworfen, die Zeile bleibt. Ein Endzustand ändert sich nie wieder; nach der Annahme ist eine Ablehnung zu
     * spät.
     */
    public static String weiter(String von, String meldung) {
        if (endzustand(von) || !GRUENDE.containsKey(meldung)) {
            return null;
        }
        if (GESENDET.equals(von)) {
            return meldung;
        }
        if (ANGENOMMEN.equals(von) && (AUSGEFUEHRT.equals(meldung) || FEHLGESCHLAGEN.equals(meldung))) {
            return meldung;
        }
        return null;
    }

    /** Was die Cloud zeigt (gelesen, nie gespeichert): eine spätere Quittung gilt noch. */
    public static String lesezustand(String zustand, String stufe, Instant gesendetAm, Instant angenommenAm,
            Instant jetzt) {
        if (GESENDET.equals(zustand) && jetzt.isAfter(gesendetAm.plus(ANTWORT))) {
            return KEINE_ANTWORT;
        }
        if (ANGENOMMEN.equals(zustand) && angenommenAm != null && jetzt.isAfter(angenommenAm.plus(rueckmeldung(stufe)))) {
            return KEINE_RUECKMELDUNG;
        }
        return zustand;
    }

    /** Das Topic eines Auftrags an diese Box. */
    public static String topicAuftrag(UUID tenant, UUID site, UUID device) {
        return "ems/" + tenant + "/" + site + "/" + device + "/v2/" + TOPIC_AUFTRAG;
    }

    /**
     * Der Auftrag (Schema {@code mqtt-fern-neustart.schema.json}): Identität, Kennung, Stufe, Zeiten und - nur zur
     * Anzeige in der Box-Protokollzeile - das Subject des Auslösers. Sonst nichts.
     */
    public static byte[] auftrag(ObjectMapper mapper, UUID tenant, UUID site, UUID device, UUID auftragId,
            String stufe, Instant ausgeloestAm, String ausgeloestVon) {
        if (!STUFEN.contains(stufe)) {
            throw new IllegalArgumentException("stufe " + stufe);
        }
        ObjectNode n = mapper.createObjectNode();
        n.put("schema_version", SCHEMA_VERSION);
        n.put("tenant_id", tenant.toString());
        n.put("site_id", site.toString());
        n.put("device_id", device.toString());
        n.put("auftrag_id", auftragId.toString());
        n.put("stufe", stufe);
        n.put("ausgeloest_am", DateTimeFormatter.ISO_INSTANT.format(ausgeloestAm));
        n.put("gueltig_bis", DateTimeFormatter.ISO_INSTANT.format(ausgeloestAm.plus(FRIST)));
        if (ausgeloestVon != null && !ausgeloestVon.isBlank()) {
            n.put("ausgeloest_von", ausgeloestVon.length() > 128 ? ausgeloestVon.substring(0, 128) : ausgeloestVon);
        }
        return n.toString().getBytes(StandardCharsets.UTF_8);
    }

    /** Eine gelesene, gültige Quittung. {@code laeuftSeit} null = unbekannt. */
    public record Quittung(UUID tenantId, UUID siteId, UUID deviceId, UUID auftragId, String stufe, String zustand,
            String grund, Instant laeuftSeit, Instant ts) {
    }

    private static final Pattern UUID_MUSTER =
            Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    /**
     * Liest eine Quittung von {@code ems/{t}/{s}/{d}/v2/fern-neustart-quittung} (Familie quittung der Vektoren):
     * Topic- und Payload-Identität gleich, Fassung 1.0, bekannte Stufe, bekannter Zustand, ein Grund genau dort, wo
     * der Zustand einen verlangt, und aus seinem Vokabular. Unbekannte Felder werden überlesen. {@code null} =
     * verworfen.
     */
    public static Quittung quittung(String topic, byte[] payload, ObjectMapper mapper) {
        String[] p = topic == null ? new String[0] : topic.split("/", -1);
        if (p.length != 6 || !"ems".equals(p[0]) || !"v2".equals(p[4]) || !TOPIC_QUITTUNG.equals(p[5])) {
            return null;
        }
        JsonNode r;
        try {
            r = mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(payload);
        } catch (Exception e) {
            return null;
        }
        if (r == null || !r.isObject() || !r.path("schema_version").isTextual()
                || !SCHEMA_VERSION.equals(r.path("schema_version").asText())) {
            return null;
        }
        UUID tenant = uuid(r, "tenant_id");
        UUID site = uuid(r, "site_id");
        UUID device = uuid(r, "device_id");
        UUID auftrag = uuid(r, "auftrag_id");
        if (tenant == null || site == null || device == null || auftrag == null || !p[1].equals(tenant.toString())
                || !p[2].equals(site.toString()) || !p[3].equals(device.toString())) {
            return null;
        }
        String stufe = r.path("stufe").isTextual() ? r.path("stufe").asText() : null;
        String zustand = r.path("zustand").isTextual() ? r.path("zustand").asText() : null;
        if (!STUFEN.contains(stufe) || zustand == null || !GRUENDE.containsKey(zustand)) {
            return null;
        }
        JsonNode g = r.path("grund");
        List<String> erlaubt = GRUENDE.get(zustand);
        String grund = null;
        if (erlaubt.isEmpty()) {
            if (!g.isMissingNode()) {
                return null;
            }
        } else {
            if (!g.isTextual() || !erlaubt.contains(g.asText())) {
                return null;
            }
            grund = g.asText();
        }
        Instant ts = zeit(r.path("ts"));
        if (ts == null) {
            return null;
        }
        Instant laeuftSeit = null;
        JsonNode l = r.path("laeuft_seit");
        if (!l.isMissingNode()) {
            laeuftSeit = zeit(l);
            if (laeuftSeit == null) {
                return null;
            }
        }
        // laeuft_seit gilt nur zur Ausführung von programm und box; sonst überlesen.
        if (TUNNEL.equals(stufe) || !(AUSGEFUEHRT.equals(zustand) || FEHLGESCHLAGEN.equals(zustand))) {
            laeuftSeit = null;
        }
        return new Quittung(tenant, site, device, auftrag, stufe, zustand, grund, laeuftSeit, ts);
    }

    private static UUID uuid(JsonNode r, String feld) {
        JsonNode n = r.path(feld);
        return n.isTextual() && UUID_MUSTER.matcher(n.asText()).matches() ? UUID.fromString(n.asText()) : null;
    }

    private static Instant zeit(JsonNode n) {
        if (!n.isTextual()) {
            return null;
        }
        try {
            return OffsetDateTime.parse(n.asText()).toInstant();
        } catch (Exception e) {
            return null;
        }
    }
}
