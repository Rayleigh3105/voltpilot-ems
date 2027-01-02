package com.voltpilot.api.uems;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;

/**
 * Der heutige Anschluss einer Bestands-Komponente in den Wörtern einer Datenquelle (UEMS AP-06
 * IP-4, Vertrag {@code docs/contracts/v2/data-source-assignment.md} §8 „Vom Transport zum
 * Protokoll“). Rein, ohne Spring — der Rohstoff von {@link DatenquelleRegeln#vorschlagsliste}.
 *
 * <p>Wie eine Box eine Komponente liest, steht bis IP-4 an der Komponente selbst:
 * {@code measurement_point.communication} (der Transport des Treibers) und
 * {@code connection_json} (seine Felder — {@code EntityRegistryService.driverBlock} reicht sie
 * UNVERÄNDERT an die Box). Übersetzt wird nur, was eindeutig ist; nie geraten:
 *
 * <ul>
 *   <li>Modbus TCP ({@code modbus_tcp}, {@code kostal_modbus}, {@code kaco_modbus}, der Selbstbau
 *       {@code modbus_baukasten}) und SunSpec-Modbus ({@code sunspec_tcp}, {@code fronius_sunspec}):
 *       {@code ip:port}, die Geräte-ID ist {@code unit_id}.</li>
 *   <li>Huawei SUN2000 ({@code huawei_modbus}): wie Modbus TCP, aber die Unit-ID 0 ist bei Huawei
 *       eine GÜLTIGE Adresse (Werkswert bei direkter WLAN-/LAN-Verbindung) und die Vorgabe des
 *       Treibers — sie wird nicht als „fehlt“ gelesen.</li>
 *   <li>Solarman-Datenlogger ({@code solarman_v5}, Deye): {@code ip:port/serial} — die Seriennummer
 *       des Datenloggers gehört zum Weg (ohne sie liest der Treiber nicht), die Geräte-ID ist die
 *       Slave-ID {@code mb_slave_id}.</li>
 *   <li>HTTP-Auskunft ({@code kaco_http}, {@code fronius_solar_api}, {@code goe_http_api},
 *       {@code shelly_http}, Shelly-Zähler {@code shelly_em_http}, KOSTAL PIKO
 *       {@code kostal_dxs}): {@code schema://host:port} —
 *       {@code https}, wo der Treiber es nimmt ({@code scheme: https} oder {@code insecure_tls}),
 *       sonst {@code http}.</li>
 *   <li>SMA Energy Meter / Sunny Home Manager ({@code sma_emeter}): {@code ip:port/serial}; gelesen wird
 *       nach der Seriennummer, eine Geräte-ID gibt es nicht.</li>
 *   <li>KACO seriell über einen RS485-zu-Ethernet-Wandler ({@code kaco_serial}): {@code ip:port}
 *       — des WANDLERS, nicht des Wechselrichters —, die Geräte-ID ist die RS485-Busadresse
 *       (1-32, {@code address}; KEINE Modbus-Unit-ID, dieses Protokoll kennt kein Modbus). 0 ist
 *       hier NIE gültig und wird — wie bei {@code unit_id} — als „fehlt" gelesen.</li>
 *   <li>KOSTAL PIKO über Modbus RTU auf einem RS485-zu-Ethernet-Wandler ({@code kostal_piko_rtu},
 *       der dokumentierte Ausweg neben {@code kostal_dxs}): {@code ip:port} des WANDLERS, die
 *       Geräte-ID ist eine echte Modbus-Unit-ID ({@code unit_id}) — anders als bei
 *       {@code kaco_serial}, dessen Protokoll kein Modbus kennt.</li>
 *   <li>OCPP-Station ({@link #ocpp}): die Stations-Kennung.</li>
 *   <li>Die Tabelle ist VOLLSTÄNDIG: jedes Transport-Wort, das eine Bestandsanlage tragen kann
 *       (Vorlagen des Katalogs und des Admin-Werkzeugs, Selbstbau, die
 *       Treiber der Box), steht darin ({@code BestandAnschlussTest}). Ein Wort, das es trotzdem
 *       nicht kennt, geht als SEIN Wort weiter und wird von der Regel verworfen
 *       ({@code protokoll_unbekannt}) — die Rückwand, nie eine Abbildung auf ein anderes Wort.</li>
 * </ul>
 *
 * Ein fehlender Port oder eine fehlende Geräte-ID ist die Vorgabe des Treibers — dieselbe, die die
 * Box einsetzt (eine 0 liest ihr Treiber wie „fehlt“) und die die Vorlage im Katalog vorbelegt
 * ({@code BestandAnschlussTest} hält die Ports am Katalog).
 *
 * Ohne Transport oder ohne lesbare Felder ist die Adresse {@code null} — die Regel sagt dann
 * {@code keine_adresse}. Der Lesetakt ist {@code interval_s} der Verbindung (dort legt der
 * Anlege-Weg ihn seit Stufe 1 ab, der Push hebt ihn auf die Treiber-Ebene), sonst {@code null} —
 * nicht erhoben. Die Spalte {@code measurement_point.interval_s} ist KEIN Beleg: sie trägt die
 * Vorgabe 5 jeder Zeile, und der Push reicht sie nicht an die Box.
 */
