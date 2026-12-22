package com.voltpilot.api.consumers;

import com.voltpilot.api.command.CommandLogReader;
import com.voltpilot.api.consumers.StufenVerlaufRechnung.Art;
import com.voltpilot.api.consumers.StufenVerlaufRechnung.Herzschlag;
import com.voltpilot.api.consumers.StufenVerlaufRechnung.Stueck;
import com.voltpilot.api.consumers.StufenVerlaufRechnung.Teil;
import com.voltpilot.api.repo.ConsumerOverrideRepository;
import com.voltpilot.api.repo.ConsumerRuntimeStatusRepository;
import com.voltpilot.api.repo.ConsumerStageEventRepository;
import com.voltpilot.api.web.dto.CommandHistoryDto;
import com.voltpilot.api.web.dto.ConsumerRuntimeStatusDto;
import com.voltpilot.api.web.dto.StufenVerlaufDto;
import com.voltpilot.api.web.dto.StufenVerlaufDto.AbschnittDto;
import com.voltpilot.api.web.dto.StufenVerlaufDto.EreignisDto;
import com.voltpilot.api.web.dto.StufenVerlaufDto.Handeingriff;
import com.voltpilot.api.web.dto.StufenVerlaufDto.LueckeDto;
import com.voltpilot.api.web.dto.StufenVerlaufDto.TagDto;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die LESESEITE des Stufen-Verlaufs eines Heizstabs: {@code GET /sites/{siteId}/consumers/{id}/verlauf}. Sie
 * sammelt die gespeicherten Zeilen, die Handeingriffe und Einstellungen ({@code consumer_audit_event},
 * {@code consumer_override}) und das Befehlsprotokoll und legt sie über Berliner Tage; gerechnet wird in
 * {@link StufenVerlaufRechnung}.
 */
@Service
public class StufenVerlaufLeser {

    /** Der Verlauf wird so lange aufbewahrt (wie {@code rule_event}); ältere Tage gibt es nicht mehr. */
    static final int AUFBEWAHRUNG_TAGE = 90;

    private final ConsumerStageEventRepository store;
    private final ConsumerRuntimeStatusRepository status;
    private final ConsumerAuditRepository audit;
    private final ConsumerOverrideRepository overrides;
    private final CommandLogReader befehle;
    private final HeizstabGeraet heizstab;
    private final ConsumerService consumers;
    /** Die Uhr; Tests stellen sie ({@link #uhrStellen}), damit ein Tag an der Zeitumstellung reproduzierbar ist. */
    private volatile Clock clock = Clock.systemUTC();

    public StufenVerlaufLeser(ConsumerStageEventRepository store, ConsumerRuntimeStatusRepository status,
            ConsumerAuditRepository audit, ConsumerOverrideRepository overrides, CommandLogReader befehle,
            HeizstabGeraet heizstab, ConsumerService consumers) {
        this.store = store;
        this.status = status;
        this.audit = audit;
        this.overrides = overrides;
        this.befehle = befehle;
        this.heizstab = heizstab;
        this.consumers = consumers;
    }

    public void uhrStellen(Clock uhr) {
        this.clock = uhr;
    }

