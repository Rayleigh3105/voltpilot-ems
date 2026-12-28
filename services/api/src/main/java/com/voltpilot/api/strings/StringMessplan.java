package com.voltpilot.api.strings;

import com.voltpilot.api.measurement.MeasurementSelectionService;
import com.voltpilot.api.tenant.TenantContext;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Legt die Messeingänge jedes Wechselrichters in den Messplan seiner Box - nur für Kundenbereiche mit „Strings und
 * Anomalien“, nur lesend, unter der weichen Grenze von 120 Werten je Minute. Eine Abwahl von Hand bleibt stehen.
 * Wo ein Gerät die Zahl seiner Eingänge selbst nennt, kommt zuerst der Zählpunkt und im nächsten Takt die Eingänge:
 * nie mehr, als das Gerät nennt.
 */
@Service
public class StringMessplan {

    public static final String AKTEUR = "system:strings";

    private static final Logger log = LoggerFactory.getLogger(StringMessplan.class);

    private final StringRepository repo;
    private final StringWerte werte;
    private final StringDienst dienst;
    private final MeasurementSelectionService selections;

    public StringMessplan(StringRepository repo, StringWerte werte, StringDienst dienst,
            MeasurementSelectionService selections) {
        this.repo = repo;
        this.werte = werte;
        this.dienst = dienst;
        this.selections = selections;
    }

    /** Der Kundenbereich im {@link TenantContext}; wirft nie je Gerät. */
    public void abgleichen(Instant jetzt) {
        if (!dienst.aktiv(TenantContext.get())) {
            return;
        }
        for (StringRepository.Komponente k : repo.alle()) {
            StringVertrag.Familie f = StringVertrag.vertrag().familie(k.familie());
            if (f == null) {
                continue;
            }
            try {
                Map<String, Integer> punkte = punkte(k, f, jetzt);
                if (!punkte.isEmpty()) {
                    var ergebnis = selections.eingaengeErgaenzen(k.deviceId(), k.entityId(), punkte, AKTEUR);
                    if (ergebnis.ausgefuehrt() || !ergebnis.ausgelassen().isEmpty()) {
                        log.info("Strings: Messplan {}: {}", k.entityId(), ergebnis);
                    }
                }
            } catch (RuntimeException e) {
                log.warn("Strings: Messplan für {} nicht abgeglichen: {}", k.entityId(), e.toString());
            }
        }
    }

    private Map<String, Integer> punkte(StringRepository.Komponente k, StringVertrag.Familie f, Instant jetzt) {
        int takt = StringVertrag.vertrag().taktS();
        Map<String, Integer> out = new LinkedHashMap<>();
        for (String zaehler : f.anzahl()) {
            out.put(zaehler, null); // Die Zählpunkte haben ihren eigenen, langsamen Katalog-Takt.
        }
        List<Integer> rohe = werte.rohe(k, f, jetzt);
        for (int n : rohe) {
            if (f.leistung() != null) {
                out.put(f.punkt(f.leistung(), n), takt);
            }
        }
        // Spannung und Strom nach der Leistung: an der Grenze des Budgets fehlt zuerst, was die Rechnung entbehrt.
        for (int n : rohe) {
            out.put(f.punkt(f.spannung(), n), takt);
            out.put(f.punkt(f.strom(), n), takt);
        }
        return out;
    }
}
