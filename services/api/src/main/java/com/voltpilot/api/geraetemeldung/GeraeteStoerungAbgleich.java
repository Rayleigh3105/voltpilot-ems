package com.voltpilot.api.geraetemeldung;

import com.voltpilot.api.geraetemeldung.GeraeteStoerungVertrag.Wort;
import com.voltpilot.api.kundenbereich.BeendeteKundenbereiche;
import com.voltpilot.api.measurement.MeasurementCatalog;
import com.voltpilot.api.measurement.MeasurementCatalogFamilies;
import com.voltpilot.api.measurement.MeasurementSelectionRepository;
import com.voltpilot.api.measurement.MeasurementSelectionService;
import com.voltpilot.api.tenant.TenantContext;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Legt die Stör- und Zustandswörter ({@code docs/contracts/v2/geraete-stoerung.md}) in den Messplan jeder Komponente,
 * deren Familie die Box dafür liest. Nur lesend: die Box schreibt nichts an den Wechselrichter.
 *
 * <p>Nur eine Komponente, die schon eine Auswahl hat, bekommt Wörter dazu ({@link
 * MeasurementSelectionService#punkteErgaenzen}); eine Abwahl von Hand bleibt stehen, und der Plan bleibt unter der
 * weichen Grenze von 120 Werten je Minute. Bei SunSpec kennt der Server die Modelle der Box nicht (sie erkennt sie
 * selbst): es gibt nur die Wörter der Modelle, aus denen die Box schon einen Punkt der Komponente angenommen hat.
 */
@Service
public class GeraeteStoerungAbgleich {

    private static final Logger log = LoggerFactory.getLogger(GeraeteStoerungAbgleich.class);
    private static final Pattern SUNSPEC_MODELL = Pattern.compile("^sunspec\\.model_(\\d+)\\.");

    private static final Set<String> ANGENOMMEN = Set.of("applied", "first_sample");

    /** Eine Komponente an einer eingebauten Box mit ihrer Familie. */
    public record Kandidat(UUID tenantId, UUID siteId, UUID entityId, UUID deviceId, String familie) {}

    private final JdbcTemplate adminJdbc;
    private final MeasurementSelectionService selections;
    private final MeasurementSelectionRepository auswahl;
    private final MeasurementCatalog catalog;

    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    public GeraeteStoerungAbgleich(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc,
            MeasurementSelectionService selections, MeasurementSelectionRepository auswahl,
            MeasurementCatalog catalog) {
        this.adminJdbc = adminJdbc;
        this.selections = selections;
        this.auswahl = auswahl;
        this.catalog = catalog;
    }

    /** Ein Lauf über alle Komponenten. Wirft nie: eine Komponente, die scheitert, hält die übrigen nicht auf. */
    public int lauf() {
        int ergaenzt = 0;
        for (Kandidat k : kandidaten()) {
            if (beendete.beendet(k.tenantId())) {
                continue;
            }
            TenantContext.set(k.tenantId());
            try {
                ergaenzt += abgleichen(k).size();
            } catch (RuntimeException e) {
                log.warn("Störungswörter nicht abgeglichen: entity={} {}", k.entityId(), e.toString());
            } finally {
                TenantContext.clear();
            }
        }
        return ergaenzt;
    }

    /**
     * Alle Komponenten mit einer Familie, zu der der Vertrag Wörter kennt, an einer eingebauten Box, und die
     * Anlagensteuerungen, deren Box ihre Datenquelle jetzt liest (Motorwörter).
     */
    public List<Kandidat> kandidaten() {
        Set<String> familien = GeraeteStoerungVertrag.vertrag().woerter().stream().map(Wort::katalogFamilie)
                .map(f -> f.startsWith("sunspec.") ? "sunspec" : f).collect(Collectors.toCollection(java.util.TreeSet::new));
        familien.add("sunspec_live");
        boolean motor = familien.remove(GeraeteMeldungenRepository.MOTOR_FAMILIE);
        List<Kandidat> out = new ArrayList<>();
        if (!familien.isEmpty()) {
            String in = String.join(",", java.util.Collections.nCopies(familien.size(), "?"));
            out.addAll(adminJdbc.query("""
                    SELECT b.tenant_id, b.site_id, b.id, b.device_id, b.family
                      FROM measurement_point b
                      JOIN device d ON d.id = b.device_id AND d.ausgebaut_am IS NULL
                     WHERE b.family IN (%s)
                     ORDER BY b.site_id, b.id
                    """.formatted(in), (rs, n) -> new Kandidat(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                    rs.getObject(3, UUID.class), rs.getObject(4, UUID.class), rs.getString(5)), familien.toArray()));
        }
        if (motor) {
            out.addAll(adminJdbc.query(GeraeteMeldungenRepository.ANLAGENSTEUERUNG_MIT_BOX + " ORDER BY m.site_id, m.id",
                    (rs, n) -> new Kandidat(rs.getObject("tenant_id", UUID.class), rs.getObject("site_id", UUID.class),
                            rs.getObject("entity_id", UUID.class), rs.getObject("device_id", UUID.class),
                            GeraeteMeldungenRepository.MOTOR_FAMILIE)));
        }
        return out;
    }

    /** Die Wörter, die zu einer Komponente gehören; {@code modelle}: die SunSpec-Modelle, die die Box an ihr angenommen hat. */
    public static List<Wort> woerterFuer(Set<String> katalogFamilien, Set<String> modelle) {
        List<Wort> out = new ArrayList<>();
        for (Wort w : GeraeteStoerungVertrag.vertrag().woerter()) {
            if (!katalogFamilien.contains(w.katalogFamilie())) {
                continue;
            }
            Matcher m = SUNSPEC_MODELL.matcher(w.punkt());
            if (m.find() && !modelle.contains(m.group(1))) {
                continue;
            }
            out.add(w);
        }
        return out;
    }

    /** Eine Komponente, unter ihrem gesetzten Mandanten: die ergänzten Punkte. */
    public List<String> abgleichen(Kandidat k) {
        Set<String> katalogFamilien = MeasurementCatalogFamilies.expand(Set.of(k.familie()), catalog.families());
        List<MeasurementSelectionRepository.Row> imPlan = auswahl.current(k.deviceId()).stream()
                .filter(r -> k.entityId().equals(r.entityId())).toList();
        // Eine Planzeile ist nur ein Wunsch: ein Modell, das das Gerät nicht hat, lehnt die Box ab, und dessen Wörter
        // blieben für immer ungelesen ("Stand unbekannt").
        // Angenommen heißt beides: den ersten gespeicherten Wert führt der Writer als eigenen Stand weiter.
        Set<String> modelle = imPlan.stream()
                .filter(r -> r.enabled() && ANGENOMMEN.contains(r.applyStatus()))
                .map(r -> SUNSPEC_MODELL.matcher(r.pointKey()))
                .filter(Matcher::find).map(m -> m.group(1)).collect(Collectors.toSet());
        // Wie bei SunSpec: nur Motoren, deren Block die Komponente schon liest (die Anzahl nennt der Kopf des Bilds).
        Map<String, Integer> punkte = new java.util.LinkedHashMap<>();
        GeraeteStoerungVertrag vertrag = GeraeteStoerungVertrag.vertrag();
        for (Wort w : woerterFuer(katalogFamilien, modelle)) {
            if (!w.vorlage()) {
                punkte.put(w.punkt(), w.taktS());
                continue;
            }
            String anfang = w.punkt().substring(0, w.punkt().indexOf("[*]") + 1);
            Set<Integer> bloecke = imPlan.stream().map(MeasurementSelectionRepository.Row::pointKey)
                    .filter(p -> p.startsWith(anfang)).map(GeraeteStoerungVertrag::block)
                    .filter(java.util.Objects::nonNull).collect(Collectors.toCollection(java.util.TreeSet::new));
            for (int block : bloecke) {
                if (block >= 1 && block <= w.hoechstens()) {
                    punkte.put(w.punktFuer(block), w.taktS());
                    if (vertrag.zuordnung() != null && vertrag.zuordnung().katalogFamilie().equals(w.katalogFamilie())) {
                        punkte.put(vertrag.zuordnung().punktFuer(block), vertrag.zuordnung().taktS());
                    }
                }
            }
        }
        if (punkte.isEmpty()) {
            return List.of();
        }
        return selections.punkteErgaenzen(k.deviceId(), k.entityId(), punkte,
                MeasurementSelectionService.GERAETE_STOERUNG_AKTEUR).gewaehlt();
    }
}
