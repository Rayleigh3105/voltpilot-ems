package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.geraetesuche.KlopftAn;
import com.voltpilot.api.geraetesuche.KlopftAnSpeicher;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.ocpp.OcppRepository;
import com.voltpilot.api.repo.DeviceChargerStatusRepository;
import com.voltpilot.api.web.dto.SiteChargingDto;
import com.voltpilot.api.verbraucher.SteuerartProjektion;
import com.voltpilot.api.verbraucher.VerbraucherService;
import com.voltpilot.api.web.dto.OcppDto;
import com.voltpilot.api.web.dto.VerbraucherDto;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * Der {@code ladepunkt}-Leser (Konzept „Ein Ort fürs Laden" e1, Scheibe 4, §4/§9, E6 = A): die
 * Wertequelle „Ladepunkt" der Überwachung - zwei Meldungen ab Werk EINGESCHALTET
 * ({@code wallbox_meldet_sich_nicht}, {@code ziel_wird_knapp}) und zwei wählbare
 * ({@code auto_angesteckt}, {@code ladung_fertig}). Bezug: die Anlage, wie {@code box.erreichbar} -
 * mehrere Ladepunkte an einer Anlage fassen die einzelnen Feld-Methoden selbst zu EINEM Urteil
 * (der auffälligste Zustand gewinnt, dasselbe Vorbild wie {@code ErzeugerWerteLeser#zusammen}).
 *
 * <p>Liest GENAU die Flächen, die auch das Portal zeigt: {@link OcppRepository#stations} für den
 * Stecker-Zustand, {@link VerbraucherService#forSite} für die Steuerart samt Ladeziel (wie
 * {@code api.siteVerbraucher}) und für {@code wallbox_meldet_sich_nicht} die Zeilen von
 * {@link DeviceChargerStatusRepository#forSite} (wie {@code api.siteChargers}): nur sie führen jede Wallbox, die
 * die Box meldet, auch eine, die sich an dieser Box noch nie meldete - nie eine eigene Abfrage.
 *
 * <p><b>{@code ziel_wird_knapp} ist eine bewusst EINFACHE Annäherung, keine Simulation</b>
 * (Konzept §9 "Offene Annahmen"): die volle Vorschau-Rechnung des Portals (`ladeVorschau.ts`,
 * PV/Preis/Speicher/Vorrang) hat auf dem Server keine Entsprechung und würde eine eigene, fehleranfällige
 * zweite Zahlenwelt neben der Vorschau bauen. Diese Meldung prüft stattdessen nur: ein Ladeziel mit
 * Uhrzeit ist gesetzt, ein Auto steckt, es lädt gerade NICHT (Stecker-Zustand ungleich "Charging"), und
 * die Frist liegt höchstens {@link #KNAPP_FENSTER} entfernt - "die Zeit wird knapp, und gerade fließt
 * nichts dorthin", nie eine geschätzte Restmenge. Das hält die Meldung ohne Doppel-Buchführung der
 * Energiebilanz und ohne eigene kWh-Schätzung aus einer laufenden Sitzung (die auch
 * {@code OcppTransactionEconomicsService} bewusst vermeidet - "nie aus einer laufenden Sitzung").
 */
@Component
public class LadepunktWerteLeser implements WerteLeser {

    static final String FELD_WALLBOX_MELDET_SICH_NICHT = "wallbox_meldet_sich_nicht";
    static final String FELD_ZIEL_WIRD_KNAPP = "ziel_wird_knapp";
    static final String FELD_AUTO_ANGESTECKT = "auto_angesteckt";
    static final String FELD_LADUNG_FERTIG = "ladung_fertig";

    public static final String ERREICHBAR = "erreichbar";
    public static final String NICHT_ERREICHBAR = "nicht_erreichbar";
    public static final String REICHT = "reicht";
    public static final String KNAPP = "knapp";
    public static final String ANGESTECKT = "angesteckt";
    public static final String NICHT_ANGESTECKT = "nicht_angesteckt";
    public static final String LAEDT = "laedt";
    public static final String FERTIG = "fertig";

    /** Nur innerhalb dieses Fensters vor der Frist gilt "knapp" (§9: keine Vorhersage lange vorher). */
    static final java.time.Duration KNAPP_FENSTER = java.time.Duration.ofHours(2);

    /** Stecker-Zustände, die ein angestecktes Auto bedeuten (OCPP `ocpp_connector_state.status`). */
    private static final List<String> ANGESTECKT_ZUSTAENDE = List.of(
            "Preparing", "Charging", "SuspendedEV", "SuspendedEVSE", "Finishing");

    private final OcppRepository ocpp;
    private final VerbraucherService verbraucher;
    private final DeviceChargerStatusRepository chargers;
    private final KlopftAnSpeicher klopftAn;

    public LadepunktWerteLeser(OcppRepository ocpp, VerbraucherService verbraucher,
            DeviceChargerStatusRepository chargers, KlopftAnSpeicher klopftAn) {
        this.ocpp = ocpp;
        this.verbraucher = verbraucher;
        this.chargers = chargers;
        this.klopftAn = klopftAn;
    }

    /** Hat die Anlage mindestens eine Ladesäule (Grundlage der Aussaat ab Werk)? */
    public boolean hatLadepunkt(UUID anlageId) {
        return !ocpp.stations(anlageId).isEmpty();
    }

    @Override
    public Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
        if (!"anlage".equals(bezug.art())) {
            return Lesung.unbekannt();
        }
        String feld = eintrag.leser().feld();
        if (FELD_WALLBOX_MELDET_SICH_NICHT.equals(feld)) {
            return wallboxMeldetSichNicht(bezug.id(), bezug.ding(), jetzt);
        }
        String nur = bezug.ding() == null ? null : Dinge.kennung(bezug.ding());
        List<OcppDto.Station> stationen = ocpp.stations(bezug.id()).stream()
                .filter(s -> nur == null || nur.equals(s.chargePointId())).toList();
        if (stationen.isEmpty()) {
            return Lesung.unbekannt();
        }
        return switch (feld) {
            case FELD_AUTO_ANGESTECKT -> autoAngesteckt(stationen);
            case FELD_LADUNG_FERTIG -> ladungFertig(stationen);
            case FELD_ZIEL_WIRD_KNAPP -> zielWirdKnapp(bezug.id(), stationen, jetzt);
            default -> throw new IllegalArgumentException("LadepunktWerteLeser: unbekanntes Feld '" + feld + "'");
        };
    }

    /**
     * Jede Wallbox für sich (VOE-261): ein Urteil über die, die sich schon einmal an dieser Anlage meldete - an
     * irgendeiner Box, auch einer ausgebauten. Eine Wallbox, die sich nirgends je meldete, bleibt unbekannt und
     * schweigt die anderen nicht mehr; ist keine einzige urteilbar, ist das Ganze unbekannt. Der schlechteste Fall
     * gewinnt, dieselbe Toleranz wie {@code box.erreichbar}. Die Wallboxen kommen aus den Zeilen, die die
     * installierten Boxen melden: eine zurückgenommene oder übernommene Kennung steht dort nicht mehr.
     */
    private Lesung wallboxMeldetSichNicht(UUID anlageId, String ding, Instant jetzt) {
        List<SiteChargingDto.ChargePointDto> alle = chargers.forSite(anlageId).chargers();
        List<SiteChargingDto.ChargePointDto> punkte = ding == null ? alle : alle.stream()
                .filter(p -> Dinge.kennung(ding).equals(p.chargePointId())).toList();
        SiteChargingDto.ChargePointDto schlechtester = null;
        Instant juengster = null;
        List<String> ausgefallen = new java.util.ArrayList<>();
        for (SiteChargingDto.ChargePointDto p : punkte) {
            if (p.lastContactAt() == null) {
                continue; // nirgends je gesehen: unbekannt, nicht „nicht erreichbar“
            }
            if (jetzt.getEpochSecond() - p.lastContactAt().getEpochSecond()
                    > com.voltpilot.api.uems.ZustandAbleitung.TOLERANZ_MINDESTENS_S) {
                ausgefallen.add(p.chargePointId());
                if (juengster == null || p.lastContactAt().isAfter(juengster)) {
                    juengster = p.lastContactAt();
                }
            }
            if (schlechtester == null || p.lastContactAt().isBefore(schlechtester.lastContactAt())) {
                schlechtester = p;
            }
        }
        if (schlechtester == null) {
            return Lesung.unbekannt();
        }
        if (ausgefallen.isEmpty()) {
            return Lesung.zustand(ERREICHBAR, schlechtester.lastContactAt());
        }
        String anklopfend = anklopfend(schlechtester);
        DeviceChargerStatusRepository.LanWechsel lan = lanWechsel(schlechtester);
        return Lesung.ausfall(NICHT_ERREICHBAR,
                satz(schlechtester, alle.size() == 1, anklopfend, ausgefallen.size() - 1, lan),
                new Ausfall(schlechtester.lastContactAt(), juengster, List.copyOf(ausgefallen),
                        anklopfend != null || schlechtester.boxSwapAt() != null || lan != null));
    }

    /** Was aus den Wallboxen einer offenen Meldung geworden ist. */
    enum Rueckkehr { GEMELDET, ENTFERNT, OFFEN }

    /**
     * Nur eine Meldung der Wallbox nach dem Auslösen ist eine Rückkehr. Ohne Zeile an irgendeiner Box ist sie entfernt;
     * steht sie nur noch an einer ausgebauten Box, ist nichts entschieden. Eine Meldung ohne gespeicherte Kennungen
     * zählt jede Wallbox der Anlage.
     */
    Rueckkehr rueckkehr(UUID anlageId, List<String> kennungen, Instant ausgeloestAm) {
        java.util.Set<String> vorhanden = new java.util.HashSet<>(chargers.chargePointIdsOfSite(anlageId));
        for (SiteChargingDto.ChargePointDto p : chargers.forSite(anlageId).chargers()) {
            boolean gemeint = kennungen.isEmpty() || kennungen.contains(p.chargePointId())
                    || p.formerIds().stream().anyMatch(kennungen::contains);
            if (gemeint && p.lastContactAt() != null && p.lastContactAt().isAfter(ausgeloestAm)) {
                return Rueckkehr.GEMELDET;
            }
            vorhanden.addAll(p.formerIds());
        }
        boolean entfernt = kennungen.isEmpty() ? vorhanden.isEmpty()
                : kennungen.stream().noneMatch(vorhanden::contains);
        return entfernt ? Rueckkehr.ENTFERNT : Rueckkehr.OFFEN;
    }

    /** Die Kennung, die an der Box dieser Wallbox gerade anklopft (die zuletzt gesehene); sonst null. */
    private String anklopfend(SiteChargingDto.ChargePointDto p) {
        UUID mandant = com.voltpilot.api.tenant.TenantContext.get();
        if (mandant == null || p.deviceId() == null) {
            return null;
        }
        List<KlopftAn.Eintrag> liste = klopftAn.lesen(mandant, p.deviceId(), List.of(), Instant.now());
        return liste == null ? null : liste.stream()
                .max(java.util.Comparator.comparing(KlopftAn.Eintrag::zuletzt))
                .map(KlopftAn.Eintrag::chargePointId).orElse(null);
    }

    /**
     * Der Wechsel der Box-Adresse nach dem letzten Kontakt der Wallbox, sonst null: dann zeigt die Wallbox noch auf
     * die alte Adresse.
     */
    private DeviceChargerStatusRepository.LanWechsel lanWechsel(SiteChargingDto.ChargePointDto p) {
        if (p.deviceId() == null || p.lastContactAt() == null) {
            return null;
        }
        return chargers.lanWechsel(p.deviceId()).filter(w -> w.am().isAfter(p.lastContactAt())).orElse(null);
    }

    /**
     * Der Satz der Meldung: die Wallbox beim Namen und die Ursache in der Reihenfolge des Konzepts - eine andere
     * Kennung klopft an („Ja, übernehmen“), sonst ein Boxtausch nach dem letzten Kontakt (neue Adresse eintragen),
     * sonst Strom und Netzwerk.
     */
    static String satz(SiteChargingDto.ChargePointDto p, boolean einzige, String anklopfend, int weitere,
            DeviceChargerStatusRepository.LanWechsel lan) {
        ZoneId zone = HistoryRange.ZONE;
        String name = p.label() != null && !p.label().isBlank() ? p.label()
                : einzige ? "Die Wallbox" : "Wallbox " + p.chargePointId();
        String satz;
        if (anklopfend != null) {
            satz = name + " meldet sich nicht unter ihrer Kennung, aber eine Wallbox klopft mit der Kennung "
                    + anklopfend + " an. Ist das diese Wallbox, übernehmen Sie die Kennung bei der Wallbox.";
        } else if (p.boxSwapAt() != null) {
            satz = name + " kennt die neue Box noch nicht. Tragen Sie in der Wallbox die Adresse der neuen Box ein.";
        } else if (lan != null) {
            satz = name + " kennt die neue Adresse Ihrer Box nicht: Die Box hat am "
                    + TAG.format(lan.am().atZone(zone)) + " die Adresse im Heimnetz von " + ohnePort(lan.vorher())
                    + " auf " + ohnePort(lan.jetzt()) + " gewechselt. Tragen Sie in der Wallbox die neue Adresse ein.";
        } else {
            satz = name + " hat sich zuletzt am " + ZEIT.format(p.lastContactAt().atZone(zone)) + " gemeldet. Prüfen Sie, "
                    + "ob die Wallbox Strom hat und mit dem Netzwerk verbunden ist.";
        }
        if (weitere > 0) {
            satz += weitere == 1 ? " Eine weitere Wallbox meldet sich ebenfalls nicht."
                    : " " + weitere + " weitere Wallboxen melden sich ebenfalls nicht.";
        }
        return satz;
    }

    /** Die Box meldet ihre Adresse samt Port der lokalen Oberfläche; für OCPP zählt nur der Host. */
    private static String ohnePort(String host) {
        int i = host == null ? -1 : host.lastIndexOf(':');
        return i > 0 && host.indexOf(':') == i ? host.substring(0, i) : host;
    }

    private static final java.time.format.DateTimeFormatter TAG =
            java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy", java.util.Locale.GERMANY);
    private static final java.time.format.DateTimeFormatter ZEIT =
            java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy 'um' HH:mm 'Uhr'", java.util.Locale.GERMANY);

    private Lesung autoAngesteckt(List<OcppDto.Station> stationen) {
        boolean angesteckt = stationen.stream().flatMap(s -> s.connectors().stream())
                .anyMatch(c -> ANGESTECKT_ZUSTAENDE.contains(c.status()));
        return Lesung.zustand(angesteckt ? ANGESTECKT : NICHT_ANGESTECKT, null);
    }

    /** "Finishing" (OCPP: fertig geladen, Auto steckt noch) schlägt "Charging" schlägt sonst nicht angesteckt. */
    private Lesung ladungFertig(List<OcppDto.Station> stationen) {
        List<String> zustaende = stationen.stream().flatMap(s -> s.connectors().stream())
                .map(OcppDto.ConnectorState::status).toList();
        if (zustaende.contains("Finishing")) {
            return Lesung.zustand(FERTIG, null);
        }
        if (zustaende.stream().anyMatch(ANGESTECKT_ZUSTAENDE::contains)) {
            return Lesung.zustand(LAEDT, null);
        }
        return Lesung.zustand(NICHT_ANGESTECKT, null);
    }

    private Lesung zielWirdKnapp(UUID anlageId, List<OcppDto.Station> stationen, Instant jetzt) {
        VerbraucherDto v = verbraucher.forSite(anlageId);
        boolean ladendesAutoOhneFrist = false;
        for (VerbraucherDto.Eintrag e : v.verbraucher()) {
            if (e.chargePointId() == null || e.steuerart() == null
                    || !SteuerartProjektion.ZIEL_BIS_UHRZEIT.equals(e.steuerart().ziel())
                    || e.steuerart().zielFenster() == null || e.steuerart().zielFenster().bis() == null) {
                continue;
            }
            boolean steckt = stationen.stream().filter(s -> e.chargePointId().equals(s.chargePointId()))
                    .flatMap(s -> s.connectors().stream())
                    .anyMatch(c -> ANGESTECKT_ZUSTAENDE.contains(c.status()));
            if (!steckt) {
                continue;
            }
            boolean laedt = stationen.stream().filter(s -> e.chargePointId().equals(s.chargePointId()))
                    .flatMap(s -> s.connectors().stream())
                    .anyMatch(c -> "Charging".equals(c.status()));
            ladendesAutoOhneFrist = true;
            if (laedt) {
                continue; // es fließt etwas Richtung Ziel - nicht "knapp"
            }
            Instant frist = naechsteFrist(e.steuerart().zielFenster().bis(), jetzt);
            if (frist != null && !jetzt.isAfter(frist) && !frist.isAfter(jetzt.plus(KNAPP_FENSTER))) {
                return Lesung.zustand(KNAPP, jetzt);
            }
        }
        return ladendesAutoOhneFrist ? Lesung.zustand(REICHT, jetzt) : Lesung.unbekannt();
    }

    /** Die nächste Uhrzeit `hhmm` ab {@code jetzt} (heute, sonst morgen) - wie `naechsteUhrzeit` im Portal. */
    private static Instant naechsteFrist(String hhmm, Instant jetzt) {
        LocalTime zeit;
        try {
            zeit = LocalTime.parse(hhmm);
        } catch (DateTimeParseException ex) {
            return null;
        }
        ZoneId zone = HistoryRange.ZONE;
        ZonedDateTime heute = jetzt.atZone(zone).toLocalDate().atTime(zeit).atZone(zone);
        return (heute.toInstant().isBefore(jetzt) ? heute.plusDays(1) : heute).toInstant();
    }
}
