package com.voltpilot.api.modul;

import java.sql.Date;
import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.Set;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Liest die Buchungen des Kunden aus {@code tenant_modul} über die RLS-Verbindung der App: ohne WHERE auf den
 * Mandanten, die Zeilensicherheit lässt genau die eigenen Zeilen durch. Die App-Rolle darf nur lesen.
 */
@Repository
public class ModulRepository {

    private final JdbcTemplate jdbc;

    public ModulRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Die an {@code tag} gebuchten Module; {@code endet_am} ist der letzte Tag und zählt noch mit. */
    public Set<String> gebuchtAm(LocalDate tag) {
        return new LinkedHashSet<>(jdbc.queryForList(
                "SELECT modul FROM tenant_modul WHERE gebucht_ab <= ? AND (endet_am IS NULL OR endet_am >= ?)"
                        + " ORDER BY modul",
                String.class, Date.valueOf(tag), Date.valueOf(tag)));
    }
}