public final class BestandAnschluss {

    private BestandAnschluss() {}

    private static final ObjectMapper JSON = new ObjectMapper();

    /**
     * Der Anschluss in den Wörtern einer Quelle.
     *
     * @param protokoll ein Wort des Vokabulars, das Transport-Wort ohne Übersetzung, oder
     *                  {@code null} (kein Transport)
     * @param adresse   normalisiert wie eine Quelle sie speichert ({@link DatenquelleAdresse}),
     *                  oder {@code null}
     */
    public record Anschluss(String protokoll, String adresse, Integer geraeteId, Integer kadenzS) {}

    /**
     * Wie ein Transport gelesen wird: Protokoll, Vorgaben des Treibers für Port und Geräte-ID, Art
     * der Adresse.
     */
    record Transport(String protokoll, Integer standardPort, Integer standardGeraeteId, Weg weg) {}

    enum Weg { MODBUS, MODBUS_UNIT_NULL_GUELTIG, MODBUS_BAUKASTEN, SOLARMAN, SERIENNUMMER, HTTP, KACO_SERIAL }

    /** Die geschlossene, vollständige Tabelle — ein neuer Transport kommt hierher UND in den Vertrag. */
    static final Map<String, Transport> TRANSPORTE = Map.ofEntries(
            Map.entry("modbus_tcp", new Transport("modbus_tcp", 502, 1, Weg.MODBUS)),
            Map.entry("kostal_modbus", new Transport("modbus_tcp", 1502, 71, Weg.MODBUS)),
            Map.entry("kaco_modbus", new Transport("modbus_tcp", 502, 1, Weg.MODBUS)),
            Map.entry("huawei_modbus", new Transport("modbus_tcp", 502, 0, Weg.MODBUS_UNIT_NULL_GUELTIG)),
            Map.entry("modbus_baukasten", new Transport("modbus_tcp", 502, 1, Weg.MODBUS_BAUKASTEN)),
            Map.entry("sunspec_tcp", new Transport("sunspec_modbus", 502, 1, Weg.MODBUS)),
            Map.entry("fronius_sunspec", new Transport("sunspec_modbus", 502, 1, Weg.MODBUS)),
            Map.entry("solarman_v5", new Transport("solarman_v5", 8899, 1, Weg.SOLARMAN)),
            // Deye über das Modbus TCP seines Datenlogger-Sticks: reines Modbus TCP, Geräteadresse 1.
            Map.entry("deye_modbus_tcp", new Transport("modbus_tcp", 502, 1, Weg.MODBUS)),
            Map.entry("modbus_profil", new Transport("modbus_tcp", 502, 1, Weg.MODBUS)),
            Map.entry("kaco_http", new Transport("http", 8484, null, Weg.HTTP)),
            Map.entry("fronius_solar_api", new Transport("http", 80, null, Weg.HTTP)),
            Map.entry("goe_http_api", new Transport("http", 80, null, Weg.HTTP)),
            Map.entry("shelly_http", new Transport("http", 80, null, Weg.HTTP)),
            Map.entry("shelly_em_http", new Transport("http", 80, null, Weg.HTTP)),
            // Nur gehört: die Seriennummer gehört zum Weg wie beim Datenlogger, eine Geräte-ID gibt es nicht.
            Map.entry("sma_emeter", new Transport("sma_emeter", 9522, null, Weg.SERIENNUMMER)),
            Map.entry("ebyte_modbus_tcp", new Transport("modbus_tcp", 502, 1, Weg.MODBUS)),
            Map.entry("kaco_serial", new Transport("kaco_serial", 8899, 1, Weg.KACO_SERIAL)),
            Map.entry("kostal_dxs", new Transport("http", 80, null, Weg.HTTP)),
            Map.entry("kostal_piko_rtu", new Transport("kostal_piko_rtu", 8899, 1, Weg.MODBUS)));

