package com.voltpilot.api.repo;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Der Lebenslauf jeder Box in EINER Liste (Lücke L7, Adminview-Konzept
 * Abschnitt 3.4/4.4): heute vereint die Registrierung nur Aufkleber und
 * Geräte, Anmeldungen und Werkstatt bleiben getrennt. Diese Abfrage bildet
 * jeden Lebensabschnitt - gedruckt, meldet sich (wartet auf Zuordnung), in der
 * Werkstatt, beim Kunden, ausgebaut - in EINER {@code UNION ALL} ab, mit einer
 * festen Rangfolge je {@code external_ref}: eine Box, die inzwischen beim
 * Kunden lief, taucht nicht zusätzlich noch als "gedruckt" auf.
 *
 * <p>Die RLS-Umgehung folgt demselben Muster wie {@link AdminFleetRepository}:
 * BYPASSRLS-Rolle {@code voltpilot_admin}, erreichbar ausschließlich aus einem
 * {@code @PreAuthorize("hasRole('platform-admin')")}-Endpunkt. Read-only.
 */
@Repository
public class AdminGeraeteListeRepository {

    private final JdbcTemplate jdbc;

    public AdminGeraeteListeRepository(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbcTemplate) {
        this.jdbc = adminJdbcTemplate;
    }

    /**
     * Eine Box im Lebenslauf. {@code lebensabschnitt} ist eine der fünf Marken
     * ({@code gedruckt}, {@code meldet_sich}, {@code werkstatt}, {@code kunde},
     * {@code ausgebaut}); {@code seit} ist der Zeitpunkt DIESES Abschnitts.
     * {@code ausWerkstatt}: die Kennung steht im Werkstatt-Register, in jedem Abschnitt.
     * Die drei {@code link}-Werte sind null, solange die Box sie nicht meldet.
     */
    public record GeraeteListeZeile(String externalRef, String lebensabschnitt, Instant seit,
            UUID deviceId, UUID siteId, UUID tenantId, String tenantName, String name, boolean ausWerkstatt,
            String linkKind, Integer signalDbm, Instant linkWeakSince) {
    }

    /** Eine Person mit gültigem Zugriff auf eine Box; {@code email} ist null, wenn das Konto keine trägt. */
    public record Benutzer(String name, String email) {
    }

    /**
     * Wer heute auf eine Box beim Kunden zugreift: eine wirksame Zuweisung DESSELBEN Kundenbereichs, unternehmensweit
     * oder für den Standort, an dem die Anlage der Box heute steht. Die befristete Unterstützung zählt nicht (sie ist
     * kein Benutzer des Kunden), gesperrte und entfernte Konten auch nicht. Ohne Namen (der Spiegel trägt dann das
     * Subject) steht die E-Mail-Adresse.
     */
    private static final String BENUTZER_QUERY = """
            SELECT DISTINCT d.id AS device_id,
                   CASE WHEN b.anzeigename = b.sub THEN coalesce(b.email, b.anzeigename)
                        ELSE b.anzeigename END AS name,
                   b.email
              FROM device d
              JOIN site s ON s.id = d.site_id
              JOIN zugriff z ON z.tenant_id = s.tenant_id
              JOIN benutzer b ON b.tenant_id = z.tenant_id AND b.sub = z.benutzer_sub
             WHERE d.ausgebaut_am IS NULL
               AND public.zugriff_zeitraum(z.gueltig_ab, z.endet_am, z.beendet_am) @> now()
               AND z.rolle <> 'unterstuetzer'
               AND b.konto = 'benutzer'
               AND b.zustand IN ('angelegt', 'aktiv')
               AND (z.standort_id IS NULL OR EXISTS (
                        SELECT 1 FROM anlage_standort a
                         WHERE a.tenant_id = s.tenant_id AND a.site_id = s.id AND a.standort_id = z.standort_id
                           AND a.aufgehoben_am IS NULL
                           AND daterange(a.gueltig_ab, a.gueltig_bis, '[]')
                               @> (now() AT TIME ZONE z.zeitzone)::date))
             ORDER BY device_id, name, b.email
            """;

