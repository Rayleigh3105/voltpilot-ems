package com.voltpilot.api.uems;

import com.voltpilot.api.modul.ModulStichtag;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.KostenstelleProzessRepository.Art;
import com.voltpilot.api.uems.MessstelleRepository.Messstelle;
import com.voltpilot.api.web.dto.KostenstelleEnergieDto;
import com.voltpilot.api.web.dto.MessstelleWerteDto;
import com.voltpilot.api.web.dto.VerteilungDto;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Consumer;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Kostenstellen-Sicht (UEMS AP-10 IP-11): was eine Kostenstelle über eine Periode verbraucht hat — gemessen,
 * verteilt, berechnet — und was daneben NIEMANDEM gehört (nicht verteilt).
 *
 * <p><b>Was hier NICHT gerechnet wird — und woher es kommt:</b>
 * <ul>
 *   <li>Die Tageswerte je Messstelle liest das Lese-Modell „Werte je Messstelle“ ({@link MessstelleWerteService},
 *       AP-08 IP-9; gemessen aus {@code messreihe_tag}, berechnet aus der Spur von AP-10 IP-10). Ab Version 2 stehen
 *       sie in {@code messreihe_periode_version} (die Korrektur-Kaskade, AP-08 IP-17) — gelesen wird je Tag die höchste
 *       Version bis zur angefragten; ohne Angabe die neueste. Version 1 bleibt damit lesbar ({@code version=1}).</li>
 *   <li>Eine Messstelle aus Ablesungen hat keine Tageswerte (Messen PR4): über Monat und Jahr liest die Sicht ihre
 *       MONATE aus demselben Lese-Modell (Raster Monat, Version 1, darüber je Monat die höchste Version bis zur
 *       angefragten) und die Ablesezeiträume, die der Kunde jedem Monat zugeordnet hat ({@link AblesungRepository}).
 *       Reicht ein Zeitraum über die Periode hinaus, liest sie die Anteile seiner Tage mit.</li>
 *   <li>Die vier Herkünfte, die Tagesanteile (E12) und die Summen bildet {@link KostenstelleEnergieRegeln} — sie ruft
 *       {@link VerteilungRegeln#amTag}, {@link VerteilungRegeln#erbe} und die Summenregel der Bilanz.</li>
 *   <li>Die Herkunft je Posten baut {@link BilanzwertHerkunft} (E13); der Messwert-Herkunftsvertrag bleibt
 *       unberührt.</li>
 *   <li>Welcher Posten in welchem bereits enthalten ist, sagt {@link KostenstelleDoppelzaehlung} (Captain-Entscheid
 *       14.09.2026: warnen, keine Zahl ändern) — aus den Formeln je Tag, wie {@link BerechnetePeriodenLauf} sie rechnet,
 *       und über dieselben Quellen wie die Zahlen. Die Warnung steht neben den Blöcken und berührt keinen. Beim
 *       Setzen einer Verteilung antwortet dieselbe Regel als Hinweis ({@link #doppelzaehlungBeimSetzen}).</li>
 * </ul>
 *
 * <p><b>Nichts wird gespeichert.</b> Ein verteilter Wert entsteht beim Lesen und trägt die Version seiner Quelle;
 * {@code berechnet_am} ist darum der Zeitpunkt dieser Sicht.
 *
 * <p><b>Mandantenzaun:</b> alles über die App-Verbindung hinter RLS; eine fremde Kostenstelle ist nicht zu finden und
 * damit 404, und ihr „nicht verteilt“ nennt nur Messstellen des eigenen Kundenbereichs. Den Standort-Zaun (Geltung
 * Unternehmen, AP-03 R-A1) trägt die Route: sie reicht ihn als {@code zaun} herein; interne Leser rufen ohne.
 */
@Service
public class KostenstelleEnergieService {

    /** Die Perioden in der Reihenfolge der OpenAPI. */
    public static final List<String> PERIODEN = List.of("tag", "monat", "jahr");

    static final String VORGABE_PERIODE = "monat";

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String MOMENTANWERT = "Momentanwert";

    private final KostenstelleProzessRepository objekte;
    private final KostenstelleEnergieRepository lesen;
    private final MessstelleRepository messstellen;
    private final MessstelleWerteService werte;
    private final BerechnetePeriodenLauf berechnete;
    private final AblesungRepository ablesungen;
    private final MessstelleZuordnungRepository zuordnungen;

    private volatile Clock uhr = Clock.systemUTC();

    public KostenstelleEnergieService(KostenstelleProzessRepository objekte, KostenstelleEnergieRepository lesen,
            MessstelleRepository messstellen, MessstelleWerteService werte, BerechnetePeriodenLauf berechnete,
            AblesungRepository ablesungen, MessstelleZuordnungRepository zuordnungen) {
        this.objekte = objekte;
        this.lesen = lesen;
        this.messstellen = messstellen;
        this.werte = werte;
        this.berechnete = berechnete;
        this.ablesungen = ablesungen;
        this.zuordnungen = zuordnungen;
    }

    /** Nur für Tests: die Uhr für „heute“ und {@code berechnet_am}. */
    void uhrStellen(Clock uhr) {
        this.uhr = uhr;
    }

    @Transactional(readOnly = true)
    public KostenstelleEnergieDto.Energie energie(UUID id, String periodeWort, LocalDate am, String versionText) {
        return energie(id, periodeWort, am, versionText, k -> { });
    }

    /**
     * Wie {@link #energie(UUID, String, LocalDate, String)}; {@code zaun} prüft die Kennung genau dort, wo sie nachgeschlagen
     * wird — nach Periode und Version — und wirft außerhalb dieselbe 404 wie für eine unbekannte.
     *
     * <p>Eine lesende Transaktion: alle Abfragen der Sicht teilen EINE Verbindung (und den Kundenbereich, der ihr einmal
     * gesetzt wird), statt je Abfrage eine eigene zu holen.
     */
    @Transactional(readOnly = true)
    public KostenstelleEnergieDto.Energie energie(UUID id, String periodeWort, LocalDate am, String versionText,
            Consumer<UUID> zaun) {
        String periode = periodeWort == null || periodeWort.isBlank() ? VORGABE_PERIODE : periodeWort.strip();
        if (!PERIODEN.contains(periode)) {
            throw BilanzAbgelehnt.anfrage("periode", "„periode“ ist tag, monat oder jahr.");
        }
        Integer version = version(versionText);
        zaun.accept(id);
        KostenstelleProzessRepository.Objekt k = objekte.finde(Art.KOSTENSTELLE, id).orElseThrow(() ->
                new ResponseStatusException(HttpStatus.NOT_FOUND, "Kostenstelle nicht gefunden."));
        String zoneText = lesen.zeitzone();
        ZoneId zone = zoneText == null ? ZoneId.of("UTC") : ZoneId.of(zoneText);
        Instant jetzt = uhr.instant();
        LocalDate tag = am != null ? am : ModulStichtag.tag(LocalDate.ofInstant(jetzt, zone));
        Sicht s = sicht(null, k, periode, tag, version, zone, jetzt);
        // Die Warnung liest dieselben Quellen und rechnet NICHTS an u: sie steht neben den Blöcken.
        KostenstelleDoppelzaehlung.Urteil doppelt = KostenstelleDoppelzaehlung.pruefe(k.kennzeichen(), s.von(), s.bis(),
                s.ziele(), s.quellen(), formeln(s.von(), s.bis(), jetzt), stellungen());
        return s.antwort(doppelzaehlung(doppelt));
    }

    /**
     * Dieselbe Sicht im Kundenbereich {@code tenant}, den der Aufrufer AUSDRÜCKLICH nennt (UEMS AP-12 IP-6): die
     * Bildung eines Berichts-Abzugs liest über die Verbindung ihres Aufrufers, auch über die Verwaltungsrolle, an der
     * keine RLS filtert. Die Zahlen sind die der Route ohne {@code version} (je Tag die neueste); die Warnung vor doppelter
     * Zählung fehlt ({@code doppelzaehlung} {@code null}) — sie ändert keine Zahl und steht in keinem Abzug.
     */
    KostenstelleEnergieDto.Energie energie(UUID tenant, KostenstelleProzessRepository.Objekt k, String periode,
            LocalDate am, ZoneId zone, Instant jetzt) {
        if (tenant == null || !PERIODEN.contains(periode)) {
            throw new IllegalArgumentException("Mandant und Periode " + PERIODEN + " sind nötig, nicht " + periode);
        }
        return sicht(tenant, k, periode, am, null, zone, jetzt).antwort(null);
    }

    /** Die gerechnete Sicht und was die Warnung daneben liest. */
    private record Sicht(KostenstelleProzessRepository.Objekt k, String periode, LocalDate tag, LocalDate von,
            LocalDate bis, ZoneId zone, Integer version, String berechnetAm, List<VerteilungRegeln.Ziel> ziele,
            List<KostenstelleEnergieRegeln.Quelle> quellen, KostenstelleEnergieRegeln.Urteil u, Herkunft h) {

        KostenstelleEnergieDto.Energie antwort(KostenstelleEnergieDto.Doppelzaehlung doppelzaehlung) {
            return new KostenstelleEnergieDto.Energie(
                    new KostenstelleEnergieDto.Kostenstelle(k.id(), k.kennzeichen(), k.name(), k.gueltigAb(),
                            k.gueltigBis()),
                    periode, tag, von, bis, zone.getId(), version, berechnetAm,
                    block(u.gemessen(), h, true), block(u.verteilt(), h, true), block(u.berechnet(), h, true),
                    block(u.summe(), h, true), block(u.nichtVerteilt(), h, false), doppelzaehlung);
        }
    }

    /**
     * Die Blöcke der Kostenstelle {@code k} über die Periode, in der {@code tag} liegt. {@code tenant} {@code null} = die
     * Route (allein die RLS, dieselben Repository-Aufrufe wie vor AP-12 IP-6); sonst jede Abfrage im genannten Mandanten.
     */
    private Sicht sicht(UUID tenant, KostenstelleProzessRepository.Objekt k, String periode, LocalDate tag,
            Integer version, ZoneId zone, Instant jetzt) {
        LocalDate von = switch (periode) {
            case "tag" -> tag;
            case "monat" -> tag.withDayOfMonth(1);
            default -> tag.withDayOfYear(1);
        };
        LocalDate bis = switch (periode) {
            case "tag" -> tag;
            case "monat" -> YearMonth.from(tag).atEndOfMonth();
            default -> tag.withDayOfYear(tag.lengthOfYear());
        };

        Map<UUID, List<KostenstelleEnergieRepository.Anteil>> anteile = new HashMap<>();
        (tenant == null ? lesen.anteile(von, bis) : lesen.anteile(tenant, von, bis))
                .forEach(a -> anteile.computeIfAbsent(a.messstelleId(), x -> new ArrayList<>()).add(a));
        List<VerteilungRegeln.Ziel> ziele = (tenant == null ? lesen.ziele() : lesen.ziele(tenant)).stream()
                .map(z -> new VerteilungRegeln.Ziel(z.kennzeichen(), z.gueltigAb(), z.gueltigBis()))
                .toList();

        Map<String, Messstelle> nachKennzeichen = new LinkedHashMap<>();
        Map<String, Map<LocalDate, KostenstelleEnergieRegeln.Tageswert>> tageswerte = new HashMap<>();
        Map<String, KostenstelleEnergieRegeln.Ablesung> monatswerte = new HashMap<>();
        Map<String, Map<LocalDate, String>> anlaesse = new HashMap<>();
        Map<String, Map<LocalDate, Map<String, Object>>> tagesHerkunft = new HashMap<>();
        List<KostenstelleEnergieRegeln.Quelle> quellen = new ArrayList<>();
        // Messen PR4: über Monat und Jahr trägt eine Messstelle aus Ablesungen Monate statt Tage; ein Tag hat nie einen
        // Anteil an einem Ablesezeitraum.
        Map<UUID, UUID> ablesungsQuellen = "tag".equals(periode) ? Map.of() : lesen.ablesungsQuellen(tenant);
        // Ablesungen und Monats-Versionen aller dieser Messstellen in je EINEM Zug, nicht je Messstelle.
        Map<UUID, List<AblesungRepository.Wert>> staende = ablesungen.werte(
                tenant == null ? TenantContext.get() : tenant, ablesungsQuellen.values());
        Map<UUID, Map<LocalDate, KostenstelleEnergieRepository.Version>> monatsversionen = new HashMap<>();
        if (version == null || version > 1) {
            lesen.monatsversionen(tenant, ablesungsQuellen.keySet(), von, bis, version).forEach(v -> monatsversionen
                    .computeIfAbsent(v.messstelleId(), x -> new HashMap<>()).put(v.tag(), v));
        }
        List<Messstelle> alle = tenant == null ? messstellen.alle() : messstellen.alle(tenant);
        // Die Monate aller Messstellen aus Ablesungen zuerst: reicht ein Ablesezeitraum über die Periode hinaus, kommen
        // die Anteile seiner Tage für ALLE in einem Zug (Prüfung r4 S15), nicht je Messstelle.
        Map<UUID, KostenstelleEnergieRegeln.Ablesung> abgelesen = new HashMap<>();
        Map<UUID, Map<LocalDate, String>> ablesungsAnlaesse = new HashMap<>();
        LocalDate frueh = von;
        LocalDate spaet = bis;
        for (Messstelle m : alle) {
            UUID ablesung = MessstelleRegeln.BERECHNET.equals(m.art()) ? null : ablesungsQuellen.get(m.id());
            if (ablesung == null) {
                continue;
            }
            Map<LocalDate, String> anlass = new HashMap<>();
            KostenstelleEnergieRegeln.Ablesung a = monate(tenant, m, staende.getOrDefault(ablesung, List.of()),
                    monatsversionen.getOrDefault(m.id(), Map.of()), von, bis, anlass);
            abgelesen.put(m.id(), a);
            ablesungsAnlaesse.put(m.id(), anlass);
            LocalDate[] tage = tageDerAblesezeitraeume(a, von, bis);
            frueh = tage[0].isBefore(frueh) ? tage[0] : frueh;
            spaet = tage[1].isAfter(spaet) ? tage[1] : spaet;
        }
        List<KostenstelleEnergieRepository.Anteil> weit = frueh.equals(von) && spaet.equals(bis) ? List.of()
                : tenant == null ? lesen.anteile(frueh, spaet) : lesen.anteile(tenant, frueh, spaet);
        for (Messstelle m : alle) {
            List<KostenstelleEnergieRepository.Anteil> eigene = anteile.getOrDefault(m.id(), List.of());
            KostenstelleEnergieRegeln.Ablesung a = abgelesen.get(m.id());
            if (a != null) {
                Map<LocalDate, String> anlass = ablesungsAnlaesse.get(m.id());
                if (eigene.isEmpty() && a.monate().isEmpty()) {
                    continue;
                }
                List<KostenstelleEnergieRepository.Anteil> zeilen = zeilenDerAblesezeitraeume(m, eigene, a, von, bis,
                        weit);
                nachKennzeichen.put(m.kennzeichen(), m);
                tageswerte.put(m.kennzeichen(), Map.of());
                monatswerte.put(m.kennzeichen(), a);
                anlaesse.put(m.kennzeichen(), anlass);
                quellen.add(new KostenstelleEnergieRegeln.Quelle(m.kennzeichen(), m.art(), m.hauptgroesse().groesse(),
                        m.hauptgroesse().richtung(), m.hauptgroesse().einheit(), anteile(zeilen), List.of(), a));
                continue;
            }
            // Ohne Anteil zählt eine Messstelle nur mit, wenn sie Mengen trägt: ein Momentanwert ist nie „nicht verteilt“.
            if (eigene.isEmpty() && MOMENTANWERT.equals(m.hauptgroesse().wertart())) {
                continue;
            }
            Map<LocalDate, String> anlass = new HashMap<>();
            Map<LocalDate, KostenstelleEnergieRegeln.Tageswert> tage = tage(tenant, m, von, bis, version, anlass);
            if (eigene.isEmpty() && tage.isEmpty()) {
                continue;
            }
            nachKennzeichen.put(m.kennzeichen(), m);
            tageswerte.put(m.kennzeichen(), tage);
            anlaesse.put(m.kennzeichen(), anlass);
            if (MessstelleRegeln.BERECHNET.equals(m.art()) && !tage.isEmpty()) {
                tagesHerkunft.put(m.kennzeichen(), tagesHerkunft(m, tage, von, bis, zone));
            }
            quellen.add(new KostenstelleEnergieRegeln.Quelle(m.kennzeichen(), m.art(), m.hauptgroesse().groesse(),
                    m.hauptgroesse().richtung(), m.hauptgroesse().einheit(), anteile(eigene),
                    List.copyOf(tage.values())));
        }

        KostenstelleEnergieRegeln.Urteil u = KostenstelleEnergieRegeln.energie(k.kennzeichen(), von, bis, ziele,
                quellen);
        String berechnetAm = MessstelleWerteRegeln.iso(jetzt, zone);
        Herkunft h = new Herkunft(k.kennzeichen(), periode, schluessel(periode, von), berechnetAm, zone,
                nachKennzeichen, tageswerte, monatswerte, anlaesse, tagesHerkunft);
        return new Sicht(k, periode, tag, von, bis, zone, version, berechnetAm, ziele, quellen, u, h);
    }

    private static List<KostenstelleEnergieRegeln.Anteil> anteile(List<KostenstelleEnergieRepository.Anteil> zeilen) {
        return zeilen.stream().map(a -> new KostenstelleEnergieRegeln.Anteil(a.kostenstelle(), a.anteilProzent(),
                a.gueltigAb(), a.gueltigBis(), a.fassung())).toList();
    }

    // ------------------------------------------------------------------------------ Ablesungen (Messen PR4)

    /**
     * Die Monate einer Messstelle aus Ablesungen im Zeitraum: Version 1 aus dem Lese-Modell „Werte je Messstelle“
     * (Raster Monat - dieselbe Zahl wie an der Messstelle), darüber je Monat die höchste Version bis zur angefragten
     * ({@code neueste}, aus {@code messreihe_periode_version}), dazu die Ablesezeiträume aus den Ständen
     * ({@code staende}, neueste Fassung), die der Kunde jedem Monat zugeordnet hat (die schließende Ablesung trägt den
     * Monat). Ein Monat ohne gespeicherte Zeile fehlt - unbekannt, nicht 0.
     */
    private KostenstelleEnergieRegeln.Ablesung monate(UUID tenant, Messstelle m, List<AblesungRepository.Wert> staende,
            Map<LocalDate, KostenstelleEnergieRepository.Version> neueste, LocalDate von, LocalDate bis,
            Map<LocalDate, String> anlass) {
        MessstelleWerteDto.Werte w = tenant == null
                ? werte.werte(m.kennzeichen(), "monat", von.toString(), bis.toString(), "1")
                : werte.werte(tenant, m, "monat", von.toString(), bis.toString(), "1");
        Map<YearMonth, List<VerteilungRegeln.Ablesezeitraum>> zeitraeume = new HashMap<>();
        for (int i = 1; i < staende.size(); i++) {
            AblesungRepository.Wert a = staende.get(i - 1);
            AblesungRepository.Wert b = staende.get(i);
            if (b.monat() != null) {
                zeitraeume.computeIfAbsent(YearMonth.from(b.monat()), x -> new ArrayList<>())
                        .add(new VerteilungRegeln.Ablesezeitraum(a.zeitpunkt(), b.zeitpunkt()));
            }
        }
        List<KostenstelleEnergieRegeln.Monatswert> raus = new ArrayList<>();
        for (MessstelleWerteDto.Wert x : w.werte()) {
            if (x.grund() != null || x.zustand() == null) {
                continue;
            }
            LocalDate erster = OffsetDateTime.parse(x.von()).toLocalDate();
            YearMonth monat = YearMonth.from(erster);
            List<VerteilungRegeln.Ablesezeitraum> imMonat = List.copyOf(zeitraeume.getOrDefault(monat, List.of()));
            KostenstelleEnergieRegeln.Monatswert mw = new KostenstelleEnergieRegeln.Monatswert(monat, imMonat,
                    x.menge(), x.zustand(), x.abdeckungProzent(), x.version() == null ? 1 : x.version(),
                    x.kennzeichen() == null ? List.of() : x.kennzeichen());
            KostenstelleEnergieRepository.Version v = neueste.get(erster);
            if (v != null && v.version() > mw.version()) {
                mw = new KostenstelleEnergieRegeln.Monatswert(monat, imMonat, v.menge(), v.zustand(),
                        v.abdeckungProzent(), v.version(), saetze(v.kennzeichen()));
                anlass.put(erster, v.anlass());
            }
            raus.add(mw);
        }
        return new KostenstelleEnergieRegeln.Ablesung(ZoneId.of(w.zeitzone()), List.copyOf(raus));
    }

    /**
     * Die Anteile, die die Tage der Ablesezeiträume brauchen: reicht ein Zeitraum über die Periode hinaus (28.08. bis
     * 03.10., dem September zugeordnet), gelten auch die Zeilen seiner Tage davor und danach - sonst sähe ein Anteil,
     * der am 31.08. endete, wie „nicht verteilt“ aus. {@code weit} sind die Zeilen ALLER Messstellen über die Tage aller
     * Ablesezeiträume (ein Zug); hier bleiben die dieser Messstelle, die ihre eigenen Tage berühren.
     */
    private static List<KostenstelleEnergieRepository.Anteil> zeilenDerAblesezeitraeume(Messstelle m,
            List<KostenstelleEnergieRepository.Anteil> eigene, KostenstelleEnergieRegeln.Ablesung a, LocalDate von,
            LocalDate bis, List<KostenstelleEnergieRepository.Anteil> weit) {
        LocalDate[] tage = tageDerAblesezeitraeume(a, von, bis);
        if (tage[0].equals(von) && tage[1].equals(bis)) {
            return eigene;
        }
        return weit.stream()
                .filter(x -> x.messstelleId().equals(m.id()))
                .filter(x -> !x.gueltigAb().isAfter(tage[1])
                        && (x.gueltigBis() == null || !x.gueltigBis().isBefore(tage[0])))
                .toList();
    }

    /** Der erste und der letzte Tag, den die Periode oder einer der Ablesezeiträume berührt. */
    private static LocalDate[] tageDerAblesezeitraeume(KostenstelleEnergieRegeln.Ablesung a, LocalDate von,
            LocalDate bis) {
        LocalDate frueh = von;
        LocalDate spaet = bis;
        for (KostenstelleEnergieRegeln.Monatswert mw : a.monate()) {
            for (VerteilungRegeln.Ablesezeitraum z : mw.ablesezeitraeume()) {
                LocalDate erster = LocalDate.ofInstant(z.von(), a.zone());
                LocalDate letzter = LocalDate.ofInstant(z.bis().minusNanos(1), a.zone());
                frueh = erster.isBefore(frueh) ? erster : frueh;
                spaet = letzter.isAfter(spaet) ? letzter : spaet;
            }
        }
        return new LocalDate[] {frueh, spaet};
    }

    // ------------------------------------------------------------------------------ Doppelzählung

    /**
     * Die „Unterzähler von“-Stellungen des Mandanten (Zählerbaum S4): eine Messstelle ist in jeder enthalten, unter der
     * sie im elektrischen Baum hängt — dieselben wirksamen Zeilen, die auch die Bilanz liest.
     */
    private List<KostenstelleDoppelzaehlung.Stellung> stellungen() {
        Map<UUID, String> kennzeichen = new HashMap<>();
        messstellen.alle().forEach(m -> kennzeichen.put(m.id(), m.kennzeichen()));
        List<KostenstelleDoppelzaehlung.Stellung> raus = new ArrayList<>();
        for (MessstelleZuordnungRepository.StellungZeile s : MessstelleService.wirksam(zuordnungen.stellungenAlle())) {
            if (!"Unterzähler".equals(s.stellung()) || s.unterzaehlerVon() == null) {
                continue;
            }
            String teil = kennzeichen.get(s.messstelleId());
            String von = kennzeichen.getOrDefault(s.unterzaehlerVon(), s.unterzaehlerVonKennzeichen());
            if (teil != null && von != null) {
                raus.add(new KostenstelleDoppelzaehlung.Stellung(teil, von, s.gueltigAb(), s.gueltigBis()));
            }
        }
        return List.copyOf(raus);
    }

    /**
     * Die Formeln der berechneten Messstellen je Tag aus {@link BerechnetePeriodenLauf#formelnJeTag} (dieselbe Stelle,
     * die rechnet), zu Tagen mit gleichen Termen zusammengelegt. Beim {@code rest} geht ein Zufluss mit +, Abfluss und
     * zugeordnet mit − ein ({@link BilanzAbleitung}); ein Messkanal-Term ist keine Messstelle.
     */
    private List<KostenstelleDoppelzaehlung.Formel> formeln(LocalDate von, LocalDate bis, Instant jetzt) {
        Map<UUID, String> ziele = lesen.kennzeichenDerZiele();
        List<KostenstelleDoppelzaehlung.Formel> raus = new ArrayList<>();
        berechnete.formelnJeTag(TenantContext.get(), von, bis, jetzt).forEach((kz, jeTag) -> {
            LocalDate ab = null;
            LocalDate letzter = null;
            List<KostenstelleDoppelzaehlung.Term> terme = null;
            for (Map.Entry<LocalDate, BerechnetePeriodenLauf.TagesFormel> e : jeTag.entrySet()) {
                List<KostenstelleDoppelzaehlung.Term> heute = e.getValue().terme().stream()
                        .map(t -> term(t, ziele)).toList();
                if (terme != null && terme.equals(heute) && e.getKey().equals(letzter.plusDays(1))) {
                    letzter = e.getKey();
                    continue;
                }
                if (terme != null) {
                    raus.add(new KostenstelleDoppelzaehlung.Formel(kz, ab, letzter, terme));
                }
                ab = e.getKey();
                letzter = ab;
                terme = heute;
            }
            if (terme != null) {
                raus.add(new KostenstelleDoppelzaehlung.Formel(kz, ab, letzter, terme));
            }
        });
        return raus;
    }

    /**
     * Die Warnung beim Setzen einer Verteilung (Captain-Entscheid: warnen, nicht ablehnen): an jeder Kostenstelle, an die
     * {@code messstelle} am Tag {@code tag} eine Zeile hat, die Paare, in denen sie Teil oder Summe ist — dieselbe Regel
     * und dieselben Posten wie die Sicht, nur ohne Tageswerte (die Einrichtung zählt, nicht der Wert). Kostenstellen ohne
     * Befund fehlen; nichts wird geschrieben.
     */
    public List<VerteilungDto.Doppelzaehlung> doppelzaehlungBeimSetzen(UUID messstelle, LocalDate tag) {
        Map<UUID, List<KostenstelleEnergieRepository.Anteil>> anteile = new HashMap<>();
        lesen.anteile(tag, tag).forEach(a -> anteile.computeIfAbsent(a.messstelleId(), x -> new ArrayList<>()).add(a));
        List<KostenstelleEnergieRepository.Anteil> eigene = anteile.getOrDefault(messstelle, List.of());
        if (eigene.isEmpty()) {
            return List.of();
        }
        List<VerteilungRegeln.Ziel> ziele = lesen.ziele().stream()
                .map(z -> new VerteilungRegeln.Ziel(z.kennzeichen(), z.gueltigAb(), z.gueltigBis())).toList();
        String selbst = null;
        List<KostenstelleEnergieRegeln.Quelle> quellen = new ArrayList<>();
        for (Messstelle m : messstellen.alle()) {
            if (m.id().equals(messstelle)) {
                selbst = m.kennzeichen();
            }
            List<KostenstelleEnergieRepository.Anteil> zeilen = anteile.get(m.id());
            if (zeilen != null) {
                quellen.add(new KostenstelleEnergieRegeln.Quelle(m.kennzeichen(), m.art(), m.hauptgroesse().groesse(),
                        m.hauptgroesse().richtung(), m.hauptgroesse().einheit(),
                        zeilen.stream().map(a -> new KostenstelleEnergieRegeln.Anteil(a.kostenstelle(), a.anteilProzent(),
                                a.gueltigAb(), a.gueltigBis(), a.fassung())).toList(),
                        List.of()));
            }
        }
        if (selbst == null) {
            return List.of();
        }
        Map<String, UUID> kostenstellen = new HashMap<>();
        lesen.kennzeichenDerZiele().forEach((id, kz) -> kostenstellen.put(kz, id));
        List<KostenstelleDoppelzaehlung.Formel> formeln = formeln(tag, tag, uhr.instant());
        List<VerteilungDto.Doppelzaehlung> raus = new ArrayList<>();
        for (String k : new TreeSet<>(eigene.stream().map(KostenstelleEnergieRepository.Anteil::kostenstelle).toList())) {
            String kz = selbst;
            KostenstelleDoppelzaehlung.Urteil u = KostenstelleDoppelzaehlung.pruefe(k, tag, tag, ziele, quellen, formeln,
                    stellungen());
            KostenstelleEnergieDto.Doppelzaehlung d = doppelzaehlung(new KostenstelleDoppelzaehlung.Urteil(
                    u.enthalten().stream().filter(e -> kz.equals(e.teil()) || kz.equals(e.summe())).toList(),
                    u.nichtPruefbar().stream().filter(n -> kz.equals(n.messstelle())).toList()));
            if (!d.enthalten().isEmpty() || !d.nichtPruefbar().isEmpty()) {
                raus.add(new VerteilungDto.Doppelzaehlung(new VerteilungDto.Kostenstelle(kostenstellen.get(k), k), tag,
                        d.enthalten(), d.nichtPruefbar()));
            }
        }
        return raus;
    }

    private static KostenstelleDoppelzaehlung.Term term(BerechnetePeriodenLauf.TermRef t, Map<UUID, String> ziele) {
        String vorzeichen = t.rolle() == null ? t.vorzeichen()
                : BilanzAbleitung.ZUFLUSS.equals(t.rolle()) ? "+" : KostenstelleDoppelzaehlung.VORZEICHEN_MINUS;
        return new KostenstelleDoppelzaehlung.Term(t.entityId() != null ? null : t.kennzeichen(),
                t.verteilungZiel() == null ? null : ziele.get(t.verteilungZiel()), t.anteil(), vorzeichen, t.faktor());
    }

    private static KostenstelleEnergieDto.Doppelzaehlung doppelzaehlung(KostenstelleDoppelzaehlung.Urteil u) {
        return new KostenstelleEnergieDto.Doppelzaehlung(
                u.enthalten().stream().map(e -> new KostenstelleEnergieDto.Enthalten(e.teil(), e.summe(), e.umfang(),
                        e.kette(), e.zeitraeume().stream()
                                .map(z -> new KostenstelleEnergieDto.Zeitraum(z.von(), z.bis())).toList(),
                        e.satz())).toList(),
                u.nichtPruefbar().stream().map(n -> new KostenstelleEnergieDto.NichtPruefbar(n.messstelle(), n.grund(),
                        n.kette(), n.satz())).toList());
    }

    // ------------------------------------------------------------------------------ Tageswerte

    /**
     * Die Tageswerte einer Messstelle im Zeitraum: Version 1 aus dem Lese-Modell „Werte je Messstelle“, darüber je Tag
     * die höchste Version bis {@code version} aus {@code messreihe_periode_version}. Ein Tag ohne gespeicherte Zeile
     * (noch nicht gebildet, keine Quelle) hat keinen Tageswert — er ist unbekannt, nicht 0.
     */
    private Map<LocalDate, KostenstelleEnergieRegeln.Tageswert> tage(UUID tenant, Messstelle m, LocalDate von,
            LocalDate bis, Integer version, Map<LocalDate, String> anlass) {
        // Ausdrücklich Version 1: ohne Angabe zeigt das Lese-Modell seit AP-08 IP-18 die neueste; die Auswahl bis
        // „version“ trifft diese Sicht unten selbst.
        MessstelleWerteDto.Werte w = tenant == null
                ? werte.werte(m.kennzeichen(), "tag", von.toString(), bis.toString(), "1")
                : werte.werte(tenant, m, "tag", von.toString(), bis.toString(), "1");
        Map<UUID, MessstelleWerteDto.Quelle> bindungen = new HashMap<>();
        w.quellen().forEach(q -> bindungen.put(q.id(), q));
        boolean berechnet = MessstelleRegeln.BERECHNET.equals(m.art());
        Map<String, Map<LocalDate, KostenstelleEnergieRepository.Version>> versionen = new HashMap<>();
        Map<LocalDate, KostenstelleEnergieRegeln.Tageswert> raus = new LinkedHashMap<>();
        for (MessstelleWerteDto.Wert x : w.werte()) {
            if (x.grund() != null || x.zustand() == null) {
                continue;
            }
            LocalDate tag = OffsetDateTime.parse(x.von()).toLocalDate();
            KostenstelleEnergieRegeln.Tageswert tw = new KostenstelleEnergieRegeln.Tageswert(tag, x.menge(),
                    x.zustand(), x.abdeckungProzent(), x.version() == null ? 1 : x.version(),
                    x.kennzeichen() == null ? List.of() : x.kennzeichen());
            if (version == null || version > 1) {
                MessstelleWerteDto.Quelle q = x.quelle() == null ? null : bindungen.get(x.quelle());
                String spur = berechnet ? "ms:" + m.id() : q == null ? null : q.komponente() + ":" + q.kanal();
                if (spur != null) {
                    Map<LocalDate, KostenstelleEnergieRepository.Version> je = versionen.computeIfAbsent(spur, s -> {
                        Map<LocalDate, KostenstelleEnergieRepository.Version> neueste = new HashMap<>();
                        (tenant == null
                                ? lesen.versionen(berechnet ? null : q.komponente(), berechnet ? null : q.kanal(),
                                        berechnet ? m.id() : null, von, bis, version)
                                : lesen.versionen(tenant, berechnet ? null : q.komponente(),
                                        berechnet ? null : q.kanal(), berechnet ? m.id() : null, von, bis, version))
                                .forEach(v -> neueste.put(v.tag(), v));
                        return neueste;
                    });
                    KostenstelleEnergieRepository.Version v = je.get(tag);
                    if (v != null && v.version() > tw.version()) {
                        tw = new KostenstelleEnergieRegeln.Tageswert(tag, v.menge(), v.zustand(), v.abdeckungProzent(),
                                v.version(), saetze(v.kennzeichen()));
                        anlass.put(tag, v.anlass());
                    }
                }
            }
            raus.put(tag, tw);
        }
        return raus;
    }

    // ------------------------------------------------------------------------------ Antwort

    private record Herkunft(String kostenstelle, String periode, String schluessel, String berechnetAm, ZoneId zone,
            Map<String, Messstelle> messstellen, Map<String, Map<LocalDate, KostenstelleEnergieRegeln.Tageswert>> tage,
            Map<String, KostenstelleEnergieRegeln.Ablesung> monate, Map<String, Map<LocalDate, String>> anlaesse,
            Map<String, Map<LocalDate, Map<String, Object>>> tagesHerkunft) {}

    /**
     * Die Herkunft jedes Tageswerts einer BERECHNETEN Messstelle (AP-10 IP-12): der gespeicherte Satz des Tages in der
     * Version, die die Sicht zeigt — Eingänge in DIESER Version, ab Version 2 mit Auslöser. Eine gemessene Messstelle
     * hat keinen; ihr Tag trägt {@code herkunft: null}.
     */
    private Map<LocalDate, Map<String, Object>> tagesHerkunft(Messstelle m,
            Map<LocalDate, KostenstelleEnergieRegeln.Tageswert> tage, LocalDate von, LocalDate bis, ZoneId zone) {
        Map<Instant, LocalDate> tagJeBeginn = new HashMap<>();
        Map<Instant, Map<String, Object>> je = werte.herkunft().umschlaege(m.id(), m.kennzeichen(),
                BerechnetePeriodenRepository.TAG, von.minusDays(1).atStartOfDay(zone).toInstant(),
                bis.plusDays(2).atStartOfDay(zone).toInstant(), zone, f -> {
                    KostenstelleEnergieRegeln.Tageswert tw = f.tag() == null ? null : tage.get(f.tag());
                    if (tw == null) {
                        return null;
                    }
                    tagJeBeginn.put(f.beginn(), f.tag());
                    return new BilanzwertHerkunftLeser.Wert(tw.version(), new BilanzwertHerkunft.Ergebnis(
                            text(tw.menge()), tw.zustand(), tw.abdeckungProzent(), tw.kennzeichen()));
                });
        Map<LocalDate, Map<String, Object>> raus = new HashMap<>();
        je.forEach((beginn, umschlag) -> raus.put(tagJeBeginn.get(beginn), umschlag));
        return raus;
    }

    private static KostenstelleEnergieDto.Block block(KostenstelleEnergieRegeln.Block b, Herkunft h, boolean verteilt) {
        return new KostenstelleEnergieDto.Block(b.menge(), b.einheit(), b.zustand(), b.grund(),
                b.summen().stream().map(s -> new KostenstelleEnergieDto.Summe(s.groesse(), s.richtung(), s.einheit(),
                        s.menge(), s.zustand(), s.abdeckungProzent(), s.vorhanden(), s.gesamt(), s.fehlend())).toList(),
                b.posten().stream().map(p -> posten(p, h, verteilt)).toList());
    }

    private static KostenstelleEnergieDto.Posten posten(KostenstelleEnergieRegeln.Posten p, Herkunft h,
            boolean verteilt) {
        Messstelle m = h.messstellen().get(p.messstelle());
        KostenstelleEnergieRegeln.Ablesung a = h.monate().get(p.messstelle());
        return new KostenstelleEnergieDto.Posten(
                new KostenstelleEnergieDto.MessstelleRef(m.id(), m.kennzeichen(), m.name(), m.art()),
                p.groesse(), p.richtung(), p.einheit(), p.menge(), p.zustand(), p.abdeckungProzent(), p.version(),
                p.kennzeichen(), p.fassungen(), p.fehlend(),
                p.tage().stream().map(t -> new KostenstelleEnergieDto.Tag(t.tag(), t.anteilProzent(), t.quelleMenge(),
                        t.menge(), t.zustand(), t.abdeckungProzent(), t.version(), t.grund(),
                        h.tagesHerkunft().getOrDefault(p.messstelle(), Map.of()).get(t.tag()))).toList(),
                verteilt ? herkunft(p, h) : null,
                p.monate().isEmpty() ? null : p.monate().stream().map(x -> new KostenstelleEnergieDto.Monat(
                        x.monat().toString(), x.ablesezeitraeume().stream()
                                .map(z -> new KostenstelleEnergieDto.Ablesezeitraum(
                                        MessstelleWerteRegeln.iso(z.von(), a.zone()),
                                        MessstelleWerteRegeln.iso(z.bis(), a.zone()))).toList(),
                        x.anteilProzent(), x.quelleMenge(), x.menge(), x.zustand(), x.abdeckungProzent(), x.version(),
                        x.grund(), x.geaendertAm())).toList());
    }

    /**
     * Der Herkunfts-Satz eines Postens (E13, {@code bilanzwert-herkunft}): Art {@code verteilt}, Ziel die Kostenstelle,
     * die Verteilungs-Fassung des letzten verteilten Tages, EIN Eingang — die Quelle über dieselben Tage, mit ihrer
     * höchsten Version — und ab Version 2 der Auslöser aus der Version der Quelle.
     */
    private static Map<String, Object> herkunft(KostenstelleEnergieRegeln.Posten p, Herkunft h) {
        if (!p.monate().isEmpty()) {
            return herkunftDerMonate(p, h);
        }
        Map<LocalDate, KostenstelleEnergieRegeln.Tageswert> quelle = h.tage().getOrDefault(p.messstelle(), Map.of());
        List<KostenstelleEnergieRegeln.Tag> tage = p.tage();
        List<BilanzAbleitung.Summand> summanden = new ArrayList<>();
        LinkedHashSet<String> kennzeichen = new LinkedHashSet<>();
        int quelleVersion = 1;
        for (KostenstelleEnergieRegeln.Tag t : tage) {
            KostenstelleEnergieRegeln.Tageswert tw = quelle.get(t.tag());
            if (tw == null) {
                summanden.add(new BilanzAbleitung.Summand(t.tag().toString(), null, BilanzAbleitung.KEINE_WERTE, null,
                        1, List.of(), "+", BigDecimal.ONE));
                continue;
            }
            summanden.add(new BilanzAbleitung.Summand(t.tag().toString(), tw.menge(), tw.zustand(),
                    tw.abdeckungProzent(), tw.version(), List.of(), "+", BigDecimal.ONE));
            tw.kennzeichen().stream().filter(s -> !ErgebnisZustand.istKorrigiert(s)).forEach(kennzeichen::add);
            quelleVersion = Math.max(quelleVersion, tw.version());
        }
        KostenstelleEnergieRegeln.Tag letzter = tage.get(tage.size() - 1);
        String ausloeser = null;
        if (p.version() > 1) {
            KostenstelleEnergieRegeln.Tag erster = tage.stream().filter(t -> t.version() == p.version()).findFirst()
                    .orElse(letzter);
            String anlass = h.anlaesse().getOrDefault(p.messstelle(), Map.of()).get(erster.tag());
            ausloeser = BilanzwertHerkunft.ausloeser(anlass, List.of(p.messstelle()), erster.tag().toString(),
                    p.version());
        }
        return satz(p, h, summanden, kennzeichen, quelleVersion, letzter.anteilProzent(), ausloeser);
    }

    /**
     * Der Herkunfts-Satz eines Postens aus Ablesungen (Messen PR4): EIN Eingang - die Monate der Quelle mit ihrer
     * höchsten Version -, der Anteil des letzten Monats mit Anteil. Wechselt der Anteil in jedem Monat, gibt es keinen,
     * den der Satz nennen könnte: er sagt dann, dass die Verteilung fehlt ({@code fehlt: [verteilung]}), statt einen zu
     * erfinden.
     */
    private static Map<String, Object> herkunftDerMonate(KostenstelleEnergieRegeln.Posten p, Herkunft h) {
        Map<YearMonth, KostenstelleEnergieRegeln.Monatswert> quelle = new HashMap<>();
        KostenstelleEnergieRegeln.Ablesung a = h.monate().get(p.messstelle());
        if (a != null) {
            a.monate().forEach(mw -> quelle.put(mw.monat(), mw));
        }
        List<BilanzAbleitung.Summand> summanden = new ArrayList<>();
        LinkedHashSet<String> kennzeichen = new LinkedHashSet<>();
        int quelleVersion = 1;
        for (KostenstelleEnergieRegeln.Monat x : p.monate()) {
            KostenstelleEnergieRegeln.Monatswert mw = quelle.get(x.monat());
            if (mw == null) {
                summanden.add(new BilanzAbleitung.Summand(x.monat().toString(), null, BilanzAbleitung.KEINE_WERTE,
                        null, 1, List.of(), "+", BigDecimal.ONE));
                continue;
            }
            summanden.add(new BilanzAbleitung.Summand(x.monat().toString(), mw.menge(), mw.zustand(),
                    mw.abdeckungProzent(), mw.version(), List.of(), "+", BigDecimal.ONE));
            mw.kennzeichen().stream().filter(k -> !ErgebnisZustand.istKorrigiert(k)).forEach(kennzeichen::add);
            quelleVersion = Math.max(quelleVersion, mw.version());
        }
        KostenstelleEnergieRegeln.Monat letzter = p.monate().get(p.monate().size() - 1);
        BigDecimal anteil = p.monate().stream().map(KostenstelleEnergieRegeln.Monat::anteilProzent)
                .filter(x -> x != null).reduce((erste, zweite) -> zweite).orElse(null);
        String ausloeser = null;
        if (p.version() > 1) {
            KostenstelleEnergieRegeln.Monat erster = p.monate().stream().filter(x -> x.version() == p.version())
                    .findFirst().orElse(letzter);
            String anlass = h.anlaesse().getOrDefault(p.messstelle(), Map.of()).get(erster.monat().atDay(1));
            ausloeser = BilanzwertHerkunft.ausloeser(anlass, List.of(p.messstelle()), erster.monat().toString(),
                    p.version());
        }
        return satz(p, h, summanden, kennzeichen, quelleVersion, anteil, ausloeser);
    }

    /** Der Satz aus den Summanden der Quelle; {@code anteil} {@code null} = keine Verteilung zu nennen. */
    private static Map<String, Object> satz(KostenstelleEnergieRegeln.Posten p, Herkunft h,
            List<BilanzAbleitung.Summand> summanden, LinkedHashSet<String> kennzeichen, int quelleVersion,
            BigDecimal anteil, String ausloeser) {
        if (quelleVersion > 1) {
            kennzeichen.add(ErgebnisZustand.korrigiert(quelleVersion));
        }
        BilanzAbleitung.SummeUrteil s = BilanzAbleitung.summeOhneAnzeige(summanden);
        BilanzwertHerkunft.Urteil urteil = BilanzwertHerkunft.herkunft(new BilanzwertHerkunft.Eingang(
                BilanzwertHerkunft.VERTEILT, h.kostenstelle(), h.periode(), h.schluessel(), null, null,
                BilanzwertHerkunft.periodeEnde(h.periode(), h.schluessel(), h.zone()), h.berechnetAm(), p.version(),
                ausloeser,
                anteil == null ? null : new BilanzwertHerkunft.Verteilungsbezug(p.fassungen().stream()
                        .mapToInt(Integer::intValue).max().orElse(1), h.kostenstelle(), text(anteil)),
                List.of(new BilanzwertHerkunft.Eingangswert(p.messstelle(), null, "gesamt",
                        s.vorhanden() == 0 ? null : text(s.menge()), s.zustand(), s.abdeckungProzent(), quelleVersion,
                        List.copyOf(kennzeichen))),
                new BilanzwertHerkunft.Ergebnis(text(p.menge()), p.zustand(), p.abdeckungProzent(), p.kennzeichen())));
        return BilanzwertHerkunft.umschlag(urteil);
    }

    // ------------------------------------------------------------------------------ Gerüst

    private static Integer version(String text) {
        if (text == null || text.isBlank()) {
            return null;
        }
        try {
            int v = Integer.parseInt(text.strip());
            if (v >= 1) {
                return v;
            }
        } catch (NumberFormatException e) {
            // fällt unten durch
        }
        throw BilanzAbgelehnt.anfrage("version", "„version“ ist eine ganze Zahl ab 1.");
    }

    private static String schluessel(String periode, LocalDate von) {
        return switch (periode) {
            case "tag" -> von.toString();
            case "monat" -> YearMonth.from(von).toString();
            default -> String.valueOf(von.getYear());
        };
    }

    private static String text(BigDecimal zahl) {
        return BilanzwertHerkunft.betrag(zahl);
    }

    private static List<String> saetze(String json) {
        if (json == null) {
            return List.of();
        }
        try {
            return JSON.readValue(json, new TypeReference<List<String>>() {});
        } catch (Exception e) {
            throw new IllegalStateException("Kennzeichen einer Version sind kein JSON-Array: " + json, e);
        }
    }
}
