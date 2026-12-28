package com.voltpilot.api.strings;

import com.voltpilot.api.anlagencheck.SonnenStand;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.pvbefund.PvBefundRepository;
import com.voltpilot.api.repo.HistoryRepository;
import com.voltpilot.api.tenant.TenantContext;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Bewertet je Wechselrichter die Messeingänge (docs/contracts/v2/string-befund.md) und hält die Befunde in
 * {@code string_befund}. Ein Lauf gilt dem Kundenbereich des {@link TenantContext} und läuft alle 5 Minuten: fehlende
 * Tage nachrechnen, schwache Eingänge aus den Tagen, tote aus den letzten Fenstern.
 */
@Service
public class StringDienst {

    public static final String MODUL = "strings-anomalien";
    public static final String SCHWACH = "schwach";
    public static final String TOT = "tot";
    static final int FENSTER_MIN = 5;
    /** So weit zurück werden fehlende Tage nachgerechnet. */
    static final int NACHRECHNEN_TAGE = 30;
    /** So weit zurück dürfen die Lerntage liegen (Winter, Befundtage zählen nicht mit). */
    static final int LERN_SUCHE_TAGE = 60;

    private static final Logger log = LoggerFactory.getLogger(StringDienst.class);

    private final StringRepository repo;
    private final StringWerte werte;
    private final HistoryRepository history;
    private final PvBefundRepository wetter;
    private final JdbcTemplate jdbc;
    private ModulSperre modulSperre;

    public StringDienst(StringRepository repo, StringWerte werte, HistoryRepository history,
            PvBefundRepository wetter, JdbcTemplate jdbc) {
        this.repo = repo;
        this.werte = werte;
        this.history = history;
        this.wetter = wetter;
        this.jdbc = jdbc;
    }

    @Autowired(required = false)
    void setModulSperre(ModulSperre modulSperre) {
        this.modulSperre = modulSperre;
    }

    /**
     * Ob der Kundenbereich „Strings und Anomalien“ hat: nur Industrie, und mit eingeschalteter Durchsetzung nur
     * gebucht.
     */
    public boolean aktiv(UUID mandant) {
        List<String> segment = jdbc.queryForList("SELECT segment FROM tenant WHERE id = ?", String.class, mandant);
        return segment.size() == 1 && "CI".equals(segment.get(0))
                && (modulSperre == null || modulSperre.gebucht(mandant, MODUL));
    }

    /** Ein Lauf für den Kundenbereich im {@link TenantContext}; wirft nie je Gerät. */
    public void lauf(Instant jetzt) {
        UUID mandant = TenantContext.get();
        if (!aktiv(mandant)) {
            return;
        }
        for (StringRepository.Komponente k : repo.alle()) {
            if (StringVertrag.vertrag().familie(k.familie()) == null) {
                continue;
            }
            try {
                bewerten(mandant, k, jetzt);
            } catch (RuntimeException e) {
                log.warn("Strings: Gerät {} übersprungen: {}", k.entityId(), e.toString());
            }
        }
    }

    private void bewerten(UUID mandant, StringRepository.Komponente k, Instant jetzt) {
        LocalDate heute = jetzt.atZone(HistoryRange.ZONE).toLocalDate();
        StringRepository.Lage lage = repo.lage(k.siteId());
        tageNachrechnen(mandant, k, lage, heute, jetzt);
        List<StringRegel.Tag> tage = repo.tage(k.entityId(), heute.minusDays(LERN_SUCHE_TAGE));
        List<StringRepository.Befund> befunde = repo.befunde(k.entityId(), beginn(heute.minusDays(LERN_SUCHE_TAGE)));
        schwache(mandant, k, tage, befunde, heute, jetzt);
        tote(mandant, k, tage, repo.befunde(k.entityId(), jetzt), lage, heute, jetzt);
    }

    private static Instant beginn(LocalDate tag) {
        return tag.atStartOfDay(HistoryRange.ZONE).toInstant();
    }

