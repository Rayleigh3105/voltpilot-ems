package com.voltpilot.api.versand.webpush;

/**
 * Ein Push-Versand ist fehlgeschlagen. {@link #abgelaufen()} unterscheidet ein ENDGÜLTIG ungültiges
 * Abo (HTTP 404/410 - der Push-Dienst kennt den Endpunkt nicht mehr, §7 "abgelaufene/ungültige Abos
 * aufräumen") von einem vorübergehenden Fehler (Netz, 5xx), der wie jeder andere Fehlschlag erneut
 * versucht wird. Die Meldung ist fürs Protokoll; das Konto bekommt nur {@link #code()}.
 */
public class WebPushException extends RuntimeException {

    private static final String ABO_ABGELAUFEN = "push_abo_abgelaufen";

    private final int status;
    private String festerCode;

    static WebPushException zielNichtErlaubt(String grund) {
        WebPushException e = new WebPushException(0, "Push-Ziel nicht erlaubt: " + grund);
        e.festerCode = "push_ziel_nicht_erlaubt";
        return e;
    }

    /**
     * Für das Konto gilt dasselbe wie bei einem abgelaufenen Abo: Push auf dem Gerät neu einschalten.
     * {@link #abgelaufen()} bleibt trotzdem {@code false}: der Zusteller schaltet ein abgelaufenes Abo über seinen
     * Endpunkt in ALLEN Kundenbereichen ab, und der Endpunkt hier kann einem fremden Gerät gehören.
     */
    static WebPushException schluesselUnbrauchbar(String grund) {
        WebPushException e = new WebPushException(0, "Push-Schlüssel unbrauchbar: " + grund);
        e.festerCode = ABO_ABGELAUFEN;
        return e;
    }

    public WebPushException(int status, String message) {
        super(message);
        this.status = status;
    }

    public WebPushException(int status, String message, Throwable cause) {
        super(message, cause);
        this.status = status;
    }

    public int status() {
        return status;
    }

    /** Fester Code für die Antwort ans Konto - das Portal übersetzt ihn, er verrät nichts über das Ziel. */
    public String code() {
        if (festerCode != null) {
            return festerCode;
        }
        if (abgelaufen()) {
            return ABO_ABGELAUFEN;
        }
        return status == 0 ? "push_nicht_erreichbar" : "push_abgelehnt";
    }

    public boolean abgelaufen() {
        return status == 404 || status == 410;
    }
}
