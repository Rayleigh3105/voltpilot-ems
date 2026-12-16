package com.voltpilot.api.config;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Ein Keycloak-Ersatz nur für die Schlüsselseite: ein JDK-HTTP-Server, der {@code /certs} mit den
 * veröffentlichten öffentlichen Schlüsseln beantwortet und sich abschalten lässt, dazu das Ausstellen
 * echt signierter Token. Gelesen wird immer durch denselben Nimbus-Weg wie im Betrieb.
 */
final class AnmeldungSchluessel implements AutoCloseable {

    static final String AUSSTELLER = "http://keycloak.test/realms/voltpilot";

    private final HttpServer server;
    private final int port;
    private final AtomicInteger abrufe = new AtomicInteger();
    private volatile JWKSet veroeffentlicht;

    /** Startet auf einem freien Port; mit {@code laufend=false} bleibt der Port zu (Keycloak weg). */
    AnmeldungSchluessel(boolean laufend, RSAKey... schluessel) throws IOException {
        this.veroeffentlicht = new JWKSet(java.util.List.of(schluessel)).toPublicJWKSet();
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        port = server.getAddress().getPort();
        server.createContext("/certs", exchange -> {
            abrufe.incrementAndGet();
            byte[] body = veroeffentlicht.toString().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        // Auch bei laufend=false erst starten und dann stoppen: ein nie gestarteter HttpServer hält den
        // Port offen und lässt Verbindungen ohne Antwort hängen, ein abgeschalteter Keycloak lehnt ab.
        server.start();
        if (!laufend) {
            server.stop(0);
        }
    }

    String jwkSetUri() {
        return "http://127.0.0.1:" + port + "/certs";
    }

    int abrufe() {
        return abrufe.get();
    }

    void veroeffentliche(RSAKey... schluessel) {
        veroeffentlicht = new JWKSet(java.util.List.of(schluessel)).toPublicJWKSet();
    }

    /** Keycloak fällt aus: der Port wird geschlossen, Verbindungen scheitern sofort. */
    void abschalten() {
        server.stop(0);
    }

    @Override
    public void close() {
        server.stop(0);
    }

    static RSAKey neuerSchluessel() throws JOSEException {
        return new RSAKeyGenerator(2048).keyID(UUID.randomUUID().toString()).generate();
    }

    static String token(RSAKey signierer, String aussteller, Instant ablauf) throws JOSEException {
        JWTClaimsSet claims = new JWTClaimsSet.Builder()
                .issuer(aussteller)
                .subject("nutzer-1")
                .claim("tenant_id", "11111111-1111-1111-1111-111111111111")
                .issueTime(Date.from(ablauf.minusSeconds(300)))
                .expirationTime(Date.from(ablauf))
                .build();
        SignedJWT jwt = new SignedJWT(
                new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(signierer.getKeyID()).build(), claims);
        jwt.sign(new RSASSASigner(signierer));
        return jwt.serialize();
    }
}
