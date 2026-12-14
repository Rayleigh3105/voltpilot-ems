package com.voltpilot.api.erzeuger;

import com.voltpilot.api.uems.ProtokollAkteur;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Die Tabellen der Grenze von Hand: {@code grenze_von_hand} (Verlauf mit Person) und {@code
 * anlagensteuerung_betriebsgrenzen} (Mindestlast, Abstellen). Unter RLS als App-Rolle im Mandanten des Aufrufers; was
 * gerade an die Box geht, steht in {@code device_override}. Methoden mit {@code admin} laufen im Takt über alle
 * Kundenbereiche.
 */
@Repository
public class LeistungsgrenzeRepository {

    public static final String AUFGEHOBEN = "aufgehoben";
    public static final String ERSETZT = "ersetzt";
    public static final String ABGELAUFEN = "abgelaufen";
    public static final String FREIGABE_ENTFALLEN = "freigabe_entfallen";

    /** Eine Grenze im Verlauf; {@code beendetAt == null} = läuft (bis {@code giltBis}, falls gesetzt). */
    public record Grenze(UUID id, UUID siteId, UUID geraetId, UUID entityId, BigDecimal wertKw, BigDecimal vollKw,
            Instant gesetztAt, String gesetztSub, String gesetztName, Instant giltBis, Instant beendetAt,
            String beendetWie, String beendetName, int erinnertNr, Instant erinnertAt) {

        /** Wann sie wirklich endete: ein Ende in der Vergangenheit zählt auch, bevor der Takt die Zeile schließt. */
        public Instant ende(Instant jetzt) {
            if (beendetAt != null) {
                return beendetAt;
            }
            return giltBis != null && !giltBis.isAfter(jetzt) ? giltBis : null;
        }

        public String wie(Instant jetzt) {
            return beendetWie != null ? beendetWie : ende(jetzt) == null ? null : ABGELAUFEN;
        }

        public boolean laeuft(Instant jetzt) {
            return ende(jetzt) == null;
        }
    }

    /** Mindestlast (null = nicht bekannt) und ob bestätigt ist, dass der Motor bei 0 kW sauber abstellt. */
    public record Betriebsgrenzen(BigDecimal mindestlastKw, boolean abstellenBestaetigt) {
        static final Betriebsgrenzen UNBEKANNT = new Betriebsgrenzen(null, false);
    }

    private static final String GRENZE = "SELECT g.id, g.site_id, g.geraet_id, g.entity_id, g.wert_kw, g.voll_kw, "
            + "g.gesetzt_at, g.gesetzt_sub, g.gesetzt_name, g.gilt_bis, g.beendet_at, g.beendet_wie, g.beendet_name, "
            + "g.erinnert_nr, g.erinnert_at FROM grenze_von_hand g JOIN site s ON s.id = g.site_id ";

    private final JdbcTemplate jdbc;

    public LeistungsgrenzeRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // ------------------------------------------------------------------ Verlauf

    /** Die jüngste Grenze der Steuerung, laufend oder beendet. */
    public Optional<Grenze> juengste(UUID entityId) {
        return jdbc.query(GRENZE + "WHERE g.entity_id = ? ORDER BY (g.beendet_at IS NULL) DESC, g.gesetzt_at DESC "
                + "LIMIT 1", LeistungsgrenzeRepository::grenze, entityId).stream().findFirst();
    }

    /** Die Grenzen der Anlage, die {@code [von, bis)} berühren, nach Beginn. */
    public List<Grenze> grenzen(UUID siteId, Instant von, Instant bis) {
        return jdbc.query(GRENZE + "WHERE g.site_id = ? AND g.gesetzt_at < ? "
                + "AND coalesce(g.beendet_at, g.gilt_bis, 'infinity') >= ? ORDER BY g.gesetzt_at",
                LeistungsgrenzeRepository::grenze, siteId, Timestamp.from(bis), Timestamp.from(von));
    }

    public Optional<Grenze> grenze(UUID siteId, UUID id) {
        return jdbc.query(GRENZE + "WHERE g.site_id = ? AND g.id = ?", LeistungsgrenzeRepository::grenze, siteId, id)
                .stream().findFirst();
    }

    public void anlegen(UUID tenantId, UUID siteId, UUID geraetId, UUID entityId, BigDecimal wertKw, BigDecimal vollKw,
            Instant jetzt, Instant giltBis, ProtokollAkteur wer) {
        jdbc.update("INSERT INTO grenze_von_hand (tenant_id, site_id, geraet_id, entity_id, wert_kw, voll_kw, "
                + "gesetzt_at, gilt_bis, gesetzt_sub, gesetzt_name, gesetzt_rolle, gesetzt_art) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", tenantId, siteId, geraetId, entityId, wertKw, vollKw,
                Timestamp.from(jetzt), giltBis == null ? null : Timestamp.from(giltBis), wer.sub(), wer.name(),
                wer.rolle(), wer.art());
    }

