package com.voltpilot.api.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nimbusds.jose.KeySourceException;
import com.nimbusds.jose.jwk.RSAKey;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;

/**
 * Auftrag: Ist Keycloak kurz weg, beantwortet die API Anfragen mit gültigem Token weiter; ein
 * unbekannter Schlüssel löst weiter einen Abruf aus; Ablauf, Aussteller und Signatur werden
 * unverändert geprüft. Die Schlüsselgültigkeit ist hier auf drei Sekunden verkürzt (Betrieb: 5 min),
 * damit der Ablauf des Zwischenspeichers wirklich durchlaufen wird.
 */
class JwkQuelleTest {

    private static final Duration GUELTIGKEIT = Duration.ofSeconds(3);
    private static final Duration VORLAUF = Duration.ofMillis(300);

    /** Der Decoder wie Spring Boot ihn baut (Schlüsselquelle eingesetzt, Standardprüfung mit Aussteller). */
    private static final class Pruefer implements AutoCloseable {
        private final AnmeldungSchluesselConfig.SchluesselQuelle quelle;
        private final NimbusJwtDecoder decoder;

        Pruefer(AnmeldungSchluessel keycloak, Duration toleranz, SimpleMeterRegistry reg) {
            quelle = new AnmeldungSchluesselConfig.SchluesselQuelle(reg, keycloak.jwkSetUri(), toleranz,
                    Duration.ofMillis(500), Duration.ofMillis(500), GUELTIGKEIT, VORLAUF);
            NimbusJwtDecoder.JwkSetUriJwtDecoderBuilder builder = NimbusJwtDecoder.withJwkSetUri(keycloak.jwkSetUri());
            quelle.customize(builder);
            decoder = builder.build();
            decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(AnmeldungSchluessel.AUSSTELLER));
        }

        Jwt decode(String token) {
            return decoder.decode(token);
        }

