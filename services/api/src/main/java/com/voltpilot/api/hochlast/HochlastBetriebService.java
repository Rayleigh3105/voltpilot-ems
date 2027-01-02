package com.voltpilot.api.hochlast;

import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.ueberwachung.AnlagenflussWerteLeser;
import com.voltpilot.api.uems.BoxFaehigkeiten;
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
import java.util.Optional;
import java.util.TreeMap;
import java.util.Set;
import java.util.stream.Collectors;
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

    private static final String ANWENDUNG = "atypische-netznutzung";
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
    private final BoxFaehigkeiten boxen;
    private final Clock uhr;

    @Autowired
    public HochlastBetriebService(HochlastBetriebRepository repo, HochlastzeitenService zeiten,
            AnlagenflussWerteLeser anlagenfluss, BoxFaehigkeiten boxen, ModulSperre module) {
        this(repo, zeiten, anlagenfluss, boxen, module, Clock.systemUTC());
    }

    HochlastBetriebService(HochlastBetriebRepository repo, HochlastzeitenService zeiten,
            AnlagenflussWerteLeser anlagenfluss, BoxFaehigkeiten boxen, ModulSperre module, Clock uhr) {
        this.module = module;
        this.repo = repo;
        this.zeiten = zeiten;
        this.anlagenfluss = anlagenfluss;
        this.boxen = boxen;
        this.uhr = uhr;
    }

    /**
     * Je Voraussetzung, ob sie erfüllt ist. Der Abstand braucht ein ganzes Jahr Viertelstunden und wird darum erst
     * beurteilt, wenn alles andere erfüllt ist; vorher fehlt er in der Antwort. Läuft das Modell, ist er durch dessen
     * Grenze belegt.
     */
    public Map<String, Boolean> voraussetzungen(UUID siteId) {
        int jahr = heute().getYear();
        HochlastzeitenRepository.Anlage a = zeiten.heutigeWahl(siteId);
        boolean messung = HochlastzeitenService.hatLeistungsmessung(a);
        UUID box = repo.zielBox(siteId).orElse(null);
        Map<String, Boolean> erfuellt = new LinkedHashMap<>();
        erfuellt.put("leistungsmessung", messung);
        erfuellt.put(VORAUSSETZUNG_UHRZEITEN, messung && zeiten.zeiten(siteId, jahr) != null);
        erfuellt.put(VORAUSSETZUNG_SPEICHER, box != null && repo.nachFahrplanFreigegeben(siteId, box)
                && repo.speicher(siteId).isPresent());
        erfuellt.put(VORAUSSETZUNG_BOX, box != null && boxen.kann(box, BOX_FAEHIGKEIT));
        erfuellt.put(VORAUSSETZUNG_FREIGABE, repo.freigegeben(siteId));
        if (!erfuellt.containsValue(false)) {
            boolean laeuft = laufend(siteId).filter(b -> b.jahr() == jahr && laeuft(b)).isPresent();
            erfuellt.put(VORAUSSETZUNG_ABSTAND,
                    laeuft || zeiten.grundlage(siteId, jahr).map(g -> grenze(siteId, g)).isPresent());
        }
        return erfuellt;
    }

    public boolean meidet(UUID siteId) {
        return laufend(siteId).isPresent();
    }

    /** Alle Anlagen des Kundenbereichs, auf denen {@link #meidet} gilt. */
    public Set<UUID> meidendeAnlagen() {
        return repo.betriebe().stream().filter(b -> b.beendet() == null)
                .map(HochlastBetriebRepository.Betrieb::siteId).collect(Collectors.toSet());
    }

    private Optional<HochlastBetriebRepository.Betrieb> laufend(UUID siteId) {
        return repo.betrieb(siteId).filter(b -> b.beendet() == null);
    }

    /**
     * Ob die Grenze gerade gilt: eingeschaltet, freigegeben, das Modul gebucht und Netzbetreiber wie Netzebene noch
     * die, für die sie bestimmt wurde. Fenster, Anzeige und Fristen fragen alle hier.
     */
    private boolean laeuft(HochlastBetriebRepository.Betrieb b) {
        return b.beendet() == null && repo.freigegeben(b.siteId())
                && module.fehlendesModulAnwendung(TenantContext.get(), ANWENDUNG).isEmpty()
                && !wahlGeaendert(b);
    }

    private boolean wahlGeaendert(HochlastBetriebRepository.Betrieb b) {
        HochlastzeitenRepository.Anlage a = zeiten.heutigeWahl(b.siteId());
        return !b.netzbetreiberId().equals(a.netzbetreiberId()) || !b.netzebene().equals(a.netzebene());
    }

    /**
     * Hält fest, was jetzt gilt, und legt die Fenster an; ein schon laufender Betrieb behält seine Grenze. Steht zu
     * einem ausgeschalteten noch der Nachweis aus, bleiben dessen erstes Jahr und Grundlage.
     */
    @Transactional
    public void einschalten(UUID tenantId, UUID siteId) {
        HochlastBetriebRepository.Betrieb alt = repo.betrieb(siteId).orElse(null);
        if (alt == null || alt.beendet() != null) {
            LocalDate heute = heute();
            HochlastzeitenService.Grundlage g = zeiten.grundlage(siteId, heute.getYear()).orElse(null);
            BigDecimal grenze = g == null ? null : grenze(siteId, g);
            if (grenze == null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Die Grenze für die Hochlastzeiten lässt sich für diese Anlage nicht bestimmen.");
            }
            boolean offen = alt != null && !heute.isAfter(HochlastBetriebRegel.nachweisBis(alt.erstesJahr()));
            repo.speichern(tenantId, new HochlastBetriebRepository.Betrieb(siteId, null,
                    offen ? alt.seit() : heute,
                    offen ? alt.erstesJahr() : HochlastBetriebRegel.erstesJahr(heute), heute.getYear(), grenze, heute,
                    g.anlage().netzbetreiberId(), g.anlage().netzebene(),
                    offen ? alt.nachweis() : nachweis(grenze, g), null));
        }
        nachziehen(tenantId, siteId);
    }

    /** Die Grenze und ihre Fenster enden sofort; hat das erste Jahr begonnen, bleibt die Zeile für den Nachweis. */
    @Transactional
    public void ausschalten(UUID siteId) {
        repo.fensterStreichen(siteId, uhr.instant());
        HochlastBetriebRepository.Betrieb b = laufend(siteId).orElse(null);
        if (b == null) {
            return;
        }
        LocalDate heute = heute();
        if (heute.getYear() < b.erstesJahr()) {
            repo.beenden(siteId);
            return;
        }
        repo.speichern(TenantContext.get(), new HochlastBetriebRepository.Betrieb(siteId, null, b.seit(),
                b.erstesJahr(), b.jahr(), b.grenzeKw(), b.grenzeSeit(), b.netzbetreiberId(), b.netzebene(),
                b.nachweis(), heute));
    }

    /**
     * Schreibt die Fenster der nächsten {@link #VORLAUF_TAGE} Tage neu. Ohne Freigabe, ohne Modul oder ohne
     * Veröffentlichung für ein Jahr entstehen keine. Im neuen Jahr und nach einem Wechsel von Netzbetreiber oder
     * Netzebene wird die Grenze neu bestimmt. Gelingt das im neuen Jahr nicht, gilt die bisherige weiter; nach einem
     * Wechsel gilt keine.
     */
    @Transactional
    public void nachziehen(UUID tenantId, UUID siteId) {
        HochlastBetriebRepository.Betrieb b = laufend(siteId).orElse(null);
        if (b == null) {
            return;
        }
        Instant jetzt = uhr.instant();
        if (!repo.freigegeben(siteId) || module.fehlendesModulAnwendung(tenantId, ANWENDUNG).isPresent()) {
            repo.fensterStreichen(siteId, jetzt);
            return;
        }
        LocalDate heute = heute();
        int jahr = heute.getYear();
        BigDecimal grenze = b.grenzeKw();
        boolean gewechselt = wahlGeaendert(b);
        if (gewechselt || b.jahr() < jahr) {
            HochlastzeitenService.Grundlage g = zeiten.grundlage(siteId, jahr).orElse(null);
            BigDecimal neu = g == null ? null : grenze(siteId, g);
            if (neu != null) {
                grenze = neu;
                repo.speichern(tenantId, new HochlastBetriebRepository.Betrieb(siteId, null, b.seit(),
                        b.erstesJahr(), jahr, neu, gewechselt ? heute : LocalDate.of(jahr, 1, 1),
                        g.anlage().netzbetreiberId(), g.anlage().netzebene(),
                        jahr <= b.erstesJahr() ? nachweis(neu, g) : b.nachweis(), null));
            } else if (gewechselt) {
                repo.fensterStreichen(siteId, jetzt);
                return;
            }
        }
        repo.fensterStreichen(siteId, jetzt);
        Map<Integer, List<Fenster>> jeJahr = new HashMap<>();
        for (LocalDate tag = heute; !tag.isAfter(heute.plusDays(VORLAUF_TAGE)); tag = tag.plusDays(1)) {
            List<Fenster> uhrzeiten = jeJahr.computeIfAbsent(tag.getYear(), j -> uhrzeiten(siteId, j));
            for (HochlastBetriebRegel.Zeitraum f : HochlastBetriebRegel.fensterAm(tag, uhrzeiten)) {
                if (f.ende().isAfter(jetzt)) {
                    repo.fensterSetzen(tenantId, siteId, f, grenze);
                }
            }
        }
    }

    /** {@code null}, solange die Grenze nicht gilt. */
    public HochlastBetriebDto.Ansicht ansicht(UUID siteId) {
        // 404 wie jede Anlagen-Route: ohne dies verriete ein 204, dass die Kennung außerhalb des Standorts nichts heißt.
        zeiten.heutigeWahl(siteId);
        HochlastBetriebRepository.Betrieb b = laufend(siteId).filter(this::laeuft).orElse(null);
        if (b == null) {
            return null;
        }
        Instant jetzt = uhr.instant();
        LocalDate heute = heute();
        int jahr = heute.getYear();
        List<Fenster> uhrzeiten = uhrzeiten(siteId, jahr);
        List<HochlastzeitenRegel.Viertelstunde> werte = zeiten.jahreswerte(siteId, jahr);
        HochlastzeitenRegel.Spitzen s = HochlastzeitenRegel.spitzen(jahr, jetzt, werte, uhrzeiten);
        BigDecimal noetig = s.jahresspitzeKw() == null ? null : HochlastzeitenRegel.MINDEST_ABSTAND_KW
                .max(s.jahresspitzeKw().multiply(Netzebene.von(b.netzebene()).orElseThrow().anteil()));
        List<HochlastBetriebDto.Zeitraum> heutige = HochlastBetriebRegel.fensterAm(heute, uhrzeiten).stream()
                .map(f -> new HochlastBetriebDto.Zeitraum(f.beginn(), f.ende())).toList();
        return new HochlastBetriebDto.Ansicht(b.grenzeKw(), b.grenzeSeit(), jahr, heutige,
                naechstes(siteId, heute, jetzt), anlagenfluss.netzLastspitzeLaufendKw(siteId, jetzt),
                s.jahresspitzeKw(), s.hochlastspitzeKw(), abstand(s), noetig, monate(werte, uhrzeiten));
    }

    /**
     * Die Anzeige, solange das Modell läuft; der Nachweis, sobald sein Jahr begonnen hat, auch nach dem Ausschalten.
     * Beides nur bis zu seinem Tag.
     */
    public List<HochlastBetriebDto.Frist> fristen() {
        LocalDate heute = heute();
        List<HochlastBetriebDto.Frist> fristen = new ArrayList<>();
        for (HochlastBetriebRepository.Betrieb b : repo.betriebe()) {
            int erstes = b.erstesJahr();
            if (heute.isAfter(HochlastBetriebRegel.nachweisBis(erstes))) {
                continue;
            }
            boolean laeuft = laeuft(b);
            if (!laeuft && heute.getYear() < erstes) {
                continue;
            }
            HochlastBetriebRepository.Nachweis n = b.nachweis();
            HochlastzeitenDto.Veroeffentlichung v = zeiten.zeiten(n.netzbetreiberId(), n.netzebene(), erstes);
            List<Fenster> uhrzeiten = v == null ? List.of() : v.zeiten();
            HochlastzeitenRegel.Spitzen s = HochlastzeitenRegel.spitzen(erstes, uhr.instant(),
                    zeiten.jahreswerte(b.siteId(), erstes), uhrzeiten);
            HochlastBetriebDto.Werte werte = new HochlastBetriebDto.Werte(n.netzbetreiber(), n.netzebene(),
                    n.messJahr(), n.jahresspitzeKw(), n.hochlastspitzeKw(), n.grenzeKw(), uhrzeiten,
                    s.jahresspitzeKw(), s.hochlastspitzeKw(), abstand(s));
            if (laeuft && !heute.isAfter(HochlastBetriebRegel.anzeigeBis(erstes))) {
                fristen.add(new HochlastBetriebDto.Frist(b.siteId(), b.anlage(), "anzeige",
                        HochlastBetriebRegel.anzeigeBis(erstes), erstes, werte));
            }
            fristen.add(new HochlastBetriebDto.Frist(b.siteId(), b.anlage(), "nachweis",
                    HochlastBetriebRegel.nachweisBis(erstes), erstes, werte));
        }
        fristen.sort(java.util.Comparator.comparing(HochlastBetriebDto.Frist::faelligAm));
        return fristen;
    }

    private static BigDecimal abstand(HochlastzeitenRegel.Spitzen s) {
        return s.jahresspitzeKw() == null || s.hochlastspitzeKw() == null ? null
                : s.jahresspitzeKw().subtract(s.hochlastspitzeKw());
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

    private static List<HochlastBetriebDto.Monat> monate(List<HochlastzeitenRegel.Viertelstunde> werte,
            List<Fenster> uhrzeiten) {
        Map<YearMonth, BigDecimal> hoechste = new TreeMap<>();
        for (HochlastzeitenRegel.Viertelstunde v : werte) {
            var ort = v.beginn().atZone(HochlastzeitenRegel.ZONE);
            if (HochlastzeitenRegel.inHochlastzeit(ort, uhrzeiten)) {
                hoechste.merge(YearMonth.from(ort), v.kw(), BigDecimal::max);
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

    private static HochlastBetriebRepository.Nachweis nachweis(BigDecimal grenze, HochlastzeitenService.Grundlage g) {
        return new HochlastBetriebRepository.Nachweis(grenze, g.messJahr(), g.spitzen().jahresspitzeKw(),
                g.spitzen().hochlastspitzeKw(), g.anlage().netzbetreiberId(), g.anlage().netzbetreiber(),
                g.anlage().netzebene());
    }

    private LocalDate heute() {
        return LocalDate.ofInstant(uhr.instant(), HochlastzeitenRegel.ZONE);
    }
}
