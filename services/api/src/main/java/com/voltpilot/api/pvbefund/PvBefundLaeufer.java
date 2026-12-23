package com.voltpilot.api.pvbefund;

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
 * Der 5-Minuten-Takt des {@link PvBefundDienst}: je Kundenbereich unter {@link TenantContext}, mit der Laufzeitrolle
 * (die Mandantenliste allein über die Admin-Rolle) - wie {@code UeberwachungsLaeufer}. Ein Kundenbereich, der scheitert,
 * hält die anderen nicht auf. Schalter {@code voltpilot.pv-befund.enabled}: Vorgabe AN, im Testlauf AUS (surefire).
 */
@Component
@ConditionalOnProperty(name = "voltpilot.pv-befund.enabled", havingValue = "true", matchIfMissing = true)
public class PvBefundLaeufer {

    private static final Logger log = LoggerFactory.getLogger(PvBefundLaeufer.class);

    private final JdbcTemplate adminJdbc;
    private final PvBefundDienst dienst;
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    public PvBefundLaeufer(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc, PvBefundDienst dienst) {
        this.adminJdbc = adminJdbc;
        this.dienst = dienst;
    }

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    @Scheduled(fixedDelayString = "${voltpilot.pv-befund.interval-ms:300000}",
            initialDelayString = "${voltpilot.pv-befund.initial-delay-ms:90000}")
    public void takt() {
        try {
            lauf(Instant.now());
        } catch (RuntimeException e) {
            log.warn("PV-Befunde: Takt übersprungen: {}", e.toString());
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
                dienst.lauf(jetzt);
            } catch (RuntimeException e) {
                log.error("PV-Befunde: Kundenbereich {} gescheitert: {}", tenant, e.toString(), e);
            } finally {
                TenantContext.clear();
            }
        }
    }
}
