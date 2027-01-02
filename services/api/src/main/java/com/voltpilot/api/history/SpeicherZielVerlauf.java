package com.voltpilot.api.history;

import com.voltpilot.api.consumers.ConsumerAuditRepository.AuditRow;
import com.voltpilot.api.interventions.Handeingriff;
import com.voltpilot.api.web.dto.HistoryEventDto;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * „Was wurde erreicht?“ zu jedem Speicher-Ziel. Die Quelle ist das Protokoll der Eingriffe, weil die Zeile in
 * {@code device_override} nach der Uhrzeit gelöscht wird. Ein Ziel, das vorher ersetzt oder beendet wurde, hat
 * kein Ergebnis.
 */
final class SpeicherZielVerlauf {

    /** Der Wortlaut, den {@code DeviceOverrideService} protokolliert. */
    private static final Pattern GESETZT = Pattern.compile(Handeingriff.ZIEL + " (\\d+) % bis (\\S+)");
    private static final DateTimeFormatter UHR = DateTimeFormatter.ofPattern("HH:mm")
            .withZone(ZoneId.of("Europe/Berlin"));

    private SpeicherZielVerlauf() {}

    /**
     * @param protokoll die Eingriffe der Anlage, älteste zuerst
     * @param ladestand der gemessene Ladestand zur Uhrzeit, {@code null} wenn nicht gemessen
     */
    static List<HistoryEventDto> ereignisse(List<AuditRow> protokoll, Instant von, Instant bis, Instant jetzt,
            Function<Instant, BigDecimal> ladestand) {
        List<HistoryEventDto> out = new ArrayList<>();
        for (int i = 0; i < protokoll.size(); i++) {
            AuditRow zeile = protokoll.get(i);
            Matcher m = zeile.detail() == null ? null : GESETZT.matcher(zeile.detail());
            if (m == null || !m.matches()) {
                continue;
            }
            Instant ende = Instant.parse(m.group(2));
            if (ende.isBefore(von) || !ende.isBefore(bis) || ende.isAfter(jetzt)
                    || ersetzt(protokoll.subList(i + 1, protokoll.size()), zeile, ende)) {
                continue;
            }
            int soll = Integer.parseInt(m.group(1));
            BigDecimal ist = ladestand.apply(ende);
            BigDecimal gerundet = ist == null ? null : ist.setScale(0, RoundingMode.HALF_UP);
            String ergebnis = gerundet == null ? "der Ladestand zur Uhrzeit wurde nicht gemessen"
                    : gerundet.intValue() >= soll - 1 ? "erreicht (" + gerundet + " %)"
                            : "erreicht waren " + gerundet + " %";
            out.add(new HistoryEventDto("speicher-ziel", zeile.occurredAt(), ende,
                    "Speicher-Ziel " + soll + " % um " + UHR.format(ende) + ": " + ergebnis, gerundet,
                    gerundet == null ? null : "%", false, Duration.between(zeile.occurredAt(), ende).toMinutes(),
                    1, 1, List.of(new HistoryEventDto.Fact("Ziel", soll + " %"))));
        }
        return out;
    }

    /** Ein späterer Eingriff am selben Speicher oder eine Pause vor der Uhrzeit beendet das Ziel. */
    private static boolean ersetzt(List<AuditRow> spaeter, AuditRow ziel, Instant ende) {
        return spaeter.stream().anyMatch(r -> r.occurredAt().isBefore(ende)
                && (r.entityId() == null || r.entityId().equals(ziel.entityId())));
    }
}
