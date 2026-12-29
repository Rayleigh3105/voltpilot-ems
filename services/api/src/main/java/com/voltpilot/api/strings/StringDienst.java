package com.voltpilot.api.strings;

import com.voltpilot.api.anlagencheck.AnlagenCheckRepository;
import com.voltpilot.api.anlagencheck.SonnenStand;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.pvbefund.PvBefundRegel;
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
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Bewertet je Wechselrichter die Messeingänge (docs/contracts/v2/string-befund.md) und hält die Befunde in
 * {@code string_befund}. Ein Lauf gilt dem Kundenbereich des {@link TenantContext} und läuft alle 5 Minuten: fehlende
 * Tage nachrechnen, Hinweise aus den Tagen, Ausfälle aus den letzten Fenstern.
 */
@Service
public class StringDienst {

    public static final String MODUL = "strings-anomalien";
    static final int FENSTER_MIN = 5;
    /** So weit zurück werden fehlende Tage nachgerechnet. */
    static final int NACHRECHNEN_TAGE = 30;
    /** So weit zurück dürfen die Lerntage liegen (Winter, Befundtage zählen nicht mit). */
    static final int LERN_SUCHE_TAGE = 60;
    private static final Duration NACH_FROST = Duration.ofHours(12);

    private static final Logger log = LoggerFactory.getLogger(StringDienst.class);

    private final StringRepository repo;
    private final StringWerte werte;
    private final HistoryRepository history;
    private final PvBefundRepository wetter;
    private final JdbcTemplate jdbc;
    private final AnlagenCheckRepository anlagen;
    private ModulSperre modulSperre;

    public StringDienst(StringRepository repo, StringWerte werte, HistoryRepository history,
            PvBefundRepository wetter, JdbcTemplate jdbc, AnlagenCheckRepository anlagen) {
        this.repo = repo;
        this.werte = werte;
        this.history = history;
        this.wetter = wetter;
        this.jdbc = jdbc;
        this.anlagen = anlagen;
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
        Double nennKw = nennKw(k);
        tageNachrechnen(mandant, k, lage, nennKw, heute, jetzt);
        List<StringRegel.Tag> tage = repo.tage(k.entityId(), heute.minusDays(LERN_SUCHE_TAGE));
        List<StringRepository.Befund> befunde = repo.befunde(k.entityId(), beginn(heute.minusDays(LERN_SUCHE_TAGE)));
        ausfaelle(mandant, k, tage, befunde, lage, nennKw, heute, jetzt);
        hinweise(mandant, k, tage, repo.befunde(k.entityId(), beginn(heute.minusDays(LERN_SUCHE_TAGE))), jetzt);
    }

    /**
     * Die Nennleistung des Wechselrichters in kW: die PV-Einheiten, die nur an ihm hängen, sonst die Angabe an der
     * Komponente; {@code null}, wo keine bekannt ist. Eine Einheit an mehreren Geräten sagt nichts über dieses eine.
     */
    Double nennKw(StringRepository.Komponente k) {
        List<AnlagenCheckRepository.Zuordnung> zuordnungen = anlagen.zuordnungen(k.siteId());
        String eigene = k.entityId().toString();
        double kwp = anlagen.pvEinheiten(k.siteId()).stream()
                .filter(e -> e.kwp() != null)
                .filter(e -> {
                    List<String> ids = zuordnungen.stream().filter(z -> z.einheitId().equals(e.id()))
                            .map(AnlagenCheckRepository.Zuordnung::entityId).distinct().toList();
                    return ids.size() == 1 && eigene.equals(ids.get(0));
                })
                .mapToDouble(AnlagenCheckRepository.Einheit::kwp).sum();
        return kwp > 0 ? Double.valueOf(kwp) : repo.nennKw(k);
    }

    private static Instant beginn(LocalDate tag) {
        return tag.atStartOfDay(HistoryRange.ZONE).toInstant();
    }