    /**
     * @param communication  {@code measurement_point.communication}
     * @param connectionJson {@code measurement_point.connection_json} als Text (oder {@code null})
     */
    public static Anschluss aus(String communication, String connectionJson) {
        JsonNode c = lies(connectionJson);
        Integer kadenz = kadenz(c);
        String wort = text(communication);
        if (wort == null) {
            return new Anschluss(null, null, null, kadenz);
        }
        Transport t = TRANSPORTE.get(wort);
        if (t == null) {
            // Kein Wort im Vokabular: weiter als SEIN Wort — die Regel verwirft es.
            return new Anschluss(wort, null, null, kadenz);
        }
        return switch (t.weg()) {
            case MODBUS -> modbus(t, text(c.get("ip")), c.get("port"),
                    geraeteId(c.get("unit_id"), t.standardGeraeteId(), true), kadenz);
            case MODBUS_UNIT_NULL_GUELTIG -> modbus(t, text(c.get("ip")), c.get("port"),
                    geraeteId(c.get("unit_id"), t.standardGeraeteId(), false), kadenz);
            case MODBUS_BAUKASTEN -> {
                // Der Selbstbau nimmt eine 0 als Geräte-ID ernst (SelfBuildDefinition), nur „fehlt“ ist 1.
                JsonNode tr = c.path("transport");
                yield modbus(t, text(tr.get("host")), tr.get("port"),
                        geraeteId(tr.get("unit_id"), t.standardGeraeteId(), false), kadenz);
            }
            case SERIENNUMMER -> {
                String host = text(c.get("ip"));
                String seriennummer = text(c.get("serial"));
                String adresse = host == null || seriennummer == null ? null
                        : normalisiert(t.protokoll(), host + ":" + port(c.get("port"), t.standardPort()) + "/"
                                + seriennummer);
                yield new Anschluss(t.protokoll(), adresse, null, kadenz);
            }
            case SOLARMAN -> {
                String host = text(c.get("ip"));
                String seriennummer = text(c.get("serial"));
                String adresse = host == null || seriennummer == null ? null
                        : normalisiert(t.protokoll(), host + ":" + port(c.get("port"), t.standardPort()) + "/"
                                + seriennummer);
                yield new Anschluss(t.protokoll(), adresse,
                        geraeteId(c.get("mb_slave_id"), t.standardGeraeteId(), true), kadenz);
            }
            case HTTP -> {
                boolean tls = "https".equals(text(c.get("scheme"))) || c.path("insecure_tls").asBoolean(false);
                yield http(t, tls, text(c.get("ip")), port(c.get("port"), t.standardPort()), "", kadenz);
            }
            case KACO_SERIAL -> {
                String host = text(c.get("ip"));
                Integer adr = serialAddress(c.get("address"), t.standardGeraeteId());
                String adresse = host == null ? null
                        : normalisiert(t.protokoll(), host + ":" + port(c.get("port"), t.standardPort()));
                yield new Anschluss(t.protokoll(), adresse, adr, kadenz);
            }
        };
    }

    /** Eine OCPP-Station: ihre Kennung ist die Adresse (Vertrag §2). */
    public static Anschluss ocpp(String chargePointId) {
        String id = text(chargePointId);
        return new Anschluss("ocpp", id == null ? null : normalisiert("ocpp", id), null, null);
    }

