package com.voltpilot.api.templates;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Die Regeln eines Geräteprofils ({@code docs/contracts/v2/geraeteprofil.md}), Zwilling des Go-Pakets
 * {@code edge-app/core/internal/geraeteprofil}; beide binden sich an {@code geraeteprofil-vectors.json}.
 *
 * <p>Ein Profil liest nur: das Format hat kein Feld für eine Schreibadresse, und ein unbekanntes Feld lehnt
 * das ganze Profil ab.
 */
public final class Geraeteprofil {

    /** Die Anbindungs-Art einer Vorlage, die über ihr Profil gelesen wird. */
    public static final String COMMUNICATION = "modbus_profil";

    /** Das Wort, mit dem eine Box meldet, dass sie Profile liest. */
    public static final String FAEHIGKEIT = "geraeteprofil";

    public static final String JA = "ja";
    public static final String NEIN = "nein";
    /** Längster Leseabstand eines Werts, der in die Bilanz zählt; die Box wertet ihn nur 60 s lang. */
    private static final int MAX_MEANING_INTERVAL_S = 30;

    private static final Pattern SLUG = Pattern.compile("^[a-z][a-z0-9_]{0,63}$");
    private static final Pattern DATE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");
    private static final Set<String> RESERVED = Set.of("power_kw", "pv_power_kw", "battery_power_kw", "soc_pct",
            "load_kw", "grid_limit_kw", "charge_state", "plug_state", "charge_current_l1_a",
            "charge_current_l2_a", "charge_current_l3_a");
    private static final Set<String> DATA_TYPES = Set.of("u16", "s16", "u32", "s32", "float32", "float64");
    private static final Set<String> POWER =
            Set.of("solar", "consumption", "heating_power", "battery", "grid", "charging_power");
    /** Bedeutungen, die ein Gerät höchstens einmal trägt. */
    private static final Set<String> ONCE = Set.of("soc", "temperature", "charge_state", "plug_state",
            "charging_power", "current_l1", "current_l2", "current_l3", "energy_total");
    private static final Set<String> CURRENT = Set.of("current_l1", "current_l2", "current_l3");
    /** Die Wörter, auf die ein Zustand seine Rohwerte abbildet. */
    private static final Map<String, List<String>> STATES = Map.of(
            "charge_state", List.of("starting", "not_ready", "waiting", "charging", "error", "paused"),
            "plug_state", List.of("free", "cable", "vehicle"));
    private static final Map<String, List<String>> DIRECTIONS =
            Map.of("battery", List.of("charge", "discharge"), "grid", List.of("import", "export"));

    private static final ObjectMapper STRICT = JsonMapper.builder()
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .build();

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Register(String kind, int address, @JsonProperty("data_type") String dataType,
            @JsonProperty("word_order") String wordOrder, Integer bit) {
        int count() {
            if ("float64".equals(dataType)) {
                return 4;
            }
            return dataType != null && (dataType.equals("u32") || dataType.equals("s32")
                    || dataType.equals("float32")) ? 2 : 1;
        }
    }

    public record Direction(Register register, @JsonProperty("positive_when") List<Long> positiveWhen,
            @JsonProperty("negative_when") List<Long> negativeWhen) {
    }

    public record Channel(String slug, String label, String unit, Register register, Double scale, Double offset,
            @JsonProperty("min_read_interval_s") int minReadIntervalS, String meaning, String positive,
            @JsonProperty("no_value") List<BigInteger> noValue, Direction direction,
            @JsonProperty("scale_register") Register scaleRegister, @JsonProperty("site_total") boolean siteTotal,
            @JsonInclude(JsonInclude.Include.NON_NULL) Map<String, List<Long>> states,
            List<Integer> plus) {
    }

    public record Block(String kind, int address, int count) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Check(String kind, int address, @JsonProperty("data_type") String dataType, List<Long> equals,
            @JsonInclude(JsonInclude.Include.NON_DEFAULT) int count, String text,
            @JsonProperty("ends_with") List<String> endsWith) {
    }

    public record TextRegister(String kind, int address, int count) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Detect(int port, @JsonProperty("unit_id") int unitId, List<Check> checks, TextRegister model,
            TextRegister serial) {
    }

    public record Bench(String model, String firmware, String date, String result) {
    }

    public record Profile(@JsonProperty("schema_version") String schemaVersion,
            @JsonProperty("min_request_gap_ms") int minRequestGapMs, List<Block> blocks, List<Channel> channels,
            Detect detect, List<Bench> bench) {

        /** Hat die Baureihe an echter Hardware bestanden? Ohne das ist sie "neu". */
        public boolean proven() {
            return list(bench).stream().anyMatch(b -> "passed".equals(b.result()));
        }
    }

    /** @param profile null, wenn das Profil sich nicht lesen lässt */
    public record Gelesen(Profile profile, List<String> codes) {
        public boolean ok() {
            return codes.isEmpty();
        }
    }

    private Geraeteprofil() {
    }