    /**
     * @param tag  der letzte Tag des Fensters ({@code YYYY-MM-DD}, Berliner Kalendertag); null = heute
     * @param tage 1 (der Tag) oder 7 (die sieben Tage bis einschließlich {@code tag}); null = 1
     */
    public StufenVerlaufDto lies(UUID siteId, UUID entityId, String tag, Integer tage) {
        ConsumerService.ConsumerDto verbraucher = consumers.get(siteId, entityId); // 404 für einen fremden/unbekannten
        if (!HeizstabGeraet.gemeint(verbraucher.type())) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Dieser Verbraucher hat keinen Stufen-Verlauf.");
        }
        int anzahl = tage == null ? 1 : tage;
        if (anzahl != 1 && anzahl != 7) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "tage ist 1 oder 7.");
        }
        Instant jetzt = clock.instant();
        LocalDate heute = jetzt.atZone(StufenVerlaufRechnung.ZONE).toLocalDate();
        LocalDate letzter;
        try {
            letzter = tag == null || tag.isBlank() ? heute : LocalDate.parse(tag);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "tag ist ein Datum (JJJJ-MM-TT).");
        }
        if (letzter.isAfter(heute)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Der Tag liegt in der Zukunft.");
        }
        List<LocalDate> tageListe = StufenVerlaufRechnung.tage(letzter, anzahl);
        if (tageListe.get(0).isBefore(heute.minusDays(AUFBEWAHRUNG_TAGE))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Der Verlauf wird " + AUFBEWAHRUNG_TAGE + " Tage aufbewahrt.");
        }
        Instant von = StufenVerlaufRechnung.tagesbeginn(tageListe.get(0));
        Instant bis = StufenVerlaufRechnung.tagesbeginn(letzter.plusDays(1));

        Map<String, Object> menge = heizstab.menge(siteId, entityId);
        List<Integer> kanaele = menge == null ? null : HeizstabAusgaenge.ausgaenge(menge);
        List<Double> kw = leistungen(menge);
        int phasenAnzahl = kanaele == null ? 0 : kanaele.size();

        var herzschlag = status.forEntity(siteId, entityId).orElse(null);
        Herzschlag zuletzt = herzschlag == null ? null
                : new Herzschlag(herzschlag.reportedAt(), herzschlag.stufeEnergieKwhHeute());
        Instant seit = store.aufzeichnungSeit(entityId).orElse(null);

        List<Stueck> stuecke = StufenVerlaufRechnung.stuecke(store.standVor(entityId, von).orElse(null),
                store.imFenster(entityId, von, bis), von, bis, jetzt, zuletzt);

        List<EreignisDto> alleEreignisse = new ArrayList<>(ereignisseAus(siteId, entityId, von, bis));
        CommandHistoryDto protokoll = befehle.forSite(siteId, entityId, von, bis);
        protokoll.entries().forEach(e -> alleEreignisse.add(new EreignisDto(e.startedAt(), e.endedAt(), "befehl",
                "befehlsprotokoll", e.mode(), e.verdict())));
        store.deckelVermerke(entityId, von, bis).forEach(r -> alleEreignisse.add(
                new EreignisDto(r.occurredAt(), null, "gedeckelt", "verlauf", null, null)));
        alleEreignisse.sort(Comparator.comparing(EreignisDto::zeit, Comparator.nullsLast(Comparator.naturalOrder())));

        List<TagDto> tageDtos = new ArrayList<>();
        List<Teil> alleTeile = new ArrayList<>();
        for (LocalDate t : tageListe) {
            Instant tv = StufenVerlaufRechnung.tagesbeginn(t);
            Instant tb = StufenVerlaufRechnung.tagesbeginn(t.plusDays(1));
            int minuten = (int) java.time.Duration.between(tv, tb).toMinutes();
            List<Teil> teile = new ArrayList<>();
            for (Stueck s : stuecke) {
                Teil teil = StufenVerlaufRechnung.zuschneiden(s, tv, tb);
                if (teil != null) {
                    teile.add(teil);
                }
            }
            if (t.equals(heute) && herzschlag != null) {
                teile = StufenVerlaufRechnung.heuteAbgleichen(teile, herzschlag.stufeEnergieKwhHeute());
            }
            List<AbschnittDto> abschnitte = new ArrayList<>();
            List<LueckeDto> luecken = new ArrayList<>();
            for (Teil teil : teile) {
                if (teil.art() == Art.AKTIV) {
                    abschnitte.add(StufenVerlaufRechnung.abschnitt(teil, tv, minuten));
                } else if (teil.art() == Art.BOX_STILL || teil.art() == Art.UNBEKANNT) {
                    luecken.add(StufenVerlaufRechnung.luecke(teil, tv, minuten));
                }
            }
            List<EreignisDto> ereignisse = alleEreignisse.stream()
                    .filter(e -> e.zeit() != null && !e.zeit().isBefore(tv) && e.zeit().isBefore(tb)).toList();
            boolean aufgezeichnet = seit != null && seit.isBefore(tb);
            tageDtos.add(new TagDto(t.toString(), tv, tb, minuten / 60, minuten, aufgezeichnet, abschnitte, luecken,
                    ereignisse, StufenVerlaufRechnung.summen(teile, phasenAnzahl, kw)));
            alleTeile.addAll(teile);
        }
        var aktiv = overrides.active(siteId, entityId).orElse(null);
        Handeingriff hand = aktiv == null ? null : new Handeingriff(aktiv.kind(), aktiv.targetCommand(), aktiv.endsAt(),
                aktiv.targetOutputs() == null ? null : aktiv.targetOutputs().stream()
                        .map(ch -> kanaele == null ? ch + 1 : kanaele.indexOf(ch) + 1).filter(p -> p > 0).toList());
        return new StufenVerlaufDto(entityId, von, bis, seit, phasenAnzahl, kw, tageDtos,
                StufenVerlaufRechnung.summen(alleTeile, phasenAnzahl, kw), hand,
                herzschlag == null ? null : herzschlag.stufeEnergieKwhHeute(), protokoll.truncated());
    }

    private List<EreignisDto> ereignisseAus(UUID siteId, UUID entityId, Instant von, Instant bis) {
        List<EreignisDto> out = new ArrayList<>();
        for (ConsumerAuditRepository.AuditRow r : audit.imFenster(siteId, entityId, von, bis)) {
            String art = switch (r.eventType()) {
                case "override_started" -> "hand_an";
                case "override_stopped" -> "hand_aus";
                case "override_cleared" -> "zurueck_zu_smart";
                case "paused" -> "pause";
                case "resumed" -> "fortgesetzt";
                case "policy_saved", "policy_activated", "policy_deactivated" -> "einstellung";
                default -> null;
            };
            if (art != null) {
                out.add(new EreignisDto(r.occurredAt(), null, art, "audit", r.eventType(), null));
            }
        }
        return out;
    }

    /** Die Nennleistung je Phase in Phasenfolge ({@code output_kw}); null, wenn nicht für jede Phase bekannt. */
    private static List<Double> leistungen(Map<String, Object> menge) {
        if (menge == null || !(menge.get("output_kw") instanceof List<?> l)) {
            return null;
        }
        List<Double> out = new ArrayList<>();
        for (Object o : l) {
            if (!(o instanceof Number n)) {
                return null;
            }
            out.add(n.doubleValue());
        }
        return out;
    }
}
