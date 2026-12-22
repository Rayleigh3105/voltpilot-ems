package com.voltpilot.api.consumers;

import com.voltpilot.api.repo.ConsumerRuntimeStatusRepository;
import com.voltpilot.api.repo.ConsumerStageEventRepository;
import com.voltpilot.api.rules.RuleEvents;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Der CLOUD-seitige Schreiber des Stufen-Verlaufs eines Heizstabs ({@code consumer_stage_event}). Er reitet auf dem
 * bestehenden Verbraucher-Zuhörer ({@link ConsumerRuntimeStatusListener}), vergleicht ALTEN und NEUEN Schnappschuss
 * wie {@link com.voltpilot.api.rules.RuleEventWriter} und hält nur die WECHSEL fest - telemetrie-getrieben, kein
 * eigener Broker, kein {@code @Scheduled}. Die Box ändert sich dafür nicht: sie meldet die bestätigten Ausgänge
 * schon alle 15 s und bei jedem sichtbaren Stufenwechsel.
 *
 * <p><b>Er wirft NIE.</b> Der Verlauf ist eine Anzeige-Wahrheit; er darf den Ingest, an dem Steuerung und Erfüllung
 * hängen, nie versenken. Der Mandanten-Kontext ist vom Zuhörer gesetzt (Gerätezuordnung des Topics), jeder Pfad
 * hier ist RLS-gefenced und nimmt nichts aus der Nutzlast außer dem Herzschlag selbst.
 */
@Component
public class StufenVerlaufSchreiber {

    private static final Logger log = LoggerFactory.getLogger(StufenVerlaufSchreiber.class);

    /** Aufbewahrung wie {@code rule_event}. */
    static final Duration RETENTION = Duration.ofDays(90);
    static final int PRUNE_BATCH = 5_000;
    static final Duration PRUNE_EVERY = Duration.ofHours(1);

    /**
     * Der Tages-Deckel je Verbraucher: schützt die Tabelle vor einem flatternden Gerät. Die Box meldet einen
     * sichtbaren Wechsel höchstens alle 5 s und der Regler hält Mindestzeiten - 1000 Zeilen an einem Tag sind ein
     * Defekt. Greift er, schreibt er sich SELBST ins Protokoll, statt still zu kappen.
     */
    static final int MAX_ZEILEN_JE_VERBRAUCHER_TAG = 1_000;

    private final ConsumerStageEventRepository store;
    private final HeizstabGeraet heizstab;
    private volatile java.time.Clock uhr = java.time.Clock.systemUTC();
    private final AtomicReference<Instant> lastPrune = new AtomicReference<>(null);

    public StufenVerlaufSchreiber(ConsumerStageEventRepository store, HeizstabGeraet heizstab) {
        this.store = store;
        this.heizstab = heizstab;
    }

    void uhrStellen(java.time.Clock uhr) {
        this.uhr = uhr;
    }

    /** Was sich seit dem letzten Herzschlag DIESES Geräts an seinen Stufen-Verbrauchern geändert hat. */
    public void ingest(UUID siteId, UUID deviceId, List<ConsumerRuntimeStatusRepository.Row> previous,
            List<ConsumerRuntimeStatusRepository.Row> current, Instant at) {
        try {
            Map<UUID, ConsumerRuntimeStatusRepository.Row> vorher = new java.util.HashMap<>();
            previous.forEach(p -> vorher.put(p.entityId(), p));
            Map<UUID, ConsumerRuntimeStatusRepository.Row> aktuell = new java.util.HashMap<>();
            current.forEach(c -> aktuell.put(c.entityId(), c));
            // Auch ein Stab, der im Herzschlag fehlt oder ohne Stufe kommt, ist ein Schritt: der Stand davor
            // läuft nicht als bestätigt weiter (unbekannt ist keine Null, aber auch nie der alte Stand).
            java.util.Set<UUID> ids = new java.util.LinkedHashSet<>(aktuell.keySet());
            ids.addAll(vorher.keySet());
            for (UUID id : ids) {
                je(siteId, deviceId, vorher.get(id), aktuell.get(id), id, at);
            }
            pruneIfDue();
        } catch (Exception e) {
            log.warn("Stufen-Verlauf für Anlage {} konnte nicht fortgeschrieben werden: {}", siteId, e.getMessage());
        }
    }

    private void je(UUID siteId, UUID deviceId, ConsumerRuntimeStatusRepository.Row vorher,
            ConsumerRuntimeStatusRepository.Row jetzt, UUID entityId, Instant at) {
        List<StufenVerlauf.Zeile> zeilen = StufenVerlauf.ableiten(vorher, jetzt,
                () -> kanaele(siteId, entityId), at);
        if (zeilen.isEmpty()) {
            return;
        }
        Instant tagBeginn = RuleEvents.berlinDayStart(at);
        if (store.countSince(entityId, tagBeginn) >= MAX_ZEILEN_JE_VERBRAUCHER_TAG) {
            if (!store.deckelVermerkSeit(entityId, tagBeginn)) {
                store.append(siteId, deviceId, entityId, List.of(new StufenVerlauf.Zeile(
                        StufenVerlauf.GEDECKELT, at, null, null, null, null, null, null, null, null)));
                log.warn("Stufen-Verlauf des Verbrauchers {} hat den Tages-Deckel ({}) erreicht - bis Mitternacht "
                        + "wird nicht weiter protokolliert", entityId, MAX_ZEILEN_JE_VERBRAUCHER_TAG);
            }
            return;
        }
        store.append(siteId, deviceId, entityId, zeilen);
    }

    /** Die Ausgangsmenge des Stabs in Phasenfolge; null, wenn die Verbindung keine kennt. */
    private List<Integer> kanaele(UUID siteId, UUID entityId) {
        Map<String, Object> menge = heizstab.menge(siteId, entityId);
        return menge == null ? null : HeizstabAusgaenge.ausgaenge(menge);
    }

    /** Mit der Uhr des Servers: die Zeit der Box darf weder die 90-Tage-Grenze noch den Takt bestimmen. */
    private void pruneIfDue() {
        Instant now = uhr.instant();
        Instant last = lastPrune.get();
        if (last != null && last.plus(PRUNE_EVERY).isAfter(now)) {
            return;
        }
        if (!lastPrune.compareAndSet(last, now)) {
            return;
        }
        int removed = store.prune(now.minus(RETENTION), PRUNE_BATCH);
        if (removed > 0) {
            log.info("Stufen-Verlauf: {} Zeilen älter als {} Tage entfernt", removed, RETENTION.toDays());
        }
    }
}
