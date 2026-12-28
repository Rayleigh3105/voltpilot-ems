package com.voltpilot.api.anliegen;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * {@code kunde_anliegen}. Der Kunde legt Anliegen über die RLS-Verbindung der App an und liest sie dort (die
 * Zeilensicherheit lässt nur die eigenen durch). Erledigen und den Mailstatus setzt allein die Admin-Verbindung:
 * die App-Rolle hat kein UPDATE.
 */
@Repository
public class AnliegenRepository {

    public static final String OFFEN = "offen";
    public static final String ERLEDIGT = "erledigt";

    public static final String MAIL_GESENDET = "gesendet";
    public static final String MAIL_FEHLGESCHLAGEN = "fehlgeschlagen";

    public record Anliegen(UUID id, String art, String bezug, String notiz, String personName, Instant angefragtAm,
            String status, String mailStatus, String mailFehler, Instant erledigtAm, String erledigtVon) {
    }

    private static final String SPALTEN = "id, art, bezug, notiz, person_name, angefragt_am, status, mail_status,"
            + " mail_fehler, erledigt_am, erledigt_von";

    private final JdbcTemplate app;
    private final JdbcTemplate admin;

    public AnliegenRepository(JdbcTemplate app, @Qualifier("adminJdbcTemplate") JdbcTemplate admin) {
        this.app = app;
        this.admin = admin;
    }

    private static Anliegen zeile(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        var erledigt = rs.getTimestamp("erledigt_am");
        return new Anliegen(rs.getObject("id", UUID.class), rs.getString("art"), rs.getString("bezug"),
                rs.getString("notiz"), rs.getString("person_name"), rs.getTimestamp("angefragt_am").toInstant(),
                rs.getString("status"), rs.getString("mail_status"), rs.getString("mail_fehler"),
                erledigt == null ? null : erledigt.toInstant(), rs.getString("erledigt_von"));
    }

    /** Die offenen Anliegen des angemeldeten Kunden. */
    public List<Anliegen> offene() {
        return app.query("SELECT " + SPALTEN + " FROM kunde_anliegen WHERE status = 'offen' ORDER BY angefragt_am",
                AnliegenRepository::zeile);
    }

    /**
     * Legt ein offenes Anliegen an; leer, wenn es zu Art und Bezug schon eines gibt (Doppelklick, zweite Person).
     * Der Mandant kommt aus der Sitzung der RLS-Verbindung, nie aus der Anfrage.
     */
    public Optional<UUID> anlegen(UUID tenantId, AnliegenArt art, String bezug, String notiz, String personSub,
            String personName) {
        return app.query(
                "INSERT INTO kunde_anliegen (tenant_id, art, bezug, notiz, person_sub, person_name)"
                        + " VALUES (?, ?, ?, ?, ?, ?)"
                        + " ON CONFLICT (tenant_id, art, bezug) WHERE status = 'offen' DO NOTHING RETURNING id",
                (rs, i) -> rs.getObject("id", UUID.class), tenantId, art.kennung(), bezug, notiz, personSub, personName)
                .stream().findFirst();
    }

    // ---- Admin-Verbindung ----------------------------------------------------------------

    public void mailStatus(UUID id, String status, String fehler) {
        admin.update("UPDATE kunde_anliegen SET mail_status = ?, mail_fehler = ? WHERE id = ?", status, fehler, id);
    }

    /** Verlauf der Kundenakte: offene zuerst, dann die erledigten, jeweils neueste zuerst. */
    public List<Anliegen> liste(UUID tenantId) {
        return admin.query("SELECT " + SPALTEN + " FROM kunde_anliegen WHERE tenant_id = ?"
                + " ORDER BY (status = 'offen') DESC, angefragt_am DESC", AnliegenRepository::zeile, tenantId);
    }

    /** Erledigt das offene Anliegen {@code id} des Kunden; 0 = es gab keines (schon erledigt oder fremd). */
    public int erledigen(UUID tenantId, UUID id, String von) {
        return admin.update("UPDATE kunde_anliegen SET status = 'erledigt', erledigt_am = now(), erledigt_von = ?"
                + " WHERE tenant_id = ? AND id = ? AND status = 'offen'", von, tenantId, id);
    }
}
