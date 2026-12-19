package com.voltpilot.api.modul;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 403 {@code modul_nicht_gebucht} (VOE-156): die Route gehört zu einem Modul, das der Kunde nicht gebucht hat. Wie
 * {@code RechtFehlt} bewusst KEINE {@code ResponseStatusException}, damit Controller-eigene Handler sie nicht umformen.
 * Der Satz sagt Kunden nichts von "Modulen"; {@code modul} ist für das Portal, das daraus sein Angebot wählt.
 */
public class ModulNichtGebucht extends RuntimeException {

    public static final String CODE = "modul_nicht_gebucht";
    public static final String SATZ = "Diese Funktion gehört nicht zu Ihrem Paket.";

    private final String modul;

    public ModulNichtGebucht(String modul) {
        super(SATZ);
        this.modul = modul;
    }

    public String modul() {
        return modul;
    }

    public Map<String, Object> koerper() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", CODE);
        body.put("message", SATZ);
        body.put("modul", modul);
        return body;
    }
}