    private static Anschluss modbus(Transport t, String host, JsonNode port, Integer geraeteId, Integer kadenz) {
        String adresse = host == null ? null : normalisiert(t.protokoll(), host + ":" + port(port, t.standardPort()));
        return new Anschluss(t.protokoll(), adresse, geraeteId, kadenz);
    }

    private static Anschluss http(Transport t, boolean tls, String host, Integer port, String pfad, Integer kadenz) {
        String adresse = host == null ? null
                : normalisiert(t.protokoll(), (tls ? "https" : "http") + "://" + host + ":" + port + pfad);
        return new Anschluss(t.protokoll(), adresse, null, kadenz);
    }

    /** Die gespeicherte Form — eine Adresse ohne Form ist keine (nie eine halbe). */
    private static String normalisiert(String protokoll, String roh) {
        try {
            return DatenquelleAdresse.normalisiere(protokoll, roh);
        } catch (DatenquelleAdresse.Ungueltig e) {
            return null;
        }
    }

    private static Integer port(JsonNode n, Integer standard) {
        if (n != null && n.canConvertToInt() && n.asInt() > 0) {
            return n.asInt();
        }
        if (n != null && n.isTextual() && n.asText().strip().matches("[0-9]{1,5}")) {
            return Integer.parseInt(n.asText().strip());
        }
        return standard;
    }

    /**
     * Die Geräte-ID (Unit- bzw. Slave-ID): fehlt sie, die Vorgabe des Treibers; eine 0 liest ein
     * Treiber der Box wie „fehlt“ ({@code nullIstVorgabe}); keine Zahl zwischen 0 und 255: keine.
     */
    private static Integer geraeteId(JsonNode n, Integer vorgabe, boolean nullIstVorgabe) {
        if (n == null || n.isNull() || (n.isTextual() && n.asText().isBlank())) {
            return vorgabe;
        }
        Integer id = null;
        if (n.isIntegralNumber() && n.canConvertToInt()) {
            id = n.asInt();
        } else if (n.isTextual() && n.asText().strip().matches("[0-9]{1,3}")) {
            id = Integer.parseInt(n.asText().strip());
        }
        if (id == null || id < 0 || id > 255) {
            return null;
        }
        return id == 0 && nullIstVorgabe ? vorgabe : id;
    }

    /**
     * Die RS485-Busadresse der seriellen KACO-Plattform (1-32, je Gerät eindeutig am Bus
     * einzustellen — KACOs eigene Betriebsanleitung Powador 3200-6600, Dok. 31001135-06). 0
     * ist hier NIE eine gültige Adresse (anders als bei Modbus gibt es keine Broadcast-Bedeutung)
     * und wird deshalb — wie bei {@link #geraeteId} — als „fehlt" gelesen.
     */
    private static Integer serialAddress(JsonNode n, Integer vorgabe) {
        if (n == null || n.isNull() || (n.isTextual() && n.asText().isBlank())) {
            return vorgabe;
        }
        Integer v = null;
        if (n.isIntegralNumber() && n.canConvertToInt()) {
            v = n.asInt();
        } else if (n.isTextual() && n.asText().strip().matches("[0-9]{1,2}")) {
            v = Integer.parseInt(n.asText().strip());
        }
        if (v != null && v == 0) {
            return vorgabe;
        }
        return (v == null || v < 1 || v > 32) ? vorgabe : v;
    }

    private static Integer kadenz(JsonNode c) {
        JsonNode i = c.get("interval_s");
        return i != null && i.isNumber() && i.asInt() >= 1 && i.asInt() <= 86_400 ? i.asInt() : null;
    }

    private static JsonNode lies(String text) {
        if (text == null || text.isBlank()) {
            return JSON.createObjectNode();
        }
        try {
            JsonNode n = JSON.readTree(text);
            return n != null && n.isObject() ? n : JSON.createObjectNode();
        } catch (JsonProcessingException e) {
            return JSON.createObjectNode();
        }
    }

    private static String text(JsonNode n) {
        return n == null || n.isNull() || !n.isValueNode() ? null : text(n.asText());
    }

    private static String text(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }
}
