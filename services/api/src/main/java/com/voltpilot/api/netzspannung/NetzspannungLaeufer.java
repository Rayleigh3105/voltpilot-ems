package com.voltpilot.api.netzspannung;

import com.voltpilot.api.kundenbereich.BeendeteKundenbereiche;
import com.voltpilot.api.tenant.TenantContext;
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

/** Schalter {@code voltpilot.netzspannung.enabled}: Vorgabe AN, im Testlauf AUS (surefire). */
@Component
@ConditionalOnProperty(name = "voltpilot.netzspannung.enabled", havingValue = "true", matchIfMissing = true)
public class NetzspannungLaeufer {

    private static final Logger log = LoggerFactory.getLogger(NetzspannungLaeufer.class);

    private final JdbcTemplate adminJdbc;
    private final NetzspannungMessplan messplan;
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    NetzspannungLaeufer(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc, NetzspannungMessplan messplan) {
        this.adminJdbc = adminJdbc;
        this.messplan = messplan;
    }

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    @Scheduled(fixedDelayString = "${voltpilot.netzspannung.interval-ms:300000}",
            initialDelayString = "${voltpilot.netzspannung.initial-delay-ms:170000}")
    public void takt() {
        try {
            lauf();
        } catch (RuntimeException e) {
            log.warn("Netzspannung: Takt übersprungen: {}", e.toString());
        }
    }

    /** Ein Takt über alle Kundenbereiche. Wirft nie je Kundenbereich. */
    public void lauf() {
        List<UUID> kundenbereiche = adminJdbc.queryForList("SELECT id FROM tenant ORDER BY created_at, id", UUID.class);
        for (UUID tenant : kundenbereiche) {
            if (beendete.beendet(tenant)) {
                continue;
            }
            try {
                TenantContext.set(tenant);
                messplan.abgleichen();
            } catch (RuntimeException e) {
                log.error("Netzspannung: Kundenbereich {} gescheitert: {}", tenant, e.toString(), e);
            } finally {
                TenantContext.clear();
            }
        }
    }
}