    /** Rechnet die abgeschlossenen Tage, die noch keine Zeile haben, aus den Messwerten. */
    private void tageNachrechnen(UUID mandant, StringRepository.Komponente k, StringRepository.Lage lage,
            LocalDate heute, Instant jetzt) {
        LocalDate ab = heute.minusDays(NACHRECHNEN_TAGE);
        List<StringRegel.Tag> da = repo.tage(k.entityId(), ab);
        double bezug = bezug(da);
        LocalDate d = da.isEmpty() ? ab : da.get(da.size() - 1).datum().plusDays(1);
        for (; d.isBefore(heute); d = d.plusDays(1)) {
            StringRegel.Tag t = tag(k, lage, d, beginn(d.plusDays(1)), bezug);
            bezug = Math.max(bezug, t.maxKw());
            // Eine Box, die offline war, liefert nach: ein junger leerer Tag wird noch nicht festgeschrieben.
            if (t.gueltig() || d.isBefore(heute.minusDays(2))) {
                repo.tagSpeichern(mandant, k, t);
            }
        }
    }

    /** Ein Tag aus den Messwerten bis {@code bis}: nur bei Sonne über 10° und ohne geplante Abregelung. */
    StringRegel.Tag tag(StringRepository.Komponente k, StringRepository.Lage lage, LocalDate d, Instant bis,
            double bezugMaxKw) {
        Instant von = beginn(d);
        Set<Instant> abgeregelt = history.curtailSlots(k.siteId(), von, bis).stream().map(HistoryRepository.ValueSlot::slot)
                .collect(java.util.stream.Collectors.toSet());
        List<Map<Integer, Double>> fenster = new ArrayList<>();
        for (StringWerte.Leistung l : werte.leistungen(k, von, bis, FENSTER_MIN)) {
            Instant viertel = l.beginn().minusSeconds(l.beginn().getEpochSecond() % 900);
            if (sonneHoch(lage, l.beginn()) && !abgeregelt.contains(viertel)) {
                fenster.add(l.kw());
            }
        }
        return StringRegel.tag(d, fenster, bezugMaxKw, FENSTER_MIN);
    }

    private static boolean sonneHoch(StringRepository.Lage lage, Instant t) {
        return lage.breite() == null || lage.laenge() == null
                || SonnenStand.hoehe(lage.breite(), lage.laenge(), t.plusSeconds(150)) >= 10;
    }

    static double bezug(List<StringRegel.Tag> tage) {
        return tage.stream().mapToDouble(StringRegel.Tag::maxKw).max().orElse(0);
    }

    /** Die letzten {@link StringRegel#LERN_TAGE} gültigen Tage vor {@code vor}, an denen kein Befund offen war. */
    static List<StringRegel.Tag> lerntage(List<StringRegel.Tag> tage, List<StringRepository.Befund> befunde,
            LocalDate vor) {
        List<StringRegel.Tag> frei = tage.stream()
                .filter(t -> t.gueltig() && t.datum().isBefore(vor) && befunde.stream().noneMatch(b -> gilt(b, t)))
                .toList();
        return frei.subList(Math.max(0, frei.size() - StringRegel.LERN_TAGE), frei.size());
    }

    private static boolean gilt(StringRepository.Befund b, StringRegel.Tag t) {
        LocalDate seit = b.seit().atZone(HistoryRange.ZONE).toLocalDate();
        LocalDate bis = b.behobenAm() == null ? null : b.behobenAm().atZone(HistoryRange.ZONE).toLocalDate();
        return !t.datum().isBefore(seit) && (bis == null || !t.datum().isAfter(bis));
    }

    private void schwache(UUID mandant, StringRepository.Komponente k, List<StringRegel.Tag> tage,
            List<StringRepository.Befund> befunde, LocalDate heute, Instant jetzt) {
        List<StringRegel.Tag> gueltig = tage.stream().filter(StringRegel.Tag::gueltig).toList();
        if (gueltig.isEmpty()) {
            return;
        }
        StringRegel.Tag letzter = gueltig.get(gueltig.size() - 1);
        for (StringRepository.Befund b : befunde) {
            if (b.behobenAm() != null || !SCHWACH.equals(b.art())
                    || !letzter.datum().isAfter(b.seit().atZone(HistoryRange.ZONE).toLocalDate())) {
                continue;
            }
            Double v = StringRegel.verhaeltnisse(letzter.energie(), b.anteile()).get(b.eingang());
            if (v == null) {
                continue;
            }
            if (v >= StringRegel.ERHOLT_AB) {
                repo.schliessen(b.id(), jetzt);
            } else {
                repo.bestaetigen(b.id(), jetzt, prozent(1 - v));
            }
        }
        if (gueltig.size() < StringRegel.SCHWACH_TAGE) {
            return;
        }
        LocalDate fensterAb = gueltig.get(gueltig.size() - StringRegel.SCHWACH_TAGE).datum();
        Map<Integer, Double> anteile = anteile(lerntage(tage, befunde, fensterAb), StringRegel.LERN_MIN_TAGE, befunde);
        Map<Integer, StringRegel.Schwach> schwach = StringRegel.schwach(gueltig, anteile);
        schwach.forEach((eingang, s) -> {
            if (befunde.stream().anyMatch(b -> b.eingang() == eingang && b.behobenAm() == null)) {
                return;
            }
            // Läuft die Strecke länger als das Fenster, lernt nur, was vor ihrem Beginn liegt.
            Map<Integer, Double> davor = StringRegel.anteile(lerntage(tage, befunde, s.seit()),
                    StringRegel.LERN_MIN_TAGE);
            Map<Integer, Double> gilt = davor.containsKey(eingang) ? davor : anteile;
            StringRegel.Schwach genau = StringRegel.schwach(gueltig, gilt).getOrDefault(eingang, s);
            repo.oeffnen(mandant, k, eingang, SCHWACH, beginn(genau.seit()), jetzt, prozent(genau.defizit()), gilt);
        });
    }

