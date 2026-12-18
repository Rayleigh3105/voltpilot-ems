package com.voltpilot.api.modul;

import org.springframework.security.oauth2.jwt.Jwt;

/** Wer gebucht hat, so wie die Kundenakte es zeigt: der Anzeigename der Verwaltung, sonst ihre Anmeldung. */
public final class ModulAkteur {

    private ModulAkteur() {
    }

    public static String name(Jwt jwt) {
        for (String claim : new String[] {"name", "preferred_username", "email"}) {
            String wert = jwt.getClaimAsString(claim);
            if (wert != null && !wert.isBlank()) {
                return wert.trim();
            }
        }
        return jwt.getSubject();
    }
}