    /** Rechnet die abgeschlossenen Tage, denen Strom und Spannung noch fehlen, aus den Messwerten. */
    private void tageNachrechnen(UUID mandant, StringRepository.Komponente k, StringRepository.Lage lage,
            Double nennKw, LocalDate heute, Instant jetzt) {
        LocalDate ab = heute.minusDays(NACHRECHNEN_TAGE);
        List<StringRegel.Tag> da = repo.tage(k.entityId(), ab);
        Set<LocalDate> fertig = da.stream().filter(t -> t.strom() != null).map(StringRegel.Tag::datum)
                .collect(java.util.stream.Collectors.toSet());
        double bezug = bezug(da);
        for (LocalDate d = ab; d.isBefore(heute); d = d.plusDays(1)) {
            if (fertig.contains(d)) {
                continue;
            }
            StringRegel.Tag t = tag(k, lage, d, beginn(d.plusDays(1)), nennKw, bezug);
            bezug = Math.max(bezug, t.maxKw());
            // Eine Box, die offline war, liefert nach: ein junger leerer Tag wird noch nicht festgeschrieben.
            if (t.gueltig() || d.isBefore(heute.minusDays(2))) {
                repo.tagSpeichern(mandant, k, t);
            }
        }
    }

    /**
     * Ein Tag aus den Messwerten bis {@code bis}: nur bei Sonne über 10°, ohne geplante Abregelung und nicht in den 12
     * Stunden nach Frost (Schnee auf den Modulen; der Wetterdienst liefert keinen Schnee).
     */
    StringRegel.Tag tag(StringRepository.Komponente k, StringRepository.Lage lage, LocalDate d, Instant bis,
            Double nennKw, double bezugMaxKw) {
        Instant von = beginn(d);
        Set<Instant> abgeregelt = history.curtailSlots(k.siteId(), von, bis).stream().map(HistoryRepository.ValueSlot::slot)
                .collect(java.util.stream.Collectors.toSet());
        List<Instant> frost = wetter.frostStunden(k.siteId(), von.minus(NACH_FROST), bis);
        List<StringRegel.Fenster> fenster = new ArrayList<>();
        for (StringWerte.Leistung l : werte.leistungen(k, von, bis, FENSTER_MIN)) {
            Instant viertel = l.beginn().minusSeconds(l.beginn().getEpochSecond() % 900);
            if (sonneHoch(lage, l.beginn()) && !abgeregelt.contains(viertel) && !nachFrost(frost, l.beginn())) {
                fenster.add(l.fenster());
            }
        }
        return StringRegel.tag(d, fenster, nennKw, bezugMaxKw, FENSTER_MIN);
    }

    private static boolean nachFrost(List<Instant> frost, Instant t) {
        return frost.stream().anyMatch(f -> !f.isAfter(t) && f.isAfter(t.minus(NACH_FROST)));
    }

    private static boolean sonneHoch(StringRepository.Lage lage, Instant t) {
        return lage.breite() == null || lage.laenge() == null
                || SonnenStand.hoehe(lage.breite(), lage.laenge(), t.plusSeconds(150)) >= 10;
    }

    static double bezug(List<StringRegel.Tag> tage) {
        return tage.stream().mapToDouble(StringRegel.Tag::maxKw).max().orElse(0);
    }

    /**
     * Die letzten {@link StringRegel#LERN_TAGE} gültigen Tage vor {@code vor}, an denen kein Befund einer der
     * {@code arten} offen war.
     */
    static List<StringRegel.Tag> lerntage(List<StringRegel.Tag> tage, List<StringRepository.Befund> befunde,
            LocalDate vor, Set<String> arten) {
        List<StringRegel.Tag> frei = tage.stream()
                .filter(t -> t.gueltig() && t.datum().isBefore(vor)
                        && befunde.stream().noneMatch(b -> arten.contains(b.art()) && gilt(b, t)))
                .toList();
        return frei.subList(Math.max(0, frei.size() - StringRegel.LERN_TAGE), frei.size());
    }

    private static boolean gilt(StringRepository.Befund b, StringRegel.Tag t) {
        LocalDate seit = tagVon(b.seit());
        LocalDate bis = b.behobenAm() == null ? null : tagVon(b.behobenAm());
        return !t.datum().isBefore(seit) && (bis == null || !t.datum().isAfter(bis));
    }

    private static LocalDate tagVon(Instant t) {
        return t.atZone(HistoryRange.ZONE).toLocalDate();
    }

