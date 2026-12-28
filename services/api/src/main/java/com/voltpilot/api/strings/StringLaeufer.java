package com.voltpilot.api.strings;

import com.voltpilot.api.kundenbereich.BeendeteKundenbereiche;
import com.voltpilot.api.tenant.TenantContext;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Der 5-Minuten-Takt für „Strings und Anomalien“: je Kundenbereich die Eingänge in den Messplan legen
 * ({@link StringMessplan}) und bewerten ({@link StringDienst}). Schalter {@code voltpilot.strings.enabled}: Vorgabe AN,
 * im Testlauf AUS (surefire).
 */
@Component
@ConditionalOnProperty(name = "voltpilot.strings.enabled", havingValue = "true", matchIfMissing = true)
public class StringLaeufer {

    private static final Logger log = LoggerFactory.getLogger(StringLaeufer.class);

    private final JdbcTemplate adminJdbc;
    private final StringMessplan messplan;
    private final StringDienst dienst;
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    public StringLaeufer(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc, StringMessplan messplan,
            StringDienst dienst) {
        this.adminJdbc = adminJdbc;
        this.messplan = messplan;
        this.dienst = dienst;
    }

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    @Scheduled(fixedDelayString = "${voltpilot.strings.interval-ms:300000}",
            initialDelayString = "${voltpilot.strings.initial-delay-ms:150000}")
    public void takt() {
        try {
            lauf(Instant.now());
        } catch (RuntimeException e) {
            log.warn("Strings: Takt übersprungen: {}", e.toString());
        }
    }

    /** Ein Takt über alle Kundenbereiche. Wirft nie je Kundenbereich. */
    public void lauf(Instant jetzt) {
        List<UUID> kundenbereiche = adminJdbc.queryForList("SELECT id FROM tenant ORDER BY created_at, id", UUID.class);
        for (UUID tenant : kundenbereiche) {
            if (beendete.beendet(tenant)) {
                continue;
            }
            try {
                TenantContext.set(tenant);
                messplan.abgleichen(jetzt);
                dienst.lauf(jetzt);
            } catch (RuntimeException e) {
                log.error("Strings: Kundenbereich {} gescheitert: {}", tenant, e.toString(), e);
            } finally {
                TenantContext.clear();
            }
        }
    }
}
