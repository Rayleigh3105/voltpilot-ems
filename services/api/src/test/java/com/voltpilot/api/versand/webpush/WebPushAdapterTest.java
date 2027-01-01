package com.voltpilot.api.versand.webpush;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.bouncycastle.crypto.AsymmetricCipherKeyPair;
import org.bouncycastle.crypto.params.ECPublicKeyParameters;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

/**
 * Der Web-Push-Adapter auf Drahtebene gegen einen lokalen HTTP-Fänger statt eines echten
 * Push-Diensts (dasselbe Muster wie {@code TelegramBotAdapterTest}). Vorher hatte
 * {@link WebPushAdapter#senden} nur einen Verbindungsaufbau-Zeitlimit; ein Dienst, der die
 * Verbindung annimmt und dann nie antwortet, ließ den Versand-Thread unbegrenzt hängen. Der zweite
 * Fall hier belegt, dass die neue Antwort-Zeitgrenze diesen Fall tatsächlich beendet - deutlich vor
 * dem Zeitpunkt, zu dem der Fänger selbst irgendwann (zu spät) antworten würde.
 */
class WebPushAdapterTest {

    private HttpServer server;

    @AfterEach
    void beenden() {
        if (server != null) {
            server.stop(0);
        }
    }

    private WebPushAdapter adapter(Duration antwortZeitgrenze) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        // Ausdrücklich erlaubt ist nur der eigene Fänger; alles andere prüft die echte Liste.
        String faenger = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
        return new WebPushAdapter(platzhalter(65), platzhalterPrivatschluessel(), "mailto:test@voltpilot.de",
                antwortZeitgrenze,
                endpoint -> endpoint.startsWith(faenger) ? URI.create(endpoint) : PushZielPruefung.pruefen(endpoint));
    }

    /** Audit-Fund 3 (VOE-487): auch eine schon gespeicherte Zeile erreicht kein unbekanntes Ziel. */
    @Test
    void einUnerlaubtesZielWirdVorDemVerbindungsaufbauAbgelehnt() throws Exception {
        try (ServerSocket fremd = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            fremd.setSoTimeout(300);
            WebPushAdapter adapter = new WebPushAdapter(platzhalter(65), platzhalterPrivatschluessel(),
                    "mailto:test@voltpilot.de");

            for (String schema : new String[] {"http", "https"}) {
                String endpoint = schema + "://127.0.0.1:" + fremd.getLocalPort() + "/push";
                assertThatThrownBy(() -> adapter.senden(
                        new WebPushAdapter.Abo(endpoint, gueltigerP256dh(), gueltigerAuth()), "{}"))
                        .isInstanceOfSatisfying(WebPushException.class,
                                e -> assertThat(e.code()).isEqualTo("push_ziel_nicht_erlaubt"));
            }
            assertThatThrownBy(fremd::accept).isInstanceOf(SocketTimeoutException.class);
        }
    }

    /**
     * Audit-Fund: auch schon gespeicherte unbrauchbare Schlüssel enden als Fehlschlag dieses Abos. Als abgelaufen gilt
     * es nicht: das schaltete denselben Endpunkt auch in fremden Kundenbereichen ab.
     */
    @Test
    void unbrauchbareSchluesselSindEinFehlschlagDiesesAbos() throws Exception {
        WebPushAdapter adapter = adapter(Duration.ofSeconds(5));
        String endpoint = abo("/push").endpoint();

        for (WebPushAdapter.Abo abo : new WebPushAdapter.Abo[] {
            new WebPushAdapter.Abo(endpoint, "%%%", gueltigerAuth()),
            new WebPushAdapter.Abo(endpoint, gueltigerP256dh(), "%%%")}) {
            assertThatThrownBy(() -> adapter.senden(abo, "{}"))
                    .isInstanceOfSatisfying(WebPushException.class, e -> {
                        assertThat(e.code()).isEqualTo("push_abo_abgelaufen");
                        assertThat(e.abgelaufen()).isFalse();
                    });
        }
    }

    /** Audit-Fund 3 (VOE-487): eine Weiterleitung führte sonst an der Liste vorbei. */
    @Test
    void einerWeiterleitungFolgtDerVersandNicht() throws Exception {
        AtomicBoolean gefolgt = new AtomicBoolean();
        WebPushAdapter adapter = adapter(Duration.ofSeconds(5));
        server.createContext("/weiter", exchange -> {
            exchange.getResponseHeaders().add("Location", "/intern");
            exchange.sendResponseHeaders(307, -1);
            exchange.close();
        });
        server.createContext("/intern", exchange -> {
            gefolgt.set(true);
            exchange.sendResponseHeaders(201, -1);
            exchange.close();
        });
        server.start();

        assertThatThrownBy(() -> adapter.senden(abo("/weiter"), "{}"))
                .isInstanceOfSatisfying(WebPushException.class, e -> assertThat(e.status()).isEqualTo(307));
        assertThat(gefolgt).isFalse();
    }

    private WebPushAdapter.Abo abo(String pfad) throws Exception {
        return new WebPushAdapter.Abo(
                "http://127.0.0.1:" + server.getAddress().getPort() + pfad, gueltigerP256dh(), gueltigerAuth());
    }

    @Test
    void sendetErfolgreichAnEinenLokalenTestEndpunkt() throws Exception {
        AtomicReference<String> ttl = new AtomicReference<>();
        WebPushAdapter adapter = adapter(Duration.ofSeconds(5));
        server.createContext("/push", exchange -> {
            ttl.set(exchange.getRequestHeaders().getFirst("TTL"));
            exchange.getRequestBody().readAllBytes();
            exchange.sendResponseHeaders(201, -1);
            exchange.close();
        });
        server.start();

        adapter.senden(abo("/push"), "{\"titel\":\"x\"}");

        assertThat(ttl.get()).isEqualTo(String.valueOf(Duration.ofHours(4).toSeconds()));
    }

    @Test
    void eineVerbindungOhneAntwortBrichtNachDerZeitgrenzeAbStattUnbegrenztZuHaengen() throws Exception {
        // Der Fänger NIMMT die Verbindung an, antwortet aber erst, lange nachdem ein Client längst
        // aufgegeben haben müsste - das PRÜFT genau den Unterschied zwischen Verbindungsaufbau- und
        // Antwort-Zeitgrenze (die erste schützt hier nicht).
        WebPushAdapter adapter = adapter(Duration.ofMillis(300));
        server.createContext("/haengt", exchange -> {
            try {
                new CountDownLatch(1).await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            exchange.sendResponseHeaders(200, -1);
            exchange.close();
        });
        server.start();

        long start = System.nanoTime();
        assertThatThrownBy(() -> adapter.senden(abo("/haengt"), "{\"titel\":\"x\"}"))
                .isInstanceOf(WebPushException.class);
        long dauerMs = (System.nanoTime() - start) / 1_000_000;

        // Deutlich unter den 5 s, die der Fänger brauchen würde - sonst hätte die Zeitgrenze nicht gegriffen.
        assertThat(dauerMs).isLessThan(3_000);
    }

    private static String gueltigerP256dh() {
        SecureRandom zufall = new SecureRandom();
        AsymmetricCipherKeyPair schluesselpaar = P256.neuesSchluesselpaar(zufall);
        byte[] unkomprimiert65 = P256.unkomprimiertePunktBytes((ECPublicKeyParameters) schluesselpaar.getPublic());
        return Base64Url.encode(unkomprimiert65);
    }

    private static String gueltigerAuth() {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[16]);
    }

    private static String platzhalter(int laenge) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[laenge]);
    }

    /** BouncyCastle verlangt einen Skalar in [1, n-1] - lauter Nullen wären ungültig. */
    private static String platzhalterPrivatschluessel() {
        byte[] skalarEins = new byte[32];
        skalarEins[31] = 1;
        return Base64.getUrlEncoder().withoutPadding().encodeToString(skalarEins);
    }
}
