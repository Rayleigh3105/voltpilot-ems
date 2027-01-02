package com.voltpilot.api.components;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.entities.EntityTypeCatalog;
import java.math.BigDecimal;

/**
 * Die Fähigkeiten + Schutz-Konfiguration, mit der eine ÜBER DEN ANLEGE-WEG
 * entstandene Komponente startet (Einheitsmodell Stufe 1).
 *
 * <p>Sie liegt in einer eigenen Klasse, seit die Bestands-Übernahme (Stufe 2)
 * derselbe zweite Schreiber ist: eine übernommene Komponente muss zeichengleich
 * so entstehen wie eine im Portal angelegte, sonst hätte dieselbe Anlage je nach
 * Entstehungsweg zwei verschiedene Fähigkeiten-Blöcke.
 *
 * <p><b>⚠ Die Messkanäle kommen aus dem TYPKATALOG, nie aus einem Rollen-Default.</b>
 * Bis 09.09.2026 schrieb diese Klasse für JEDE Rolle außer Erzeuger genau
 * {@code power_kw}. Ein über den Assistenten entstandener Wechselrichter
 * ({@code battery-hybrid}) verlor damit {@code soc_pct},
 * {@code battery_power_kw} und {@code pv_power_kw} - im Energiefluss-Schaltbild
 * fehlte der PV-Knoten ganz und der Speicher-Knoten blieb leer („Cockpit zeigt
 * kein PV", Scout {@code data/vp-deye-diybms-luecke-l5} §2.2/§3.1). Dieselbe
 * Anlage aus dem v1→v2-Bootstrap trug die drei Kanäle, weil
 * {@code EntityRegistryService.batteryCapabilities} sie aus dem Speicher-Asset
 * komponiert. Der Katalog ({@code entitytypes/catalog.json},
 * {@code default_measure}) ist die EINE Wahrheit - beide Entstehungswege lesen
 * jetzt dieselbe Quelle.
 *
 * <p><b>Nur-lesend, immer.</b> Es gibt hier bewusst kein {@code actuate} und
 * keinen freigebenden Failsafe - „Steuern freigeben" ist der getrennte Schritt
 * einer späteren Stufe, und eine Komponente, die schon beim Anlegen schreiben
 * dürfte, hätte diese Trennung nie gehabt. Das {@code default_actuate} des
 * Katalogs wird deshalb bewusst NICHT übernommen.
 */
public final class ComponentDefaults {

    private ComponentDefaults() {
    }

    /**
     * Die Messkanäle, die eine Komponente dieses Entitätstyps liefert - wörtlich
     * die {@code default_measure}-Liste des Typkatalogs (samt Einheit: der
     * Ladestand ist {@code %}, nicht {@code kW}).
     *
     * <p>Die Rolle ist nur noch der RÜCKFALL für einen Typ, den der Katalog gar
     * nicht kennt: eine Komponente ohne jede Fähigkeit wäre auf jeder Fläche
     * unsichtbar, und das wäre eine schlechtere Antwort als der alte Default.
     * Kennt der Katalog den Typ und nennt er KEINEN Kanal (etwa der
     * Selbstbau-Typ {@code modbus-generic}), bleibt die Liste leer - sie zu
     * füllen hieße, eine Messung zu behaupten, die es nicht gibt.
     */
    public static String capabilities(ObjectMapper mapper, EntityTypeCatalog catalog,
            String entityType, String role) {
        ObjectNode caps = mapper.createObjectNode();
        ArrayNode measure = caps.putArray("measure");
        EntityTypeCatalog.EntityType type = catalog == null ? null : catalog.find(entityType);
        if (type == null) {
            measure.add(measure(mapper,
                    ComponentService.ROLE_ERZEUGER.equals(role) ? "pv_power_kw" : "power_kw"));
        } else if (type.defaultMeasure() != null && type.defaultMeasure().isArray()) {
            for (JsonNode m : type.defaultMeasure()) {
                measure.add(m.deepCopy());
            }
        }
        return write(mapper, caps);
    }

