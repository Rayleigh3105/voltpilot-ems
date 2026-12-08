package com.voltpilot.api.components;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.components.Wiederfinden.Entscheid;
import com.voltpilot.api.components.Wiederfinden.Ergebnis;
import com.voltpilot.api.components.Wiederfinden.Komponente;
import com.voltpilot.api.components.Wiederfinden.Meldung;
import io.micrometer.core.instrument.Metrics;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Übernimmt, was das Wiederfinden einer Box auf einer portal-verwalteten Anlage meldet, in die
 * Verbindung der Komponente (die Regeln: {@link Wiederfinden}).
 *
 * <p>Geschrieben wird genau wie beim Zählerwechsel ({@code ZaehlerwechselService}): NUR die
 * Verbindung, als neue Fassung mit derselben Revisionsbedingung wie jede Änderung
 * ({@link ComponentDefinitionRepository#applyConnection}), dazu der Eintrag im Änderungsprotokoll
 * der Komponente (alt → neu) und der Push über die Aktivierungs-Ausgangsliste. Rolle, Typ,
 * Steuer-Fähigkeiten und Schutzgrenzen bleiben zeichengleich.
 *
 * <p>Die MAC ist ein Feld, das ausschließlich der Server schreibt
 * ({@code ComponentService.SERVER_OWNED_CONNECTION_KEYS}): ändert ein Mensch die Verbindung, fällt
 * sie weg, und die Box lernt sie unter der neuen Adresse neu - eine stehengebliebene MAC würde das
 * alte Gerät „wiederfinden" und die Änderung zurückdrehen.
 *
 * <p>Eine Meldung, die nichts übernimmt, ändert nichts und steht einmal im Log (die Box sendet sie
 * mit jedem Herzschlag erneut, bis das Portal sie beantwortet hat).
 */
@Service
public class WiederfindenUebernahme {

    private static final Logger log = LoggerFactory.getLogger(WiederfindenUebernahme.class);

    /** Wie viele nicht übernommene Meldungen das Log sich merkt, um sie nur einmal zu nennen. */
    static final int GEMERKT = 1000;

    private final JdbcTemplate jdbc;
    private final ComponentDefinitionRepository definitions;
    private final ComponentActivationOutboxService outbox;
    private final ObjectMapper mapper = new ObjectMapper();
    private final Map<String, Boolean> genannt = Collections.synchronizedMap(
            new LinkedHashMap<>(16, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                    return size() > GEMERKT;
                }
            });

    public WiederfindenUebernahme(JdbcTemplate jdbc, ComponentDefinitionRepository definitions,
            ComponentActivationOutboxService outbox) {
        this.jdbc = jdbc;
        this.definitions = definitions;
        this.outbox = outbox;
    }

    /**
     * Liest die Meldungen aus dem Herzschlag-Block. Was keine Kennung, keine MAC in der Form der Box
     * oder keine private IPv4-Adresse trägt, wird überlesen; erfunden oder ergänzt wird nichts.
     */
    public static List<Meldung> meldungen(JsonNode list) {
        List<Meldung> out = new ArrayList<>();
        if (list == null || !list.isArray()) {
            return out;
        }
        for (JsonNode n : list) {
            if (out.size() >= Wiederfinden.MAX_MELDUNGEN) {
                break;
            }
            UUID entity;
            try {
                entity = UUID.fromString(n.path("entity_id").asText(""));
            } catch (IllegalArgumentException e) {
                continue;
            }
            String mac = Wiederfinden.mac(n.path("mac").asText(null));
            String ip = Wiederfinden.ip(n.path("ip").asText(null));
            JsonNode neu = n.get("new_ip");
            boolean umzug = neu != null && !neu.isNull() && !neu.asText("").isBlank();
            String neueIp = umzug ? Wiederfinden.ip(neu.asText()) : null;
            if (mac == null || ip == null || (umzug && neueIp == null)) {
                continue;
            }
            out.add(new Meldung(entity, mac, ip, neueIp));
        }
        return out;
    }

    /**
     * Gleicht die Meldungen EINES Herzschlags mit den Komponenten der Anlage ab und übernimmt, was
     * die Regeln erlauben - in einer Transaktion. Läuft unter dem Mandanten des Herzschlags
     * (TenantContext, vom Zuhörer gesetzt). Auf einer box-verwalteten Anlage geschieht nichts: dort
     * schreibt die Box selbst.
     */
    @Transactional
    public List<Entscheid> abgleichen(UUID tenantId, UUID siteId, UUID deviceId, List<Meldung> meldungen) {
        if (meldungen.isEmpty()
                || !ComponentAuthority.isPortalManaged(definitions.componentAuthority(siteId))) {
            return List.of();
        }
        Map<UUID, ObjectNode> verbindungen = new LinkedHashMap<>();
        List<Komponente> anlage = komponenten(siteId, verbindungen);
        List<Entscheid> entscheide = Wiederfinden.entscheiden(meldungen, anlage);
        Instant jetzt = Instant.now();
        for (Entscheid e : entscheide) {
            Ergebnis ergebnis = e.schreibt()
                    ? schreiben(tenantId, siteId, deviceId, e, verbindungen.get(e.meldung().entityId()), jetzt)
                    : e.ergebnis();
            Metrics.counter("voltpilot_wiederfinden_meldung", "ergebnis", ergebnis.name().toLowerCase())
                    .increment();
            if (!e.schreibt() && ergebnis != Ergebnis.UNVERAENDERT) {
                einmalNennen(deviceId, e, ergebnis);
            }
        }
        return entscheide;
    }

    private List<Komponente> komponenten(UUID siteId, Map<UUID, ObjectNode> verbindungen) {
        List<Komponente> out = new ArrayList<>();
        jdbc.query("SELECT id, connection_json::text AS verbindung, definition_version FROM measurement_point "
                        + "WHERE site_id = ? AND entity_type IS NOT NULL AND connection_json IS NOT NULL",
                rs -> {
                    ObjectNode v = objekt(rs.getString("verbindung"));
                    if (v == null) {
                        return;
                    }
                    UUID id = rs.getObject("id", UUID.class);
                    verbindungen.put(id, v);
                    String ip = v.path("ip").asText("").trim();
                    out.add(new Komponente(id, ip.isEmpty() ? null : ip,
                            Wiederfinden.mac(v.path("mac").asText(null)), rs.getInt("definition_version")));
                }, siteId);
        return out;
    }

    /**
     * Schreibt eine Übernahme. Hat sich die Komponente seit dem Lesen geändert (die Revisionsbedingung
     * greift), bleibt es bei der Meldung: die Box sendet sie wieder, wenn sie dann noch gilt.
     */
    private Ergebnis schreiben(UUID tenantId, UUID siteId, UUID deviceId, Entscheid e, ObjectNode verbindung,
            Instant jetzt) {
        Meldung m = e.meldung();
        Komponente k = e.komponente();
        ObjectNode neu = verbindung.deepCopy();
        String ereignis;
        String vorher;
        String nachher;
        String notiz;
        if (e.ergebnis() == Ergebnis.ADRESSE_UEBERNOMMEN) {
            neu.put("ip", m.neueIp());
            ereignis = Wiederfinden.EREIGNIS_ADRESSE;
            vorher = k.ip();
            nachher = m.neueIp();
            notiz = "Wiederfinden: Die Box hat das Gerät (MAC " + m.mac() + ") unter neuer Adresse bestätigt: "
                    + vorher + " → " + nachher + ".";
        } else {
            neu.put("mac", m.mac());
            ereignis = Wiederfinden.EREIGNIS_MAC;
            vorher = null;
            nachher = m.mac();
            notiz = "Wiederfinden: Die Box liest das Gerät unter " + m.ip() + " und hat seine MAC gelernt.";
        }
        ComponentDefinitionRepository.Applied angewendet =
                definitions.applyConnection(siteId, k.entityId(), k.fassung(), text(neu));
        if (angewendet == null) {
            log.info("wiederfinden: Komponente {} (Anlage {}) wurde inzwischen geändert; Meldung von Box {} "
                    + "bleibt offen", k.entityId(), siteId, deviceId);
            return Ergebnis.VERALTET;
        }
        definitions.recordStoredVersion(tenantId, siteId, k.entityId(), angewendet.version(), Wiederfinden.AKTEUR,
                notiz);
        definitions.recordEvent(tenantId, siteId, k.entityId(), angewendet.version(), ereignis, jetzt, vorher,
                nachher, Wiederfinden.AKTEUR, notiz);
        outbox.enqueue(tenantId, siteId, k.entityId(), angewendet.version(), "component_edit");
        log.info("wiederfinden: {} an Komponente {} (Anlage {}, Box {}): {} → {}", ereignis, k.entityId(), siteId,
                deviceId, vorher, nachher);
        return e.ergebnis();
    }

    private void einmalNennen(UUID deviceId, Entscheid e, Ergebnis ergebnis) {
        Meldung m = e.meldung();
        String schluessel = deviceId + "|" + m.entityId() + "|" + m.mac() + "|" + m.ip() + "|" + m.neueIp() + "|"
                + ergebnis;
        if (genannt.put(schluessel, Boolean.TRUE) != null) {
            return;
        }
        log.warn("wiederfinden: Meldung von Box {} für Komponente {} nicht übernommen ({}): MAC {}, Adresse {}{}",
                deviceId, m.entityId(), ergebnis, m.mac(), m.ip(), m.umzug() ? " → " + m.neueIp() : "");
    }

    private ObjectNode objekt(String text) {
        if (text == null || text.isBlank()) {
            return null;
        }
        try {
            JsonNode n = mapper.readTree(text);
            return n != null && n.isObject() ? (ObjectNode) n : null;
        } catch (JsonProcessingException ex) {
            return null;
        }
    }

    private String text(ObjectNode n) {
        try {
            return mapper.writeValueAsString(n);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
