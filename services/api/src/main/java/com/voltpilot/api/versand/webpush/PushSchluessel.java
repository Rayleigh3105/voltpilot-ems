package com.voltpilot.api.versand.webpush;

/**
 * Die beiden Schlüssel eines Push-Abos nach RFC 8291: {@code p256dh} ist ein unkomprimierter Punkt auf
 * P-256 (65 Bytes), {@code auth} ein Geheimnis von 16 Bytes. Beide kommen aus dem Konto. Geprüft wird
 * beim Anlegen UND vor jedem Versand, weil ältere Zeilen in {@code push_abo} nie geprüft wurden.
 */
public record PushSchluessel(byte[] p256dh, byte[] auth) {

    private static final int P256DH_BYTES = 65;
    private static final byte UNKOMPRIMIERT = 0x04;
    private static final int AUTH_BYTES = 16;

    public static final class UnbrauchbarException extends RuntimeException {
        UnbrauchbarException(String message) {
            super(message);
        }
    }

    /** @throws UnbrauchbarException wenn sich mit diesen Schlüsseln keine Nachricht verschlüsseln lässt. */
    public static PushSchluessel lesen(String p256dh, String auth) {
        byte[] punkt = dekodieren("p256dh", p256dh);
        if (punkt.length != P256DH_BYTES || punkt[0] != UNKOMPRIMIERT) {
            throw new UnbrauchbarException("p256dh ist kein unkomprimierter P-256-Punkt");
        }
        try {
            P256.schluesselOeffentlich(punkt);
        } catch (IllegalArgumentException e) {
            throw new UnbrauchbarException("p256dh liegt nicht auf P-256");
        }
        byte[] geheimnis = dekodieren("auth", auth);
        if (geheimnis.length != AUTH_BYTES) {
            throw new UnbrauchbarException("auth hat nicht " + AUTH_BYTES + " Bytes");
        }
        return new PushSchluessel(punkt, geheimnis);
    }

    private static byte[] dekodieren(String feld, String text) {
        try {
            return Base64Url.decode(text);
        } catch (IllegalArgumentException e) {
            throw new UnbrauchbarException(feld + " ist kein Base64url");
        }
    }
}
