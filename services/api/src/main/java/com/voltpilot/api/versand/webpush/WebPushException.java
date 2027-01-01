package com.voltpilot.api.versand.webpush;

/**
 * Ein Push-Versand ist fehlgeschlagen. {@link #abgelaufen()} unterscheidet ein ENDGÜLTIG ungültiges
 * Abo (HTTP 404/410 - der Push-Dienst kennt den Endpunkt nicht mehr, §7 "abgelaufene/ungültige Abos
 * aufräumen") von einem vorübergehenden Fehler (Netz, 5xx), der wie jeder andere Fehlschlag erneut
 * versucht wird. Die Meldung ist fürs Protokoll; das Konto bekommt nur {@link #code()}.
 */
public class WebPushException extends RuntimeException {

    private final int status;
    private boolean zielUnerlaubt;

    static WebPushException zielNichtErlaubt(String grund) {
        WebPushException e = new WebPushException(0, "Push-Ziel nicht erlaubt: " + grund);
        e.zielUnerlaubt = true;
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
        if (zielUnerlaubt) {
            return "push_ziel_nicht_erlaubt";
        }
        if (abgelaufen()) {
            return "push_abo_abgelaufen";
        }
        return status == 0 ? "push_nicht_erreichbar" : "push_abgelehnt";
    }

    public boolean abgelaufen() {
        return status == 404 || status == 410;
    }
}
