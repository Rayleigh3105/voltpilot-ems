package com.voltpilot.api.modul;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Löst das Ziel einer Route aus der Datenbank auf ({@link ModulZiel.Quelle#VERBRAUCHER}, {@link ModulZiel.Quelle#IO_AUSGANG}).
 * Läuft unter der Verbindung der Anfrage, also unter der Zeilensicherheit des Kunden: ein fremdes Objekt ist hier "nicht
 * gefunden", nicht ein Ziel.
 */
@Component
public class ZielAufloeser {

    private final JdbcTemplate jdbc;

    public ZielAufloeser(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Die Zielart eines Verbrauchers; leer, wenn es ihn nicht gibt (die Route antwortet dann selbst mit ihrer 404). */
    public Optional<ZielArt> verbraucher(UUID verbraucher) {
        return typ("SELECT entity_type FROM measurement_point WHERE id = ?", verbraucher);
    }

    /**
     * Die Zielart eines Schaltmodul-Ausgangs: die des Verbrauchers an diesem Ausgang. Ohne Verbraucher der Heizstab: er
     * wird über einen Shelly-Ausgang angelegt und der Ausgang vorher getestet.
     */
    public Optional<ZielArt> ioAusgang(UUID schaltmodul, int ausgang) {
        List<String> typen = jdbc.queryForList("SELECT mp.entity_type FROM consumer_profile cp"
                + " JOIN measurement_point mp ON mp.id = cp.entity_id"
                + " WHERE cp.io_entity_id = ? AND cp.io_channel = ?", String.class, schaltmodul, ausgang);
        if (typen.isEmpty()) {
            return Optional.of(ZielArt.HEIZSTAB);
        }
        return Optional.of(ZielArt.ausEntitaetstyp(typen.get(0)));
    }

    /**
     * Die Flows, die die Cloud für ein Gerät der Anlage selbst erzeugt (Regel eines Verbrauchers, Selbstbau-Flow einer
     * Komponente), mit der Zielart dieses Geräts: sie folgen dem Gerät, nicht dem Modul für eigene Regeln.
     */
    public java.util.Map<UUID, ZielArt> erzeugteFlows(UUID anlage) {
        java.util.Map<UUID, ZielArt> aus = new java.util.HashMap<>();
        jdbc.query("SELECT id, entity_type FROM measurement_point WHERE site_id = ?", rs -> {
            UUID id = rs.getObject(1, UUID.class);
            ZielArt art = ZielArt.ausEntitaetstyp(rs.getString(2));
            aus.put(com.voltpilot.api.consumers.ConsumerPolicyCompiler.generatedFlowId(id), art);
            aus.put(com.voltpilot.api.components.SelfBuildFlowCompiler.generatedFlowId(id), art);
        }, anlage);
        return aus;
    }

    private Optional<ZielArt> typ(String sql, UUID id) {
        return jdbc.queryForList(sql, String.class, id).stream().findFirst().map(ZielArt::ausEntitaetstyp);
    }
}
