package com.voltpilot.api.modul;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * {@code modul_anfrage} und {@code modul_angebot_ausblendung}. Der Kunde legt Anfragen und Ausblendungen über die
 * RLS-Verbindung der App an und liest sie dort (ohne WHERE auf den Mandanten, die Zeilensicherheit lässt die
 * eigenen durch). Entscheiden und den Mailstatus setzt allein die Admin-Verbindung: die App-Rolle hat kein UPDATE.
 */
@Repository
public class ModulAnfrageRepository {

    public static final String ANGEFRAGT = "angefragt";
    public static final String GEBUCHT = "gebucht";
    public static final String ABGELEHNT = "abgelehnt";

    public static final String MAIL_AUSSTEHEND = "ausstehend";
    public static final String MAIL_GESENDET = "gesendet";
    public static final String MAIL_FEHLGESCHLAGEN = "fehlgeschlagen";

    public record Anfrage(UUID id, String modul, String personName, Instant angefragtAm, String status,
            String mailStatus, String mailFehler, Instant entschiedenAm, String entschiedenVon) {
    }

    private static final String SPALTEN =
            "id, modul, person_name, angefragt_am, status, mail_status, mail_fehler, entschieden_am, entschieden_von";

    private final JdbcTemplate app;
    private final JdbcTemplate admin;

    public ModulAnfrageRepository(JdbcTemplate app, @Qualifier("adminJdbcTemplate") JdbcTemplate admin) {
        this.app = app;
        this.admin = admin;
    }

    private static Anfrage zeile(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        var entschieden = rs.getTimestamp("entschieden_am");
        return new Anfrage(rs.getObject("id", UUID.class), rs.getString("modul"), rs.getString("person_name"),
                rs.getTimestamp("angefragt_am").toInstant(), rs.getString("status"), rs.getString("mail_status"),
                rs.getString("mail_fehler"), entschieden == null ? null : entschieden.toInstant(),
                rs.getString("entschieden_von"));
    }

    /** Die offenen Anfragen des angemeldeten Kunden. */
    public List<Anfrage> offene() {
        return app.query("SELECT " + SPALTEN + " FROM modul_anfrage WHERE status = 'angefragt' ORDER BY angefragt_am",
                ModulAnfrageRepository::zeile);
    }

    /**
     * Legt eine offene Anfrage an; leer, wenn es für das Modul schon eine gibt (Doppelklick, zweite Person).
     * Der Mandant kommt aus der Sitzung der RLS-Verbindung, nie aus der Anfrage.
     */
    public Optional<UUID> anlegen(UUID tenantId, String modul, String personSub, String personName) {
        return app.query(
                "INSERT INTO modul_anfrage (tenant_id, modul, person_sub, person_name) VALUES (?, ?, ?, ?)"
                        + " ON CONFLICT (tenant_id, modul) WHERE status = 'angefragt' DO NOTHING RETURNING id",
                (rs, i) -> rs.getObject("id", UUID.class), tenantId, modul, personSub, personName).stream()
                .findFirst();
    }

    public List<String> ausgeblendet(String personSub) {
        return app.queryForList("SELECT modul FROM modul_angebot_ausblendung WHERE person_sub = ? ORDER BY modul",
                String.class, personSub);
    }

    public void ausblenden(UUID tenantId, String personSub, String modul) {
        app.update("INSERT INTO modul_angebot_ausblendung (tenant_id, person_sub, modul) VALUES (?, ?, ?)"
                + " ON CONFLICT DO NOTHING", tenantId, personSub, modul);
    }

    // ---- Admin-Verbindung ----------------------------------------------------------------

    public void mailStatus(UUID id, String status, String fehler) {
        admin.update("UPDATE modul_anfrage SET mail_status = ?, mail_fehler = ? WHERE id = ?", status, fehler, id);
    }

    /** Verlauf der Kundenakte: offene zuerst, dann die entschiedenen, jeweils neueste zuerst. */
    public List<Anfrage> liste(UUID tenantId) {
        return admin.query("SELECT " + SPALTEN + " FROM modul_anfrage WHERE tenant_id = ?"
                + " ORDER BY (status = 'angefragt') DESC, angefragt_am DESC", ModulAnfrageRepository::zeile, tenantId);
    }

    /** Entscheidet die offene Anfrage zu {@code modul}; 0 = es gab keine. */
    public int entscheiden(UUID tenantId, String modul, String status, String von) {
        return admin.update("UPDATE modul_anfrage SET status = ?, entschieden_am = now(), entschieden_von = ?"
                + " WHERE tenant_id = ? AND modul = ? AND status = 'angefragt'", status, von, tenantId, modul);
    }
}