    private static final String QUERY = """
            WITH rang AS (
                SELECT d.external_ref, 'kunde' AS lebensabschnitt, d.created_at AS seit,
                       d.id AS device_id, d.site_id, t.id AS tenant_id, t.name AS tenant_name,
                       d.name, 1 AS prioritaet, d.link_kind, d.signal_dbm, d.link_weak_since
                  FROM device d JOIN site s ON s.id = d.site_id JOIN tenant t ON t.id = s.tenant_id
                 WHERE d.ausgebaut_am IS NULL
                UNION ALL
                SELECT d.external_ref, 'ausgebaut', d.ausgebaut_am,
                       d.id, d.site_id, t.id, t.name, d.name, 2, NULL, NULL, NULL
                  FROM device d JOIN site s ON s.id = d.site_id JOIN tenant t ON t.id = s.tenant_id
                 WHERE d.ausgebaut_am IS NOT NULL
                UNION ALL
                SELECT w.edge_ref, 'werkstatt', w.angelegt_am,
                       NULL, NULL, NULL, NULL, NULL, 3, NULL, NULL, NULL
                  FROM werkstatt_box w
                 WHERE NOT EXISTS (SELECT 1 FROM device d WHERE d.external_ref = w.edge_ref)
                UNION ALL
                SELECT e.external_ref, 'meldet_sich', e.csr_updated_at,
                       NULL, NULL, NULL, NULL, NULL, 4, NULL, NULL, NULL
                  FROM device_enrollment e
                 WHERE e.cert_pem IS NULL
                   AND NOT EXISTS (SELECT 1 FROM device d WHERE d.external_ref = e.external_ref)
                   AND NOT EXISTS (SELECT 1 FROM werkstatt_box w WHERE w.edge_ref = e.external_ref)
                UNION ALL
                SELECT p.external_ref, 'gedruckt', p.provisioned_at,
                       NULL, NULL, NULL, NULL, NULL, 5, NULL, NULL, NULL
                  FROM provisioned_device p
                 WHERE NOT EXISTS (SELECT 1 FROM device d WHERE d.external_ref = p.external_ref)
                   AND NOT EXISTS (SELECT 1 FROM werkstatt_box w WHERE w.edge_ref = p.external_ref)
                   AND NOT EXISTS (SELECT 1 FROM device_enrollment e WHERE e.external_ref = p.external_ref)
            )
            SELECT DISTINCT ON (external_ref) external_ref, lebensabschnitt, seit,
                   device_id, site_id, tenant_id, tenant_name, name,
                   EXISTS (SELECT 1 FROM werkstatt_box w WHERE w.edge_ref = rang.external_ref) AS aus_werkstatt,
                   link_kind, signal_dbm, link_weak_since
              FROM rang
             ORDER BY external_ref, prioritaet
            """;

    /** Jede Box in jedem Lebensabschnitt, nach Referenz sortiert. */
    public List<GeraeteListeZeile> alle() {
        return jdbc.query(QUERY, AdminGeraeteListeRepository::map);
    }

    /** Je Box beim Kunden ihre Benutzer, nach Namen sortiert ({@link #BENUTZER_QUERY}); ohne Eintrag: niemand. */
    public Map<UUID, List<Benutzer>> benutzerJeBox() {
        Map<UUID, List<Benutzer>> jeBox = new HashMap<>();
        jdbc.query(BENUTZER_QUERY, rs -> {
            jeBox.computeIfAbsent(rs.getObject("device_id", UUID.class), k -> new ArrayList<>())
                    .add(new Benutzer(rs.getString("name"), rs.getString("email")));
        });
        return jeBox;
    }

    /**
     * Genau eine Box im Lebenslauf (für die Geräteakte, Lücke L3) - dieselbe
     * Rangfolge wie {@link #alle()}, nur auf EINE Referenz eingeschränkt
     * statt die ganze Plattform zu lesen.
     */
    public Optional<GeraeteListeZeile> eineBox(String externalRef) {
        return jdbc.query("SELECT * FROM (" + QUERY + ") lebenslauf WHERE external_ref = ?",
                AdminGeraeteListeRepository::map, externalRef).stream().findFirst();
    }

    private static GeraeteListeZeile map(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
        java.sql.Timestamp seit = rs.getTimestamp("seit");
        return new GeraeteListeZeile(
                rs.getString("external_ref"),
                rs.getString("lebensabschnitt"),
                seit == null ? null : seit.toInstant(),
                (UUID) rs.getObject("device_id", UUID.class),
                (UUID) rs.getObject("site_id", UUID.class),
                (UUID) rs.getObject("tenant_id", UUID.class),
                rs.getString("tenant_name"),
                rs.getString("name"),
                rs.getBoolean("aus_werkstatt"),
                rs.getString("link_kind"),
                rs.getObject("signal_dbm", Integer.class),
                rs.getTimestamp("link_weak_since") == null ? null : rs.getTimestamp("link_weak_since").toInstant());
    }
}
