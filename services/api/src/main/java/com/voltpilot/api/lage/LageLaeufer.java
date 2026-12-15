package com.voltpilot.api.lage;

import jakarta.annotation.PreDestroy;
import java.time.Instant;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Der Takt der Lage ({@link LageDienst#aktualisieren}), alle 10 Sekunden: mit dem Herzschlag (15 s) und dem Takt des
 * Portals (10 s) bleiben die Werte von jetzt damit unter einer Minute. Vorgabe AN, im Testlauf AUS.
 *
 * <p><b>Ein eigener Faden, kein {@code @Scheduled}.</b> Der gemeinsame Takt der api hat genau einen Faden. Nimmt die
 * Datenbank keine Verbindung an, wartet dieser Lauf auf sie - er hielte alle anderen Läufer auf, und ein langer
 * anderer Lauf nähme dem Portal die Lage genau dann, wenn sie gebraucht wird.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.lage.enabled", havingValue = "true", matchIfMissing = true)
class LageLaeufer {

    private static final Logger log = LoggerFactory.getLogger(LageLaeufer.class);

    private final LageDienst dienst;
    private final long taktMs;
    private final ScheduledExecutorService faden = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().name("lage").daemon(true).factory());

    LageLaeufer(LageDienst dienst, @Value("${voltpilot.lage.takt-ms:10000}") long taktMs) {
        this.dienst = dienst;
        this.taktMs = taktMs;
    }

    @EventListener(ApplicationReadyEvent.class)
    void starten() {
        faden.scheduleWithFixedDelay(this::takt, 0, taktMs, TimeUnit.MILLISECONDS);
    }

    /** Eine Ausnahme beendete die Wiederholung still: hier endet jede. */
    private void takt() {
        try {
            dienst.aktualisieren(Instant.now());
        } catch (RuntimeException | Error e) {
            log.error("Takt der Lage gescheitert", e);
        }
    }

    @PreDestroy
    void beenden() {
        faden.shutdownNow();
    }
}
