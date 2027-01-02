package com.voltpilot.api.hochlast;

import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.ueberwachung.AnlagenflussWerteLeser;
import com.voltpilot.api.repo.ControlStatusRepository;
import com.voltpilot.api.uems.BoxFaehigkeiten;
import com.voltpilot.api.web.dto.ControlStatusDto;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Das Betriebsmodell „Hochlastzeiten meiden“: ob es sich einschalten lässt, die Fenster mit ihrer Grenze (die der
 * Optimierer an die Box gibt) und was Cockpit, Verlauf und Fristen daraus lesen. Alle Aufrufe laufen im Mandanten der
 * Anlage.
 */
@Service
public class HochlastBetriebService {

    public static final String VORAUSSETZUNG_UHRZEITEN = "hochlast-uhrzeiten";
    public static final String VORAUSSETZUNG_ABSTAND = "hochlast-abstand";
    public static final String VORAUSSETZUNG_SPEICHER = "speicher-fahrplan";
    public static final String VORAUSSETZUNG_BOX = "box-bezugsgrenze";
    public static final String VORAUSSETZUNG_FREIGABE = "hochlast-freigabe";

    private static final String BOX_FAEHIGKEIT = "bezugsgrenze_zeitfenster";
    /** Weiter als die 14 Tage, die der Optimierer an die Box gibt: ein ausgefallener Lauf lässt keine Lücke. */
    static final int VORLAUF_TAGE = 21;
    /** Ohne gepflegte Werte gilt dieselbe Vorgabe wie im Optimierer ({@code domain.py}). */
    private static final double SOC_MIN_PCT = 5;
    private static final double SOC_MAX_PCT = 95;
    private static final double WIRKUNGSGRAD_PCT = 92;

    private final HochlastBetriebRepository repo;
    private final HochlastzeitenService zeiten;
    private final AnlagenflussWerteLeser anlagenfluss;
    private final ModulSperre module;
    private static final String ANWENDUNG = "atypische-netznutzung";
    private final ControlStatusRepository steuerung;
    private final BoxFaehigkeiten boxen;
    private final Clock uhr;

    @Autowired
    public HochlastBetriebService(HochlastBetriebRepository repo, HochlastzeitenService zeiten,
            AnlagenflussWerteLeser anlagenfluss, ControlStatusRepository steuerung, BoxFaehigkeiten boxen,
            ModulSperre module) {
        this(repo, zeiten, anlagenfluss, steuerung, boxen, module, Clock.systemUTC());
    }

    HochlastBetriebService(HochlastBetriebRepository repo, HochlastzeitenService zeiten,
            AnlagenflussWerteLeser anlagenfluss, ControlStatusRepository steuerung, BoxFaehigkeiten boxen,
            ModulSperre module, Clock uhr) {
        this.module = module;
        this.repo = repo;
        this.zeiten = zeiten;
        this.anlagenfluss = anlagenfluss;
        this.steuerung = steuerung;
        this.boxen = boxen;
        this.uhr = uhr;
    }

    /** Je Voraussetzung, ob sie erfüllt ist; ohne Veröffentlichung oder Messjahr ist auch der Abstand nicht belegt. */
    public Map<String, Boolean> voraussetzungen(UUID siteId) {
        HochlastzeitenService.Grundlage g = zeiten.grundlage(siteId, heute().getYear()).orElse(null);
        ControlStatusDto status = steuerung.latestForSite(siteId).orElse(null);
        Map<String, Boolean> erfuellt = new LinkedHashMap<>();
        erfuellt.put("leistungsmessung", g != null);
        erfuellt.put(VORAUSSETZUNG_UHRZEITEN, g != null && g.zeiten() != null);
        erfuellt.put(VORAUSSETZUNG_ABSTAND, g != null && grenze(siteId, g) != null);
        erfuellt.put(VORAUSSETZUNG_SPEICHER, status != null && status.controlEnabled() && status.certified()
                && repo.speicher(siteId).isPresent());
        erfuellt.put(VORAUSSETZUNG_BOX, status != null && boxen.kann(status.deviceId(), BOX_FAEHIGKEIT));
        erfuellt.put(VORAUSSETZUNG_FREIGABE, repo.freigegeben(siteId));
        return erfuellt;
    }

