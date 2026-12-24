package com.voltpilot.api.pvbefund;

import com.voltpilot.api.anlagencheck.AnlagenCheckDto;
import com.voltpilot.api.anlagencheck.AnlagenCheckRepository;
import com.voltpilot.api.anlagencheck.AnlagenCheckService;
import com.voltpilot.api.anlagencheck.SonnenStand;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.repo.EarningsRepository;
import com.voltpilot.api.repo.HistoryRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.LageDto;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Der PV-Befund-Dienst (VOE-280 Teil pv-befunde): bewertet je PV-Einheit, ob der Wechselrichter nichts liefert oder die
 * Einheit unter der Erwartung liegt, und hält das Ergebnis in {@code pv_befund}. Ein Lauf gilt dem Kundenbereich des
 * {@link TenantContext} (den {@link PvBefundLaeufer} setzt) und läuft alle 5 Minuten.
 *
 * <p>Den Datenstand liest der Dienst nur aus der Lage der Anlage ({@link LageDienst}): ist sie nicht „aktuell", wird
 * nichts bewertet und nichts geschlossen - eine Datenlücke wird nie zum PV-Fehler und nie zur Entwarnung. Ein offener
 * Befund endet nur auf einen Beleg, nie nach Zeit: Nacht, Frost, Lücke oder eine Erwartung, die am Abend unter 10 % der
 * Nennleistung sinkt, sagen nicht, dass der Wechselrichter wieder liefert, und erst der geschlossene Befund lässt die
 * Meldung entwarnen. Verlust in Euro: die Erlösanzeige ({@link EarningsRepository#aggregateForSite}) bewertet jede
 * erzeugte kWh der letzten 30 Tage mit ihrem Einspeise- oder Eigenverbrauchswert; derselbe Wert je kWh gilt hier, kein
 * zweites Preismodell.
 */
@Service
public class PvBefundDienst {

    private static final Logger log = LoggerFactory.getLogger(PvBefundDienst.class);

    /** Der Takt des Dienstes. */
    public static final Duration TAKT = Duration.ofMinutes(5);
    /** Der Wert je kWh kommt aus diesem Fenster der Erlösanzeige. */
    static final Duration WERT_FENSTER = Duration.ofDays(30);
    /** Der Anlagen-Check ändert sich mit dem Tag; er wird nur in der ersten Viertelstunde jeder Stunde befragt. */
    static final int ANLAGEN_CHECK_MINUTE_BIS = 5;
    public static final String LAGE_AKTUELL = "aktuell";
    /** Das Wort des Anlagen-Checks für „je Einheit verglichen" (sonst fehlt der Einheit die eigene Zeile). */
    static final String MODUS_EINHEITEN = "einheiten";

    private final PvBefundRepository repo;
    private final AnlagenCheckRepository anlagenCheckRepo;
    private final AnlagenCheckService anlagenCheck;
    private final EarningsRepository erloese;
    private final HistoryRepository history;
    private final LageDienst lage;

    public PvBefundDienst(PvBefundRepository repo, AnlagenCheckRepository anlagenCheckRepo,
            AnlagenCheckService anlagenCheck, EarningsRepository erloese, HistoryRepository history,
            LageDienst lage) {
        this.repo = repo;
        this.anlagenCheckRepo = anlagenCheckRepo;
        this.anlagenCheck = anlagenCheck;
        this.erloese = erloese;
        this.history = history;
        this.lage = lage;
    }

    /** Eine PV-Einheit mit ihrer Messreihe. */
    private record Einheit(UUID id, String name, double kwp, List<String> entityIds) {}

    /** Ein Lauf für den Kundenbereich im {@link TenantContext}; wirft nie je Anlage. */
    public void lauf(Instant jetzt) {
        UUID mandant = TenantContext.get();
        for (UUID siteId : repo.anlagenMitPvEinheiten()) {
            try {
                anlage(mandant, siteId, jetzt);
            } catch (RuntimeException e) {
                log.warn("PV-Befunde: Anlage {} übersprungen: {}", siteId, e.toString());
            }
        }
    }

    private void anlage(UUID mandant, UUID siteId, Instant jetzt) {
        LageDto l = lage == null ? null : lage.fuer(siteId);
        if (l == null || !LAGE_AKTUELL.equals(l.zustand())) {
            return;
        }
        AnlagenCheckRepository.Stamm stamm = anlagenCheckRepo.stamm(siteId);
        List<Einheit> einheiten = einheiten(siteId);
        if (stamm == null || stamm.breite() == null || stamm.laenge() == null || einheiten.isEmpty()) {
            return;
        }
        Double wertJeKwh = wertJeKwh(siteId, jetzt);
        liefertNichts(mandant, siteId, einheiten, stamm, wertJeKwh, jetzt);
        if (jetzt.atZone(HistoryRange.ZONE).getMinute() < ANLAGEN_CHECK_MINUTE_BIS) {
            unterErwartung(mandant, siteId, einheiten, wertJeKwh, jetzt);
        }
    }

    private List<Einheit> einheiten(UUID siteId) {
        List<AnlagenCheckRepository.Zuordnung> zuordnungen = anlagenCheckRepo.zuordnungen(siteId);
        List<Einheit> out = new ArrayList<>();
        for (AnlagenCheckRepository.Einheit e : anlagenCheckRepo.pvEinheiten(siteId)) {
            List<AnlagenCheckRepository.Zuordnung> eigene = zuordnungen.stream()
                    .filter(z -> z.einheitId().equals(e.id())).toList();
            List<String> ids = AnlagenCheckRepository.entityIds(eigene);
            if (e.kwp() != null && e.kwp() > 0 && !ids.isEmpty()) {
                out.add(new Einheit(e.id(), name(e, eigene), e.kwp(), ids));
            }
        }
        return out;
    }

    private static String name(AnlagenCheckRepository.Einheit e, List<AnlagenCheckRepository.Zuordnung> eigene) {
        if (e.bezeichnung() != null && !e.bezeichnung().isBlank()) {
            return e.bezeichnung();
        }
        return eigene.size() == 1 && eigene.get(0).name() != null ? eigene.get(0).name() : "PV-Einheit";
    }

    // ------------------------------------------------------------------------------ Wechselrichter liefert nichts

    private void liefertNichts(UUID mandant, UUID siteId, List<Einheit> einheiten,
            AnlagenCheckRepository.Stamm stamm, Double wertJeKwh, Instant jetzt) {
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % 300);
        ZonedDateTime tagBeginn = ende.minusSeconds(1).atZone(HistoryRange.ZONE).toLocalDate()
                .atStartOfDay(HistoryRange.ZONE);
        Instant von = tagBeginn.toInstant();
        int fenster = (int) (Duration.between(von, ende).toMinutes() / PvBefundRegel.BUCKET_MIN);
        if (fenster < PvBefundRegel.DAUER_BUCKETS) {
            return;
        }
        List<String> alleIds = new ArrayList<>();
        einheiten.forEach(e -> alleIds.addAll(e.entityIds()));
        Map<String, List<Double>> reihen = repo.fuenfMinutenMittel(siteId, alleIds, von, fenster);
        Map<UUID, List<Double>> jeEinheit = new java.util.LinkedHashMap<>();
        for (Einheit e : einheiten) {
            jeEinheit.put(e.id(), summe(e, reihen, fenster));
        }
        log.debug("PV-Befund {}: {} Fenster ab {}, Reihen {}", siteId, fenster, von, jeEinheit);
        double hoehe = SonnenStand.hoehe(stamm.breite(), stamm.laenge(), ende.minusSeconds(150));
        PvBefundRepository.Wetter wetter = repo.wetter(siteId, jetzt);
        boolean abgeregelt = !history.curtailSlots(siteId, ende.minus(Duration.ofHours(1)), ende).isEmpty();

        for (Einheit e : einheiten) {
            List<PvBefundRegel.Nachbar> nachbarn = new ArrayList<>();
            for (Einheit n : einheiten) {
                if (!n.id().equals(e.id())) {
                    nachbarn.add(new PvBefundRegel.Nachbar(n.kwp(), jeEinheit.get(n.id())));
                }
            }
            PvBefundRegel.Urteil u = PvBefundRegel.liefertNichts(new PvBefundRegel.Eingabe(e.kwp(),
                    jeEinheit.get(e.id()), nachbarn, true, hoehe, wetter.strahlungWm2(), wetter.minTemperaturC(),
                    abgeregelt));
            PvBefundRepository.Befund offen = repo.offener(siteId, PvBefundRegel.ART_LIEFERT_NICHTS, e.id());
            log.debug("PV-Befund {} Einheit {}: grund={} nichts={} seit={}", siteId, e.name(), u.grund(),
                    u.liefertNichts(), u.seitBucket());
            if (u.grund() != null) {
                // Nicht bewertet: der Befund bleibt offen, es sei denn, die Einheit beweist selbst, dass der
                // Ausfall endete - am eigenen Höchstwert oder mit gemessenem Strom so lange, wie ein Befund zum
                // Entstehen braucht. Frost, Abregelung, ein fehlender Vergleich oder eine zu kleine Erwartung
                // verhindern ein Urteil über „nichts", nicht diesen Beweis.
                if (offen != null && (u.grund() == PvBefundRegel.Grund.MAXIMUM
                        || PvBefundRegel.liefertWieder(e.kwp(), jeEinheit.get(e.id())))) {
                    repo.schliessen(offen.id(), jetzt);
                }
                continue;
            }
            if (!u.liefertNichts()) {
                if (offen != null) {
                    repo.schliessen(offen.id(), jetzt);
                }
                continue;
            }
            Instant seit = von.plusSeconds(300L * u.seitBucket());
            if (offen == null) {
                Double eur = wertJeKwh == null ? null : u.verlustKwh() * wertJeKwh;
                repo.oeffnen(mandant, siteId, e.id(), e.entityIds().get(0), PvBefundRegel.ART_LIEFERT_NICHTS, seit,
                        jetzt, u.erwartetKw(), u.verlustKwh(), eur,
                        PvBefundRegel.ursachen(PvBefundRegel.ART_LIEFERT_NICHTS));
            } else {
                double frueher = verlustFruehererStrecken(offen, seit);
                double kwh = frueher + u.verlustKwh();
                Double eur = wertJeKwh == null ? null : kwh * wertJeKwh;
                repo.bestaetigen(offen.id(), seit, jetzt, u.erwartetKw(), kwh, frueher, eur);
            }
        }
    }

    /**
     * Der Verlust eines offenen Befunds vor der Strecke, die bei {@code streckeSeit} beginnt. Ein Lauf zählt nur die
     * Nichts-Strecke seines Tages bis jetzt. Die Strecke, die der letzte Lauf bestätigte, reichte bis zu ihm; beginnt
     * die heutige erst danach, ist sie neu (nächster Tag, oder nach Fenstern mit zu kleiner Erwartung wie einer Wolke),
     * und der ganze bisherige Verlust gehört früheren Strecken. Sonst ist es dieselbe Strecke, und der gespeicherte
     * frühere Teil bleibt.
     */
    private static double verlustFruehererStrecken(PvBefundRepository.Befund offen, Instant streckeSeit) {
        if (streckeSeit.isAfter(offen.bewertetAm()) && offen.verlustKwh() != null) {
            return offen.verlustKwh();
        }
        return offen.verlustFrueherKwh();
    }

    /** Die Leistung einer Einheit = Summe ihrer Geräte; fehlt einem Gerät ein Fenster, fehlt es der Einheit. */
    private static List<Double> summe(Einheit e, Map<String, List<Double>> reihen, int fenster) {
        List<Double> out = new ArrayList<>(fenster);
        for (int i = 0; i < fenster; i++) {
            Double s = 0.0;
            for (String id : e.entityIds()) {
                Double v = reihen.get(id).get(i);
                if (v == null) {
                    s = null;
                    break;
                }
                s += v;
            }
            out.add(s);
        }
        return out;
    }

    // ------------------------------------------------------------------------------------ Einheit unter Erwartung

    private void unterErwartung(UUID mandant, UUID siteId, List<Einheit> einheiten, Double wertJeKwh, Instant jetzt) {
        AnlagenCheckDto check = anlagenCheck.anlagenCheck(siteId, null, null);
        if (check == null || check.kachel() == null || !MODUS_EINHEITEN.equals(check.modus())) {
            return;
        }
        for (AnlagenCheckDto.EinheitDto d : check.kachel().einheiten()) {
            UUID einheitId;
            try {
                einheitId = UUID.fromString(d.id());
            } catch (IllegalArgumentException ex) {
                continue;
            }
            Einheit einheit = einheiten.stream().filter(x -> x.id().equals(einheitId)).findFirst().orElse(null);
            if (einheit == null || "fehlt".equals(d.zustand()) || "offen".equals(d.zustand())) {
                continue;
            }
            PvBefundRepository.Befund offen = repo.offener(siteId, PvBefundRegel.ART_UNTER_ERWARTUNG, einheitId);
            if (!PvBefundRegel.istUnterErwartung(d.zustand())) {
                if (offen != null) {
                    repo.schliessen(offen.id(), jetzt);
                }
                continue;
            }
            Double kwh = PvBefundRegel.verlustUnterErwartung(d.zustand(), d.erwartetKwh(), d.gemessenKwh());
            Double eur = kwh == null || wertJeKwh == null ? null : kwh * wertJeKwh;
            Instant seit = d.wenigerSeit() == null ? jetzt
                    : d.wenigerSeit().atStartOfDay(HistoryRange.ZONE).toInstant();
            if (offen == null) {
                repo.oeffnen(mandant, siteId, einheitId, einheit.entityIds().get(0),
                        PvBefundRegel.ART_UNTER_ERWARTUNG, seit, jetzt, null, kwh, eur,
                        PvBefundRegel.ursachen(PvBefundRegel.ART_UNTER_ERWARTUNG));
            } else {
                repo.bestaetigen(offen.id(), seit, jetzt, null, kwh, 0, eur);
            }
        }
    }

    /** Die Tarif- und Vergütungsgrundlage der Erlösanzeige als Wert je erzeugter kWh; {@code null} ohne bepreiste Tage. */
    Double wertJeKwh(UUID siteId, Instant jetzt) {
        EarningsRepository.SiteAggregate a = erloese.aggregateForSite(siteId, jetzt.minus(WERT_FENSTER), jetzt);
        if (a == null || a.coveredSlots() == 0 || a.einspeiseErloesEur() == null
                || a.eigenverbrauchsWertEur() == null || a.eingespeistKwh() == null
                || a.selbstverbrauchKwh() == null) {
            return null;
        }
        BigDecimal kwh = a.eingespeistKwh().add(a.selbstverbrauchKwh());
        if (kwh.compareTo(BigDecimal.ONE) < 0) {
            return null;
        }
        return a.einspeiseErloesEur().add(a.eigenverbrauchsWertEur()).doubleValue() / kwh.doubleValue();
    }
}