    /**
     * Ergänzt die Messwerte eines Geräteprofils ({@code template.channels}: slug, unit); vorhandene Kanäle
     * bleiben. Einen Leistungskanal mit Bedeutung in W liefert die Box in kW - er trägt darum die Einheit kW.
     * {@code null} = nichts zu ändern.
     */
    static String profilKanaele(ObjectMapper mapper, String storedCapabilitiesJson, String channelsJson,
            String profileJson) {
        if (channelsJson == null) {
            return null;
        }
        try {
            JsonNode parsed = storedCapabilitiesJson == null || storedCapabilitiesJson.isBlank() ? null
                    : mapper.readTree(storedCapabilitiesJson);
            ObjectNode stored = parsed instanceof ObjectNode o ? o : mapper.createObjectNode();
            ArrayNode measure = stored.path("measure").isArray() ? (ArrayNode) stored.get("measure")
                    : stored.putArray("measure");
            java.util.Set<String> present = new java.util.HashSet<>();
            measure.forEach(m -> present.add(m.path("channel").asText()));
            java.util.Set<String> inKw = new java.util.HashSet<>();
            if (profileJson != null) {
                for (JsonNode c : mapper.readTree(profileJson).path("channels")) {
                    if (c.hasNonNull("meaning") && "W".equals(c.path("unit").asText())) {
                        inKw.add(c.path("slug").asText());
                    }
                }
            }
            boolean changed = false;
            for (JsonNode c : mapper.readTree(channelsJson)) {
                String slug = c.path("slug").asText();
                if (present.add(slug)) {
                    measure.addObject().put("channel", slug)
                            .put("unit", inKw.contains(slug) ? "kW" : c.path("unit").asText());
                    changed = true;
                }
            }
            for (JsonNode m : measure) {
                if (inKw.contains(m.path("channel").asText()) && "W".equals(m.path("unit").asText())) {
                    ((ObjectNode) m).put("unit", "kW");
                    changed = true;
                }
            }
            return changed ? write(mapper, stored) : null;
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("cannot read component capabilities", e);
        }
    }

    /** Der Entitätstyp eines reinen Zählers in einer Unterverteilung (Typkatalog, Konzept vp-unterzaehler-anzeige C1). */
    public static final String TYPE_SUB_METER = "sub-meter";

    /** Der Gerätetyp der Vorlage eines Zählers (Shelly Pro 3EM / Pro 3EM-400). */
    public static final String DEVICE_TYPE_METER = "meter";

    public static final String DEVICE_TYPE_INVERTER = "inverter";

    /** SMA Energy Meter / Sunny Home Manager: meldet als Netz-Zähler auch Strom und Spannung je Phase. */
    public static final String SMA_EMETER = "sma_emeter";

    /**
     * Die Kommunikationsarten, über die die Box einen ZÄHLER liest. Sie meldet dann
     * neben der Leistung seine Zählerstände und Phasen (Box: {@code agent.meterEntityTelemetry}).
     */
    public static final java.util.Set<String> ZAEHLER_KOMMUNIKATION = java.util.Set.of("shelly_em_http", SMA_EMETER);

    /** Wird diese Komponente über einen Zähler gelesen? */
    public static boolean ueberZaehler(String communication) {
        return communication != null && ZAEHLER_KOMMUNIKATION.contains(communication.trim());
    }

    /**
     * Die Fähigkeiten eines Netz-Zählers: {@code power_kw}, und wird er über einen Zähler gelesen,
     * zusätzlich dessen Zählerstände und Phasen - genau die Kanäle des Katalogtyps
     * {@value #TYPE_SUB_METER} (eine Wahrheit für beide Zählerorte). Die Leistung bleibt der einzige
     * Topologie-Kanal; die anderen haben keine Rolle ({@code TopologyDeriver.defaultRole}).
     */
    public static ObjectNode netzZaehlerCapabilities(ObjectMapper mapper, EntityTypeCatalog catalog,
            String communication) {
        ObjectNode caps = mapper.createObjectNode();
        ArrayNode measure = caps.putArray("measure");
        measure.add(measure(mapper, "power_kw"));
        if (ueberZaehler(communication)) {
            EntityTypeCatalog.EntityType zaehler = catalog == null ? null : catalog.find(TYPE_SUB_METER);
            if (zaehler != null && zaehler.defaultMeasure() != null && zaehler.defaultMeasure().isArray()) {
                for (JsonNode m : zaehler.defaultMeasure()) {
                    if (!"power_kw".equals(m.path("channel").asText())) {
                        measure.add(m.deepCopy());
                    }
                }
            }
        }
        if (SMA_EMETER.equals(communication == null ? null : communication.trim())) {
            for (String[] kanal : new String[][] {{"grid_current_l1_a", "A"}, {"grid_current_l2_a", "A"},
                    {"grid_current_l3_a", "A"}, {"grid_voltage_l1_v", "V"}, {"grid_voltage_l2_v", "V"},
                    {"grid_voltage_l3_v", "V"}}) {
                measure.addObject().put("channel", kanal[0]).put("unit", kanal[1]);
            }
        }
        return caps;
    }