    /**
     * Die gelernten Anteile; hält ein Befund so lange an, dass kein freier Lerntag mehr bleibt, gilt, was bei seinem
     * Öffnen gelernt war.
     */
    static Map<Integer, Double> anteile(List<StringRegel.Tag> lern, int mindestTage,
            List<StringRepository.Befund> befunde) {
        Map<Integer, Double> a = StringRegel.anteile(lern, mindestTage);
        return !a.isEmpty() ? a : befunde.stream().filter(b -> b.behobenAm() == null).map(b -> b.anteile())
                .findFirst().orElse(a);
    }

    private void tote(UUID mandant, StringRepository.Komponente k, List<StringRegel.Tag> tage,
            List<StringRepository.Befund> befunde, StringRepository.Lage lage, LocalDate heute, Instant jetzt) {
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % (FENSTER_MIN * 60));
        List<StringWerte.Leistung> l = werte.leistungen(k,
                ende.minus(Duration.ofMinutes((long) FENSTER_MIN * StringRegel.TOT_FENSTER)), ende, FENSTER_MIN);
        if (l.size() < StringRegel.TOT_FENSTER || !sonneHoch(lage, l.get(0).beginn())) {
            return;
        }
        List<Map<Integer, Double>> fenster = l.stream().map(StringWerte.Leistung::kw).toList();
        double bezug = bezug(tage);
        for (StringRepository.Befund b : befunde) {
            if (b.behobenAm() == null && TOT.equals(b.art())) {
                if (StringRegel.lebtWieder(fenster, b.anteile(), b.eingang(), bezug)) {
                    repo.schliessen(b.id(), jetzt);
                } else {
                    repo.bestaetigen(b.id(), jetzt, 100);
                }
            }
        }
        // Sofort: ein Tag Vorlauf genügt, um zu wissen, dass am Eingang Module hängen.
        List<StringRegel.Tag> lern = lerntage(tage, befunde, heute.plusDays(1));
        Map<Integer, Double> anteile = anteile(lern, 1, befunde);
        if (anteile.isEmpty() || abgeregelt(k, ende) || frost(k, jetzt)) {
            return;
        }
        for (int eingang : StringRegel.tot(fenster, anteile, bezug)) {
            var offen = befunde.stream().filter(b -> b.eingang() == eingang && b.behobenAm() == null).findFirst();
            if (offen.isPresent() && TOT.equals(offen.get().art())) {
                continue;
            }
            offen.ifPresent(b -> repo.schliessen(b.id(), jetzt));
            repo.oeffnen(mandant, k, eingang, TOT, l.get(0).beginn(), jetzt, 100, anteile);
        }
    }

    private boolean abgeregelt(StringRepository.Komponente k, Instant ende) {
        return !history.curtailSlots(k.siteId(), ende.minus(Duration.ofHours(1)), ende).isEmpty();
    }

    private boolean frost(StringRepository.Komponente k, Instant jetzt) {
        Double t = wetter.wetter(k.siteId(), jetzt).minTemperaturC();
        return t != null && t <= 0.5;
    }

    static double prozent(double anteil) {
        return Math.round(Math.max(0, Math.min(1, anteil)) * 1000) / 10.0;
    }
}
