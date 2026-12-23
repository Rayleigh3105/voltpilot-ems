package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.kundenbereich.BeendeteKundenbereiche;
import com.voltpilot.api.tenant.TenantContext;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Der Takt der Überwachung (Alerting Scheibe 1, Konzept §6.7 "EINE Auswertung, periodisch in der
 * API"): wie {@code AblaufLaeufer} für die Unterstützung - je Kundenbereich unter
 * {@link TenantContext}, mit der LAUFZEITROLLE (nicht der BYPASSRLS-Admin-Rolle). Nur die
 * Kundenbereichs-Liste selbst kommt über die Admin-Rolle (quer über alle Mandanten); die eigentliche
 * Arbeit läuft unter RLS, wie ein Benutzer ohne Zugriffs-Kontext (§6.6: "sieht ohne
 * app.zugriff/app.standort_ids automatisch das ganze Unternehmen" - die Sicht je EMPFÄNGER prüft
 * erst der Zusteller beim Versand).
 *
 * <p>Takt 15 s (Vorgabe, §6.7 "Takt je Werteform": Momentanwerte/Zustände alle 60 s wären auch
 * ausreichend, aber 15 s hält die Dauer-Schwelle "15 Minuten" aus Entscheid 2A auf wenige Sekunden
 * genau, ohne die Hotpaths zu belasten - jeder Takt liest nur die Boxen/Datenquellen EINES
 * Kundenbereichs, kein Trigger auf den Ingest-Tabellen).
 *
 * <p>Die Kundenbereiche eines Takts laufen PARALLEL in einem begrenzten Pool ({@link #parallel}, Vorgabe 3,
 * {@code voltpilot.ueberwachung.parallel}) statt nacheinander auf einem Thread: ein langsamer Kundenbereich hält
 * die anderen nicht mehr auf. Die Grenze ist der Hintergrund-Pool der Datenbank
 * ({@code DB_POOL_BACKGROUND_MAX_SIZE}, Vorgabe 4) - jeder Arbeiter hält höchstens eine Verbindung, darum bleibt die
 * Vorgabe unter dessen Größe; wer ihn vergrößert, hebt beides an. Jeder Kundenbereich bleibt in sich geordnet
 * (Auswertung, Erinnerung, Vertretung, Zusammenfassung nacheinander in EINEM Thread unter seinem
 * {@code TenantContext}); nur die Kundenbereiche untereinander sind unabhängig. Schalter {@code voltpilot.ueberwachung.enabled} -
 * Vorgabe AN (Hausregel), im Testlauf AUS (surefire, {@code services/api/pom.xml}).
 */
@Component
@ConditionalOnProperty(name = "voltpilot.ueberwachung.enabled", havingValue = "true", matchIfMissing = true)
public class UeberwachungsLaeufer {

    private static final Logger log = LoggerFactory.getLogger(UeberwachungsLaeufer.class);

    private final JdbcTemplate adminJdbc;
    private final UeberwachungsService dienst;
    private final ErinnerungsService erinnerung;
    private final TagesZusammenfassungService zusammenfassung;

    /** Die Vertretung für dringende, ungesehene Meldungen; ohne Spring keine. */
    private VertretungsService vertretung;

    @Autowired(required = false)
    void setVertretung(VertretungsService vertretung) {
        this.vertretung = vertretung;
    }

    private volatile int parallel = 3;

    @Autowired(required = false)
    void setParallel(@org.springframework.beans.factory.annotation.Value("${voltpilot.ueberwachung.parallel:3}") int parallel) {
        this.parallel = Math.max(1, parallel);
    }

    private ExecutorService pool;

    /** Beendete Kundenbereiche lässt der Läufer aus (AP-20, E10 = A); ohne Spring gilt KEINE. */
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    /** Die tägliche Erinnerung an eine Grenze von Hand ohne Ende. */
    private GrenzeErinnerungService grenzeErinnerung;

    @Autowired(required = false)
    void setGrenzeErinnerung(GrenzeErinnerungService grenzeErinnerung) {
        this.grenzeErinnerung = grenzeErinnerung;
    }

    /**
     * Rückstand des Läufers (Scheibe 2, §6.7 Risiko "Last": "die Auswertung wächst mit der Zahl
     * überwachter Reihen ... den Rückstand des Läufers als Betriebsmetrik führen"): Sekunden seit
     * dem letzten erfolgreichen Takt. Ein eigenes, kleines Gauge statt des UEMS-{@code UemsLaeuferMelder}
     * - dessen Katalog/Alarm-Vertrag ist bewusst auf die UEMS-Pakete begrenzt
     * ({@code UemsMetrikenWiringTest.PAKETE}), nicht auf die Überwachung.
     */
    private static final String METRIK_RUECKSTAND = "voltpilot_ueberwachung_rueckstand_s";

    private final AtomicLong letzterLaufEpoch = new AtomicLong(0);

    public UeberwachungsLaeufer(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc,
            UeberwachungsService dienst, ErinnerungsService erinnerung, TagesZusammenfassungService zusammenfassung) {
        this.adminJdbc = adminJdbc;
        this.dienst = dienst;
        this.erinnerung = erinnerung;
        this.zusammenfassung = zusammenfassung;
    }

    /** Registriert das Rückstands-Gauge, sobald eine Anwendungs-{@code MeterRegistry} da ist (nicht im Testlauf). */
    @Autowired(required = false)
    void setMeterRegistry(MeterRegistry registry) {
        if (registry == null) {
            return;
        }
        registry.gauge(METRIK_RUECKSTAND, letzterLaufEpoch, epoch -> {
            long letzter = epoch.get();
            return letzter == 0 ? -1 : Instant.now().getEpochSecond() - letzter;
        });
    }

    @Scheduled(fixedDelayString = "${voltpilot.ueberwachung.interval-ms:15000}",
            initialDelayString = "${voltpilot.ueberwachung.initial-delay-ms:20000}")
    public void takt() {
        try {
            lauf(Instant.now());
            letzterLaufEpoch.set(Instant.now().getEpochSecond());
        } catch (RuntimeException e) {
            log.warn("Überwachung: Takt übersprungen: {}", e.toString());
        }
    }

    /**
     * Ein Takt über alle Kundenbereiche, ältester zuerst gestartet, höchstens {@link #parallel} zugleich. Wirft nie
     * je Kundenbereich: ein gescheiterter Kundenbereich ist ein Log-Eintrag, die anderen laufen weiter. Kehrt erst
     * zurück, wenn alle fertig sind - der Rückstands-Messwert misst damit die Dauer des GANZEN Takts.
     */
    public UeberwachungsService.Lauf lauf(Instant jetzt) {
        List<UUID> kundenbereiche =
                adminJdbc.queryForList("SELECT id FROM tenant ORDER BY created_at, id", UUID.class);
        ExecutorService arbeiter = pool();
        List<Future<UeberwachungsService.Lauf>> aufgaben = new ArrayList<>();
        for (UUID tenant : kundenbereiche) {
            if (beendete.beendet(tenant)) {
                continue;
            }
            aufgaben.add(arbeiter.submit(() -> kundenbereich(tenant, jetzt)));
        }
        int gesaet = 0;
        int ausgeloest = 0;
        int erledigt = 0;
        for (Future<UeberwachungsService.Lauf> aufgabe : aufgaben) {
            try {
                UeberwachungsService.Lauf l = aufgabe.get();
                if (l != null) {
                    gesaet += l.gesaet();
                    ausgeloest += l.ausgeloest();
                    erledigt += l.erledigt();
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            } catch (ExecutionException e) {
                log.error("Überwachung: Kundenbereich gescheitert: {}", e.getCause().toString(), e.getCause());
            }
        }
        return new UeberwachungsService.Lauf(gesaet, ausgeloest, erledigt);
    }

    /** Die ganze Arbeit EINES Kundenbereichs; {@code null}, wenn sie scheiterte (nichts eingetragen). */
    private UeberwachungsService.Lauf kundenbereich(UUID tenant, Instant jetzt) {
        try {
            TenantContext.set(tenant);
            UeberwachungsService.Lauf l = dienst.lauf(jetzt);
            erinnerung.lauf(jetzt);
            if (vertretung != null) {
                vertretung.lauf(jetzt);
            }
            zusammenfassung.lauf(jetzt);
            if (grenzeErinnerung != null) {
                grenzeErinnerung.lauf(jetzt);
            }
            return l;
        } catch (RuntimeException e) {
            log.error("Überwachung: Takt für Kundenbereich {} gescheitert, nichts eingetragen: {}", tenant,
                    e.toString(), e);
            return null;
        } finally {
            TenantContext.clear();
        }
    }

    private synchronized ExecutorService pool() {
        if (pool == null) {
            AtomicInteger nr = new AtomicInteger();
            pool = Executors.newFixedThreadPool(parallel, r -> {
                Thread t = new Thread(r, "ueberwachung-lauf-" + nr.incrementAndGet());
                t.setDaemon(true);
                return t;
            });
        }
        return pool;
    }

    @PreDestroy
    synchronized void beenden() {
        if (pool != null) {
            pool.shutdownNow();
            pool = null;
        }
    }
}