        @Override
        public void close() throws Exception {
            quelle.destroy();
        }
    }

    private static double fehler(SimpleMeterRegistry reg) {
        return reg.counter(AnmeldungSchluesselConfig.ABRUF_FEHLER).count();
    }

    @Test
    void keycloakWegNachAblaufDesZwischenspeichersPruftWeiterMitDemZuletztGeholtenSchluessel() throws Exception {
        RSAKey schluessel = AnmeldungSchluessel.neuerSchluessel();
        SimpleMeterRegistry reg = new SimpleMeterRegistry();
        try (AnmeldungSchluessel keycloak = new AnmeldungSchluessel(true, schluessel); Pruefer decoder = new Pruefer(keycloak, Duration.ofHours(1), reg)) {
            String token = AnmeldungSchluessel.token(schluessel, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().plusSeconds(300));
            assertThat(decoder.decode(token).getSubject()).isEqualTo("nutzer-1");

            keycloak.abschalten();
            // Über die Gültigkeit (3 s) hinaus: die Vorgabe von Spring scheiterte hier mit 500.
            Thread.sleep(5_000);

            assertThat(decoder.decode(token).getSubject()).isEqualTo("nutzer-1");
            assertThat(fehler(reg)).as("gescheiterte Abrufe sind sichtbar").isGreaterThan(0);
        }
    }

    @Test
    void keycloakWegOhneGeholteSchluesselIstEinAusfallKeinUngueltigesToken() throws Exception {
        RSAKey schluessel = AnmeldungSchluessel.neuerSchluessel();
        SimpleMeterRegistry reg = new SimpleMeterRegistry();
        try (AnmeldungSchluessel keycloak = new AnmeldungSchluessel(false, schluessel); Pruefer decoder = new Pruefer(keycloak, Duration.ofHours(1), reg)) {
            String token = AnmeldungSchluessel.token(schluessel, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().plusSeconds(300));

            assertThatThrownBy(() -> decoder.decode(token))
                    .isNotInstanceOf(BadJwtException.class)
                    .isInstanceOf(JwtException.class)
                    .satisfies(e -> assertThat(causedBy(e, KeySourceException.class)).isTrue());
            assertThat(fehler(reg)).isGreaterThan(0);
        }
    }

    @Test
    void ueberDieAusfalltoleranzHinausGiltDerAlteSchluesselNichtMehr() throws Exception {
        RSAKey schluessel = AnmeldungSchluessel.neuerSchluessel();
        try (AnmeldungSchluessel keycloak = new AnmeldungSchluessel(true, schluessel); Pruefer decoder = new Pruefer(keycloak, Duration.ofSeconds(2), new SimpleMeterRegistry())) {
            String token = AnmeldungSchluessel.token(schluessel, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().plusSeconds(300));
            decoder.decode(token);
            keycloak.abschalten();
            Thread.sleep(7_000);

            assertThatThrownBy(() -> decoder.decode(token)).isInstanceOf(JwtException.class)
                    .isNotInstanceOf(BadJwtException.class);
        }
    }

    @Test
    void schluesselwechselLostEinenNeuenAbrufAus() throws Exception {
        RSAKey alt = AnmeldungSchluessel.neuerSchluessel();
        RSAKey neu = AnmeldungSchluessel.neuerSchluessel();
        try (AnmeldungSchluessel keycloak = new AnmeldungSchluessel(true, alt); Pruefer decoder = new Pruefer(keycloak, Duration.ofHours(1), new SimpleMeterRegistry())) {
            decoder.decode(AnmeldungSchluessel.token(alt, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().plusSeconds(300)));
            int vorher = keycloak.abrufe();

            keycloak.veroeffentliche(alt, neu);
            String mitNeuemSchluessel = AnmeldungSchluessel.token(neu, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().plusSeconds(300));

            assertThat(decoder.decode(mitNeuemSchluessel).getSubject()).isEqualTo("nutzer-1");
            assertThat(keycloak.abrufe()).isGreaterThan(vorher);
        }
    }

    @Test
    void nieVeroeffentlichteSchluesselkennungenBleibenBeiGesundemKeycloakEin401NichtEin503() throws Exception {
        RSAKey bekannt = AnmeldungSchluessel.neuerSchluessel();
        try (AnmeldungSchluessel keycloak = new AnmeldungSchluessel(true, bekannt);
                Pruefer decoder = new Pruefer(keycloak, Duration.ofHours(1), new SimpleMeterRegistry())) {
            decoder.decode(AnmeldungSchluessel.token(bekannt, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().plusSeconds(300)));

            for (int i = 0; i < 5; i++) {
                RSAKey erfunden = AnmeldungSchluessel.neuerSchluessel();
                String token = AnmeldungSchluessel.token(erfunden, AnmeldungSchluessel.AUSSTELLER,
                        Instant.now().plusSeconds(300));
                assertThatThrownBy(() -> decoder.decode(token)).isInstanceOf(BadJwtException.class);
            }
        }
    }

    @Test
    void abgelaufenFalscherAusstellerUndFalscheSignaturBleibenUngueltigAuchWennKeycloakWegIst() throws Exception {
        RSAKey schluessel = AnmeldungSchluessel.neuerSchluessel();
        try (AnmeldungSchluessel keycloak = new AnmeldungSchluessel(true, schluessel); Pruefer decoder = new Pruefer(keycloak, Duration.ofHours(1), new SimpleMeterRegistry())) {
            decoder.decode(AnmeldungSchluessel.token(schluessel, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().plusSeconds(300)));
            keycloak.abschalten();

            String abgelaufen = AnmeldungSchluessel.token(schluessel, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().minusSeconds(600));
            String fremderAussteller = AnmeldungSchluessel.token(schluessel, "http://boese.test/realms/x",
                    Instant.now().plusSeconds(300));
            // Gleiche kid, anderer privater Schluessel: Signatur passt nicht zum veröffentlichten.
            RSAKey fremd = new com.nimbusds.jose.jwk.gen.RSAKeyGenerator(2048)
                    .keyID(schluessel.getKeyID()).generate();
            String falscheSignatur = AnmeldungSchluessel.token(fremd, AnmeldungSchluessel.AUSSTELLER,
                    Instant.now().plusSeconds(300));

            for (String token : new String[] {abgelaufen, fremderAussteller, falscheSignatur}) {
                assertThatThrownBy(() -> decoder.decode(token)).isInstanceOf(BadJwtException.class);
            }
        }
    }

    private static boolean causedBy(Throwable e, Class<? extends Throwable> typ) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (typ.isInstance(t)) {
                return true;
            }
        }
        return false;
    }
}
