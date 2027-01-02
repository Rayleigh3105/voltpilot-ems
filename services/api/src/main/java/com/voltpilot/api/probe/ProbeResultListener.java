package com.voltpilot.api.probe;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.kundenbereich.Rueckmeldeweg;
import com.voltpilot.api.provisioning.BrokerVerbindung;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Receives a device's probe answer on {@code ems/+/+/+/v2/probe-result} and
 * hands it to the request thread waiting in {@link ProbeRegistry}.
 *
 * <p>Same authorization posture as every sibling listener on the device topics
 * (control / curtailment / consumers / purge): the broker ACL + the mTLS
 * certificate CN are what make a device able to publish here at all, and the
 * topic identity is re-validated against the payload as the second half of the
 * same discipline. The registry then applies the third: an answer is only
 * accepted for the device the question was addressed to.
 *
 * <p><b>Nothing is written to the database.</b> A probe is the answer to a
 * question asked seconds ago; it lives in memory until the waiting thread takes
 * it, and disappears with it. That is also why this listener - unlike its
 * siblings - resolves no device row and needs no tenant context.
 *
 * <p>Rides {@code voltpilot.provisioning.enabled} rather than a flag of its own.
 * That is deliberate: a listener behind a NEW default-off switch has to be
 * pulled into the gitops env before it ever runs in production, and that
 * omission has bitten this codebase before (the OTA listener flag). This one is
 * live exactly where the probe's own distribution path is live.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.provisioning.enabled", havingValue = "true")
public class ProbeResultListener extends Rueckmeldeweg {

    private static final Logger log = LoggerFactory.getLogger(ProbeResultListener.class);
    private static final String RESULT_FILTER = "ems/+/+/+/v2/probe-result";

    /**
     * The contract's closed error vocabulary. An unknown word is DROPPED rather
     * than passed on - the sibling listeners' rule ("a word we do not
     * understand must not become a sentence"), and here it also stops a device
     * from putting arbitrary text in front of a customer.
     */
    private static final Set<String> ERROR_CODES = Set.of(
            "invalid_request", "unreachable", "no_answer", "invalid_response",
            "implausible", "timeout", "not_supported", "rate_limited");

    /** A bound on what one answer may carry - the contract says at most 8 ops. */
    private static final int MAX_RESULTS = 8;

    /**
     * Wie viele benannte Messwert-Zeilen ({@code samples}) eine Antwort höchstens
     * trägt. Mehr Zeilen als es Zuordnungen geben KANN wären keine Antwort auf
     * die gestellte Frage.
     */
    private static final int MAX_SAMPLES = 16;
    /** A bound on the German sentence a device may hand to a customer. */
    private static final int MAX_MESSAGE = 400;

    /**
     * The finding's closed vocabulary. An unknown channel or rule is DROPPED
     * (the sibling listeners' rule: a word we do not understand must not become
     * a sentence) - and here it additionally decides whether a customer is
     * OFFERED the "run this plant without that channel" override, so guessing
     * would be a policy decision made by a device.
     */
    private static final Set<String> FINDING_CHANNELS = Set.of(ProbeResult.Finding.CHANNEL_SOC);
    private static final Set<String> FINDING_RULES = Set.of(
            ProbeResult.Finding.RULE_MISSING, ProbeResult.Finding.RULE_OUT_OF_RANGE,
            ProbeResult.Finding.RULE_NO_ANSWER);

    /** Die Lagen der Box im Block {@code koppel_test} (Vertrag, Koppelbild §10); eine fremde ist keine Aussage. */
    private static final Set<String> KOPPEL_LAGEN = Set.of("bereit", "gesperrt", "sps_neustart", "sps_steht",
            "zweiter_schreiber", "steuerung_fremd", "nicht_lesbar", "keine_antwort", "ohne_soll");
    private static final java.util.regex.Pattern KOPPEL_WORT = java.util.regex.Pattern.compile("^[a-z][a-z0-9_]{0,63}$");

    private final String brokerUrl;
    private final String username;
    private final String password;
    private final ProbeRegistry registry;
    private final ObjectMapper mapper = new ObjectMapper();
    private final BrokerVerbindung verbindung;

    public ProbeResultListener(
            @Value("${voltpilot.provisioning.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.provisioning.username:}") String username,
            @Value("${voltpilot.provisioning.password:}") String password,
            ProbeRegistry registry) {
        this.brokerUrl = brokerUrl;
        this.username = username;
        this.password = password;
        this.registry = registry;
        this.verbindung = new BrokerVerbindung(log, "probe result", brokerUrl,
                "voltpilot-api-probe-result-" + UUID.randomUUID(), true, username, password,
                (client, quittung) -> client.subscribe(RESULT_FILTER, 1, null, quittung), this::empfangen);
    }