    /** Welche Befunde die Tage für Leistung und Strom verfälschen und welche die für die Spannung. */
    static final Set<String> STROM_ARTEN = Set.of(StringRegel.OFFEN, StringRegel.KURZ, StringRegel.STROM);
    static final Set<String> SPANNUNG_ARTEN = Set.of(StringRegel.OFFEN, StringRegel.KURZ, StringRegel.SPANNUNG);

    private static Set<Integer> ausgefallen(List<StringRepository.Befund> befunde) {
        return befunde.stream().filter(b -> b.behobenAm() == null && StringRegel.ausfall(b.art()))
                .map(StringRepository.Befund::eingang).collect(java.util.stream.Collectors.toSet());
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

    /** Wie {@link #anteile}, für Strom und Spannung; die Rückfallebene ist, was ein offener Befund festgehalten hat. */
    private static Map<Integer, Double> basis(List<StringRegel.Tag> lern,
            Function<StringRegel.Tag, Map<Integer, Double>> groesse, int mindestTage,
            List<StringRepository.Befund> befunde,
            Function<StringRepository.Befund, Map<Integer, Double>> festgehalten) {
        Map<Integer, Double> a = StringRegel.anteile(lern, groesse, mindestTage);
        return !a.isEmpty() ? a : befunde.stream().filter(b -> b.behobenAm() == null).map(festgehalten)
                .filter(x -> x != null && !x.isEmpty()).findFirst().orElse(a);
    }

    private void hinweise(UUID mandant, StringRepository.Komponente k, List<StringRegel.Tag> tage,
            List<StringRepository.Befund> befunde, Instant jetzt) {
        List<StringRegel.Tag> gueltig = tage.stream().filter(StringRegel.Tag::gueltig).toList();
        if (gueltig.isEmpty()) {
            return;
        }
        Set<Integer> ausgefallen = ausgefallen(befunde);
        StringRegel.Tag letzter = gueltig.get(gueltig.size() - 1);
        for (StringRepository.Befund b : befunde) {
            if (b.behobenAm() != null || StringRegel.ausfall(b.art()) || !letzter.datum().isAfter(tagVon(b.seit()))) {
                continue;
            }
            boolean strom = StringRegel.STROM.equals(b.art());
            Double v = StringRegel
                    .verhaeltnisse(StringRegel.ohne(strom ? letzter.strom() : letzter.spannung(), ausgefallen),
                            strom ? b.stromAnteile() : b.spannungAnteile())
                    .get(b.eingang());
            if (v == null) {
                continue;
            }
            if (v >= (strom ? StringRegel.STROM_ERHOLT_AB : StringRegel.SPANNUNG_ERHOLT_AB)) {
                repo.schliessen(b.id(), jetzt);
            } else {
                repo.bestaetigen(b.id(), jetzt, prozent(1 - v));
            }
        }
        if (gueltig.size() < StringRegel.SCHWACH_TAGE) {
            return;
        }
        LocalDate ab = gueltig.get(gueltig.size() - StringRegel.SCHWACH_TAGE).datum();
        Map<Integer, Double> strom = basis(lerntage(tage, befunde, ab, STROM_ARTEN), StringRegel.Tag::strom,
                StringRegel.LERN_MIN_TAGE, befunde, StringRepository.Befund::stromAnteile);
        Map<Integer, Double> spannung = basis(lerntage(tage, befunde, ab, SPANNUNG_ARTEN), StringRegel.Tag::spannung,
                StringRegel.LERN_MIN_TAGE, befunde, StringRepository.Befund::spannungAnteile);
        Map<Integer, Double> anteile = anteile(lerntage(tage, befunde, ab, STROM_ARTEN), StringRegel.LERN_MIN_TAGE,
                befunde);
        StringRegel.stromNiedrig(gueltig, strom, spannung, ausgefallen)
                .forEach((eingang, s) -> oeffnenHinweis(mandant, k, befunde, eingang, StringRegel.STROM, s, anteile,
                        strom, spannung, jetzt));
        StringRegel.spannungNiedrig(gueltig, spannung, ausgefallen)
                .forEach((eingang, s) -> oeffnenHinweis(mandant, k, befunde, eingang, StringRegel.SPANNUNG, s, anteile,
                        strom, spannung, jetzt));
    }

    private void oeffnenHinweis(UUID mandant, StringRepository.Komponente k, List<StringRepository.Befund> befunde,
            int eingang, String art, StringRegel.Schwach s, Map<Integer, Double> anteile, Map<Integer, Double> strom,
            Map<Integer, Double> spannung, Instant jetzt) {
        if (anteile.isEmpty() || befunde.stream().anyMatch(b -> b.eingang() == eingang && b.behobenAm() == null)) {
            return;
        }
        repo.oeffnen(mandant, k, eingang, art, beginn(s.seit()), jetzt, prozent(s.defizit()), anteile, strom,
                spannung);
    }

    private void ausfaelle(UUID mandant, StringRepository.Komponente k, List<StringRegel.Tag> tage,
            List<StringRepository.Befund> befunde, StringRepository.Lage lage, Double nennKw, LocalDate heute,
            Instant jetzt) {
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % (FENSTER_MIN * 60));
        List<StringWerte.Leistung> l = werte.leistungen(k,
                ende.minus(Duration.ofMinutes((long) FENSTER_MIN * StringRegel.SOFORT_FENSTER)), ende, FENSTER_MIN);
        if (l.size() < StringRegel.SOFORT_FENSTER || !sonneHoch(lage, l.get(0).beginn())) {
            return;
        }
        List<StringRegel.Fenster> fenster = l.stream().map(StringWerte.Leistung::fenster).toList();
        double bezug = nennKw != null ? nennKw : bezug(tage);
        for (StringRepository.Befund b : befunde) {
            if (b.behobenAm() == null && StringRegel.ausfall(b.art())) {
                if (StringRegel.lebtWieder(fenster, b.anteile(), b.eingang(), bezug)) {
                    repo.schliessen(b.id(), jetzt);
                } else {
                    repo.bestaetigen(b.id(), jetzt, 100);
                }
            }
        }
        // Sofort: ein Tag Vorlauf genügt, um zu wissen, dass am Eingang Module hängen.
        Map<Integer, Double> anteile = anteile(lerntage(tage, befunde, heute.plusDays(1), STROM_ARTEN), 1, befunde);
        double hoechste = bezug(tage);
        if (anteile.isEmpty() || abgeregelt(k, ende) || frost(k, jetzt)
                || fenster.stream().anyMatch(f -> StringRegel.amMaximum(f.kw(), hoechste))) {
            return;
        }
        // Am Ausfall festgehalten: hält er so lange an, dass kein freier Lerntag bleibt, lernen die anderen daraus.
        Map<Integer, Double> strom = basis(lerntage(tage, befunde, heute.plusDays(1), STROM_ARTEN),
                StringRegel.Tag::strom, StringRegel.LERN_MIN_TAGE, befunde, StringRepository.Befund::stromAnteile);
        Map<Integer, Double> spannung = basis(lerntage(tage, befunde, heute.plusDays(1), SPANNUNG_ARTEN),
                StringRegel.Tag::spannung, StringRegel.LERN_MIN_TAGE, befunde, StringRepository.Befund::spannungAnteile);
        StringRegel.sofort(fenster, anteile, ausgefallen(befunde), bezug).forEach((eingang, art) -> {
            // Ein Ausfall ersetzt den Hinweis am selben Eingang.
            befunde.stream().filter(b -> b.eingang() == eingang && b.behobenAm() == null).findFirst()
                    .ifPresent(b -> repo.schliessen(b.id(), jetzt));
            repo.oeffnen(mandant, k, eingang, art, l.get(0).beginn(), jetzt, 100, anteile, strom, spannung);
        });
    }

    private boolean abgeregelt(StringRepository.Komponente k, Instant ende) {
        return !history.curtailSlots(k.siteId(), ende.minus(Duration.ofHours(1)), ende).isEmpty();
    }

    private boolean frost(StringRepository.Komponente k, Instant jetzt) {
        Double t = wetter.wetter(k.siteId(), jetzt).minTemperaturC();
        return t != null && t <= PvBefundRegel.SCHNEE_BIS_GRAD_C;
    }

    static double prozent(double anteil) {
        return Math.round(Math.max(0, Math.min(1, anteil)) * 1000) / 10.0;
    }
}