    /**
     * Schließt die laufende Grenze der Steuerung; {@code wer} null = kein Mensch hat sie beendet. War ihr Ende schon
     * vorbei, endete sie damals von selbst. {@code true}, wenn eine lief.
     */
    public boolean beenden(UUID entityId, Instant jetzt, String wie, ProtokollAkteur wer) {
        abgelaufeneSchliessen(entityId, jetzt);
        return jdbc.update("UPDATE grenze_von_hand SET beendet_at = greatest(?, gesetzt_at), beendet_wie = ?, "
                + "beendet_sub = ?, beendet_name = ?, beendet_rolle = ?, beendet_art = ? "
                + "WHERE entity_id = ? AND beendet_at IS NULL", Timestamp.from(jetzt), wie,
                wer == null ? null : wer.sub(), wer == null ? null : wer.name(), wer == null ? null : wer.rolle(),
                wer == null ? null : wer.art(), entityId) > 0;
    }

    private void abgelaufeneSchliessen(UUID entityId, Instant jetzt) {
        jdbc.update("UPDATE grenze_von_hand SET beendet_at = gilt_bis, beendet_wie = '" + ABGELAUFEN + "' "
                + "WHERE entity_id = ? AND beendet_at IS NULL AND gilt_bis <= ?", entityId, Timestamp.from(jetzt));
    }

    /** Dasselbe im Takt über alle Kundenbereiche. */
    public int abgelaufeneSchliessen(JdbcTemplate admin, Instant jetzt) {
        return admin.update("UPDATE grenze_von_hand SET beendet_at = gilt_bis, beendet_wie = '" + ABGELAUFEN + "' "
                + "WHERE beendet_at IS NULL AND gilt_bis <= ?", Timestamp.from(jetzt));
    }

    // ------------------------------------------------------------------ Erinnerung

    /** Die laufenden Grenzen ohne Ende in diesem Kundenbereich. */
    public List<Grenze> ohneEnde() {
        return jdbc.query(GRENZE + "WHERE g.beendet_at IS NULL AND g.gilt_bis IS NULL ORDER BY g.gesetzt_at",
                LeistungsgrenzeRepository::grenze);
    }

    /** Zählt die Erinnerung weiter; {@code false}, wenn ein anderer Lauf sie schon gezählt hat. */
    public boolean erinnert(UUID id, int bisherigeNr, Instant jetzt) {
        return jdbc.update("UPDATE grenze_von_hand SET erinnert_nr = erinnert_nr + 1, erinnert_at = ? "
                + "WHERE id = ? AND erinnert_nr = ? AND beendet_at IS NULL", Timestamp.from(jetzt), id,
                bisherigeNr) == 1;
    }

    // ------------------------------------------------------------------ Betriebsgrenzen

    public Betriebsgrenzen betriebsgrenzen(UUID geraetId) {
        return jdbc.query("SELECT b.mindestlast_kw, b.abstellen_bestaetigt FROM anlagensteuerung_betriebsgrenzen b "
                + "JOIN site s ON s.id = b.site_id WHERE b.geraet_id = ?",
                (rs, n) -> new Betriebsgrenzen(rs.getBigDecimal(1), rs.getBoolean(2)), geraetId).stream().findFirst()
                .orElse(Betriebsgrenzen.UNBEKANNT);
    }

    public void betriebsgrenzenSetzen(UUID tenantId, UUID siteId, UUID geraetId, Betriebsgrenzen b, Instant jetzt,
            ProtokollAkteur wer) {
        jdbc.update("INSERT INTO anlagensteuerung_betriebsgrenzen (geraet_id, tenant_id, site_id, mindestlast_kw, "
                + "abstellen_bestaetigt, geaendert_at, geaendert_sub, geaendert_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
                + "ON CONFLICT (geraet_id) DO UPDATE SET site_id = EXCLUDED.site_id, "
                + "mindestlast_kw = EXCLUDED.mindestlast_kw, abstellen_bestaetigt = EXCLUDED.abstellen_bestaetigt, "
                + "geaendert_at = EXCLUDED.geaendert_at, geaendert_sub = EXCLUDED.geaendert_sub, "
                + "geaendert_name = EXCLUDED.geaendert_name", geraetId, tenantId, siteId, b.mindestlastKw(),
                b.abstellenBestaetigt(), Timestamp.from(jetzt), wer.sub(), wer.name());
    }

    private static Grenze grenze(ResultSet rs, int n) throws SQLException {
        return new Grenze(rs.getObject("id", UUID.class), rs.getObject("site_id", UUID.class),
                rs.getObject("geraet_id", UUID.class), rs.getObject("entity_id", UUID.class),
                rs.getBigDecimal("wert_kw"), rs.getBigDecimal("voll_kw"), rs.getTimestamp("gesetzt_at").toInstant(),
                rs.getString("gesetzt_sub"), rs.getString("gesetzt_name"), zeit(rs, "gilt_bis"), zeit(rs, "beendet_at"),
                rs.getString("beendet_wie"), rs.getString("beendet_name"), rs.getInt("erinnert_nr"),
                zeit(rs, "erinnert_at"));
    }

    private static Instant zeit(ResultSet rs, String spalte) throws SQLException {
        Timestamp t = rs.getTimestamp(spalte);
        return t == null ? null : t.toInstant();
    }
}