    @EventListener(ContextRefreshedEvent.class)
    public void start() {
        ensureConnected();
    }

    /** Starts the initial connect until the first one succeeds; from then on only Paho reconnects. */
    @Scheduled(fixedDelayString = "${voltpilot.mqtt.erstverbindung-takt-ms:5000}",
            initialDelayString = "${voltpilot.mqtt.erstverbindung-takt-ms:5000}")
    public void ensureConnected() {
        verbindung.sicherstellen();
    }

    boolean connectedForTest() { return verbindung.verbunden(); }

    private void empfangen(String topic, MqttMessage message) {
        try {
            handle(topic, message.getPayload());
        } catch (Exception e) {
            // Deliberately without the payload: it carries the customer's
            // LAN topology, and a parse failure is not worth recording it.
            log.warn("Probe result on '{}' could not be handled: {}", topic, e.getMessage());
        }
    }

    /** Test-visible: parse one answer and hand it to the waiting request. */
    public void handle(String topic, byte[] payload) {
        if (kundenbereichBeendet(topic)) return; // Kundenbereich beendet: verworfen und gezählt
        JsonNode json;
        try {
            json = mapper.readTree(new String(payload, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return; // not JSON - not for us
        }
        if (json == null || !json.isObject()) {
            return;
        }
        if (!"probe_result".equals(json.path("type").asText())
                || !"1.0".equals(json.path("schema_version").asText())) {
            return;
        }
        String[] parts = topic.split("/");
        if (parts.length != 6) {
            return;
        }
        UUID tenantId = parseUuid(parts[1]);
        UUID siteId = parseUuid(parts[2]);
        UUID deviceId = parseUuid(parts[3]);
        if (tenantId == null || siteId == null || deviceId == null) {
            return;
        }
        // Topic identity must equal payload identity - a device may not answer
        // for another one (the ingest/control rule).
        if (!tenantId.toString().equals(json.path("tenant_id").asText())
                || !siteId.toString().equals(json.path("site_id").asText())
                || !deviceId.toString().equals(json.path("device_id").asText())) {
            log.warn("probe result payload identity does not match its topic - skipped");
            return;
        }
        String requestId = json.path("request_id").asText("");
        if (requestId.isBlank()) {
            return;
        }

        List<ProbeResult.OpResult> results = new ArrayList<>();
        JsonNode arr = json.get("results");
        if (arr != null && arr.isArray()) {
            for (JsonNode line : arr) {
                if (results.size() >= MAX_RESULTS) {
                    break;
                }
                String id = line.path("id").asText("");
                if (id.isBlank()) {
                    continue;
                }
                boolean ok = line.path("ok").asBoolean(false);
                JsonNode samplesNode = line.get("samples");
                if (samplesNode != null && samplesNode.isArray()) {
                    // Benannte Messwert-Zeilen: je Zuordnung eine Zeile. Sie
                    // stehen VOR dem reading-Zweig, weil sie den Vier-Kanal-Block
                    // gar nicht benutzen - und sie dürfen auch bei ok=false
                    // stehen: „im Fenster kam nichts an" ist eine Auskunft.
                    List<ProbeResult.Sample> samples = samples(samplesNode);
                    List<ProbeResult.Ausgang> ausgaenge = ausgaenge(line.get("ausgaenge"));
                    results.add(ausgaenge == null
                            ? new ProbeResult.OpResult(id, ok, ok ? null : code(line), ok ? null : text(line), samples)
                            : ProbeResult.OpResult.ausAusgaengen(id, ok, ok ? null : code(line),
                                    ok ? null : text(line), samples, ausgaenge));
                    continue;
                }
                List<ProbeResult.Ausgang> nurAusgaenge = ausgaenge(line.get("ausgaenge"));
                if (nurAusgaenge != null) {
                    // Heizstab V1: the answer of nach_stromausfall_aus - the setting per output
                    // as the box read it back, no measurement.
                    results.add(ProbeResult.OpResult.ausAusgaengen(id, ok, ok ? null : code(line),
                            ok ? null : text(line), null, nurAusgaenge));
                    continue;
                }
                JsonNode koppelNode = line.get("koppel_test");
                if (koppelNode != null && koppelNode.isObject()) {
                    // PFC200 Stufe 4: der Schalt-Test eines Stellplatzes - der Block steht AUCH bei ok=false (was
                    // sah die Box?); ohne gültige Lage ist er keine Aussage, und ok ohne Lage ist kein Test.
                    ProbeResult.KoppelTest kt = koppelTest(koppelNode);
                    boolean gut = ok && kt != null;
                    results.add(ProbeResult.OpResult.ausKoppelTest(id, gut, gut ? null : code(line),
                            gut ? null : text(line), kt));
                    continue;
                }
                JsonNode erzeugerNode = line.get("erzeuger_kopf");
                if (erzeugerNode != null && erzeugerNode.isObject()) {
                    // EZ-15: der Kopf eines Erzeuger-Registerbilds — wie beim WAGO-Kopf AUCH bei ok=false
                    // (was stand denn dort?); ohne beide Pflichtfelder ist er keine Aussage.
                    ProbeResult.ErzeugerKopf kopf = erzeugerKopf(erzeugerNode);
                    boolean gut = ok && kopf != null;
                    results.add(ProbeResult.OpResult.ausErzeugerKopf(id, gut, gut ? null : code(line),
                            gut ? null : text(line), null, kopf));
                    continue;
                }
                JsonNode kopfNode = line.get("wago_kopf");
                if (kopfNode != null && kopfNode.isObject()) {
                    // AP-05 IP-7: der Kopf eines WAGO-Registerbilds. Er steht AUCH bei ok=false
                    // (was stand denn dort?); ohne beide Pflichtfelder ist er keine Aussage.
                    ProbeResult.WagoKopf kopf = wagoKopf(kopfNode);
                    results.add(ProbeResult.OpResult.ausKopf(id, ok && kopf != null,
                            ok && kopf != null ? null : code(line), ok && kopf != null ? null : text(line),
                            kopf));
                    continue;
                }
                JsonNode readingNode = line.get("reading");
                if (readingNode != null && readingNode.isObject()) {
                    // A test_connection line (Einheitsmodell Stufe 1). Its honesty
                    // rule is the SAME idea as the register read's, applied to what
                    // this op actually produces: a device that reported not a single
                    // channel has not been read, whatever the line claims.
                    ProbeResult.Reading reading = new ProbeResult.Reading(
                            optDouble(readingNode, "pv_kw"), optDouble(readingNode, "load_kw"),
                            optDouble(readingNode, "grid_kw"), optDouble(readingNode, "soc_pct"),
                            optDouble(readingNode, "battery_kw"), optDouble(readingNode, "heating_kw"),
                            optDouble(readingNode, "temperature_c"));
                    boolean any = reading.any();
                    // A REFUSAL may carry the reading too, but only alongside a
                    // finding that names the one violating channel (21.08.2026):
                    // values without a named cause would be numbers nobody can say
                    // whether to trust. Both travel together or neither does.
                    ProbeResult.Finding finding = finding(line);
                    boolean evidence = !ok && finding != null && any;
                    results.add(new ProbeResult.OpResult(id, ok && any, null, null, null,
                            ok && any ? null : code(line), ok && any ? null : text(line),
                            ok && any || evidence ? reading : null,
                            ok ? null : finding));
                    continue;
                }
                JsonNode switchedNode = line.get("switched");
                if (switchedNode != null && switchedNode.isObject()) {
                    // A switch line (Einheitsmodell Stufe 4). It carries NO
                    // measurement, so the register-read honesty rule below
                    // (raw AND value or it is not a reading) must not run on it -
                    // it would demote every successful write to a failure.
                    Integer written = optInt(switchedNode, "written");
                    if (ok && written == null) {
                        // A write that cannot say WHAT it wrote is not a write we
                        // are willing to report as one.
                        ok = false;
                    }
                    Integer rb = optInt(switchedNode, "readback");
                    results.add(new ProbeResult.OpResult(id, ok, null, null, null,
                            ok ? null : code(line), ok ? null : text(line), null,
                            ok ? new ProbeResult.Switched(written,
                                    optInt(switchedNode, "off_after_s"), rb,
                                    rb == null ? null : rb.equals(written)) : null));
                    continue;
                }
                Double raw = optDouble(line, "raw");
                Double value = optDouble(line, "value");
                // The contract's honesty rule, enforced on ARRIVAL: a line
                // without both numbers is not a reading, whatever it claims.
                if (ok && (raw == null || value == null)) {
                    ok = false;
                    raw = null;
                    value = null;
                }
                if (!ok) {
                    raw = null;
                    value = null;
                }
                results.add(new ProbeResult.OpResult(id, ok, raw,
                        ok ? registers(line) : null, value,
                        ok ? null : code(line), ok ? null : text(line)));
            }
        }
        registry.complete(deviceId, requestId,
                new ProbeResult(requestId, code(json), text(json), results));
    }

    /** Der Block {@code koppel_test} - oder {@code null} ohne gültige Lage. Fremde Wörter und Zahlen fallen weg. */
    private static ProbeResult.KoppelTest koppelTest(JsonNode n) {
        String lage = n.path("lage").asText("");
        if (!KOPPEL_LAGEN.contains(lage)) {
            return null;
        }
        ProbeResult.KoppelAngebot angebot = null;
        JsonNode a = n.get("angebot");
        if (a != null && a.isObject() && KOPPEL_WORT.matcher(a.path("art").asText("")).matches()
                && KOPPEL_WORT.matcher(a.path("ziel").asText("")).matches() && a.path("nr").isIntegralNumber()
                && a.path("min").isIntegralNumber() && a.path("max").isIntegralNumber()) {
            List<String> bits = new ArrayList<>();
            for (JsonNode b : a.path("bits")) {
                if (b.isTextual() && KOPPEL_WORT.matcher(b.asText()).matches() && bits.size() < 16) {
                    bits.add(b.asText());
                }
            }
            angebot = new ProbeResult.KoppelAngebot(a.path("art").asText(), a.path("ziel").asText(),
                    a.path("nr").asInt(), a.path("min").asLong(), a.path("max").asLong(), List.copyOf(bits));
        }
        JsonNode geschrieben = n.get("geschrieben");
        JsonNode wirksam = n.get("wirksam");
        return new ProbeResult.KoppelTest(lage, koppelWort(n, "grund"), koppelWort(n, "kopf_urteil"), angebot,
                geschrieben != null && geschrieben.isBoolean() ? geschrieben.asBoolean() : null,
                optInt(n, "folge"), koppelWort(n, "urteil"),
                wirksam != null && wirksam.isIntegralNumber() && wirksam.canConvertToLong() ? wirksam.asLong() : null);
    }

    private static String koppelWort(JsonNode n, String feld) {
        JsonNode v = n.get(feld);
        return v != null && v.isTextual() && KOPPEL_WORT.matcher(v.asText()).matches() ? v.asText() : null;
    }

    /** Der Kopf-Block — oder {@code null}, wenn {@code signatur_ok}/{@code erkannt} fehlen. */
    private static ProbeResult.WagoKopf wagoKopf(JsonNode n) {
        JsonNode sig = n.get("signatur_ok");
        JsonNode erkannt = n.get("erkannt");
        if (sig == null || !sig.isBoolean() || erkannt == null || !erkannt.isBoolean()) {
            return null;
        }
        String grund = n.path("grund").asText("");
        if (!Set.of("signatur_fremd", "hauptversion_fremd", "laenge_ungueltig", "wortfolge_abweichend")
                .contains(grund)) {
            grund = null;
        }
        JsonNode kennung = n.get("controller_kennung");
        Long controller = kennung != null && kennung.canConvertToLong() && kennung.isIntegralNumber()
                && kennung.asLong() >= 0 && kennung.asLong() <= 4_294_967_295L ? kennung.asLong() : null;
        return new ProbeResult.WagoKopf(sig.asBoolean(), erkannt.asBoolean(), grund,
                optInt(n, "hauptversion"), optInt(n, "nebenversion"), optInt(n, "kopflaenge"),
                optInt(n, "kartenblocklaenge"), optInt(n, "kartenzahl"), optInt(n, "herzschlag"),
                controller, text(n, "typenschild"));
    }

    private static final Set<String> ERZEUGER_GRUENDE = Set.of("zu_wenig_woerter", "signatur_fremd",
            "version_fremd", "wortfolge_falsch", "te_anzahl_ungueltig");

    /**
     * Der Erzeuger-Kopf (Vertrag {@code op_result.erzeuger_kopf}) — oder {@code null}, wenn
     * {@code signatur_ok}/{@code erkannt} fehlen. Ein Grund außerhalb des Vokabulars, eine Einheit
     * ohne gültige Nummer und eine Zahl außerhalb ihres Bereichs werden weggelassen, nie geraten.
     */
    private static ProbeResult.ErzeugerKopf erzeugerKopf(JsonNode n) {
        JsonNode sig = n.get("signatur_ok");
        JsonNode erkannt = n.get("erkannt");
        if (sig == null || !sig.isBoolean() || erkannt == null || !erkannt.isBoolean()) {
            return null;
        }
        String grund = n.path("grund").asText("");
        if (!ERZEUGER_GRUENDE.contains(grund)) {
            grund = null;
        }
        JsonNode kennung = n.get("steuerung_id");
        Long steuerung = kennung != null && kennung.isIntegralNumber() && kennung.canConvertToLong()
                && kennung.asLong() >= 0 && kennung.asLong() <= 4_294_967_295L ? kennung.asLong() : null;
        List<ProbeResult.ErzeugerEinheit> einheiten = null;
        JsonNode liste = n.get("einheiten");
        if (liste != null && liste.isArray()) {
            einheiten = new ArrayList<>();
            for (JsonNode e : liste) {
                Integer nr = optInt(e, "einheit");
                if (nr == null || nr < 1 || nr > 10) {
                    continue;
                }
                Integer art = optInt(e, "art");
                Integer nenn = optInt(e, "nenn_kw");
                einheiten.add(new ProbeResult.ErzeugerEinheit(nr, art != null && (art == 1 || art == 2) ? art : null,
                        nenn != null && nenn >= 0 && nenn <= 65_534 ? nenn : null, name(e, "typ_name")));
            }
        }
        return new ProbeResult.ErzeugerKopf(sig.asBoolean(), erkannt.asBoolean(), grund,
                optInt(n, "hauptversion"), optInt(n, "nebenversion"), optInt(n, "te_anzahl"), optInt(n, "herzschlag"),
                optInt(n, "programmstand"), steuerung, optInt(n, "anlagenart"), optInt(n, "beschreibung_ab"),
                einheiten, name(n, "netzbetreiber_name"), name(n, "direktvermarkter_name"));
    }

    /** Ein Name aus dem Bild: ein gelesener leerer Name bleibt {@code ""} („keiner“), ein fehlender fehlt. */
    private static String name(JsonNode node, String field) {
        JsonNode v = node.get(field);
        if (v == null || !v.isTextual()) {
            return null;
        }
        String t = v.asText();
        return t.length() > 32 ? t.substring(0, 32) : t;
    }

    private static Integer optInt(JsonNode node, String field) {
        JsonNode v = node.get(field);
        if (v == null || !v.isNumber()) {
            return null;
        }
        int i = v.asInt();
        return i >= 0 && i <= 65535 ? i : null;
    }

    private static List<Integer> registers(JsonNode line) {
        JsonNode arr = line.get("registers");
        if (arr == null || !arr.isArray() || arr.isEmpty()) {
            return null;
        }
        List<Integer> out = new ArrayList<>(2);
        for (JsonNode w : arr) {
            if (out.size() >= 2 || !w.isInt()) {
                break;
            }
            int v = w.asInt();
            if (v < 0 || v > 0xffff) {
                return null; // not a 16-bit register word - report nothing
            }
            out.add(v);
        }
        return out.isEmpty() ? null : out;
    }

    /** A known error class, or null - an invented word never reaches a customer. */
    /**
     * Parses the plausibility finding, or {@code null} when it is absent or
     * carries a word outside the contract's vocabulary.
     */
    /**
     * Die Zeilen der Zuordnungs-Vorschau, in Ankunftsreihenfolge.
     *
     * <p>Die Ehrlichkeits-Regel wird HIER erzwungen, nicht der Box geglaubt:
     * eine Zeile ohne Kanal ist keine Zeile; {@code count <= 0} heißt „nichts
     * empfangen", und dann werden {@code raw}/{@code value} VERWORFEN, selbst
     * wenn die Box sie mitgeschickt hätte - eine Zahl ohne Empfang wäre eine
     * erfundene Messung. Umgekehrt gilt dieselbe Paar-Regel wie beim
     * Register-Lesen: ohne BEIDE Zahlen ist es keine Lesung, und die Zeile
     * steht dann als „empfangen, aber nicht auswertbar" da.
     */
    /** The outputs of a Shelly output set (contract op_result.ausgaenge); null when absent. */
    private static final java.util.Set<String> NACH_STROMAUSFALL =
            java.util.Set.of("off", "on", "restore_last", "match_input");

    private static List<ProbeResult.Ausgang> ausgaenge(JsonNode arr) {
        if (arr == null || !arr.isArray()) {
            return null;
        }
        List<ProbeResult.Ausgang> out = new ArrayList<>();
        for (JsonNode n : arr) {
            if (out.size() >= 4) {
                break;
            }
            JsonNode k = n.get("kanal");
            if (k == null || !k.isIntegralNumber() || k.asInt() < 0 || k.asInt() > 3) {
                continue;
            }
            JsonNode ein = n.get("ein");
            String nach = n.path("nach_stromausfall").asText("");
            out.add(new ProbeResult.Ausgang(k.asInt(), ein != null && ein.isBoolean() ? ein.asBoolean() : null,
                    NACH_STROMAUSFALL.contains(nach) ? nach : null));
        }
        return List.copyOf(out);
    }

    private static List<ProbeResult.Sample> samples(JsonNode arr) {
        List<ProbeResult.Sample> out = new ArrayList<>();
        for (JsonNode n : arr) {
            if (out.size() >= MAX_SAMPLES) {
                break;
            }
            String channel = n.path("channel").asText("");
            if (channel.isBlank() || channel.length() > 64) {
                continue;
            }
            int count = Math.max(0, n.path("count").asInt(0));
            Double raw = count > 0 ? optDouble(n, "raw") : null;
            Double value = count > 0 ? optDouble(n, "value") : null;
            if (raw == null || value == null) {
                raw = null;
                value = null;
            }
            out.add(new ProbeResult.Sample(channel, raw, value, count));
        }
        return List.copyOf(out);
    }

    /** Ein optionales kurzes Textfeld - leer/zu lang zählt als abwesend. */
    private static String text(JsonNode node, String field) {
        JsonNode v = node.get(field);
        if (v == null || !v.isTextual()) {
            return null;
        }
        String s = v.asText().trim();
        return s.isEmpty() || s.length() > 200 ? null : s;
    }

    private static ProbeResult.Finding finding(JsonNode line) {
        JsonNode n = line.get("finding");
        if (n == null || !n.isObject()) {
            return null;
        }
        String channel = n.path("channel").asText("");
        String rule = n.path("rule").asText("");
        if (!FINDING_CHANNELS.contains(channel) || !FINDING_RULES.contains(rule)) {
            return null;
        }
        return new ProbeResult.Finding(channel, rule, optDouble(n, "raw"), optDouble(n, "value"),
                estimate(n, rule));
    }

    /**
     * Die Schätzung neben dem Befund, oder {@code null}.
     *
     * <p>Sie wird NUR zur Regel {@code missing} übernommen - die einzige, die
     * ein Gerätezustand ist. Zu einer Leerantwort oder einem kaputten Rahmen
     * eine Zahl weiterzureichen hiesse, aus einer Lesung zu schätzen, der wir
     * schon abgesprochen haben zu trauen.
     *
     * <p>Und sie braucht BEIDE Zahlen: die Spannung ist der Beleg, an dem ein
     * Skalierungsfehler oder eine falsch gepflegte Eckpunkt-Angabe sichtbar
     * wird - ein Prozentwert ohne sie wäre eine Zahl, die niemand nachprüfen
     * kann. Ausserhalb von (0,100] wird nichts übernommen: das ist genau die
     * Bandbreite, die der Ladestand-Kanal überhaupt tragen darf.
     */
    private static ProbeResult.Estimate estimate(JsonNode finding, String rule) {
        JsonNode n = finding.get("estimate");
        if (n == null || !n.isObject() || !ProbeResult.Finding.RULE_MISSING.equals(rule)) {
            return null;
        }
        Double soc = optDouble(n, "soc_pct");
        Double volts = optDouble(n, "voltage_v");
        if (soc == null || volts == null || soc <= 0 || soc > 100) {
            return null;
        }
        return new ProbeResult.Estimate(soc, volts);
    }

    private static String code(JsonNode node) {
        String c = node.path("error_code").asText("");
        return ERROR_CODES.contains(c) ? c : null;
    }

    private static String text(JsonNode node) {
        String m = node.path("message").asText("");
        if (m.isBlank()) {
            return null;
        }
        return m.length() > MAX_MESSAGE ? m.substring(0, MAX_MESSAGE) : m;
    }

    private static Double optDouble(JsonNode node, String field) {
        JsonNode v = node.get(field);
        if (v == null || v.isNull() || !v.isNumber()) {
            return null;
        }
        double d = v.asDouble();
        return Double.isFinite(d) ? d : null;
    }

    private static UUID parseUuid(String raw) {
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    @PreDestroy
    public void close() {
        verbindung.schliessen();
    }
}