    public boolean eingeschaltet(UUID siteId) {
        return repo.betrieb(siteId).isPresent();
    }

    /** Hält fest, was jetzt gilt, und legt die Fenster an; ein schon laufender Betrieb behält seine Grenze. */
    @Transactional
    public void einschalten(UUID tenantId, UUID siteId) {
        if (repo.betrieb(siteId).isEmpty()) {
            LocalDate heute = heute();
            HochlastzeitenService.Grundlage g = zeiten.grundlage(siteId, heute.getYear()).orElse(null);
            BigDecimal grenze = g == null ? null : grenze(siteId, g);
            if (grenze == null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Die Grenze für die Hochlastzeiten lässt sich für diese Anlage nicht bestimmen.");
            }
            repo.speichern(tenantId, stand(siteId, heute, HochlastBetriebRegel.erstesJahr(heute), heute.getYear(),
                    grenze, g));
        }
        nachziehen(tenantId, siteId);
    }

    @Transactional
    public void ausschalten(UUID siteId) {
        repo.fensterStreichen(siteId, uhr.instant());
        repo.beenden(siteId);
    }

    /**
     * Schreibt die Fenster der nächsten {@link #VORLAUF_TAGE} Tage neu. Ohne Freigabe oder ohne Veröffentlichung für
     * ein Jahr entstehen keine. Im neuen Jahr wird die Grenze aus dem Vorjahr neu bestimmt; reicht der Speicher dafür
     * nicht, gilt die bisherige weiter.
     */
    @Transactional
    public void nachziehen(UUID tenantId, UUID siteId) {
        HochlastBetriebRepository.Betrieb b = repo.betrieb(siteId).orElse(null);
        if (b == null) {
            return;
        }
        Instant jetzt = uhr.instant();
        // Endet das Modul, geht die Grenze mit ihm, so wie bei zurückgenommener Freigabe.
        if (!repo.freigegeben(siteId) || module.fehlendesModulAnwendung(tenantId, ANWENDUNG).isPresent()) {
            repo.fensterStreichen(siteId, jetzt);
            return;
        }
        LocalDate heute = heute();
        BigDecimal grenze = b.grenzeKw();
        if (b.jahr() < heute.getYear()) {
            HochlastzeitenService.Grundlage g = zeiten.grundlage(siteId, heute.getYear()).orElse(null);
            BigDecimal neu = g == null ? null : grenze(siteId, g);
            if (neu != null) {
                grenze = neu;
                repo.speichern(tenantId, stand(siteId, b.seit(), b.erstesJahr(), heute.getYear(), neu, g));
            }
        }
        repo.fensterStreichen(siteId, jetzt);
        Map<Integer, List<Fenster>> jeJahr = new HashMap<>();
        for (LocalDate tag = heute; !tag.isAfter(heute.plusDays(VORLAUF_TAGE)); tag = tag.plusDays(1)) {
            List<Fenster> uhrzeiten = jeJahr.computeIfAbsent(tag.getYear(), jahr -> uhrzeiten(siteId, jahr));
            for (HochlastBetriebRegel.Zeitraum f : HochlastBetriebRegel.fensterAm(tag, uhrzeiten)) {
                if (f.ende().isAfter(jetzt)) {
                    repo.fensterSetzen(tenantId, siteId, f, grenze);
                }
            }
        }
    }

