package com.voltpilot.api.biogasbefund;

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
 * Der Minuten-Takt des {@link BiogasBefundDienst}: je Kundenbereich unter {@link TenantContext}, mit der Laufzeitrolle
 * (die Mandantenliste allein über die Admin-Rolle) - wie {@code UeberwachungsLaeufer}. Ein Kundenbereich, der scheitert,
 * hält die anderen nicht auf. Schalter {@code voltpilot.biogas-befund.enabled}: Vorgabe AN, im Testlauf AUS (surefire).
 */
@Component
@ConditionalOnProperty(name = "voltpilot.biogas-befund.enabled", havingValue = "true", matchIfMissing = true)
public class BiogasBefundLaeufer {

    private static final Logger log = LoggerFactory.getLogger(BiogasBefundLaeufer.class);

    private final JdbcTemplate adminJdbc;
    private final BiogasBefundDienst dienst;
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    public BiogasBefundLaeufer(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc, BiogasBefundDienst dienst) {
        this.adminJdbc = adminJdbc;
        this.dienst = dienst;
    }

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    @Scheduled(fixedDelayString = "${voltpilot.biogas-befund.interval-ms:60000}",
            initialDelayString = "${voltpilot.biogas-befund.initial-delay-ms:120000}")
    public void takt() {
        try {
            lauf(Instant.now());
        } catch (RuntimeException e) {
            log.warn("Biogas-Befunde: Takt übersprungen: {}", e.toString());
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
                log.error("Biogas-Befunde: Kundenbereich {} gescheitert: {}", tenant, e.toString(), e);
            } finally {
                TenantContext.clear();
            }
        }
    }
}
