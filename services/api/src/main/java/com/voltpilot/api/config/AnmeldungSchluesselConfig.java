package com.voltpilot.api.config;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.JWSKeySelector;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jose.util.DefaultResourceRetriever;
import com.nimbusds.jose.util.ResourceRetriever;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.io.IOException;
import java.net.MalformedURLException;
import java.net.URI;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

/**
 * Der {@link JwtDecoder} der API mit einer eigenen Schlüsselquelle statt der Spring-Vorgabe.
 *
 * <p>Die Vorgabe (nur {@code issuer-uri}/{@code jwk-set-uri}) hält die Keycloak-Schlüssel fünf
 * Minuten und scheitert danach bei jeder Anfrage hart, sobald Keycloak nicht antwortet
 * (Ausfall am 8.12.2026: drei Minuten lang 100 Prozent Fehler). Hier gilt stattdessen:
 *
 * <ul>
 *   <li>Vorausschauende Erneuerung: die Schlüssel werden im Hintergrund eine Minute vor Ablauf
 *       der fünf Minuten neu geholt, eine Anfrage wartet nie auf Keycloak.
 *   <li>Kurze Zeitgrenzen (2 s verbinden, 2 s lesen) und eine Wiederholung je Abruf.
 *   <li>Ausfalltoleranz: kann Keycloak nicht erreicht werden, gelten die zuletzt geholten
 *       Schlüssel weiter, höchstens {@code voltpilot.security.oidc.jwks.ausfalltoleranz}
 *       (Richtwert 1 Stunde). Das deckt eine Keycloak-Wiederherstellung samt Neustart mit
 *       Reserve und bleibt kurz genug: Schlüssel, die Keycloak in der Zeit zurückzieht,
 *       bleiben höchstens diese Stunde gültig - und nur, solange Keycloak nicht erreichbar ist,
 *       also nie über die Lebensdauer der ausgestellten Token hinaus unbemerkt.
 *   <li>Eine unbekannte {@code kid} löst weiter einen Abruf aus (Schlüsselwechsel), begrenzt auf
 *       einen Abruf je 30 s, damit erfundene Kennungen Keycloak nicht fluten.
 * </ul>
 *
 * Ablauf, Aussteller und Signatur prüft derselbe Standard wie zuvor
 * ({@link JwtValidators#createDefaultWithIssuer}). Kann die API gar nicht prüfen, antwortet der
 * {@link SchluesselAusfallFilter} mit 503.
 */
@Configuration
@ConditionalOnProperty(name = "voltpilot.security.oidc.enabled", havingValue = "true", matchIfMissing = true)
public class AnmeldungSchluesselConfig {

    /** Name der Kennzahl: gescheiterte Schlüsselabrufe bei Keycloak (Prometheus: ..._total). */
    public static final String ABRUF_FEHLER = "voltpilot.api.jwks.abruf.fehler";

    @Bean
    @ConditionalOnMissingBean(JwtDecoder.class)
    JwtDecoder jwtDecoder(
            MeterRegistry registry,
            @Value("${spring.security.oauth2.resourceserver.jwt.issuer-uri}") String issuerUri,
            @Value("${spring.security.oauth2.resourceserver.jwt.jwk-set-uri}") String jwkSetUri,
            @Value("${voltpilot.security.oidc.jwks.ausfalltoleranz:PT1H}") Duration ausfalltoleranz,
            @Value("${voltpilot.security.oidc.jwks.verbindungs-zeitgrenze:PT2S}") Duration verbindung,
            @Value("${voltpilot.security.oidc.jwks.lese-zeitgrenze:PT2S}") Duration lesen,
            @Value("${voltpilot.security.oidc.jwks.gueltigkeit:PT5M}") Duration gueltigkeit,
            @Value("${voltpilot.security.oidc.jwks.vorlauf:PT1M}") Duration vorlauf)
            throws MalformedURLException {
        return baue(registry, issuerUri, jwkSetUri, ausfalltoleranz, verbindung, lesen,
                gueltigkeit, vorlauf, Duration.ofSeconds(30));
    }

    /** Mit einstellbaren Zeiten, damit der Test Ablauf und Erneuerung ohne Warten durchläuft. */
    static JwtDecoder baue(MeterRegistry registry, String issuerUri, String jwkSetUri,
            Duration ausfalltoleranz, Duration verbindung, Duration lesen,
            Duration gueltigkeit, Duration vorlauf, Duration abrufsperre) throws MalformedURLException {
        Counter fehler = Counter.builder(ABRUF_FEHLER)
                .description("Gescheiterte Abrufe der Anmeldeschlüssel bei Keycloak")
                .register(registry);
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
        JWKSource<SecurityContext> quelle = JWKSourceBuilder.<SecurityContext>create(
                        URI.create(jwkSetUri).toURL(), zaehlend)
                .retrying(true)
                .cache(gueltigkeit.toMillis(), 2 * (verbindung.toMillis() + lesen.toMillis()))
                .refreshAheadCache(vorlauf.toMillis(), true)
                .rateLimited(abrufsperre.toMillis())
                .outageTolerant(ausfalltoleranz.toMillis())
                .build();

        JWSKeySelector<SecurityContext> wahl = new JWSVerificationKeySelector<>(JWSAlgorithm.RS256, quelle);
        DefaultJWTProcessor<SecurityContext> verarbeiter = new DefaultJWTProcessor<>();
        verarbeiter.setJWSKeySelector(wahl);
        // Dieselbe Spring-Prüfung wie bei der Vorgabe; der Nimbus-Standard prüft nur Signatur.
        verarbeiter.setJWTClaimsSetVerifier((claims, kontext) -> { });
        NimbusJwtDecoder decoder = new NimbusJwtDecoder(verarbeiter);
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(issuerUri));
        return decoder;
    }
}
