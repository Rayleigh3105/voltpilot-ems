package com.voltpilot.api.geraetemeldung;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Der Takt von {@link GeraeteStoerungAbgleich}: alle zehn Minuten, denn ein neues Gerät braucht seine Wörter nicht
 * sofort, und jede Ergänzung ist eine neue Revision des Messplans.
 *
 * <p><b>⚠ Wie jeder {@code @Scheduled} ist er im TESTLAUF AUS</b> (surefire-Systemeigenschaft) und in PRODUKTION AN
 * ({@code application.yml}, {@code matchIfMissing}). Wer ihn prüft, ruft {@link GeraeteStoerungAbgleich#lauf}
 * selbst. Er wirft nie.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.geraete-stoerung.enabled", havingValue = "true", matchIfMissing = true)
public class GeraeteStoerungLaeufer {

    private static final Logger log = LoggerFactory.getLogger(GeraeteStoerungLaeufer.class);

    private final GeraeteStoerungAbgleich abgleich;

    public GeraeteStoerungLaeufer(GeraeteStoerungAbgleich abgleich) {
        this.abgleich = abgleich;
    }

    @Scheduled(fixedDelayString = "${voltpilot.geraete-stoerung.interval-ms:600000}",
            initialDelayString = "${voltpilot.geraete-stoerung.initial-delay-ms:240000}")
    public void takt() {
        try {
            abgleich.lauf();
        } catch (RuntimeException e) {
            log.warn("Störungswörter: Lauf übersprungen: {}", e.toString());
        }
    }
}
