package com.voltpilot.api.fernneustart;

import com.voltpilot.api.uems.EdgeSupports;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Die Tabelle {@code fern_neustart_auftrag} (V20261208180000) an der BYPASSRLS-Rolle {@code voltpilot_admin} - wie
 * {@code FernwartungRepository}: erreichbar nur aus der platform-admin-Route und dem Quittungs-Eingang. Die
 * Transaktion führt das Repository selbst, auf GENAU der Admin-DataSource des {@code adminJdbcTemplate}.
 */
@Repository
public class FernNeustartRepository {

    /** Die Box, wie die Prüfungen sie brauchen. */
    public record Box(UUID deviceId, String externalRef, String name, UUID tenantId, UUID siteId,
            Instant herzschlagAm, List<String> supports, Instant ausgebautAm) {
    }

    /** Ein Auftrag = ein Protokolleintrag. */
    public record Auftrag(UUID id, UUID deviceId, String externalRef, UUID tenantId, UUID siteId, String stufe,
            Instant ausgeloestAm, Instant gueltigBis, String akteur, String akteurName, String zustand, String grund,
            Instant angenommenAm, Instant beendetAm, Instant laeuftSeit) {
    }

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public FernNeustartRepository(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbcTemplate,
            @Qualifier("adminDataSource") DataSource adminDataSource) {
        this.jdbc = adminJdbcTemplate;
        this.tx = new TransactionTemplate(new DataSourceTransactionManager(adminDataSource));
    }

    /**
     * {@code arbeit} in EINER Transaktion, nach einer Advisory-Sperre je Box: zwei Admins zugleich prüfen und
     * senden nacheinander, nie verschränkt. Die Gerätezeile selbst bleibt frei (der Herzschlag schreibt weiter).
     */
    public <T> T unterSperre(UUID deviceId, Supplier<T> arbeit) {
        return tx.execute(status -> {
            jdbc.query("SELECT pg_advisory_xact_lock(hashtext('fern_neustart'), hashtext(?))", rs -> null,
                    deviceId.toString());
            return arbeit.get();
        });
    }

    /** In einer Transaktion ohne Sperre (Quittungen: die Zeile selbst wird gesperrt). */
    public <T> T inTransaktion(Supplier<T> arbeit) {
        return tx.execute(status -> arbeit.get());
    }

    public Optional<Box> box(String externalRef) {
        return jdbc.query("""
                SELECT id, external_ref, name, tenant_id, site_id, device_status_seen_at, supports, ausgebaut_am
                  FROM device WHERE external_ref = ? AND site_id IS NOT NULL
                """, (rs, i) -> new Box(rs.getObject("id", UUID.class), rs.getString("external_ref"),
                        rs.getString("name"), rs.getObject("tenant_id", UUID.class),
                        rs.getObject("site_id", UUID.class), zeit(rs, "device_status_seen_at"),
                        EdgeSupports.fromJson(rs.getString("supports")), zeit(rs, "ausgebaut_am")),
                externalRef).stream().findFirst();
    }

    /** Die letzten Aufträge einer Box, neueste zuerst. */
    public List<Auftrag> letzte(UUID deviceId, int hoechstens) {
        return jdbc.query("SELECT * FROM fern_neustart_auftrag WHERE device_id = ? "
                + "ORDER BY ausgeloest_am DESC, id LIMIT ?", FernNeustartRepository::auftrag, deviceId, hoechstens);
    }

    /** Ein Auftrag, gesperrt zum Fortschreiben. */
    public Optional<Auftrag> zumFortschreiben(UUID id) {
        return jdbc.query("SELECT * FROM fern_neustart_auftrag WHERE id = ? FOR UPDATE",
                FernNeustartRepository::auftrag, id).stream().findFirst();
    }

    public void anlegen(Auftrag a) {
        jdbc.update("""
                INSERT INTO fern_neustart_auftrag (id, device_id, external_ref, tenant_id, site_id, stufe,
                    ausgeloest_am, gueltig_bis, akteur, akteur_name, zustand)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'gesendet')
                """, a.id(), a.deviceId(), a.externalRef(), a.tenantId(), a.siteId(), a.stufe(),
                Timestamp.from(a.ausgeloestAm()), Timestamp.from(a.gueltigBis()), a.akteur(), a.akteurName());
    }

    /** Schreibt Zustand, Grund und Zeiten fort; der Trigger hält alles andere fest. */
    public void fortschreiben(UUID id, String zustand, String grund, Instant angenommenAm, Instant beendetAm,
            Instant laeuftSeit) {
        jdbc.update("UPDATE fern_neustart_auftrag SET zustand = ?, grund = ?, angenommen_am = ?, beendet_am = ?, "
                + "laeuft_seit = ? WHERE id = ?", zustand, grund, ts(angenommenAm), ts(beendetAm), ts(laeuftSeit), id);
    }

    private static Auftrag auftrag(ResultSet rs, int i) throws SQLException {
        return new Auftrag(rs.getObject("id", UUID.class), rs.getObject("device_id", UUID.class),
                rs.getString("external_ref"), rs.getObject("tenant_id", UUID.class),
                rs.getObject("site_id", UUID.class), rs.getString("stufe"), zeit(rs, "ausgeloest_am"),
                zeit(rs, "gueltig_bis"), rs.getString("akteur"), rs.getString("akteur_name"), rs.getString("zustand"),
                rs.getString("grund"), zeit(rs, "angenommen_am"), zeit(rs, "beendet_am"), zeit(rs, "laeuft_seit"));
    }

    private static Instant zeit(ResultSet rs, String spalte) throws SQLException {
        Timestamp t = rs.getTimestamp(spalte);
        return t == null ? null : t.toInstant();
    }

    private static Timestamp ts(Instant i) {
        return i == null ? null : Timestamp.from(i);
    }
}