    /** {@code null}, solange das Betriebsmodell nicht läuft. */
    public HochlastBetriebDto.Ansicht ansicht(UUID siteId) {
        HochlastBetriebRepository.Betrieb b = repo.betrieb(siteId).orElse(null);
        if (b == null || !repo.freigegeben(siteId)) {
            return null;
        }
        Instant jetzt = uhr.instant();
        LocalDate heute = heute();
        int jahr = heute.getYear();
        HochlastzeitenService.Grundlage g = zeiten.grundlage(siteId, jahr).orElse(null);
        List<Fenster> uhrzeiten = uhrzeiten(siteId, jahr);
        List<HochlastzeitenRegel.Viertelstunde> werte = zeiten.jahreswerte(siteId, jahr);
        HochlastzeitenRegel.Spitzen s = HochlastzeitenRegel.spitzen(jahr, jetzt, werte, uhrzeiten);
        BigDecimal abstand = s.jahresspitzeKw() == null || s.hochlastspitzeKw() == null ? null
                : s.jahresspitzeKw().subtract(s.hochlastspitzeKw());
        BigDecimal noetig = s.jahresspitzeKw() == null || g == null ? null
                : HochlastzeitenRegel.MINDEST_ABSTAND_KW.max(s.jahresspitzeKw().multiply(g.ebene().anteil()));
        List<HochlastBetriebDto.Zeitraum> heutige = HochlastBetriebRegel.fensterAm(heute, uhrzeiten).stream()
                .map(f -> new HochlastBetriebDto.Zeitraum(f.beginn(), f.ende())).toList();
        return new HochlastBetriebDto.Ansicht(b.grenzeKw(), jahr, heutige, naechstes(siteId, heute, jetzt),
                anlagenfluss.netzLastspitzeLaufendKw(siteId, jetzt),
                s.jahresspitzeKw(), s.hochlastspitzeKw(), abstand, noetig, monate(siteId, jahr, werte));
    }

    /** Anzeige und Nachweis, solange ihr Tag nicht vorbei ist. */
    public List<HochlastBetriebDto.Frist> fristen() {
        LocalDate heute = heute();
        List<HochlastBetriebDto.Frist> fristen = new ArrayList<>();
        for (HochlastBetriebRepository.Betrieb b : repo.betriebe()) {
            int erstes = b.erstesJahr();
            if (!repo.freigegeben(b.siteId()) || heute.isAfter(HochlastBetriebRegel.nachweisBis(erstes))) {
                continue;
            }
            List<Fenster> uhrzeiten = uhrzeiten(b.siteId(), erstes);
            BigDecimal hoechster = HochlastzeitenRegel
                    .spitzen(erstes, uhr.instant(), zeiten.jahreswerte(b.siteId(), erstes), uhrzeiten)
                    .hochlastspitzeKw();
            HochlastBetriebDto.Werte werte = new HochlastBetriebDto.Werte(b.netzbetreiber(), b.netzebene(),
                    b.messJahr(), b.jahresspitzeKw(), b.hochlastspitzeKw(), b.grenzeKw(), uhrzeiten, hoechster);
            if (!heute.isAfter(HochlastBetriebRegel.anzeigeBis(erstes))) {
                fristen.add(new HochlastBetriebDto.Frist(b.siteId(), b.anlage(), "anzeige",
                        HochlastBetriebRegel.anzeigeBis(erstes), erstes, werte));
            }
            fristen.add(new HochlastBetriebDto.Frist(b.siteId(), b.anlage(), "nachweis",
                    HochlastBetriebRegel.nachweisBis(erstes), erstes, werte));
        }
        fristen.sort(java.util.Comparator.comparing(HochlastBetriebDto.Frist::faelligAm));
        return fristen;
    }

