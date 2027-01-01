package com.voltpilot.api.web;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Grenze für FEHLVERSUCHE an {@code POST /api/v1/devices/claim}: ohne Besitznachweis ist die
 * Kennung das Einzige, was eine Box schützt, also darf sie niemand durchprobieren. Zwei Fenster
 * derselben Mechanik wie beim Enrollment ({@link SlidingWindowRateLimiter}): je Konto (Mandant,
 * damit weitere Benutzer desselben Kontos kein neues Budget bringen) und je Client-Adresse
 * (damit frisch registrierte Konten keines bringen).
 *
 * <p>Der Platz wird VOR dem Versuch belegt und nach jedem anderen Ausgang zurückgegeben, damit
 * gleichzeitige Anfragen die Grenze nicht überholen und ein normaler Anschluss nichts kostet.
 *
 * <p>Bewusst keine gemeinsame Obergrenze über alle: mit ihr könnte ein Angreifer jedem Kunden
 * das Verbinden sperren.
 */
@Component
public class ClaimVersuchsGrenze {

    private static final Logger log = LoggerFactory.getLogger(ClaimVersuchsGrenze.class);

    static final String ZU_VIELE = "Zu viele Versuche. Bitte warten Sie eine Stunde oder wenden "
            + "Sie sich an unseren Support.";

    private final SlidingWindowRateLimiter konten;
    private final SlidingWindowRateLimiter adressen;
    private final MeterRegistry metriken;

    public ClaimVersuchsGrenze(
            @Value("${voltpilot.claim.rate-limit.enabled:true}") boolean enabled,
            @Value("${voltpilot.claim.rate-limit.per-account-max:10}") int jeKonto,
            @Value("${voltpilot.claim.rate-limit.per-client-max:30}") int jeAdresse,
            @Value("${voltpilot.claim.rate-limit.window:PT1H}") Duration fenster,
            @Value("${voltpilot.claim.rate-limit.trusted-proxies:0}") int trustedProxies,
            MeterRegistry metriken) {
        this.konten = new ClaimKontoFenster(enabled, jeKonto, fenster, trustedProxies);
        this.adressen = new ClaimAdressFenster(enabled, jeAdresse, fenster, trustedProxies);
        this.metriken = metriken;
        // Von Anfang an auf 0, sonst sieht ein increase() den ersten Anstieg nicht.
        fehlversuche();
        gesperrt("konto");
        gesperrt("adresse");
    }

    /** Belegt je einen Platz oder antwortet 429. Jeder Versuch endet mit genau einem Ausgang. */
    Versuch beginnen(UUID konto, HttpServletRequest request) {
        String adresse = adressen.clientKey(request);
        if (!konten.tryAcquire(konto.toString())) {
            abweisen("konto");
        }
        if (!adressen.tryAcquire(adresse)) {
            konten.zurueck(konto.toString());
            abweisen("adresse");
        }
        return new Versuch(konto, adresse);
    }

    private void abweisen(String grenze) {
        gesperrt(grenze).increment();
        throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, ZU_VIELE);
    }

    private Counter fehlversuche() {
        return metriken.counter("voltpilot_claim_fehlversuche");
    }

    private Counter gesperrt(String grenze) {
        return metriken.counter("voltpilot_claim_gesperrt", "grenze", grenze);
    }

    final class Versuch {
        private final UUID konto;
        private final String adresse;

        private Versuch(UUID konto, String adresse) {
            this.konto = konto;
            this.adresse = adresse;
        }

        /** Die Kennung wurde abgelehnt: der Platz bleibt belegt. */
        void fehlgeschlagen() {
            fehlversuche().increment();
            // Eine Zeile bei jedem Ausschöpfen (auch erneut, wenn ein frei gewordener Platz verbraucht ist):
            // die abgewiesenen Anfragen zählt nur die Metrik, sie fluten das Log nicht.
            if (konten.ausgeschoepft(konto.toString())) {
                log.warn("Claim failure series: account {} used up its attempts (client {})", konto, adresse);
            }
            if (adressen.ausgeschoepft(adresse)) {
                log.warn("Claim failure series: client {} used up its attempts (last account {})", adresse, konto);
            }
        }

        /** Alles andere zählt nicht. */
        void zurueckgeben() {
            konten.zurueck(konto.toString());
            adressen.zurueck(adresse);
        }
    }

    // Zwei Klassen, weil die Startzeile des Limiters den Klassennamen nennt.
    private static final class ClaimKontoFenster extends SlidingWindowRateLimiter {
        private ClaimKontoFenster(boolean enabled, int max, Duration fenster, int trustedProxies) {
            super(enabled, max, Integer.MAX_VALUE, fenster, trustedProxies, Clock.systemUTC());
        }
    }

    private static final class ClaimAdressFenster extends SlidingWindowRateLimiter {
        private ClaimAdressFenster(boolean enabled, int max, Duration fenster, int trustedProxies) {
            super(enabled, max, Integer.MAX_VALUE, fenster, trustedProxies, Clock.systemUTC());
        }
    }
}
