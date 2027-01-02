package com.voltpilot.api.probe;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.util.List;

/**
 * The device's answer to one probe, as the portal receives it (contract
 * {@code docs/contracts/mqtt-probe.schema.json}, {@code probe_result}).
 *
 * <p>Nothing here is stored - it is the reply to a question asked seconds ago.
 *
 * <p>The honesty rules the contract states are carried by the TYPES: {@code raw}
 * and {@code value} are boxed and {@code NON_NULL}, so a failed line simply has
 * no number rather than a 0 that reads like a measurement, and {@code raw} and
 * {@code value} always travel together - that pair is what makes a scaling
 * mistake visible at a glance.
 *
 * @param errorCode set only on a WHOLE-request refusal (the box was throttled);
 *     {@code results} is then empty and the reason is stated once.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ProbeResult(String requestId, String errorCode, String message,
        List<OpResult> results) {

    /**
     * One answered step. {@code registers} carries the raw 16-bit words so a
     * wrong word order is visible and not merely wrong.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record OpResult(String id, boolean ok, Double raw, List<Integer> registers,
            Double value, String errorCode, String message, Reading reading, Switched switched,
            Finding finding, List<Sample> samples, @JsonProperty("wago_kopf") WagoKopf wagoKopf,
            @JsonProperty("erzeuger_kopf") ErzeugerKopf erzeugerKopf, List<Ausgang> ausgaenge,
            @JsonProperty("koppel_test") KoppelTest koppelTest) {

        /** Every shape before the Koppelbild switch test (PFC200 Stufe 4) - unchanged. */
        public OpResult(String id, boolean ok, Double raw, List<Integer> registers,
                Double value, String errorCode, String message, Reading reading, Switched switched,
                Finding finding, List<Sample> samples, WagoKopf wagoKopf, ErzeugerKopf erzeugerKopf,
                List<Ausgang> ausgaenge) {
            this(id, ok, raw, registers, value, errorCode, message, reading, switched, finding, samples,
                    wagoKopf, erzeugerKopf, ausgaenge, null);
        }

        /** The {@code koppel_test} shape: what the box saw and what the controller acknowledged, also next to a refusal. */
        public static OpResult ausKoppelTest(String id, boolean ok, String errorCode, String message,
                KoppelTest koppelTest) {
            return new OpResult(id, ok, null, null, null, errorCode, message, null, null, null, null, null, null,
                    null, koppelTest);
        }

        /** Every shape before the Shelly output set (Heizstab V1) - unchanged. */
        public OpResult(String id, boolean ok, Double raw, List<Integer> registers,
                Double value, String errorCode, String message, Reading reading, Switched switched,
                Finding finding, List<Sample> samples, WagoKopf wagoKopf, ErzeugerKopf erzeugerKopf) {
            this(id, ok, raw, registers, value, errorCode, message, reading, switched, finding, samples,
                    wagoKopf, erzeugerKopf, null);
        }

        /**
         * The outputs of a Shelly OUTPUT SET (heizstab-shelly.md, contract op_result.ausgaenge): the
         * named samples (relay_on_&lt;kanal&gt;) next to the outputs block, or the block alone (the
         * answer of nach_stromausfall_aus).
         */
        public static OpResult ausAusgaengen(String id, boolean ok, String errorCode, String message,
                List<Sample> samples, List<Ausgang> ausgaenge) {
            return new OpResult(id, ok, null, null, null, errorCode, message, null, null, null, samples,
                    null, null, ausgaenge);
        }

        /** Every shape before the WAGO head (AP-05 IP-7) — unchanged. */
        public OpResult(String id, boolean ok, Double raw, List<Integer> registers,
                Double value, String errorCode, String message, Reading reading, Switched switched,
                Finding finding, List<Sample> samples) {
            this(id, ok, raw, registers, value, errorCode, message, reading, switched, finding, samples, null, null);
        }

        /** The {@code wago_kopf} shape: the head block, also next to a refusal. */
        public static OpResult ausKopf(String id, boolean ok, String errorCode, String message,
                WagoKopf kopf) {
            return new OpResult(id, ok, null, null, null, errorCode, message, null, null, null, null, kopf, null);
        }

        /** The {@code erzeuger_kopf} shape (EZ-15): the head block, also next to a refusal. */
        public static OpResult ausErzeugerKopf(String id, boolean ok, String errorCode, String message,
                Finding finding, ErzeugerKopf kopf) {
            return new OpResult(id, ok, null, null, null, errorCode, message, null, null, finding, null, null,
                    kopf);
        }

        /** The register-read shape (no {@code reading}, no {@code switched}). */
        public OpResult(String id, boolean ok, Double raw, List<Integer> registers,
                Double value, String errorCode, String message) {
            this(id, ok, raw, registers, value, errorCode, message, null, null, null, null);
        }

        /** The connection-test shape. */
        public OpResult(String id, boolean ok, Double raw, List<Integer> registers,
                Double value, String errorCode, String message, Reading reading) {
            this(id, ok, raw, registers, value, errorCode, message, reading, null, null, null);
        }

        /** The connection-test shape with a plausibility finding. */
        public OpResult(String id, boolean ok, Double raw, List<Integer> registers,
                Double value, String errorCode, String message, Reading reading, Finding finding) {
            this(id, ok, raw, registers, value, errorCode, message, reading, null, finding, null);
        }

        /** The switch shape. */
        public OpResult(String id, boolean ok, Double raw, List<Integer> registers,
                Double value, String errorCode, String message, Reading reading,
                Switched switched) {
            this(id, ok, raw, registers, value, errorCode, message, reading, switched, null, null);
        }

        /**
         * The named-samples shape: one row per field mapping instead of the
         * closed four-channel {@code reading}.
         */
        public OpResult(String id, boolean ok, String errorCode, String message,
                List<Sample> samples) {
            this(id, ok, null, null, null, errorCode, message, null, null, null, samples);
        }
    }

    /**
     * Der Schalt-Test eines Stellplatzes im VoltPilot-Koppelbild (Vertrag {@code op_result.koppel_test}, PFC200
     * Stufe 4): die Lage der Box, das Angebot, das sie sah, ob sie den Testwunsch geschrieben hat, seine Folge und die
     * Quittung der SPS dazu. Lücke statt Null - ein Feld ohne Wert fehlt; {@code urteil} fehlt, solange keine Quittung
     * zu genau dieser Folge kam.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record KoppelTest(String lage, String grund, String kopfUrteil, KoppelAngebot angebot, Boolean geschrieben,
            Integer folge, String urteil, Long wirksam) {
    }

    /** Das Angebot eines Stellplatzes, wie die Box es beim Schalt-Test las (ganze Einheiten des Bilds). */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record KoppelAngebot(String art, String ziel, int nr, long min, long max, List<String> bits) {
    }

    /**
     * One output of a Shelly output set: the read switch state and the "nach Stromausfall" setting
     * (off | on | restore_last | match_input). Both stay null when not read - never guessed.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Ausgang(int kanal, Boolean ein, @JsonProperty("nach_stromausfall") String nachStromausfall) {
    }

    /**
     * Der gelesene KOPF eines VoltPilot-Registerbilds WAGO v1 (Vertrag {@code op_result.wago_kopf},
     * AP-05 IP-7). Eigener Block: er trägt keinen Messwert. Die Namen sind die des Vertrags
     * ({@code wago_kopf}, {@code controller_kennung}) — so liest ihn der Portal-Assistent.
     * Lücke statt Null — ein Feld, das die Lesung nicht ergeben hat, fehlt (bei fremder Signatur
     * steht nur {@code signaturOk} da).
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record WagoKopf(Boolean signaturOk, Boolean erkannt, String grund, Integer hauptversion,
            Integer nebenversion, Integer kopflaenge, Integer kartenblocklaenge, Integer kartenzahl,
            Integer herzschlag, Long controllerKennung, String typenschild) {
    }

    /**
     * Der gelesene KOPF eines VoltPilot-Registerbilds Erzeuger v1 (Vertrag {@code op_result.erzeuger_kopf},
     * UEMS EZ-5): Kopf, je Einheit Art und Nennleistung, die Namen ab {@code beschreibung_ab} — kein Messwert.
     * Lücke statt Null: ein Feld, das die Lesung nicht ergeben hat, fehlt; ein gelesener leerer Name ist
     * {@code ""} („keiner“), ein nicht gelesener fehlt.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record ErzeugerKopf(Boolean signaturOk, Boolean erkannt, String grund, Integer hauptversion,
            Integer nebenversion, Integer teAnzahl, Integer herzschlag, Integer programmstand, Long steuerungId,
            Integer anlagenart, Integer beschreibungAb, List<ErzeugerEinheit> einheiten, String netzbetreiberName,
            String direktvermarkterName) {
    }

    /** Eine Einheit hinter dem Erzeuger-Kopf: Nummer (ab 1), Art (1 PV · 2 BHKW), Nennleistung, Typ aus dem Bild. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record ErzeugerEinheit(int einheit, Integer art, Integer nennKw, String typName) {
    }

    /**
     * What ONE field mapping of a device received during the listening window
     * (contract {@code op_result.samples}).
     *
     * <p>Its OWN block, never {@link Reading}: {@code reading} is the closed
     * four-channel snapshot of a CATALOG device, while these rows are named by
     * the CUSTOMER - the topic and value path they just typed. Squeezing them
     * into four fixed fields would mean either dropping the rows that do not
     * fit or renaming the customer's channels, and both are lies about what
     * was measured.
     *
     * <p>{@code raw} and {@code value} are boxed and travel with {@code count}:
     * a mapping that received NOTHING carries {@code count = 0} and no number
     * at all - never a 0 that reads like a measurement. That is the same
     * gap-instead-of-zero rule the edge already applies when it publishes.
     */

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Sample(String channel, Double raw, Double value, int count) {
    }

    /**
     * The outcome of a {@code switch_test} / {@code switch_cancel} op
     * (Einheitsmodell Stufe 4). Its OWN block, never {@code raw}/{@code value}:
     * those are reserved for a READING, and a write dressed up as a measurement
     * is the ambiguity false confirmations grow out of.
     *
     * <p>{@code readback}/{@code readbackMatches} travel together and are
     * boxed: a readback that was not performed is ABSENT, never a "does not
     * match".
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Switched(Integer written, Integer offAfterS, Integer readback,
            Boolean readbackMatches) {
    }

    /**
     * The decoded snapshot of a {@code test_connection} op (Einheitsmodell
     * Stufe 1) - the four channels the local test surfaces.
     *
     * <p>Every field is boxed and {@code NON_NULL}: a channel this device does
     * NOT report is ABSENT, never a 0 that reads like a measurement.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Reading(Double pvKw, Double loadKw, Double gridKw, Double socPct, Double batteryKw,
            Double heatingKw, Double temperatureC) {

        public Reading(Double pvKw, Double loadKw, Double gridKw, Double socPct) {
            this(pvKw, loadKw, gridKw, socPct, null, null, null);
        }

        /** Whether the device reported anything at all. */
        public boolean any() {
            return pvKw != null || loadKw != null || gridKw != null || socPct != null || batteryKw != null
                    || heatingKw != null || temperatureC != null;
        }
    }

    /**
     * WHICH channel of a {@code test_connection} read violated WHICH
     * plausibility rule (contract {@code op_result.finding}).
     *
     * <p>It exists so no surface has to search a German sentence for keywords -
     * the house rule that put {@code target_verdict} NEXT TO {@code state}. The
     * sentence belongs to the portal; the fact belongs here.
     *
     * <p>The rules are deliberately three, not one, because they demand
     * different actions: {@link #RULE_MISSING} is a demonstrably LIVE register
     * block whose channel reads an exact 0 - a battery whose BMS is not coupled
     * to the inverter, and the ONLY case an operator may knowingly run a plant
     * with. {@link #RULE_OUT_OF_RANGE} (a broken/shifted frame) and
     * {@link #RULE_NO_ANSWER} (the logger's all-zero empty answer) are evidence
     * that the READ is untrustworthy and may never be waved through.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Finding(String channel, String rule, Double raw, Double value,
            Estimate estimate) {

        /** Der Bequemlichkeits-Konstruktor der Aufrufer OHNE Schätzung. */
        public Finding(String channel, String rule, Double raw, Double value) {
            this(channel, rule, raw, value, null);
        }

        public static final String CHANNEL_SOC = "soc_pct";
        public static final String RULE_MISSING = "missing";
        public static final String RULE_OUT_OF_RANGE = "out_of_range";
        public static final String RULE_NO_ANSWER = "no_answer";

        /**
         * Whether this finding describes a channel a plant may knowingly run
         * WITHOUT. Everything else - an unknown word included - is a no.
         */
        public boolean overridable() {
            return CHANNEL_SOC.equals(channel) && RULE_MISSING.equals(rule);
        }
    }

    /**
     * Was die Box aus einem VERWANDTEN Messwert SCHÄTZEN würde - heute: der
     * Ladestand aus der gemessenen Batteriespannung, wenn der Betreiber die
     * zwei Eckpunkte des Speichers gepflegt hat.
     *
     * <p>Sie steht NEBEN dem Befund, nie in {@code reading}: der beanstandete
     * Kanal ist dort per Vertrag nie enthalten, und diese Zahl ist eine
     * SCHÄTZUNG, keine Messung.
     *
     * <p><b>Sie ändert das Urteil NICHT.</b> Der Test bleibt {@code ok=false}
     * mit Regel {@code missing}, die Anlage braucht also weiterhin die
     * ausdrückliche Zustimmung des Kunden - und behält damit ihren
     * {@code reading_override}-Stempel, der sie für die Batterie-Steuerung
     * sperrt ({@code ControlCertificationService}). Eine grobe Schätzung darf
     * die SoC-Klemme von {@code guards.Clamp} nie scharfschalten.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Estimate(Double socPct, Double voltageV) {
    }
}
