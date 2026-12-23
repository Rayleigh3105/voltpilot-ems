package com.voltpilot.api.ocpp;

import java.time.Duration;
import java.time.Instant;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Schließt abgelaufene OCPP-Aufträge ab und räumt ihre Historie nach Frist (SQL-Funktionen
 * {@code expire_ocpp_actions} und {@code purge_ocpp_action_history}); spricht keine Box an.
 *
 * <p>Eigene Bean statt Methode an {@link OcppActionService}: der Schalter nimmt so nur den Takt, die
 * Portal-Endpunkte der Station bleiben. Vorgabe AN ({@code application.yml}, matchIfMissing), im Testlauf AUS
 * (surefire): Spring cacht Testkontexte, und der Takt eines zwischengespeicherten Kontexts lief sonst gegen die
 * geschlossene Test-Datenbank einer früheren Klasse ({@code CannotGetJdbcConnectionException} nach Hikaris
 * 30-s-Frist). Wer ihn prüft, ruft {@link #lauf()} selbst; {@code OcppActionAblaufWiringTest} hält Vorgabe und
 * Testlauf-Schalter fest.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.ocpp.action-expiry-enabled", havingValue = "true", matchIfMissing = true)
public class OcppActionAblaufLaeufer {

    private static final Duration AUFTRAG_AUFBEWAHRUNG = Duration.ofDays(90);
    private static final Duration INTENT_AUFBEWAHRUNG = Duration.ofDays(1);

    private final OcppActionRepository actions;

    public OcppActionAblaufLaeufer(OcppActionRepository actions) {
        this.actions = actions;
    }

    @Scheduled(fixedDelayString = "${voltpilot.ocpp.action-expiry-ms:10000}")
    public void lauf() {
        Instant now = Instant.now();
        actions.expire(now);
        actions.purgeRetention(now.minus(AUFTRAG_AUFBEWAHRUNG), now.minus(INTENT_AUFBEWAHRUNG));
    }
}
