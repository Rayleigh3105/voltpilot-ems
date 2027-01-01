package com.voltpilot.api.metrics;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import java.time.LocalDate;
import java.time.Month;
import java.time.ZoneId;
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
 * Anlagen mit Netzentgelt nach Uhrzeit, für deren Netzbetreiber ein Preisjahr fehlt: gerechnet wird mit dem
 * letzten bekannten Jahr weiter, und diese Zahl ist die Meldung dazu. Ab November zählt
 * auch das Folgejahr, weil die Netzbetreiber bis dahin veröffentlicht haben.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.metrics.fleet.enabled", havingValue = "true", matchIfMissing = true)
public class Modul3Metrik {

    public static final String OHNE_JAHR = "voltpilot_netzentgelt_modul3_anlagen_ohne_jahr";
    private static final Logger log = LoggerFactory.getLogger(Modul3Metrik.class);
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final AtomicLong ohneJahr = new AtomicLong();

    @Autowired
    public Modul3Metrik(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc, MeterRegistry registry) {
        this(adminJdbc, registry, Clock.system(BERLIN));
    }

    Modul3Metrik(JdbcTemplate adminJdbc, MeterRegistry registry, Clock clock) {
        this.jdbc = adminJdbc;
        this.clock = clock;
        Gauge.builder(OHNE_JAHR, ohneJahr, AtomicLong::doubleValue)
                .description("Anlagen mit Netzentgelt nach Uhrzeit, deren Netzbetreiber-Preisjahr fehlt")
                .register(registry);
    }

    @Scheduled(fixedDelayString = "${voltpilot.metrics.fleet.interval-ms:60000}",
            initialDelayString = "${voltpilot.metrics.fleet.initial-delay-ms:20000}")
    public void tick() {
        try {
            collect();
        } catch (RuntimeException e) {
            log.warn("Netzentgelt-Metrik nicht erhoben: {}", e.getMessage());
        }
    }

    public void collect() {
        LocalDate heute = LocalDate.now(clock.withZone(BERLIN));
        int benoetigt = heute.getMonth().compareTo(Month.NOVEMBER) >= 0 ? heute.getYear() + 1 : heute.getYear();
        ohneJahr.set(jdbc.queryForObject(
                "SELECT count(*) FROM site s WHERE s.netzentgelt_modul3 AND s.netzentgelt_modul3_eigen IS NULL "
                        + "AND NOT EXISTS (SELECT 1 FROM netz_modul3 m WHERE m.netz_betreiber_id = s.netzbetreiber_id "
                        + "AND m.jahr >= ?)", Long.class, benoetigt));
        if (ohneJahr.get() > 0) {
            log.warn("{} Anlage(n) mit Netzentgelt nach Uhrzeit ohne Preise für {}", ohneJahr.get(), benoetigt);
        }
    }
}
