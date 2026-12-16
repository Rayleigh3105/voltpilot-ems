package com.voltpilot.api.config;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jose.util.DefaultResourceRetriever;
import com.nimbusds.jose.util.ResourceRetriever;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.io.IOException;
import java.net.MalformedURLException;
import java.net.URI;
import java.time.Duration;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.security.oauth2.server.resource.autoconfigure.servlet.JwkSetUriJwtDecoderBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

/**
 * Die Schlüsselquelle des {@code JwtDecoder} der API statt der Spring-Vorgabe.
 *
 * <p>Den Decoder baut weiter Spring Boot aus {@code issuer-uri} und {@code jwk-set-uri}; er prüft
 * Ablauf, Aussteller und Signatur wie zuvor und tritt zurück, wenn ein Test einen eigenen
 * {@code jwtDecoder} stellt. Nur die Schlüsselquelle wird ersetzt. Die Vorgabe hält die Schlüssel
 * fünf Minuten und scheitert danach bei jeder Anfrage hart, sobald Keycloak nicht antwortet
 * (Ausfall am 8.12.2026: drei Minuten lang 100 Prozent Fehler). Hier gilt stattdessen:
 *
 * <ul>
 *   <li>Vorausschauende Erneuerung: die Schlüssel werden im Hintergrund eine Minute vor Ablauf
 *       der fünf Minuten neu geholt, im Normalbetrieb wartet eine Anfrage nicht auf Keycloak.
 *       Warten muss sie nur beim ersten Abruf, bei einer unbekannten {@code kid} und nach Ende der
 *       Ausfalltoleranz, jeweils höchstens um die Zeitgrenzen (rund 8 s mit Wiederholung).
 *   <li>Kurze Zeitgrenzen (2 s verbinden, 2 s lesen) und eine Wiederholung je Abruf.
 *   <li>Ausfalltoleranz: kann Keycloak nicht erreicht werden, gelten die zuletzt geholten
 *       Schlüssel weiter ({@code voltpilot.security.oidc.jwks.ausfalltoleranz}, Richtwert 1 Stunde:
 *       deckt eine Keycloak-Wiederherstellung samt Neustart mit Reserve). Ein Schlüssel, den
 *       Keycloak in dieser Zeit zurückzieht, bleibt bis zu 1 Stunde und 5 Minuten gültig, denn der
 *       äußere Zwischenspeicher hält die Ausfallkopie noch fünf Minuten; das gilt nur, solange
 *       Keycloak nicht erreichbar ist.
 *   <li>Eine unbekannte {@code kid} löst weiter einen Abruf aus (Schlüsselwechsel); ein Token mit
 *       nie veröffentlichter {@code kid} bleibt ein 401. Ein Abruf-Limit ist bewusst aus: es würde
 *       bei gesundem Keycloak ein 503 statt 401 liefern und eine frisch gestartete API nach dem
 *       Ausfall bis zu 30 s auf 503 halten.
 * </ul>
 *
 * Kann die API gar nicht prüfen, antwortet der {@link SchluesselAusfallFilter} mit 503.
 */
@Configuration
@ConditionalOnProperty(name = "voltpilot.security.oidc.enabled", havingValue = "true", matchIfMissing = true)
public class AnmeldungSchluesselConfig {

    /** Name der Kennzahl: gescheiterte Schlüsselabrufe bei Keycloak (Prometheus: ..._total). */
    public static final String ABRUF_FEHLER = "voltpilot.api.jwks.abruf.fehler";

    @Bean
    SchluesselQuelle jwkSetUriJwtDecoderBuilderCustomizer(
            MeterRegistry registry,
            @Value("${spring.security.oauth2.resourceserver.jwt.jwk-set-uri}") String jwkSetUri,
            @Value("${voltpilot.security.oidc.jwks.ausfalltoleranz:PT1H}") Duration ausfalltoleranz,
            @Value("${voltpilot.security.oidc.jwks.verbindungs-zeitgrenze:PT2S}") Duration verbindung,
            @Value("${voltpilot.security.oidc.jwks.lese-zeitgrenze:PT2S}") Duration lesen,
            @Value("${voltpilot.security.oidc.jwks.gueltigkeit:PT5M}") Duration gueltigkeit,
            @Value("${voltpilot.security.oidc.jwks.vorlauf:PT1M}") Duration vorlauf) {
        return new SchluesselQuelle(registry, jwkSetUri, ausfalltoleranz, verbindung, lesen, gueltigkeit, vorlauf);
    }

    /**
     * Setzt die Schlüsselquelle in den Decoder, den Spring Boot baut. Die Quelle entsteht erst
     * beim Bauen dieses Decoders und wird mit dem Kontext geschlossen: sie hält zwei Threads, die
     * sonst weiter gegen einen toten Port abrufen würden.
     */
    static final class SchluesselQuelle implements JwkSetUriJwtDecoderBuilderCustomizer, DisposableBean {

        private final Counter fehler;
        private final String jwkSetUri;
        private final Duration ausfalltoleranz;
        private final Duration verbindung;
        private final Duration lesen;
        private final Duration gueltigkeit;
        private final Duration vorlauf;
        private volatile JWKSource<SecurityContext> quelle;

        SchluesselQuelle(MeterRegistry registry, String jwkSetUri, Duration ausfalltoleranz,
                Duration verbindung, Duration lesen, Duration gueltigkeit, Duration vorlauf) {
            this.fehler = Counter.builder(ABRUF_FEHLER)
                    .description("Gescheiterte Abrufe der Anmeldeschlüssel bei Keycloak")
                    .register(registry);
            this.jwkSetUri = jwkSetUri;
            this.ausfalltoleranz = ausfalltoleranz;
            this.verbindung = verbindung;
            this.lesen = lesen;
            this.gueltigkeit = gueltigkeit;
            this.vorlauf = vorlauf;
        }

        @Override
        public void customize(NimbusJwtDecoder.JwkSetUriJwtDecoderBuilder builder) {
            try {
                quelle = baue();
            } catch (MalformedURLException e) {
                throw new IllegalStateException("jwk-set-uri ungültig: " + jwkSetUri, e);
            }
            builder.jwtProcessorCustomizer(processor ->
                    processor.setJWSKeySelector(new JWSVerificationKeySelector<>(JWSAlgorithm.RS256, quelle)));
        }

        private JWKSource<SecurityContext> baue() throws MalformedURLException {
            DefaultResourceRetriever retriever = new DefaultResourceRetriever(
                    (int) verbindung.toMillis(), (int) lesen.toMillis(), 128 * 1024);
            // Am Abruf selbst gezählt: die Ausfalltoleranz von Nimbus verdeckt einen gescheiterten Abruf
            // nach oben als gesund, ein Bericht der Quelle sähe den Ausfall also nie.
            ResourceRetriever zaehlend = url -> {
                try {
                    return retriever.retrieveResource(url);
                } catch (IOException | RuntimeException ex) {
                    fehler.increment();
                    throw ex;
                }
            };
            return JWKSourceBuilder.<SecurityContext>create(URI.create(jwkSetUri).toURL(), zaehlend)
                    .retrying(true)
                    .cache(gueltigkeit.toMillis(), 2 * (verbindung.toMillis() + lesen.toMillis()))
                    .refreshAheadCache(vorlauf.toMillis(), true)
                    .rateLimited(false)
                    .outageTolerant(ausfalltoleranz.toMillis())
                    .build();
        }

        @Override
        public void destroy() throws Exception {
            if (quelle instanceof AutoCloseable zu) {
                zu.close();
            }
        }
    }
}
