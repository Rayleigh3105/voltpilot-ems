package com.voltpilot.api.versand.webpush;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Der SSRF-Schutz für den Endpunkt eines Push-Abos. Anders als beim frei gewählten Webhook-Ziel
 * ({@code WebhookZielPruefung}) vergibt ihn der Browser, also genügt eine geschlossene Liste der
 * Push-Dienste: die Auflösung dieser Namen liegt bei ihren Betreibern, nicht beim Konto. Geprüft wird
 * beim Anlegen UND vor jedem Versand, weil ältere Zeilen in {@code push_abo} nie geprüft wurden.
 *
 * <p>Ein Dienst, der hier fehlt, bekommt keine Meldungen mehr - auch bestehende Abos nicht.
 */
public final class PushZielPruefung {

    /**
     * Google FCM. {@code jmt17.google.com} vergibt Chrome in Beta, Dev und Canary statt
     * {@code fcm.googleapis.com} (Chromium, {@code components/push_messaging}).
     */
    private static final Set<String> HOSTS = Set.of("fcm.googleapis.com", "jmt17.google.com");

    /** Mozilla Autopush, Apple (verlangt {@code *.push.apple.com}) und Windows (WNS). */
    private static final List<String> DOMAENEN =
            List.of(".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com");

    private PushZielPruefung() {
    }

    public static final class UnerlaubtesZielException extends RuntimeException {
        UnerlaubtesZielException(String message) {
            super(message);
        }
    }

    /** @throws UnerlaubtesZielException wenn der Endpunkt kein https-Ziel eines bekannten Push-Diensts ist. */
    public static URI pruefen(String endpoint) {
        URI ziel;
        try {
            ziel = new URI(endpoint == null ? "" : endpoint);
        } catch (URISyntaxException e) {
            throw new UnerlaubtesZielException("ungültige URL");
        }
        if (!"https".equals(ziel.getScheme())) {
            throw new UnerlaubtesZielException("kein https");
        }
        if (ziel.getHost() == null) {
            throw new UnerlaubtesZielException("die URL hat keinen Host");
        }
        String host = ziel.getHost().toLowerCase(Locale.ROOT);
        if (!HOSTS.contains(host) && DOMAENEN.stream().noneMatch(host::endsWith)) {
            throw new UnerlaubtesZielException("unbekannter Push-Dienst " + host);
        }
        if (ziel.getRawUserInfo() != null || (ziel.getPort() != -1 && ziel.getPort() != 443)) {
            throw new UnerlaubtesZielException("Zugangsdaten oder fremder Port in der URL");
        }
        return ziel;
    }
}
