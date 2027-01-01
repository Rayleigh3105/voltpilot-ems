package com.voltpilot.api.hochlast;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Die Pflege der Liste durch VoltPilot: über die Admin-Verbindung, mandantenübergreifend. */
@Repository
public class HochlastzeitenAdminRepository {

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public HochlastzeitenAdminRepository(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbcTemplate,
            ObjectMapper json) {
        this.jdbc = adminJdbcTemplate;
        this.json = json;
    }

    /**
     * Ohne die nur aus der Par14a-Database übernommenen Netzbetreiber ({@code created_by = 'par14a'}), solange sie
     * weder eine Anlage noch eine Veröffentlichung haben: rund 750 leere Zeilen verdeckten die eigene Pflege.
     */
    public List<HochlastzeitenDto.Netzbetreiber> netzbetreiber() {
        return jdbc.query("SELECT id, name FROM netz_betreiber g WHERE g.created_by <> 'par14a' "
                + "OR EXISTS (SELECT 1 FROM netz_hochlastzeit h WHERE h.netz_betreiber_id = g.id) "
                + "OR EXISTS (SELECT 1 FROM site s WHERE s.netzbetreiber_id = g.id) ORDER BY lower(name)",
                (rs, n) -> new HochlastzeitenDto.Netzbetreiber(rs.getObject("id", UUID.class), rs.getString("name")));
    }

    public Map<UUID, List<HochlastzeitenDto.Veroeffentlichung>> veroeffentlichungen() {
        Map<UUID, List<HochlastzeitenDto.Veroeffentlichung>> out = new LinkedHashMap<>();
        var mapper = HochlastzeitenRepository.veroeffentlichungen(json);
        jdbc.query("SELECT netz_betreiber_id, " + HochlastzeitenRepository.VEROEFFENTLICHUNG_SPALTEN
                + " FROM netz_hochlastzeit ORDER BY jahr DESC, netzebene", rs -> {
                    out.computeIfAbsent(rs.getObject("netz_betreiber_id", UUID.class), k -> new ArrayList<>())
                            .add(mapper.mapRow(rs, 0));
                });
        return out;
    }

    public Map<UUID, List<HochlastzeitenDto.AdminNutzung>> nutzung() {
        Map<UUID, List<HochlastzeitenDto.AdminNutzung>> out = new LinkedHashMap<>();
        jdbc.query("SELECT netzbetreiber_id, netzebene, count(*) AS anlagen FROM site "
                + "WHERE netzbetreiber_id IS NOT NULL GROUP BY netzbetreiber_id, netzebene ORDER BY netzebene", rs -> {
                    out.computeIfAbsent(rs.getObject("netzbetreiber_id", UUID.class), k -> new ArrayList<>())
                            .add(new HochlastzeitenDto.AdminNutzung(rs.getString("netzebene"), rs.getInt("anlagen")));
                });
        return out;
    }

    public List<HochlastzeitenDto.Unbekannt> unbekannt() {
        return jdbc.query("SELECT min(btrim(n.netzbetreiber)) AS name, count(*) AS anzahl FROM netzanschluss n "
                + "WHERE btrim(coalesce(n.netzbetreiber, '')) <> '' AND NOT EXISTS (SELECT 1 FROM netz_betreiber g "
                + "WHERE lower(g.name) = lower(btrim(n.netzbetreiber))) "
                + "GROUP BY lower(btrim(n.netzbetreiber)) ORDER BY 1",
                (rs, n) -> new HochlastzeitenDto.Unbekannt(rs.getString("name"), rs.getInt("anzahl")));
    }

    /** @return leer, wenn es den Namen schon gibt */
    public List<UUID> anlegen(String name, String wer) {
        return jdbc.query("INSERT INTO netz_betreiber (name, created_by) VALUES (?, ?) "
                // Einen nur übernommenen Netzbetreiber anzulegen holt ihn in die Pflege.
                + "ON CONFLICT (lower(name)) DO UPDATE SET created_by = EXCLUDED.created_by "
                + "WHERE netz_betreiber.created_by = 'par14a' RETURNING id", (rs, n) -> rs.getObject("id", UUID.class), name,
                wer);
    }

    public boolean besteht(UUID netzbetreiberId) {
        return !jdbc.queryForList("SELECT 1 FROM netz_betreiber WHERE id = ?", netzbetreiberId).isEmpty();
    }

    public void speichern(UUID netzbetreiberId, HochlastzeitenDto.Veroeffentlichung v, String wer) {
        String fenster;
        try {
            fenster = json.writeValueAsString(v.zeiten());
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
        jdbc.update("INSERT INTO netz_hochlastzeit (netz_betreiber_id, netzebene, jahr, fenster, quelle_url, "
                + "veroeffentlicht_am, geprueft_am, geprueft_von) VALUES (?, ?, ?, ?::jsonb, ?, ?, ?, ?) "
                + "ON CONFLICT (netz_betreiber_id, netzebene, jahr) DO UPDATE SET fenster = EXCLUDED.fenster, "
                + "quelle_url = EXCLUDED.quelle_url, veroeffentlicht_am = EXCLUDED.veroeffentlicht_am, "
                + "geprueft_am = EXCLUDED.geprueft_am, geprueft_von = EXCLUDED.geprueft_von",
                netzbetreiberId, v.netzebene(), v.jahr(), fenster, v.quelleUrl(), v.veroeffentlichtAm(),
                v.geprueftAm(), wer);
    }

    public boolean loeschen(UUID netzbetreiberId, String netzebene, int jahr) {
        return jdbc.update("DELETE FROM netz_hochlastzeit WHERE netz_betreiber_id = ? AND netzebene = ? AND jahr = ?",
                netzbetreiberId, netzebene, jahr) > 0;
    }
}