    public static Gelesen lies(JsonNode raw) {
        if (raw == null || !raw.isObject()) {
            return new Gelesen(null, List.of("format"));
        }
        Profile p;
        try {
            p = STRICT.treeToValue(raw, Profile.class);
        } catch (JsonProcessingException | IllegalArgumentException e) {
            return new Gelesen(null, List.of("format"));
        }
        return new Gelesen(p, pruefe(p));
    }

    /** Das gespeicherte Profil einer Vorlage; null ohne oder mit unlesbarem Profil. */
    public static Profile gespeichert(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            Gelesen g = lies(STRICT.readTree(json));
            return g.ok() ? g.profile() : null;
        } catch (JsonProcessingException e) {
            return null;
        }
    }

    /**
     * Ob Kunden eine Vorlage wählen dürfen ({@code customer_selectable}). Die gesetzte Einstellung gilt; ohne
     * sie ist eine Profil-Baureihe erst nach bestandenem Prüfstand wählbar, jede andere Vorlage wie bisher.
     */
    public static boolean waehlbar(Boolean einstellung, String communication, String profileJson) {
        if (einstellung != null) {
            return einstellung;
        }
        if (!COMMUNICATION.equals(communication)) {
            return true;
        }
        Profile p = gespeichert(profileJson);
        return p != null && p.proven();
    }

    static List<String> pruefe(Profile p) {
        Set<String> out = new LinkedHashSet<>();
        if (!"1.0".equals(p.schemaVersion())) {
            out.add("version");
        }
        if (p.minRequestGapMs() < 0 || p.minRequestGapMs() > 10_000) {
            out.add("gap");
        }
        if (list(p.blocks()).size() > 16) {
            out.add("block");
        }
        for (Block b : list(p.blocks())) {
            if (b == null || !registerKind(b.kind()) || b.address() < 0 || b.count() < 1 || b.count() > 125
                    || (long) b.address() + b.count() > 65536) {
                out.add("block");
            }
        }
        List<Channel> channels = list(p.channels());
        if (channels.isEmpty() || channels.size() > 64) {
            out.add("channel_count");
        }
        // energy_kwh ist der Bezugszählerstand eines Zählers. Vergeben ist er nur dort, wo die Box ihn selbst aus dem
        // energy_total einer Wallbox bildet.
        boolean composesEnergy = channels.stream().anyMatch(c -> c != null && "energy_total".equals(c.meaning()));
        Set<String> slugs = new HashSet<>();
        Set<String> meanings = new HashSet<>();
        for (Channel c : channels) {
            if (c == null) {
                out.add("format");
                continue;
            }
            String slug = c.slug() == null ? "" : c.slug();
            if (!SLUG.matcher(slug).matches() || !slugs.add(slug) || RESERVED.contains(slug)
                    || composesEnergy && "energy_kwh".equals(slug)) {
                out.add("channel_slug");
            }
            if (!validRegister(c.register())) {
                out.add("register");
            }
            if (c.scale() != null && (c.scale() == 0 || c.scale().isInfinite())) {
                out.add("scale");
            }
            Register sf = c.scaleRegister();
            if (sf != null && (!validRegister(sf) || !"s16".equals(sf.dataType()) || sf.bit() != null)) {
                out.add("scale");
            }
            if (c.siteTotal() && !"solar".equals(c.meaning())) {
                out.add("site_total");
            }
            if (c.minReadIntervalS() != 0 && c.minReadIntervalS() < 5
                    || c.meaning() != null && !c.meaning().isEmpty() && c.minReadIntervalS() > MAX_MEANING_INTERVAL_S) {
                out.add("read_interval");
            }
            // Vier Wörter passen in kein no_value; so ein Wert meldet "nichts" als NaN.
            if (list(c.noValue()).size() > 8
                    || c.register() != null && c.register().count() == 4 && !list(c.noValue()).isEmpty()) {
                out.add("no_value");
            }
            BigInteger max = BigInteger.ONE.shiftLeft(c.register() != null && c.register().count() == 1 ? 16 : 32);
            for (BigInteger raw : list(c.noValue())) {
                if (raw == null || raw.signum() < 0 || raw.compareTo(max) >= 0) {
                    out.add("no_value");
                }
            }
            String meaning = c.meaning() == null ? "" : c.meaning();
            String unit = c.unit() == null ? "" : c.unit();
            if (POWER.contains(meaning)) {
                if (!unit.equals("W") && !unit.equals("kW")) {
                    out.add("unit");
                }
            } else if (CURRENT.contains(meaning)) {
                if (!unit.equals("A")) {
                    out.add("unit");
                }
            } else if (meaning.equals("energy_total")) {
                if (!unit.equals("Wh") && !unit.equals("kWh")) {
                    out.add("unit");
                }
            } else if (STATES.containsKey(meaning)) {
                if (!unit.isEmpty()) {
                    out.add("unit");
                }
            } else if (meaning.equals("soc")) {
                if (!unit.equals("%")) {
                    out.add("unit");
                }
            } else if (meaning.equals("temperature")) {
                if (!unit.equals("°C")) {
                    out.add("unit");
                }
            } else if (!meaning.isEmpty()) {
                out.add("meaning");
            }
            if (!validStates(c, meaning)) {
                out.add("states");
            }
            if (!meanings.add(meaning) && ONCE.contains(meaning)) {
                out.add("meaning_twice");
            }
            if (c.plus() != null && !validPlus(c)) {
                out.add("plus");
            }
            List<String> words = DIRECTIONS.get(meaning);
            String positive = c.positive() == null ? "" : c.positive();
            if (words == null ? !positive.isEmpty() : !words.contains(positive)) {
                out.add("positive");
            }
            Direction d = c.direction();
            if (d != null && (words == null || !validRegister(d.register())
                    || isFloat(d.register().dataType()) || list(d.positiveWhen()).isEmpty()
                    || list(d.negativeWhen()).isEmpty()
                    || d.positiveWhen().stream().anyMatch(d.negativeWhen()::contains))) {
                out.add("direction");
            }
        }
        if (p.detect() != null && !validDetect(p.detect())) {
            out.add("detect");
        }
        if (list(p.bench()).size() > 100) {
            out.add("bench");
        }
        for (Bench b : list(p.bench())) {
            if (b == null || leer(b.model()) || leer(b.firmware()) || b.date() == null
                    || !DATE.matcher(b.date()).matches()
                    || !("passed".equals(b.result()) || "failed".equals(b.result()))) {
                out.add("bench");
            }
        }
        return List.copyOf(out);
    }

    private static boolean validStates(Channel c, String meaning) {
        List<String> words = STATES.get(meaning);
        if (words == null) {
            return c.states() == null;
        }
        if (c.states() == null || c.states().isEmpty()
                || c.register() != null && isFloat(c.register().dataType()) || c.scale() != null
                || c.offset() != null) {
            return false;
        }
        Set<Long> seen = new HashSet<>();
        for (Map.Entry<String, List<Long>> e : c.states().entrySet()) {
            if (!words.contains(e.getKey()) || list(e.getValue()).isEmpty()) {
                return false;
            }
            for (Long raw : e.getValue()) {
                if (raw == null || !seen.add(raw)) {
                    return false;
                }
            }
        }
        return true;
    }

    private static boolean validDetect(Detect d) {
        if (d.port() < 1 || d.port() > 65535 || d.unitId() < 0 || d.unitId() > 255 || list(d.checks()).isEmpty()
                || d.checks().size() > 4) {
            return false;
        }
        for (Check c : d.checks()) {
            if (c == null) {
                return false;
            }
            if (!leer(c.text())) {
                if (!list(c.equals()).isEmpty() || !leer(c.dataType()) || !text(c.kind(), c.address(), c.count())
                        || bytes(c.text()) > 2 * c.count() || list(c.endsWith()).size() > 4
                        || list(c.endsWith()).stream().anyMatch(end -> leer(end) || bytes(end) > 2 * c.count())) {
                    return false;
                }
            } else if (list(c.equals()).isEmpty() || c.count() != 0 || !list(c.endsWith()).isEmpty() || isFloat(c.dataType())
                    || !validRegister(new Register(c.kind(), c.address(), c.dataType(), null, null))) {
                return false;
            }
        }
        for (TextRegister t : new TextRegister[] {d.model(), d.serial()}) {
            if (t != null && !text(t.kind(), t.address(), t.count())) {
                return false;
            }
        }
        return true;
    }

    private static int bytes(String s) {
        return s.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
    }

    private static boolean text(String kind, int address, int count) {
        return registerKind(kind) && address >= 0 && count >= 1 && count <= 32 && (long) address + count <= 65536;
    }

    private static boolean validRegister(Register r) {
        if (r == null || (!leer(r.dataType()) && !DATA_TYPES.contains(r.dataType()))) {
            return false;
        }
        if (!leer(r.wordOrder()) && !r.wordOrder().equals("big") && !r.wordOrder().equals("little")) {
            return false;
        }
        if (r.bit() != null && (r.bit() < 0 || r.bit() > 15 || r.count() != 1)) {
            return false;
        }
        return registerKind(r.kind()) && r.address() >= 0 && (long) r.address() + r.count() <= 65536;
    }

    /** Nur Zählerstände (kWh ohne Bedeutung), mit ein bis drei weiteren Registern derselben Art. */
    private static boolean validPlus(Channel c) {
        Register r = c.register();
        if (!"kWh".equals(c.unit()) || !leer(c.meaning()) || c.direction() != null || r == null || r.bit() != null
                || c.plus().isEmpty() || c.plus().size() > 3) {
            return false;
        }
        return c.plus().stream().allMatch(a -> a != null
                && validRegister(new Register(r.kind(), a, r.dataType(), r.wordOrder(), null)));
    }

    private static boolean isFloat(String dataType) {
        return dataType != null && dataType.startsWith("float");
    }

    private static boolean registerKind(String k) {
        return "holding".equals(k) || "input".equals(k);
    }

    private static boolean leer(String s) {
        return s == null || s.isEmpty();
    }

    private static <T> List<T> list(List<T> l) {
        return l == null ? new ArrayList<>() : l;
    }
}
