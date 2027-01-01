package com.voltpilot.api.versand.webpush;

import com.voltpilot.api.tenant.AnfrageVerbindung;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.function.Function;
import org.bouncycastle.crypto.params.ECPrivateKeyParameters;

/**
 * Der Web-Push-Adapter (Alerting Scheibe 3, Konzept §6.7, §9): verschlüsselt eine Nutzlast nach
 * RFC 8291 und sendet sie mit einer VAPID-Signatur (RFC 8292) an den Push-Dienst des Browsers (FCM,
 * Mozilla Autopush, …) - derselbe Aufbau wie {@link com.voltpilot.api.versand.EmailVersandAdapter}:
 * EINE {@code senden}-Methode, die eine Laufzeitausnahme wirft, die der {@code Zusteller} als
 * Fehlschlag verbucht.
 *
 * <p>Endpunkt und Schlüssel kommen aus dem Konto: vor jedem Versand gelten {@link PushZielPruefung} und
 * {@link PushSchluessel}, und der Client folgt keiner Weiterleitung, die an der Zielprüfung vorbeiführte.
 *
 * <p>Ein leerer VAPID-Schlüssel führt NICHT zu einem abweichenden Bean - wie beim SMTP-Adapter
 * (VersandConfig) - sondern zu einem ehrlichen Fehler beim ersten tatsächlichen Versand.
 */
public class WebPushAdapter {

    /** Ein Geräte-Abo (Browser {@code PushSubscription.toJSON()}: endpoint + keys.p256dh + keys.auth). */
    public record Abo(String endpoint, String p256dh, String auth) {
    }

    private static final Duration VAPID_GUELTIGKEIT = Duration.ofHours(12);
    private static final Duration STANDARD_TTL = Duration.ofHours(4);

    /**
     * Zeitgrenze für die gesamte Antwort des Push-Diensts, nicht nur den Verbindungsaufbau - ohne
     * sie ließ ein Dienst, der die Verbindung annimmt und dann nie antwortet, den Versand-Thread
     * unbegrenzt hängen ({@code HttpClient.connectTimeout} deckt das nicht ab). Dieselbe
     * Größenordnung wie der Verbindungsaufbau, nach dem Muster von {@code TelegramBotAdapter}.
     */
    private static final Duration ANTWORT_ZEITGRENZE = Duration.ofSeconds(10);

    private final ECPrivateKeyParameters vapidPrivateKey;
    private final String vapidPublicKeyBase64Url;
    private final String subjectMailto;
    private final HttpClient http;
    private final Duration antwortZeitgrenze;
    private final Function<String, URI> zielPruefung;
    private final SecureRandom zufall = new SecureRandom();

    public WebPushAdapter(String vapidPublicKeyBase64Url, String vapidPrivateKeyBase64Url, String subjectMailto) {
        this(vapidPublicKeyBase64Url, vapidPrivateKeyBase64Url, subjectMailto, ANTWORT_ZEITGRENZE,
                PushZielPruefung::pruefen);
    }

    /** Nur für Drahtebene-Tests: eigene Zeitgrenze, und ihr lokaler Fänger muss ausdrücklich erlaubt sein. */
    public WebPushAdapter(String vapidPublicKeyBase64Url, String vapidPrivateKeyBase64Url, String subjectMailto,
            Duration antwortZeitgrenze, Function<String, URI> zielPruefung) {
        this.zielPruefung = zielPruefung;
        this.vapidPublicKeyBase64Url = vapidPublicKeyBase64Url;
        this.vapidPrivateKey = P256.schluesselPrivat(Base64Url.decode(vapidPrivateKeyBase64Url));
        this.subjectMailto = subjectMailto;
        this.antwortZeitgrenze = antwortZeitgrenze;
        this.http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    /**
     * @throws WebPushException wenn das Ziel unerlaubt ist, die Schlüssel unbrauchbar sind oder der Push-Dienst nicht
     *     mit 2xx antwortet.
     */
    public void senden(Abo abo, String payloadJson) {
        URI endpoint;
        try {
            endpoint = zielPruefung.apply(abo.endpoint());
        } catch (PushZielPruefung.UnerlaubtesZielException e) {
            throw WebPushException.zielNichtErlaubt(e.getMessage());
        }
        PushSchluessel schluessel;
        try {
            schluessel = PushSchluessel.lesen(abo.p256dh(), abo.auth());
        } catch (PushSchluessel.UnbrauchbarException e) {
            throw WebPushException.schluesselUnbrauchbar(e.getMessage());
        }
        byte[] koerper = WebPushEncryption.verschluesseln(schluessel.p256dh(), schluessel.auth(),
                payloadJson.getBytes(StandardCharsets.UTF_8), zufall);

        int port = endpoint.getPort();
        String audience = endpoint.getScheme() + "://" + endpoint.getHost() + (port > 0 ? ":" + port : "");
        String jwt = VapidJwt.erzeugen(audience, subjectMailto, VAPID_GUELTIGKEIT, vapidPrivateKey);

        HttpRequest request = HttpRequest.newBuilder(endpoint)
                .header("Content-Encoding", "aes128gcm")
                .header("Content-Type", "application/octet-stream")
                .header("TTL", String.valueOf(STANDARD_TTL.toSeconds()))
                .header("Authorization", "vapid t=" + jwt + ", k=" + vapidPublicKeyBase64Url)
                .timeout(antwortZeitgrenze)
                .POST(HttpRequest.BodyPublishers.ofByteArray(koerper))
                .build();
        try {
            // Nicht mit einer Verbindung des Anfrage-Pools auf einen fremden Dienst warten (Lasttest Rang 13).
            AnfrageVerbindung.freigeben();
            HttpResponse<Void> response = http.send(request, HttpResponse.BodyHandlers.discarding());
            if (response.statusCode() / 100 != 2) {
                throw new WebPushException(response.statusCode(),
                        "Push-Dienst antwortete " + response.statusCode());
            }
        } catch (IOException e) {
            throw new WebPushException(0, e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new WebPushException(0, "Versand unterbrochen", e);
        }
    }
}