    private HochlastBetriebDto.Zeitraum naechstes(UUID siteId, LocalDate heute, Instant jetzt) {
        Map<Integer, List<Fenster>> jeJahr = new HashMap<>();
        for (LocalDate tag = heute; !tag.isAfter(heute.plusYears(1)); tag = tag.plusDays(1)) {
            for (HochlastBetriebRegel.Zeitraum f : HochlastBetriebRegel.fensterAm(tag,
                    jeJahr.computeIfAbsent(tag.getYear(), jahr -> uhrzeiten(siteId, jahr)))) {
                if (f.ende().isAfter(jetzt)) {
                    return new HochlastBetriebDto.Zeitraum(f.beginn(), f.ende());
                }
            }
        }
        return null;
    }

    /** Die letzten zwölf Monate; ein Jahr ohne Veröffentlichung hat keine Monate. */
    private List<HochlastBetriebDto.Monat> monate(UUID siteId, int jahr,
            List<HochlastzeitenRegel.Viertelstunde> laufend) {
        YearMonth ab = YearMonth.from(heute()).minusMonths(11);
        Map<YearMonth, BigDecimal> hoechste = new TreeMap<>();
        for (int y = ab.getYear(); y <= jahr; y++) {
            List<Fenster> uhrzeiten = uhrzeiten(siteId, y);
            for (HochlastzeitenRegel.Viertelstunde v : y == jahr ? laufend : zeiten.jahreswerte(siteId, y)) {
                var ort = v.beginn().atZone(HochlastzeitenRegel.ZONE);
                YearMonth monat = YearMonth.from(ort);
                if (!monat.isBefore(ab) && HochlastzeitenRegel.inHochlastzeit(ort, uhrzeiten)) {
                    hoechste.merge(monat, v.kw(), BigDecimal::max);
                }
            }
        }
        return hoechste.entrySet().stream()
                .map(e -> new HochlastBetriebDto.Monat(e.getKey().toString(), e.getValue())).toList();
    }

    private List<Fenster> uhrzeiten(UUID siteId, int jahr) {
        HochlastzeitenDto.Veroeffentlichung v = zeiten.zeiten(siteId, jahr);
        return v == null ? List.of() : v.zeiten();
    }

    /** {@code null}: keine beurteilbare Messung, kein erreichbarer Abstand oder der Speicher reicht nicht. */
    private BigDecimal grenze(UUID siteId, HochlastzeitenService.Grundlage g) {
        if (g.urteil() == null) {
            return null;
        }
        BigDecimal grenze = HochlastBetriebRegel.grenze(g.urteil());
        HochlastBetriebRepository.Speicher s = repo.speicher(siteId).orElse(null);
        if (grenze == null || s == null || s.kapazitaetKwh() == null || s.entladeKw() == null) {
            return null;
        }
        double unten = Math.max(oder(s.socMinPct(), SOC_MIN_PCT), oder(s.reservePct(), 0));
        double anteil = Math.max(0, oder(s.socMaxPct(), SOC_MAX_PCT) - unten) / 100;
        double kwh = s.kapazitaetKwh() * anteil * Math.sqrt(oder(s.wirkungsgradPct(), WIRKUNGSGRAD_PCT) / 100);
        return HochlastBetriebRegel.deckt(g.werte(), g.zeiten().zeiten(), grenze,
                new HochlastBetriebRegel.Speicher(kwh, s.entladeKw())) ? grenze : null;
    }

    private static double oder(Double wert, double vorgabe) {
        return wert == null ? vorgabe : wert;
    }

    private HochlastBetriebRepository.Betrieb stand(UUID siteId, LocalDate seit, int erstesJahr, int jahr,
            BigDecimal grenze, HochlastzeitenService.Grundlage g) {
        return new HochlastBetriebRepository.Betrieb(siteId, null, seit, erstesJahr, jahr, grenze, g.messJahr(),
                g.spitzen().jahresspitzeKw(), g.spitzen().hochlastspitzeKw(), g.anlage().netzbetreiber(),
                g.anlage().netzebene());
    }

    private LocalDate heute() {
        return LocalDate.ofInstant(uhr.instant(), HochlastzeitenRegel.ZONE);
    }
}
