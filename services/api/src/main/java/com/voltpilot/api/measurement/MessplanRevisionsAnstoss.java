package com.voltpilot.api.measurement;

import com.voltpilot.api.uems.BoxFaehigkeiten;
import com.voltpilot.api.wind.WindBild;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Revisions-Anstoß des Messplans (AP-07 IP-18b Einschalten): meldet eine Box
 * {@link MeasurementConfigPublisher#FAEHIGKEIT_JE_KOMPONENTE} oder {@link WindBild#FAEHIGKEIT} neu - nach
 * ihrem Update - oder nicht mehr - nach einem Zurücksetzen -, braucht sie einen Plan mit anderem Inhalt.
 * Ihr Core weist dieselbe Revision mit anderem Inhalt ab ({@code stale revision}), also legt
 * {@link MeasurementSelectionService#planNeuAusliefern} Revision + 1 an und der
 * {@link MeasurementConfigReconciler} liefert aus.
 *
 * <p>Nach dem Commit der Fähigkeitsmeldung und in eigener Transaktion: ein Fehler hier nimmt der
 * Box nie ihre gemeldeten Fähigkeiten. Ein verlorener Anstoß schadet nicht - die Box behält den
 * Plan, den sie hat, bis zur nächsten Revision. Jede andere Änderung der Liste stößt nichts an.
 */
@Component
public class MessplanRevisionsAnstoss {
    private static final Logger log = LoggerFactory.getLogger(MessplanRevisionsAnstoss.class);
    private final MeasurementSelectionService selections;

    public MessplanRevisionsAnstoss(MeasurementSelectionService selections) {
        this.selections = selections;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void nachFaehigkeitsmeldung(BoxFaehigkeiten.Gemeldet meldung) {
        boolean form = gewechselt(meldung, MeasurementConfigPublisher.FAEHIGKEIT_JE_KOMPONENTE);
        boolean wind = gewechselt(meldung, WindBild.FAEHIGKEIT);
        if (!form && !wind) return;
        try {
            long revision = selections.planNeuAusliefern(meldung.deviceId(), form, wind);
            if (revision > 0) {
                log.info("measurement plan of device {} re-issued as revision {}: capabilities now {}",
                        meldung.deviceId(), revision, meldung.nachher());
            }
        } catch (RuntimeException e) {
            log.warn("measurement plan re-issue for device {} failed: {}", meldung.deviceId(), e.getMessage());
        }
    }

    private static boolean gewechselt(BoxFaehigkeiten.Gemeldet meldung, String wort) {
        return kann(meldung.vorher(), wort) != kann(meldung.nachher(), wort);
    }

    private static boolean kann(List<String> supports, String wort) {
        return supports != null && supports.contains(wort);
    }
}
