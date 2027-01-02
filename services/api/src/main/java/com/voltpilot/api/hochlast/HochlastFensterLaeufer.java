package com.voltpilot.api.hochlast;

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

/**
 * Hält die Fenster jeder Anlage mit laufendem Betriebsmodell nach vorn gefüllt. Stündlich statt täglich: ein
 * ausgefallener Takt wird beim nächsten nachgeholt. Im Testlauf aus (surefire); wer ihn prüft, ruft {@link #lauf()}.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.hochlast-fenster.enabled", havingValue = "true", matchIfMissing = true)
public class HochlastFensterLaeufer {

    private static final Logger log = LoggerFactory.getLogger(HochlastFensterLaeufer.class);

    private final JdbcTemplate adminJdbc;
    private final HochlastBetriebService betrieb;
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    public HochlastFensterLaeufer(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc,
            HochlastBetriebService betrieb) {
        this.adminJdbc = adminJdbc;
        this.betrieb = betrieb;
    }

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    @Scheduled(cron = "${voltpilot.hochlast-fenster.cron:0 7 * * * *}", zone = "UTC")
    public void takt() {
        try {
            lauf();
        } catch (RuntimeException e) {
            log.warn("Hochlastfenster nicht nachgezogen: {}", e.toString());
        }
    }

    /** Ein Takt über alle Anlagen; wirft nie je Anlage. */
    public void lauf() {
        List<Anlage> anlagen = adminJdbc.query("SELECT tenant_id, site_id FROM site_hochlast_betrieb WHERE beendet IS NULL",
                (rs, i) -> new Anlage(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class)));
        for (Anlage a : anlagen) {
            if (beendete.beendet(a.tenantId())) {
                continue;
            }
            try {
                TenantContext.set(a.tenantId());
                betrieb.nachziehen(a.tenantId(), a.siteId());
            } catch (RuntimeException e) {
                log.warn("Hochlastfenster für Anlage {} nicht nachgezogen: {}", a.siteId(), e.toString());
            } finally {
                TenantContext.clear();
            }
        }
    }

    private record Anlage(UUID tenantId, UUID siteId) {}
}