    /**
     * Gleicht die gespeicherten Fähigkeiten eines Netz-Zählers an sein Gerät an: über einen Zähler
     * gelesen kommen dessen Zählerstände und Phasen dazu (und {@code power_kw}, falls es fehlt), sonst
     * gehen genau diese Zählerkanäle wieder weg. Alles andere im Block bleibt stehen (ein vom Kunden
     * zugeschalteter Kanal, {@code actuate}) - ohne Zähler wird nie etwas hinzugefügt.
     * {@code null} = nichts zu ändern.
     */
    public static String netzZaehlerAbgleich(ObjectMapper mapper, EntityTypeCatalog catalog,
            String storedCapabilitiesJson, String communication) {
        ObjectNode stored;
        try {
            JsonNode parsed = storedCapabilitiesJson == null || storedCapabilitiesJson.isBlank() ? null
                    : mapper.readTree(storedCapabilitiesJson);
            stored = parsed instanceof ObjectNode o ? o.deepCopy() : mapper.createObjectNode();
        } catch (Exception e) {
            stored = mapper.createObjectNode();
        }
        java.util.Set<String> details = new java.util.LinkedHashSet<>();
        // Die Kanäle JEDES Zählerwegs: beim Wechsel geht, was der neue nicht liefert.
        for (JsonNode m : netzZaehlerCapabilities(mapper, catalog, SMA_EMETER).path("measure")) {
            String ch = m.path("channel").asText();
            if (!"power_kw".equals(ch)) {
                details.add(ch);
            }
        }
        boolean zaehler = ueberZaehler(communication);
        java.util.Set<String> geliefert = new java.util.HashSet<>();
        netzZaehlerCapabilities(mapper, catalog, communication).path("measure")
                .forEach(m -> geliefert.add(m.path("channel").asText()));
        ArrayNode before = stored.path("measure").isArray() ? (ArrayNode) stored.get("measure")
                : mapper.createArrayNode();
        ArrayNode after = mapper.createArrayNode();
        java.util.Set<String> present = new java.util.HashSet<>();
        for (JsonNode m : before) {
            String ch = m.path("channel").asText();
            if (details.contains(ch) && !geliefert.contains(ch)) {
                continue;
            }
            present.add(ch);
            after.add(m.deepCopy());
        }
        if (zaehler) {
            if (!present.contains("power_kw")) {
                after.insert(0, measure(mapper, "power_kw"));
                present.add("power_kw");
            }
            for (JsonNode m : netzZaehlerCapabilities(mapper, catalog, communication).path("measure")) {
                if (present.add(m.path("channel").asText())) {
                    after.add(m.deepCopy());
                }
            }
        }
        if (after.equals(before)) {
            return null;
        }
        stored.set("measure", after);
        return write(mapper, stored);
    }

    /**
     * Die Schutz-Konfiguration. Ein Erzeuger bekommt seine Nennleistung als
     * Obergrenze (sie weitet zugleich die physikalische Plausibilitäts-Hülle der
     * Box), alles andere ist reine Messung.
     */
    public static String guards(ObjectMapper mapper, String role, BigDecimal capacityKwp) {
        ObjectNode guards = mapper.createObjectNode();
        ObjectNode limits = guards.putObject("limits");
        if (ComponentService.ROLE_ERZEUGER.equals(role) && capacityKwp != null) {
            limits.put("max_generation_kw", capacityKwp.doubleValue());
        }
        guards.putObject("failsafe").put("behavior",
                ComponentService.ROLE_ERZEUGER.equals(role) ? "release" : "measure-only");
        return write(mapper, guards);
    }

    private static JsonNode measure(ObjectMapper mapper, String channel) {
        return mapper.createObjectNode().put("channel", channel).put("unit", "kW");
    }

    private static String write(ObjectMapper mapper, Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (Exception e) {
            throw new IllegalStateException("cannot serialize component defaults", e);
        }
    }
}
