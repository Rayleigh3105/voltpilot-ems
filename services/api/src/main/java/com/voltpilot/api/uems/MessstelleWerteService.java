package com.voltpilot.api.uems;

import com.voltpilot.api.modul.ModulStichtag;
import com.voltpilot.api.measurement.MeasurementHistoryService.EnergieAusLeistung;
import com.voltpilot.api.measurement.MesskanalService;
import com.voltpilot.api.measurement.SpeicherklasseHistorie;
import com.voltpilot.api.measurement.SpeicherklasseHistorie.Verweis;
import com.voltpilot.api.measurement.SpeicherklasseHistorie.Zeile;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.MessstelleQuelleRepository.Quelle;
import com.voltpilot.api.uems.MessstelleRepository.Messstelle;
import com.voltpilot.api.uems.MessstelleWerteRegeln.Abgelehnt;
import com.voltpilot.api.uems.MessstelleWerteRegeln.Bindung;
import com.voltpilot.api.uems.MessstelleWerteRegeln.Deckung;
import com.voltpilot.api.uems.MessstelleWerteRegeln.Form;
import com.voltpilot.api.uems.MessstelleWerteRegeln.OhneZahl;
import com.voltpilot.api.uems.MessstelleWerteRegeln.Raster;
import com.voltpilot.api.uems.MessstelleWerteRegeln.Reihe;
import com.voltpilot.api.uems.MessstelleWerteRegeln.Schritt;
import com.voltpilot.api.uems.MessstelleWerteRegeln.Zeitraum;
import com.voltpilot.api.web.dto.MessstelleWerteDto;
import com.voltpilot.api.zugriff.RechtPruefung;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Das Lese-Modell „Werte je Messstelle“ (UEMS AP-08 IP-9): die erste Fläche, an der ein Kunde seine
 * Verbrauchszahlen abholt. <b>Eine Zahl verlässt diesen Dienst nie ohne ihren Zustand, ihre Abdeckung
 * und ihre Kennzeichen.</b>
 *
 * <p><b>Was hier NICHT gerechnet wird — und woher es kommt:</b>
 * <ul>
 *   <li>Menge, Zustand, Kennzeichen, Abdeckung, vorläufig/endgültig und Version stehen in den
 *       Speicherklassen und werden über den Lesepfad {@link SpeicherklasseHistorie} GELESEN:
 *       Viertelstunde aus {@code messreihe_viertelstunde}, Tag aus {@code messreihe_tag}, Monat und
 *       Jahr aus {@code messreihe_periode} — Tag, Monat und Jahr also aus den PERIODENSTÄNDEN, nie
 *       als Summe der Viertelstunden (F8: 2 304 kWh, die Summe wäre 1 966,4).</li>
 *   <li>Die Stunde ist keine Speicherklasse: sie ist je Schritt der freie Zeitraum der Regel
 *       ({@code ZeitraumMenge.raster} über den Lesepfad), mit ihrer Abdeckung aus Zeitraum und
 *       Kadenz zur Messzeit (§4.5, eine fehlende Viertelstunde zählt mit), vorläufig/endgültig
 *       {@link TagRegeln#zustand}.</li>
 *   <li>Eine Periode OHNE Zeile hat „keine Werte“ — mit 0 erhaltenen von so vielen erwarteten Werten,
 *       wie die Kadenz-Kette zu ihrem Beginn sagt ({@link KadenzRegeln#wirksam}), nie 0 kWh. Liegen
 *       darunter aber Rohwerte oder Viertelstunden, ist sie nur noch nicht gebildet und sagt das.</li>
 *   <li>Sätze spricht dieser Dienst keine: die Kennzeichen sind die gespeicherten des Vertrags
 *       ({@code docs/contracts/v2/ergebnis-zustand.md}), Beschriftung und Tagesdauer kommen aus
 *       {@link ErgebnisZustand#raster} und {@link ErgebnisZustand#tagesdauer}.</li>
 * </ul>
 *
 * <p><b>Nur die Rolle {@code fuehrend}</b> der Hauptgröße liefert — eine Vergleichsquelle oder eine
 * Nebengröße nie. Welche Reihe einen Schritt beantwortet, entscheidet {@link MessstelleWerteRegeln#deckung}.
 *
 * <p><b>Mandantenzaun:</b> alles über die App-Verbindung hinter RLS; eine fremde Messstelle ist nicht
 * zu finden und damit 404, nie 403.
 */
@Service
public class MessstelleWerteService {

    private final JdbcTemplate jdbc;
    private final MessstelleRepository messstellen;
    private final MessstelleQuelleRepository quellen;
    private final QuelleKadenzRepository kadenzen;
    private final MesskanalService kanaele;
    private final SpeicherklasseHistorie historie;
    private final BerechnetePeriodenRepository berechnete;
    private final BilanzwertHerkunftLeser herkunft;
    private final WertVersionenLeser versionen;

    private volatile Clock uhr = Clock.systemUTC();

    public MessstelleWerteService(JdbcTemplate jdbc, MessstelleRepository messstellen,
            MessstelleQuelleRepository quellen, QuelleKadenzRepository kadenzen, MesskanalService kanaele,
            SpeicherklasseHistorie historie, BerechnetePeriodenRepository berechnete) {
        this.jdbc = jdbc;
        this.messstellen = messstellen;
        this.quellen = quellen;
        this.kadenzen = kadenzen;
        this.kanaele = kanaele;
        this.historie = historie;
        this.berechnete = berechnete;
        this.herkunft = new BilanzwertHerkunftLeser(berechnete);
        this.versionen = new WertVersionenLeser(jdbc);
    }

    /** Die Herkunft gespeicherter berechneter Werte (AP-10 IP-12) — derselbe Leser für Bilanz und Kostenstelle. */
    BilanzwertHerkunftLeser herkunft() {
        return herkunft;
    }

    /** Nur für Tests: die Uhr, an der die Frist (vorläufig/endgültig) gemessen wird. */
    void uhrStellen(Clock uhr) {
        this.uhr = uhr;
    }

    public MessstelleWerteDto.Werte werte(String kennzeichen, String raster, String von, String bis,
            String version) {
        return werte(kennzeichen, raster, von, bis, version, versionen);
    }

    // ------------------------------------------------------------------ gebündelt lesen (vp-perf3-server H1)

    /** Eine Anfrage an {@link #vorrat}: dieselben Angaben wie {@link #werte(String, String, String, String, String)}. */
    public record Anfrage(String kennzeichen, String raster, String von, String bis) {}

    /**
     * Wie {@link #werte(String, String, String, String, String)}, die Lesungen aber aus {@code vorrat}, soweit er sie
     * gebündelt gelesen hat - was er nicht hat, liest diese Anfrage einzeln wie sonst. Dieselbe Antwort.
     */
    public MessstelleWerteDto.Werte werte(String kennzeichen, String raster, String von, String bis, String version,
            Vorrat vorrat) {
        Form form = pruefe(() -> MessstelleWerteRegeln.form(raster, von, bis, version));
        Leser leser = vorrat.gilt() ? vorrat : direkt;
        return werte(lesen(kennzeichen, form, versionen, id -> { }, null, leser), form, leser);
    }

    /**
     * Was {@link #werte(String, String, String, String, String)} für jede der {@code anfragen} einzeln läse, in einem
     * Zug je Art (vp-perf3-server H1, Portfolio-Kennzahlen mit vielen Hauptzählern): Messstellen, ihre Bindungen und
     * Ablesungen, die Zone je Anlage und Stichtag, die Zone des Unternehmens (einmal), die gespeicherten Tage bzw.
     * Perioden je Reihe, ihre Versionen, ihre Ereignis-Verweise und die Zuordnung an der Box. Jede gebündelte Lesung
     * ist die Einzel-Abfrage je Schlüssel als {@code LATERAL} (dieselben Zeilen, dieselbe Reihenfolge, dieselbe
     * Obergrenze). Was eine Anfrage darüber hinaus braucht (Ablesung, berechnete Spur, Stunde und Viertelstunde,
     * Lücken), liest sie weiter einzeln.
     */
    public Vorrat vorrat(List<Anfrage> anfragen) {
        UUID tenant = TenantContext.get();
        Vorrat v = new Vorrat(tenant);
        Set<String> kennzeichen = new LinkedHashSet<>();
        anfragen.forEach(a -> kennzeichen.add(a.kennzeichen()));
        if (tenant == null || kennzeichen.isEmpty()) {
            return v;
        }
        Map<String, Messstelle> ms = messstellen.findeNachKennzeichen(kennzeichen);
        kennzeichen.forEach(k -> v.messstellen.put(k, Optional.ofNullable(ms.get(k))));
        List<UUID> ids = ms.values().stream().map(Messstelle::id).distinct().toList();
        v.quellen.putAll(quellen.derMessstellen(ids));
        Map<UUID, UUID> ablesung = new AblesungRepository(jdbc).quellen(tenant, ids);
        ids.forEach(id -> v.ablesung.put(id, ablesung.get(id)));

        // Die Zone je Anlage und Stichtag - erst sie bestimmt den Zeitraum und damit die Reihen-Fenster.
        record Plan(Messstelle m, Form form, List<Quelle> fuehrend, Instant stichtag) {}
        List<Plan> plaene = new ArrayList<>();
        Set<List<Object>> zonen = new LinkedHashSet<>();
        for (Anfrage a : anfragen) {
            Messstelle m = ms.get(a.kennzeichen());
            if (m == null || v.ablesung.get(m.id()) != null) {
                continue; // keine Messstelle (404) oder Ablesung: einzeln
            }
            Form form;
            try {
                form = MessstelleWerteRegeln.form(a.raster(), a.von(), a.bis(), null);
            } catch (RuntimeException e) {
                continue; // die Anfrage lehnt einzeln ab, mit ihrem Grund
            }
            List<Quelle> fuehrend = fuehrend(m, v);
            Instant stichtag = stichtag(form);
            UUID site = zoneSite(fuehrend, stichtag);
            if (site != null) {
                zonen.add(List.of(site, stichtag));
            }
            plaene.add(new Plan(m, form, fuehrend, stichtag));
        }
        v.standortZonen.putAll(standortZonen(tenant, zonen));

        Set<SpeicherklasseHistorie.Fenster> tage = new LinkedHashSet<>();
        Map<String, Set<SpeicherklasseHistorie.Fenster>> perioden = new LinkedHashMap<>();
        Set<WertVersionenLeser.Periodenfenster> versionenFenster = new LinkedHashSet<>();
        Set<SpeicherklasseHistorie.Fenster> ereignisse = new LinkedHashSet<>();
        Map<List<Object>, Integer> zuordnungen = new LinkedHashMap<>();
        for (Plan p : plaene) {
            Zeitraum z;
            try {
                z = MessstelleWerteRegeln.zeitraum(p.form(), zone(tenant, p.fuehrend(), p.stichtag(), v).id());
            } catch (RuntimeException e) {
                continue;
            }
            for (Map.Entry<Reihe, List<Schritt>> r : reihen(deckung(p.m(), z, bindungen(p.fuehrend()))).entrySet()) {
                UUID e = r.getKey().entityId();
                String k = r.getKey().kanal();
                if (k == null || k.contains("[*]")) {
                    continue; // fragt mit LIKE bzw. IS NULL: einzeln
                }
                Instant von = r.getValue().get(0).von();
                Instant bis = r.getValue().get(r.getValue().size() - 1).bis();
                switch (z.raster()) {
                    case TAG -> tage.add(new SpeicherklasseHistorie.Fenster(e, k, von, bis.minusSeconds(1)));
                    case MONAT, JAHR -> perioden.computeIfAbsent(z.raster().wort(), x -> new LinkedHashSet<>())
                            .add(new SpeicherklasseHistorie.Fenster(e, k, von, bis));
                    default -> { }
                }
                if (z.raster() == Raster.TAG || z.raster() == Raster.MONAT || z.raster() == Raster.JAHR) {
                    versionenFenster.add(new WertVersionenLeser.Periodenfenster(z.raster().wort(), e, k, von, bis));
                    ereignisse.add(new SpeicherklasseHistorie.Fenster(e, k, von, bis));
                }
            }
            List<Quelle> imZeitraum = imZeitraum(p.fuehrend(), z.von(), z.bis());
            if (!imZeitraum.isEmpty()) {
                zuordnungen.putIfAbsent(zuordnungsfrage(imZeitraum, z), zuordnungen.size() + 1);
            }
        }
        v.tage.putAll(historie.tage(tenant, tage));
        perioden.forEach((art, f) -> v.perioden.computeIfAbsent(art, x -> new HashMap<>())
                .putAll(historie.perioden(tenant, art, f)));
        v.versionen.putAll(versionen.perioden(tenant, versionenFenster));
        v.ereignisse.putAll(historie.ereignisVerweise(tenant, ereignisse));
        v.zuordnungen.putAll(nichtZugeordnet(zuordnungen));
        return v;
    }

    /** Die Zone des Standorts je (Anlage, Stichtag) - die Abfrage von {@link #zone} je Schlüssel als {@code LATERAL}. */
    private Map<List<Object>, List<String>> standortZonen(UUID tenant, Set<List<Object>> schluessel) {
        Map<List<Object>, List<String>> out = new HashMap<>();
        List<List<Object>> k = List.copyOf(schluessel);
        k.forEach(x -> out.put(x, new ArrayList<>()));
        if (k.isEmpty()) {
            return out;
        }
        // Die Einzel-Abfrage bindet den Stichtag als Zeitstempel an `?::date`: der Treiber schickt ihn als Text in der
        // Zone der JVM, und PostgreSQL nimmt davon das Datum. Hier dasselbe Datum, als Text gebunden.
        ZoneId jvm = ZoneId.systemDefault();
        jdbc.query(con -> {
            var ps = con.prepareStatement("""
                    SELECT k.i, x.zeitzone FROM unnest(?::uuid[], ?::text[]) WITH ORDINALITY AS k(site, tag, i)
                    CROSS JOIN LATERAL (SELECT st.zeitzone FROM anlage_standort a
                      JOIN standort st ON st.id = a.standort_id AND st.tenant_id = a.tenant_id
                     WHERE a.tenant_id = ? AND a.site_id = k.site AND a.aufgehoben_am IS NULL
                       AND a.gueltig_ab <= k.tag::date AND (a.gueltig_bis IS NULL OR a.gueltig_bis >= k.tag::date)
                     ORDER BY a.gueltig_ab DESC LIMIT 1) x
                    """);
            ps.setArray(1, con.createArrayOf("uuid", k.stream().map(x -> x.get(0)).toArray()));
            ps.setArray(2, con.createArrayOf("text", k.stream()
                    .map(x -> LocalDate.ofInstant((Instant) x.get(1), jvm).toString()).toArray()));
            ps.setObject(3, tenant);
            return ps;
        }, rs -> {
            out.get(k.get(rs.getInt("i") - 1)).add(rs.getString("zeitzone"));
        });
        return out;
    }

    /** {@link #nichtZugeordnetDirekt} für viele Fragen in EINER Abfrage: welche Frage (Nummer) trifft zu. */
    private Map<List<Object>, Boolean> nichtZugeordnet(Map<List<Object>, Integer> fragen) {
        Map<List<Object>, Boolean> out = new HashMap<>();
        fragen.keySet().forEach(f -> out.put(f, false));
        if (fragen.isEmpty()) {
            return out;
        }
        List<Integer> nr = new ArrayList<>();
        List<Object> komponenten = new ArrayList<>();
        List<Object> kanaele = new ArrayList<>();
        List<Object> von = new ArrayList<>();
        List<Object> bis = new ArrayList<>();
        fragen.forEach((f, i) -> {
            for (int j = 0; j < f.size(); j += 4) {
                nr.add(i);
                komponenten.add(f.get(j));
                kanaele.add(f.get(j + 1));
                von.add(Timestamp.from((Instant) f.get(j + 2)));
                bis.add(Timestamp.from((Instant) f.get(j + 3)));
            }
        });
        Map<Integer, List<Object>> jeNummer = new HashMap<>();
        fragen.forEach((f, i) -> jeNummer.put(i, f));
        jdbc.query(con -> {
            var ps = con.prepareStatement("""
                    SELECT DISTINCT b.i FROM unnest(?::int[], ?::uuid[], ?::text[], ?::timestamptz[], ?::timestamptz[])
                               AS b(i, komponente, kanal, von, bis)
                      JOIN device_measurement_selection d ON d.entity_id = b.komponente AND d.point_key = b.kanal
                     WHERE EXISTS (SELECT 1 FROM device_measurement_sample s
                                     JOIN site st ON st.id = s.site_id
                                    WHERE s.device_id = d.device_id AND s.point_key = b.kanal
                                      AND s.quality = 'good' AND s.time >= b.von AND s.time < b.bis)
                       AND NOT EXISTS (SELECT 1 FROM device_measurement_sample s
                                    WHERE s.entity_id = b.komponente AND s.point_key = b.kanal
                                      AND s.entity_id IS NOT NULL AND s.role IS DISTINCT FROM 'spiegel'
                                      AND s.time >= b.von AND s.time < b.bis)
                    """);
            ps.setArray(1, con.createArrayOf("integer", nr.toArray()));
            ps.setArray(2, con.createArrayOf("uuid", komponenten.toArray()));
            ps.setArray(3, con.createArrayOf("text", kanaele.toArray()));
            ps.setArray(4, con.createArrayOf("timestamptz", von.toArray()));
            ps.setArray(5, con.createArrayOf("timestamptz", bis.toArray()));
            return ps;
        }, rs -> {
            out.put(jeNummer.get(rs.getInt(1)), true);
        });
        return out;
    }

    /**
     * Die Lesungen, die {@link #lesen} je Messstelle stellt: einzeln ({@link #direkt}) oder aus einem {@link Vorrat}.
     * Beide liefern dieselben Zeilen.
     */
    private interface Leser {
        Optional<Messstelle> messstelle(String kennzeichen);

        List<Quelle> quellen(UUID messstelle);

        UUID ablesung(UUID tenant, UUID messstelle);

        List<String> standortZone(UUID tenant, UUID site, Instant stichtag);

        List<String> unternehmenZone(UUID tenant);

        List<Zeile> tage(UUID tenant, UUID entity, String kanal, Instant von, Instant bis);

        List<Zeile> perioden(UUID tenant, UUID entity, String kanal, String art, Instant von, Instant bis);

        Map<Instant, List<WertVersionenLeser.Version>> versionen(UUID tenant, String ebene, UUID entity, String kanal,
                Instant von, Instant bis);

        List<Verweis> ereignisse(UUID tenant, UUID entity, String kanal, Instant von, Instant bis);

        boolean nichtZugeordnet(List<Quelle> imZeitraum, Zeitraum z);
    }

    /** Jede Lesung einzeln, wie bisher. */
    private final Leser direkt = new Leser() {
        @Override
        public Optional<Messstelle> messstelle(String kennzeichen) {
            return messstellen.findeNachKennzeichen(kennzeichen);
        }

        @Override
        public List<Quelle> quellen(UUID messstelle) {
            return quellen.derMessstelle(messstelle);
        }

        @Override
        public UUID ablesung(UUID tenant, UUID messstelle) {
            return new AblesungRepository(jdbc).quelle(tenant, messstelle);
        }

        @Override
        public List<String> standortZone(UUID tenant, UUID site, Instant stichtag) {
            return jdbc.queryForList("""
                    SELECT st.zeitzone FROM anlage_standort a
                      JOIN standort st ON st.id = a.standort_id AND st.tenant_id = a.tenant_id
                     WHERE a.tenant_id = ? AND a.site_id = ? AND a.aufgehoben_am IS NULL
                       AND a.gueltig_ab <= ?::date AND (a.gueltig_bis IS NULL OR a.gueltig_bis >= ?::date)
                     ORDER BY a.gueltig_ab DESC LIMIT 1
                    """, String.class, tenant, site, Timestamp.from(stichtag), Timestamp.from(stichtag));
        }

        @Override
        public List<String> unternehmenZone(UUID tenant) {
            return jdbc.queryForList("SELECT zeitzone FROM unternehmen WHERE tenant_id = ? ORDER BY created_at, id LIMIT 1",
                    String.class, tenant);
        }

        @Override
        public List<Zeile> tage(UUID tenant, UUID entity, String kanal, Instant von, Instant bis) {
            return historie.tage(tenant, entity, kanal, von, bis);
        }

        @Override
        public List<Zeile> perioden(UUID tenant, UUID entity, String kanal, String art, Instant von, Instant bis) {
            return historie.perioden(tenant, entity, kanal, art, von, bis);
        }

        @Override
        public Map<Instant, List<WertVersionenLeser.Version>> versionen(UUID tenant, String ebene, UUID entity,
                String kanal, Instant von, Instant bis) {
            return versionen.perioden(tenant, ebene, entity, kanal, null, von, bis);
        }

        @Override
        public List<Verweis> ereignisse(UUID tenant, UUID entity, String kanal, Instant von, Instant bis) {
            return historie.ereignisVerweise(tenant, entity, kanal, von, bis);
        }

        @Override
        public boolean nichtZugeordnet(List<Quelle> imZeitraum, Zeitraum z) {
            return nichtZugeordnetDirekt(imZeitraum, z);
        }
    };

    /**
     * Die gebündelt gelesenen Antworten für {@link #werte(String, String, String, String, String, Vorrat)} - nur im
     * Mandanten, in dem {@link #vorrat} sie las. Ein Schlüssel, den er nicht hat, liest er einzeln; die Zone des
     * Unternehmens (für alle Messstellen dieselbe) liest er höchstens einmal.
     */
    public final class Vorrat implements Leser {
        private final UUID tenant;
        private final Map<String, Optional<Messstelle>> messstellen = new HashMap<>();
        private final Map<UUID, List<Quelle>> quellen = new HashMap<>();
        private final Map<UUID, UUID> ablesung = new HashMap<>();
        private final Map<List<Object>, List<String>> standortZonen = new HashMap<>();
        private List<String> unternehmenZone;
        private final Map<SpeicherklasseHistorie.Fenster, List<Zeile>> tage = new HashMap<>();
        private final Map<String, Map<SpeicherklasseHistorie.Fenster, List<Zeile>>> perioden = new HashMap<>();
        private final Map<WertVersionenLeser.Periodenfenster, Map<Instant, List<WertVersionenLeser.Version>>> versionen =
                new HashMap<>();
        private final Map<SpeicherklasseHistorie.Fenster, List<Verweis>> ereignisse = new HashMap<>();
        private final Map<List<Object>, Boolean> zuordnungen = new HashMap<>();
        private int einzeln;

        private Vorrat(UUID tenant) {
            this.tenant = tenant;
        }

        /** Wie oft eine Anfrage einen Schlüssel nicht im Vorrat fand und einzeln las (für Tests). */
        int einzeln() {
            return einzeln;
        }

        private Leser nachlesen() {
            einzeln++;
            return direkt;
        }

        /** Gilt nur im Mandanten, in dem er gelesen wurde. */
        boolean gilt() {
            return tenant != null && tenant.equals(TenantContext.get());
        }

        @Override
        public Optional<Messstelle> messstelle(String kennzeichen) {
            Optional<Messstelle> m = messstellen.get(kennzeichen);
            return m != null ? m : nachlesen().messstelle(kennzeichen);
        }

        @Override
        public List<Quelle> quellen(UUID messstelle) {
            List<Quelle> q = quellen.get(messstelle);
            return q != null ? q : nachlesen().quellen(messstelle);
        }

        @Override
        public UUID ablesung(UUID t, UUID messstelle) {
            return t.equals(tenant) && ablesung.containsKey(messstelle) ? ablesung.get(messstelle)
                    : nachlesen().ablesung(t, messstelle);
        }

        @Override
        public List<String> standortZone(UUID t, UUID site, Instant stichtag) {
            List<String> z = t.equals(tenant) ? standortZonen.get(List.of(site, stichtag)) : null;
            return z != null ? z : nachlesen().standortZone(t, site, stichtag);
        }

        @Override
        public List<String> unternehmenZone(UUID t) {
            if (!t.equals(tenant)) {
                return direkt.unternehmenZone(t);
            }
            if (unternehmenZone == null) {
                unternehmenZone = List.copyOf(direkt.unternehmenZone(t));
            }
            return unternehmenZone;
        }

        @Override
        public List<Zeile> tage(UUID t, UUID entity, String kanal, Instant von, Instant bis) {
            List<Zeile> z = t.equals(tenant) ? tage.get(new SpeicherklasseHistorie.Fenster(entity, kanal, von, bis)) : null;
            return z != null ? z : nachlesen().tage(t, entity, kanal, von, bis);
        }

        @Override
        public List<Zeile> perioden(UUID t, UUID entity, String kanal, String art, Instant von, Instant bis) {
            List<Zeile> z = t.equals(tenant) ? perioden.getOrDefault(art, Map.of())
                    .get(new SpeicherklasseHistorie.Fenster(entity, kanal, von, bis)) : null;
            return z != null ? z : nachlesen().perioden(t, entity, kanal, art, von, bis);
        }

        @Override
        public Map<Instant, List<WertVersionenLeser.Version>> versionen(UUID t, String ebene, UUID entity, String kanal,
                Instant von, Instant bis) {
            Map<Instant, List<WertVersionenLeser.Version>> v = t.equals(tenant)
                    ? versionen.get(new WertVersionenLeser.Periodenfenster(ebene, entity, kanal, von, bis)) : null;
            return v != null ? v : nachlesen().versionen(t, ebene, entity, kanal, von, bis);
        }

        @Override
        public List<Verweis> ereignisse(UUID t, UUID entity, String kanal, Instant von, Instant bis) {
            List<Verweis> e = t.equals(tenant)
                    ? ereignisse.get(new SpeicherklasseHistorie.Fenster(entity, kanal, von, bis)) : null;
            return e != null ? e : nachlesen().ereignisse(t, entity, kanal, von, bis);
        }

        @Override
        public boolean nichtZugeordnet(List<Quelle> imZeitraum, Zeitraum z) {
            Boolean b = zuordnungen.get(zuordnungsfrage(imZeitraum, z));
            return b != null ? b : nachlesen().nichtZugeordnet(imZeitraum, z);
        }
    }

    /**
     * Die Route {@code GET …/werte}: wie {@link #werte(String, String, String, String, String)}, dazu die Frist (UEMS
     * AP-12 IP-16, B16) — NUR an der Route. Die Leser im Haus (Kostenstellen, Kennzahlen, Bilanz, berechnete Perioden,
     * Bericht-Bildung) lesen eine alte Periode weiter als „keine Werte“ und brechen an ihr nie ab.
     */
    public MessstelleWerteDto.Werte werteDerRoute(String kennzeichen, String raster, String von, String bis,
            String version, Consumer<UUID> zaun, EingaengeImZugriff eingaenge) {
        Form form = pruefe(() -> MessstelleWerteRegeln.form(raster, von, bis, version));
        // Stichtag-Grenze: die Route zeigt nie einen Wert nach heute (Bühnen-Bestand der Prüfumgebung, siehe grenze).
        Lesung l = lesen(kennzeichen, form, versionen, zaun, uhr.instant());
        if (ausserhalb(l, eingaenge)) {
            Zone zone = l.zone();
            return new MessstelleWerteDto.Werte(messstelle(l), l.z().raster().wort(),
                    MessstelleWerteRegeln.iso(l.z().von(), zone.id()), MessstelleWerteRegeln.iso(l.z().bis(), zone.id()),
                    zone.id().getId(), zone.herkunft(), form.version(), quellen(l), List.of(), null,
                    RechtPruefung.AUSSERHALB_ZUGRIFF);
        }
        MessstelleWerteDto.Werte antwort = werte(l, form);
        pruefeAufbewahrung(l, form.version());
        return antwort;
    }

    /**
     * Der Zaun der Routen über die Eingänge einer berechneten Messstelle (AP-03 R-A3): {@code true}, wenn jeder Eingang,
     * der in [{@code von}, {@code bis}] (Tage, beide eingeschlossen) in ihre Zahl eingeht, im Zugriff liegt.
     */
    @FunctionalInterface
    public interface EingaengeImZugriff {
        boolean alle(UUID messstelle, LocalDate von, LocalDate bis);
    }

    /**
     * Eine BERECHNETE Messstelle, von deren Eingängen im angefragten Zeitraum einer außerhalb des Zugriffs liegt: dann
     * fehlt die gespeicherte Zahl ganz — kein Schritt, keine Summe, keine Abdeckung, keine Version (AP-03 R-A3), an ihrer
     * Stelle {@code ausserhalb_zugriff} (R-A6). Nur die Routen fragen; die Leser im Haus rechnen mit allen Eingängen.
     */
    private static boolean ausserhalb(Lesung l, EingaengeImZugriff eingaenge) {
        if (!MessstelleRegeln.BERECHNET.equals(l.m().art())) {
            return false;
        }
        ZoneId zone = l.zone().id();
        return !eingaenge.alle(l.m().id(), LocalDate.ofInstant(l.z().von(), zone),
                LocalDate.ofInstant(l.z().bis().minusNanos(1), zone));
    }

    private static MessstelleWerteDto.Messstelle messstelle(Lesung l) {
        return new MessstelleWerteDto.Messstelle(l.m().id(), l.m().kennzeichen(), l.m().name(), l.m().art(),
                l.haupt().groesse(), l.haupt().richtung(), l.haupt().einheit(), l.haupt().wertart());
    }

    /** Der früheste freigegebene Berichtsstand, der GENAU diese Periode der Messstelle in Version 1 zitiert. */
    private static final String FESTGEHALTEN = "SELECT s.nr, s.freigegeben_am FROM bericht_quelle q "
            + "JOIN bericht_stand s ON s.tenant_id = q.tenant_id AND s.bericht_id = q.bericht_id AND s.nr = q.stand_nr "
            + "WHERE q.tenant_id = ? AND q.objekt_id = ? AND q.art = ? AND q.bezug <> ? AND q.stand_nr IS NOT NULL "
            + "AND q.version = 1 AND q.erster_tag = ? AND q.letzter_tag = ? ORDER BY s.freigegeben_am, s.nr LIMIT 1";

    /**
     * Nach den Fristen (Bericht-Vertrag S4, B16): fragt die Anfrage GENAU EINE Periode — Monat oder Jahr, die Perioden,
     * die ein Bericht zitiert — einer gemessenen Reihe in Version 1 (angefragt oder als neueste), und liegt sie jenseits
     * der Aufbewahrung ohne Zeile und ohne etwas darunter, ist sie nicht mehr gespeichert: 404
     * {@code wert_nicht_mehr_gespeichert} mit dem Berichtsstand, der sie festhält ({@code FESTGEHALTEN}; eine mittelbare
     * Quelle zählt nicht, ihr Wert steht nicht als Zahl im Abzug). Eine Version ab 2 hat keine Frist und antwortet weiter;
     * innerhalb der Aufbewahrung bleibt eine Periode ohne Zeile „keine Werte“.
     */
    private void pruefeAufbewahrung(Lesung l, Integer version) {
        Zeitraum z = l.z();
        if (l.spur() != null || l.deckung().size() != 1 || (z.raster() != Raster.MONAT && z.raster() != Raster.JAHR)) {
            return;
        }
        Map.Entry<Schritt, Deckung> e = l.deckung().entrySet().iterator().next();
        Schritt s = e.getKey();
        Reihe reihe = e.getValue().reihe();
        if (reihe == null || !MessstelleWerteRegeln.jenseitsDerAufbewahrung(s.von(), l.jetzt())) {
            return;
        }
        Gelesen g = l.gelesen().get(reihe);
        if (g.zeilen().containsKey(s.von()) || g.mitDaten().contains(s.von())
                || WertVersionenRegeln.wahl(nummern(g.versionen().getOrDefault(s.von(), List.of())), version)
                        .version() != 1) {
            return;
        }
        ZoneId zone = l.zone().id();
        LocalDate ersterTag = s.von().atZone(zone).toLocalDate();
        String schluessel = z.raster() == Raster.MONAT ? YearMonth.from(ersterTag).toString()
                : String.valueOf(ersterTag.getYear());
        List<Map.Entry<Integer, Instant>> staende = jdbc.query(FESTGEHALTEN,
                (rs, i) -> Map.entry(rs.getInt("nr"), rs.getTimestamp("freigegeben_am").toInstant()), l.tenant(),
                l.m().id(), BerichtRegeln.QUELLE_ARTEN.get(0), BerichtRegeln.MITTELBAR, ersterTag,
                s.bis().atZone(zone).toLocalDate().minusDays(1));
        Map.Entry<Integer, Instant> stand = staende.isEmpty() ? null : staende.get(0);
        throw new MessstelleWerteRegeln.WertNichtMehrGespeichert(z.raster().wort(), schluessel,
                stand == null ? null : stand.getKey(), stand == null ? null : stand.getValue(), zone);
    }

    /**
     * Wie {@link #werte(String, String, String, String, String)}, die Versionen ab 2 aber aus {@code versionen} — der
     * Korrektur-Kaskade (AP-11 IP-8), die sie in IHRER Transaktion eben geschrieben hat. Version 1, die Quellen und die
     * Einstellungen ändert keine Kaskade; sie liest weiter der Kundenbereich über Row-Level-Security.
     */
    MessstelleWerteDto.Werte werte(String kennzeichen, String raster, String von, String bis, String version,
            WertVersionenLeser versionen) {
        Form form = pruefe(() -> MessstelleWerteRegeln.form(raster, von, bis, version));
        return werte(lesen(kennzeichen, form, versionen), form);
    }

    /**
     * Die Werte einer Messstelle, deren Mandanten der Aufrufer AUSDRÜCKLICH nennt — stets die neueste Version (UEMS
     * AP-12 IP-5). Die Bildung eines Berichts-Abzugs liest über die Verbindung ihres Aufrufers; die Kaskade hält eine
     * der Verwaltungsrolle, an der keine RLS filtert — darum nie über das Kennzeichen allein ({@link BerichtAbzugBildung}).
     * Die Versionen liest der Leser dieses Dienstes, also dieselbe Verbindung.
     */
    MessstelleWerteDto.Werte werte(UUID tenant, Messstelle m, String raster, String von, String bis) {
        return werte(tenant, m, raster, von, bis, null);
    }

    /**
     * Wie {@link #werte(UUID, Messstelle, String, String, String)}, mit {@code version} wie die Route ({@code null} =
     * die neueste) — die Kostenstellen-Sicht fragt Version 1 und legt die späteren selbst darüber (UEMS AP-12 IP-6).
     */
    MessstelleWerteDto.Werte werte(UUID tenant, Messstelle m, String raster, String von, String bis, String version) {
        Form form = pruefe(() -> MessstelleWerteRegeln.form(raster, von, bis, version));
        return werte(lesen(tenant, m, form, versionen), form);
    }

    /**
     * Der Wert eines Monats, wie ihn eine Fläche neben anderen Angaben zeigt (Messen PR5, Konzept §10.2): GENAU der
     * Schritt, den {@code GET …/werte?raster=monat} für diesen Monat in der neuesten Version zeigt - dieselbe Regel,
     * dieselben Kennzeichen, dieselbe Herkunft. Ohne {@code zuordnung} (sie sagt etwas über die Box im Zeitraum, nicht
     * über die Zahl) und ohne die Frist der Route: ein Monat jenseits der Aufbewahrung ist hier „keine Werte“ wie für
     * jeden Leser im Haus. {@code wert} ist {@code null} NUR, wenn ein Eingang einer berechneten Messstelle im Monat
     * außerhalb des Zugriffs liegt (AP-03 R-A3) - dann fehlt die Zahl ganz und {@code ausserhalbZugriff} ist gesetzt.
     */
    public record Monatswert(String zeitzone, MessstelleWerteDto.Wert wert, String ausserhalbZugriff) {}

    /**
     * Der {@link Monatswert} der Messstelle {@code m} im Monat {@code monat} (Tage in der Zone, die die Werte-Regel für
     * sie wählt) im Kundenbereich des Aufrufers. {@code eingaenge} ist der Zaun der Routen über die Eingänge einer
     * berechneten Messstelle.
     */
    public Monatswert monatswert(Messstelle m, YearMonth monat, EingaengeImZugriff eingaenge) {
        UUID tenant = TenantContext.get();
        Form form = pruefe(() -> MessstelleWerteRegeln.form(Raster.MONAT.wort(), monat.atDay(1).toString(),
                monat.atEndOfMonth().toString(), null));
        Lesung l = lesen(tenant, m, form, versionen);
        if (ausserhalb(l, eingaenge)) {
            return new Monatswert(l.zone().id().getId(), null, RechtPruefung.AUSSERHALB_ZUGRIFF);
        }
        return new Monatswert(l.zone().id().getId(), schritte(l, form).get(0), null);
    }

    private MessstelleWerteDto.Werte werte(Lesung l, Form form) {
        return werte(l, form, direkt);
    }

    private MessstelleWerteDto.Werte werte(Lesung l, Form form, Leser leser) {
        Zeitraum z = l.z();
        Zone zone = l.zone();
        return new MessstelleWerteDto.Werte(messstelle(l), z.raster().wort(), MessstelleWerteRegeln.iso(z.von(), zone.id()),
                MessstelleWerteRegeln.iso(z.bis(), zone.id()), zone.id().getId(), zone.herkunft(), form.version(),
                quellen(l), schritte(l, form), l.ablesung() != null ? null : zuordnung(l.imZeitraum(), z, leser));
    }

    /** Die Schritte des Zeitraums in der angefragten Version, je mit Herkunft. */
    private List<MessstelleWerteDto.Wert> schritte(Lesung l, Form form) {
        // Eine Version, die es an keinem Schritt gibt, ist eine benannte Ablehnung — nie leer, nie die höchste.
        int hoechste = 1;
        for (Map.Entry<Schritt, Deckung> e : l.deckung().entrySet()) {
            hoechste = Math.max(hoechste, hoechsteVersion(l, e.getKey(), e.getValue()));
        }
        WertVersionenRegeln.pruefeVorhanden(form.version(), hoechste);

        Map<Instant, Map<String, Object>> herkuenfte = herkuenfte(l, beginn -> {
            WertVersionenRegeln.Wahl w = WertVersionenRegeln.wahl(
                    nummern(l.spurVersionen().getOrDefault(beginn, List.of())), form.version());
            return w.gespeichert() ? w.version() : null;
        });
        List<MessstelleWerteDto.Wert> werte = new ArrayList<>();
        for (Map.Entry<Schritt, Deckung> e : l.deckung().entrySet()) {
            werte.add(schritt(l, e.getKey(), e.getValue(), form.version(), herkuenfte));
        }
        return List.copyOf(werte);
    }

    /**
     * {@code nicht_zugeordnet}, wenn im Zeitraum an der Box gute Werte einer führenden Bindung ankamen, ihre Reihe
     * aber keinen einzigen trägt — die Werte kommen an, gehören aber zu keiner Reihe (der Komponente fehlt die
     * Datenquelle). Sonst {@code null}. Dieselben zwei Kriterien wie das Register
     * ({@link MessstelleRegisterRepository#werte}): die Box über die Mess-Selektion, die Reihe über
     * {@code entity_id} + Rolle nicht {@code spiegel}. Kein Schritt, keine Zahl und kein Grund ändert sich — die
     * Schritte sagen weiter, was die Reihe hat; das Feld sagt dazu, was die Box sieht.
     *
     * <p><b>Standort-Zaun:</b> die Box-Werte zählen nur an einer Anlage im Zugriff ({@code JOIN site}, RLS
     * {@code site_scope}). Die Komponente ist über {@code measurement_point} gezäunt, ihre Mess-Selektion aber nicht
     * ({@code entity_id} ohne {@code site_id}), und jeder Wert trägt die Anlage, an der er ankam — nach einem Umzug
     * die alte. Ohne den Join verriete das Wort Werte einer fremden Anlage.
     */
    private static String zuordnung(List<Quelle> imZeitraum, Zeitraum z, Leser leser) {
        if (imZeitraum.isEmpty()) {
            return null;
        }
        return leser.nichtZugeordnet(imZeitraum, z) ? MessstelleBeobachtung.NICHT_ZUGEORDNET : null;
    }

    /** Die Spannen der Bindungen im Zeitraum, wie {@link #zuordnung} sie fragt - auch der Schlüssel im Vorrat. */
    private static List<Object> zuordnungsfrage(List<Quelle> imZeitraum, Zeitraum z) {
        List<Object> frage = new ArrayList<>();
        for (Quelle q : imZeitraum) {
            frage.add(q.entityId());
            frage.add(q.kanal());
            frage.add(q.gueltigAb().isAfter(z.von()) ? q.gueltigAb() : z.von());
            frage.add(q.gueltigBis() != null && q.gueltigBis().isBefore(z.bis()) ? q.gueltigBis() : z.bis());
        }
        return frage;
    }

    private boolean nichtZugeordnetDirekt(List<Quelle> imZeitraum, Zeitraum z) {
        UUID[] komponenten = imZeitraum.stream().map(Quelle::entityId).toArray(UUID[]::new);
        String[] kanaele = imZeitraum.stream().map(Quelle::kanal).toArray(String[]::new);
        Timestamp[] von = imZeitraum.stream().map(q -> Timestamp.from(
                q.gueltigAb().isAfter(z.von()) ? q.gueltigAb() : z.von())).toArray(Timestamp[]::new);
        Timestamp[] bis = imZeitraum.stream().map(q -> Timestamp.from(
                q.gueltigBis() != null && q.gueltigBis().isBefore(z.bis()) ? q.gueltigBis() : z.bis()))
                .toArray(Timestamp[]::new);
        Boolean an = jdbc.query(con -> {
            var ps = con.prepareStatement("""
                    SELECT EXISTS (
                        SELECT 1 FROM unnest(?::uuid[], ?::text[], ?::timestamptz[], ?::timestamptz[])
                                   AS b(komponente, kanal, von, bis)
                          JOIN device_measurement_selection d ON d.entity_id = b.komponente AND d.point_key = b.kanal
                         WHERE EXISTS (SELECT 1 FROM device_measurement_sample s
                                         JOIN site st ON st.id = s.site_id
                                        WHERE s.device_id = d.device_id AND s.point_key = b.kanal
                                          AND s.quality = 'good' AND s.time >= b.von AND s.time < b.bis)
                           AND NOT EXISTS (SELECT 1 FROM device_measurement_sample s
                                        WHERE s.entity_id = b.komponente AND s.point_key = b.kanal
                                          AND s.entity_id IS NOT NULL AND s.role IS DISTINCT FROM 'spiegel'
                                          AND s.time >= b.von AND s.time < b.bis))
                    """);
            ps.setArray(1, con.createArrayOf("uuid", komponenten));
            ps.setArray(2, con.createArrayOf("text", kanaele));
            ps.setArray(3, con.createArrayOf("timestamptz", von));
            ps.setArray(4, con.createArrayOf("timestamptz", bis));
            return ps;
        }, rs -> rs.next() && rs.getBoolean(1));
        return Boolean.TRUE.equals(an);
    }

    /**
     * Die Versions-Historie EINER Periode (AP-08 IP-18): je Version der Wert, genau wie {@code version=n} ihn zeigt,
     * der Wert davor, und die Entscheidungen, die sie ausmachen — wer, wann, warum, aus den Fassungen der Vorgänge
     * gelesen. Version 1 ist die Zahl der Verdichtung. Eine Periode ohne Korrektur hat genau eine Version.
     */
    public MessstelleWerteDto.Historie historie(String kennzeichen, String raster, String von, String bis,
            Consumer<UUID> zaun, EingaengeImZugriff eingaenge) {
        Form form = pruefe(() -> MessstelleWerteRegeln.historieForm(raster, von, bis));
        // Dieselbe Stichtag-Grenze wie an …/werte: die Historie zeigt keine Version, die die Werte-Route verbirgt.
        Lesung l = lesen(kennzeichen, form, versionen, zaun, uhr.instant());
        Schritt s = pruefe(() -> MessstelleWerteRegeln.einePeriode(l.z()));
        Deckung d = l.deckung().get(s);
        ZoneId zone = l.zone().id();
        MessstelleWerteDto.Messstelle messstelle = messstelle(l);
        if (ausserhalb(l, eingaenge)) {
            return new MessstelleWerteDto.Historie(messstelle, l.z().raster().wort(),
                    MessstelleWerteRegeln.iso(s.von(), zone), MessstelleWerteRegeln.iso(s.bis(), zone), zone.getId(),
                    l.zone().herkunft(), null, List.of(), RechtPruefung.AUSSERHALB_ZUGRIFF);
        }

        MessstelleWerteDto.Wert neueste = wertIn(l, s, d, null);
        List<MessstelleWerteDto.Version> liste = new ArrayList<>();
        String grund = null;
        if (neueste.versionen() == null) {
            // Die Periode gehört der Messstelle nicht (ganz) oder ist noch nicht gebildet: keine Version, der Grund steht da.
            grund = neueste.grund();
        } else {
            List<WertVersionenLeser.Version> spaetere = spaetereVersionen(l, s, d);
            Set<String> kennungen = new LinkedHashSet<>();
            spaetere.forEach(v -> {
                kennungen.addAll(v.wirkt());
                kennungen.add(v.anlassKennung());
            });
            List<WertVersionenLeser.Fassung> fassungen = kennungen.isEmpty() ? List.of()
                    : versionen.fassungen(l.tenant(), kennungen);
            List<WertVersionenRegeln.Fassung> fuerRegeln = fassungen.stream()
                    .map(WertVersionenLeser.Fassung::fuerRegeln).toList();
            MessstelleWerteDto.Wert vorher = null;
            List<String> wirkteVorher = List.of();
            for (int n = 1; n <= neueste.versionen(); n++) {
                MessstelleWerteDto.Wert wert = wertIn(l, s, d, n);
                if (n == 1) {
                    liste.add(new MessstelleWerteDto.Version(1, null, wert, iso(ersteGebildet(l, s, d), zone), null,
                            null, List.of()));
                } else {
                    WertVersionenLeser.Version v = finde(spaetere, n);
                    List<MessstelleWerteDto.Entscheidung> entscheidungen = WertVersionenRegeln.entscheidungen(
                                    wirkteVorher, v.wirkt(),
                                    new WertVersionenRegeln.Schluessel(v.anlassKennung(), v.anlassFassung()),
                                    fuerRegeln, v.gebildetAm())
                            .stream().map(k -> entscheidung(k, fassungen, zone)).toList();
                    liste.add(new MessstelleWerteDto.Version(n, vorher, wert, iso(v.gebildetAm(), zone),
                            iso(v.nachgezogenAm(), zone), new MessstelleWerteDto.Anlass(v.anlassKennung(),
                                    v.anlassFassung()), entscheidungen));
                    wirkteVorher = v.wirkt();
                }
                vorher = wert;
            }
        }
        return new MessstelleWerteDto.Historie(messstelle, l.z().raster().wort(), MessstelleWerteRegeln.iso(s.von(), zone),
                MessstelleWerteRegeln.iso(s.bis(), zone), zone.getId(), l.zone().herkunft(), grund, List.copyOf(liste));
    }

    // ------------------------------------------------------------------------------ Lesen

    /** Was eine Anfrage liest, bevor ein Schritt eine Version wählt — für Werte und Historie derselbe Zug. */
    private record Lesung(UUID tenant, Messstelle m, MessstelleRegeln.Groesse haupt, Zone zone, Zeitraum z,
            Instant jetzt, List<Quelle> imZeitraum, Map<Schritt, Deckung> deckung, Map<Reihe, Gelesen> gelesen,
            Map<Instant, BerechnetePeriodenRepository.Gespeichert> spur,
            Map<Instant, List<WertVersionenLeser.Version>> spurVersionen, Beschriftung beschriftung, UUID ablesung,
            List<AblesungRepository.Wert> ablesewerte) {}

    private Lesung lesen(String kennzeichen, Form form, WertVersionenLeser versionen) {
        return lesen(kennzeichen, form, versionen, id -> { });
    }

    /** {@code zaun} ist der Leseweg der Route (wirft außerhalb die 404 einer unbekannten Kennung), intern leer. */
    private Lesung lesen(String kennzeichen, Form form, WertVersionenLeser versionen, Consumer<UUID> zaun) {
        return lesen(kennzeichen, form, versionen, zaun, null);
    }

    private Lesung lesen(String kennzeichen, Form form, WertVersionenLeser versionen, Consumer<UUID> zaun,
            Instant grenze) {
        return lesen(kennzeichen, form, versionen, zaun, grenze, direkt);
    }

    private Lesung lesen(String kennzeichen, Form form, WertVersionenLeser versionen, Consumer<UUID> zaun,
            Instant grenze, Leser leser) {
        UUID tenant = TenantContext.get();
        Messstelle m = leser.messstelle(kennzeichen).orElseThrow(() ->
                new ResponseStatusException(HttpStatus.NOT_FOUND, "Messstelle nicht gefunden."));
        zaun.accept(m.id());
        return lesen(tenant, m, form, versionen, grenze, leser);
    }

    private Lesung lesen(UUID tenant, Messstelle m, Form form, WertVersionenLeser versionen) {
        return lesen(tenant, m, form, versionen, null);
    }

    /**
     * {@code grenze} (nur die Routen …/werte und …/werte/versionen): nur, was bis dahin vorliegen konnte ({@link
     * #grenze}). In Produktion verbirgt sie nichts; der Bühnen-Bestand der Prüfumgebung trägt Werte bis zum Bühnen-Tag.
     * Die Leser im Haus (Kennzahl, Bilanz, Bewertung) rechnen ungezäunt mit ihrer eigenen Uhr ({@code null}).
     */
    private Lesung lesen(UUID tenant, Messstelle m, Form form, WertVersionenLeser versionen, Instant grenze) {
        return lesen(tenant, m, form, versionen, grenze, direkt);
    }

    private Lesung lesen(UUID tenant, Messstelle m, Form form, WertVersionenLeser versionen, Instant grenze,
            Leser leser) {
        MessstelleRegeln.Groesse haupt = m.hauptgroesse();
        List<Quelle> fuehrend = fuehrend(m, leser);
        AblesungRepository ablesungen = new AblesungRepository(jdbc);
        UUID ablesung = leser.ablesung(tenant, m.id());
        Zone zone = zone(tenant, fuehrend, stichtag(form), leser);
        if (ablesung != null) {
            Instant t = form.von().zeitpunkt() != null ? form.von().zeitpunkt()
                    : form.von().tag().atStartOfDay(zone.id()).toInstant();
            var az = ablesungen.zone(tenant, m.id(), t);
            zone = new Zone(az.id(), az.herkunft());
        }
        Zone gewaehlteZone = zone;
        Zeitraum z = pruefe(() -> MessstelleWerteRegeln.zeitraum(form, gewaehlteZone.id()));
        Instant jetzt = uhr.instant();

        List<Bindung> bindungen = bindungen(fuehrend);
        List<Quelle> imZeitraum = imZeitraum(fuehrend, z.von(), z.bis());

        Map<Schritt, Deckung> deckung = deckung(m, z, bindungen);
        Map<Reihe, Gelesen> gelesen = new HashMap<>();
        reihen(deckung).forEach((reihe, schritte) -> gelesen.put(reihe, lies(tenant, reihe, z, schritte, versionen,
                leser)));

        Map<Instant, BerechnetePeriodenRepository.Gespeichert> spur = gespeicherteSpur(m, z, ablesung != null);
        Map<Instant, List<WertVersionenLeser.Version>> spurVersionen = spur == null ? Map.of()
                : versionen.perioden(tenant, z.raster().wort(), null, null, m.id(), z.von(), z.bis());
        List<AblesungRepository.Wert> abgelesen = ablesung == null ? List.of() : ablesungen.werte(tenant, ablesung);
        if (grenze != null) {
            Predicate<Instant> vorhanden = grenze(ablesung != null, abgelesen, z, grenze);
            spur = spur == null ? null : bis(spur, vorhanden);
            spurVersionen = bis(spurVersionen, vorhanden);
            abgelesen = abgelesen.stream().filter(w -> !w.zeitpunkt().isAfter(grenze)).toList();
        }
        return new Lesung(tenant, m, haupt, zone, z, jetzt, imZeitraum, deckung, gelesen, spur, spurVersionen,
                new Beschriftung(z), ablesung, abgelesen);
    }

    /** Welche Reihe welchen Schritt beantwortet - eine berechnete Messstelle hat keine. */
    private static Map<Schritt, Deckung> deckung(Messstelle m, Zeitraum z, List<Bindung> bindungen) {
        Map<Schritt, Deckung> deckung = new LinkedHashMap<>();
        for (Schritt s : z.schritte()) {
            deckung.put(s, "berechnet".equals(m.art()) ? new Deckung(null, null, OhneZahl.BERECHNET)
                    : MessstelleWerteRegeln.deckung(bindungen, s));
        }
        return deckung;
    }

    /** Je Reihe ihre Schritte, in der Reihenfolge des Zeitraums - je Reihe liest {@link #lies} einmal. */
    private static Map<Reihe, List<Schritt>> reihen(Map<Schritt, Deckung> deckung) {
        return deckung.entrySet().stream().filter(e -> e.getValue().reihe() != null)
                .collect(Collectors.groupingBy(e -> e.getValue().reihe(), LinkedHashMap::new,
                        Collectors.mapping(Map.Entry::getKey, Collectors.toList())));
    }

    /**
     * Die Stichtag-Grenze der gespeicherten Spur: welche Periode (Schlüssel = Beginn) zur {@code grenze} schon vorliegen
     * konnte. Sie verbirgt nur, was es zu dieser Uhr noch nicht geben kann - in Produktion nichts, denn dort entsteht
     * eine Zeile nie vor ihren Eingängen:
     * <ul>
     *   <li>Berechnete Messstelle: eine Periode, sobald sie begonnen hat - die laufende (Tag, Monat, Jahr) bleibt
     *       vorläufig sichtbar. Der Lauf bildet Tage bis heute und deren Monate/Jahre, eine Viertelstunde nur aus
     *       Eingängen mit Werten, deren Messzeit höchstens {@link MesswertHerkunft#ZUKUNFT_HOECHSTENS_S} Sekunden
     *       vor der Uhr liegen darf (E13) - dieser Spielraum gilt auch hier.</li>
     *   <li>Ablesung (Monat, Jahr): eine Periode, solange keine Ablesung, deren Zeitraum ihr zugeordnet ist ({@link
     *       AblesungPerioden#bilden}), nach der Grenze liegt. Der Zuordnungsmonat ist frei wählbar (auch der laufende
     *       oder ein späterer) - Beginn oder Ende der Periode sagen darum nichts; eine Ablesung nach jetzt wird beim
     *       Schreiben abgelehnt ({@code ZEITPUNKT_UNGUELTIG}).</li>
     * </ul>
     */
    private static Predicate<Instant> grenze(boolean ablesung, List<AblesungRepository.Wert> abgelesen, Zeitraum z,
            Instant grenze) {
        if (!ablesung) {
            Instant spaetesterBeginn = grenze.plusSeconds(MesswertHerkunft.ZUKUNFT_HOECHSTENS_S);
            return beginn -> !beginn.isAfter(spaetesterBeginn);
        }
        Set<LocalDate> spaeter = abgelesen.stream().filter(w -> w.monat() != null && w.zeitpunkt().isAfter(grenze))
                .map(AblesungRepository.Wert::monat).collect(Collectors.toSet());
        return beginn -> {
            LocalDate periode = beginn.atZone(z.zone()).toLocalDate();
            return spaeter.stream().noneMatch(monat -> z.raster() == Raster.JAHR
                    ? monat.getYear() == periode.getYear() : monat.equals(periode));
        };
    }

    /** Die Einträge, deren Periode (Schlüssel = Beginn) zur Grenze vorliegt. */
    private static <V> Map<Instant, V> bis(Map<Instant, V> je, Predicate<Instant> vorhanden) {
        Map<Instant, V> out = new HashMap<>();
        je.forEach((b, v) -> {
            if (vorhanden.test(b)) {
                out.put(b, v);
            }
        });
        return out;
    }

    private static List<MessstelleWerteDto.Quelle> quellen(Lesung l) {
        return quellen(l.imZeitraum(), l.zone().id());
    }

    private static List<MessstelleWerteDto.Quelle> quellen(List<Quelle> imZeitraum, ZoneId zone) {
        return imZeitraum.stream().map(q -> new MessstelleWerteDto.Quelle(q.id(), q.entityId(), q.kanal(),
                q.herleitung(), q.anteil(), MessstelleWerteRegeln.iso(q.gueltigAb(), zone),
                q.gueltigBis() == null ? null : MessstelleWerteRegeln.iso(q.gueltigBis(), zone))).toList();
    }

    /** Die führenden Bindungen der Hauptgröße — eine Vergleichsquelle oder eine Nebengröße liefert nie. */
    private List<Quelle> fuehrend(Messstelle m) {
        return fuehrend(m, direkt);
    }

    private static List<Quelle> fuehrend(Messstelle m, Leser leser) {
        MessstelleRegeln.Groesse haupt = m.hauptgroesse();
        return leser.quellen(m.id()).stream()
                .filter(q -> "fuehrend".equals(q.rolle()))
                .filter(q -> q.groesse().equals(haupt.groesse()) && q.richtung().equals(haupt.richtung()))
                .toList();
    }

    private static List<Bindung> bindungen(List<Quelle> fuehrend) {
        return fuehrend.stream().map(q -> new Bindung(q.id(), q.entityId(), q.kanal(), q.herleitung(), q.anteil(),
                q.gueltigAb(), q.gueltigBis())).toList();
    }

    private static List<Quelle> imZeitraum(List<Quelle> fuehrend, Instant von, Instant bis) {
        return fuehrend.stream()
                .filter(q -> q.gueltigAb().isBefore(bis) && (q.gueltigBis() == null || q.gueltigBis().isAfter(von)))
                .toList();
    }

    // ------------------------------------------------------------------ Die Woche einer Kennzahl (AP-11 IP-12)

    /**
     * Die Wochen einer Messstelle für den Kennzahl-Leser (UEMS AP-11 IP-12, P5) — kein Raster der Route. Je Woche
     * Montag 00:00 bis Montag 00:00 in der Zeitzone des Standorts ({@link MessstelleWerteRegeln#woche}, 167/168/169
     * Stunden), ihre Menge der freie Zeitraum der Regel ({@link ZeitraumMenge#zeitraum} über den Lesepfad): aus den
     * Periodenständen an den Wochengrenzen, nie als Summe der Tage. Welche Reihe die Woche beantwortet, entscheidet
     * {@link MessstelleWerteRegeln#deckung} wie an jedem anderen Schritt.
     *
     * <p>Die Woche ist keine Speicherklasse — wie die Stunde: trägt eine ihrer Viertelstunden eine spätere Version,
     * steht keine Zahl da ({@code version_nicht_gebildet}), nie die von Version 1 unter einem anderen Etikett; eine
     * berechnete Messstelle hat keine Wochen-Spur ({@code berechnet}).
     *
     * @param von ein Tag der ersten Woche, {@code bis} ein Tag der letzten
     * @param versionen die Versionen ab 2 — {@code null}: die des Lesemodells (Kundenbereich)
     */
    MessstelleWerteDto.Werte wochen(String kennzeichen, LocalDate von, LocalDate bis, WertVersionenLeser versionen) {
        UUID tenant = TenantContext.get();
        Messstelle m = messstellen.findeNachKennzeichen(kennzeichen).orElseThrow(() ->
                new ResponseStatusException(HttpStatus.NOT_FOUND, "Messstelle nicht gefunden."));
        WertVersionenLeser spaetere = versionen == null ? this.versionen : versionen;
        List<Quelle> fuehrend = fuehrend(m);
        Zone zone = zone(tenant, fuehrend, von.atStartOfDay(ZoneId.of("UTC")).toInstant());
        List<Bindung> bindungen = bindungen(fuehrend);
        Instant jetzt = uhr.instant();
        List<MessstelleWerteDto.Wert> werte = new ArrayList<>();
        for (LocalDate montag = BezugsPeriode.spanneUm(von, "woche")[0]; !montag.isAfter(bis);
                montag = montag.plusDays(7)) {
            Schritt s = MessstelleWerteRegeln.woche(montag, zone.id());
            Rahmen r = new Rahmen(MessstelleWerteRegeln.iso(s.von(), zone.id()),
                    MessstelleWerteRegeln.iso(s.bis(), zone.id()),
                    KennzahlRegeln.periodeText("woche", BezugsPeriode.schluesselVon(montag, "woche")),
                    VerbrauchRegeln.stunden(s.von(), s.bis()), null);
            Deckung d = "berechnet".equals(m.art()) ? new Deckung(null, null, OhneZahl.BERECHNET)
                    : MessstelleWerteRegeln.deckung(bindungen, s);
            if (ModulStichtag.reichtUeber(s.bis())) {
                d = new Deckung(null, null, OhneZahl.KEINE_QUELLE);
            }
            werte.add(d.reihe() == null ? ohneReihe(r, d.grund()) : woche(r, s, d, tenant, spaetere, jetzt, zone.id()));
        }
        Instant ab = MessstelleWerteRegeln.woche(von, zone.id()).von();
        Instant ende = MessstelleWerteRegeln.woche(bis, zone.id()).bis();
        MessstelleRegeln.Groesse haupt = m.hauptgroesse();
        return new MessstelleWerteDto.Werte(
                new MessstelleWerteDto.Messstelle(m.id(), m.kennzeichen(), m.name(), m.art(), haupt.groesse(),
                        haupt.richtung(), haupt.einheit(), haupt.wertart()),
                "woche", MessstelleWerteRegeln.iso(ab, zone.id()), MessstelleWerteRegeln.iso(ende, zone.id()),
                zone.id().getId(), zone.herkunft(), null, quellen(imZeitraum(fuehrend, ab, ende), zone.id()),
                List.copyOf(werte), null);
    }

    /** Eine Woche mit ihrer Reihe: der freie Zeitraum der Regel — ohne Zahl, wenn eine Viertelstunde später korrigiert ist. */
    private MessstelleWerteDto.Wert woche(Rahmen r, Schritt s, Deckung d, UUID tenant, WertVersionenLeser versionen,
            Instant jetzt, ZoneId zone) {
        Bindung b = d.bindung();
        Reihe reihe = d.reihe();
        if (versionen.viertelstunden(tenant, reihe.entityId(), reihe.kanal(), s.von(), s.bis()).values().stream()
                .anyMatch(v -> !v.isEmpty())) {
            return leer(r, b, OhneZahl.VERSION_NICHT_GEBILDET, List.of(), null);
        }
        ZeitraumMenge.Zeitraum z = historie.zeitraum(tenant, reihe.entityId(), reihe.kanal(), s.von(), s.bis(), jetzt);
        VerbrauchRegeln.Ergebnis e = z.menge() == null ? null : z.menge().ergebnis();
        // Wie zahlen(): eine Menge hat nur der Zählerstand — Momentanwert und Energie aus Leistung bildet der Zeitraum nicht.
        boolean menge = e != null && !"momentanwert".equals(b.herleitung()) && !"integration".equals(b.herleitung());
        return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                menge ? e.menge() : null, null, null, null, menge ? e.zustand() : null,
                menge && e.kennzeichen() != null ? e.kennzeichen() : List.of(), z.erhalten(), z.erwartet(),
                z.abdeckungProzent(), z.zustand(), MessstelleWerteRegeln.iso(TagRegeln.endgueltigAb(s.bis()), zone),
                z.viertelstundenVorhanden() == 0 ? null : 1, "zeitraum", b.id(), null, List.of(), null, null);
    }

    /** Was für EINE Reihe gelesen wurde — über den Lesepfad, ein Zug je Speicherklasse, dazu ihre Versionen ab 2. */
    private record Gelesen(Map<Instant, Zeile> zeilen, Map<Instant, Zeile> viertelstunden, List<Verweis> ereignisse,
            Set<Instant> mitDaten, Integer selektionS, Map<UUID, List<KadenzRegeln.Fassung>> fassungen,
            Map<Instant, List<WertVersionenLeser.Version>> versionen) {}

    private Gelesen lies(UUID tenant, Reihe reihe, Zeitraum z, List<Schritt> schritte, WertVersionenLeser versionen,
            Leser leser) {
        Instant a = schritte.get(0).von();
        Instant b = schritte.get(schritte.size() - 1).bis();
        UUID e = reihe.entityId();
        String k = reihe.kanal();
        Map<Instant, Zeile> zeilen = new HashMap<>();
        Map<Instant, Zeile> viertel = new HashMap<>();
        switch (z.raster()) {
            case VIERTELSTUNDE -> historie.viertelstunden(tenant, e, k, a, b.minusSeconds(1), 900)
                    .forEach(x -> zeilen.put(x.zeit(), x));
            case STUNDE -> {
                historie.viertelstunden(tenant, e, k, a, b.minusSeconds(1), 3600).forEach(x -> zeilen.put(x.zeit(), x));
                historie.viertelstunden(tenant, e, k, a, b.minusSeconds(1), 900).forEach(x -> viertel.put(x.zeit(), x));
            }
            case TAG -> leser.tage(tenant, e, k, a, b.minusSeconds(1)).forEach(x -> zeilen.put(x.zeit(), x));
            case MONAT, JAHR -> leser.perioden(tenant, e, k, z.raster().wort(), a, b)
                    .forEach(x -> zeilen.put(x.zeit(), x));
        }
        // Die Versionen ab 2 (Ersatzwert-Lauf, Kaskade): je Periode; die Stunde fragt ihre Viertelstunden.
        Map<Instant, List<WertVersionenLeser.Version>> spaetere = switch (z.raster()) {
            case VIERTELSTUNDE, STUNDE -> versionen.viertelstunden(tenant, e, k, a, b);
            // Die Kaskade reicht ihren eigenen Leser (ihre Transaktion) - dann nie aus dem Vorrat.
            case TAG, MONAT, JAHR -> versionen == this.versionen ? leser.versionen(tenant, z.raster().wort(), e, k, a, b)
                    : versionen.perioden(tenant, z.raster().wort(), e, k, null, a, b);
        };
        // Welche Perioden ohne Zeile schon etwas darunter tragen — für die Stunde die fehlenden
        // Viertelstunden, sonst die fehlenden Schritte selbst.
        List<Schritt> offen = new ArrayList<>();
        for (Schritt s : schritte) {
            if (z.raster() == Raster.STUNDE) {
                for (Instant q = s.von(); q.isBefore(s.bis()); q = q.plusSeconds(900)) {
                    if (!viertel.containsKey(q)) {
                        offen.add(new Schritt(q, q.plusSeconds(900)));
                    }
                }
            } else if (!zeilen.containsKey(s.von())) {
                offen.add(s);
            }
        }
        Set<Instant> mitDaten = new HashSet<>(historie.mitDaten(tenant, e, k,
                offen.stream().map(Schritt::von).toList(), offen.stream().map(Schritt::bis).toList()));
        return new Gelesen(zeilen, viertel, leser.ereignisse(tenant, e, k, a, b), mitDaten,
                offen.isEmpty() ? null : selektionS(tenant, e, k), new HashMap<>(), spaetere);
    }

    // ------------------------------------------------------------------ Die Spur berechnet (AP-10 IP-10)

    /**
     * Die gespeicherten Periodenwerte einer BERECHNETEN Messstelle ({@link BerechnetePeriodenLauf}, E6 = A) —
     * {@code null}, wo es keine Spur gibt: eine gemessene Messstelle, eine berechnete mit Momentanwert (nur live)
     * und die Stunde (keine Speicherklasse; dort bleibt der Grund {@code berechnet}).
     */
    private Map<Instant, BerechnetePeriodenRepository.Gespeichert> gespeicherteSpur(Messstelle m, Zeitraum z, boolean ablesung) {
        if (ablesung) return z.raster() == Raster.MONAT || z.raster() == Raster.JAHR
                ? berechnete.gespeichert(m.id(), z.raster().wort(), z.von(), z.bis()) : null;
        if (!MessstelleRegeln.BERECHNET.equals(m.art()) || "Momentanwert".equals(m.hauptgroesse().wertart())
                || z.raster() == Raster.STUNDE) {
            return null;
        }
        return berechnete.gespeichert(m.id(), z.raster().wort(), z.von(), z.bis());
    }

    /**
     * Die Herkunft je Beginn der Spur (AP-10 IP-12) — für die Version, die der Schritt zeigt ({@code version} je
     * Beginn, {@code null} = keine Zahl): ab Version 2 mit den Eingängen DIESER Version und ihrem Anlass.
     */
    private Map<Instant, Map<String, Object>> herkuenfte(Lesung l, Function<Instant, Integer> version) {
        if (l.ablesung() != null || l.spur() == null || (l.spur().isEmpty() && l.spurVersionen().isEmpty())) {
            return Map.of();
        }
        return herkunft.umschlaege(l.m().id(), l.m().kennzeichen(), l.z().raster().wort(), l.z().von(), l.z().bis(),
                l.zone().id(), f -> {
                    Integer v = version.apply(f.beginn());
                    if (v == null) {
                        return null;
                    }
                    if (v == 1) {
                        BerechnetePeriodenRepository.Gespeichert g = l.spur().get(f.beginn());
                        return g == null ? null : new BilanzwertHerkunftLeser.Wert(1, new BilanzwertHerkunft.Ergebnis(
                                BilanzwertHerkunft.betrag(g.menge()), g.mengeZustand(), g.abdeckungProzent(),
                                g.kennzeichen()));
                    }
                    WertVersionenLeser.Version x = finde(l.spurVersionen().getOrDefault(f.beginn(), List.of()), v);
                    return x == null ? null : new BilanzwertHerkunftLeser.Wert(v, new BilanzwertHerkunft.Ergebnis(
                            BilanzwertHerkunft.betrag(x.menge()), x.mengeZustand(), x.abdeckungProzent(),
                            x.kennzeichen()));
                });
    }

    /**
     * Ein Schritt einer berechneten Messstelle: die gespeicherte Zeile (Version 1) oder ihre Version ab 2 mit Menge,
     * Zustand, Kennzeichen, Abdeckung und vorläufig/endgültig — ohne jede Zeile ist sie noch nicht gebildet (der Lauf
     * rechnet nach den gemessenen). Eine berechnete Zeile hat keine Rohwerte: {@code erhalten}/{@code erwartet} und
     * {@code quelle} bleiben leer.
     */
    private static MessstelleWerteDto.Wert berechnet(Rahmen r, BerechnetePeriodenRepository.Gespeichert zeile,
            List<WertVersionenLeser.Version> spaetere, Zeitraum z, Integer version, Map<String, Object> herkunft) {
        if (zeile == null && spaetere.isEmpty()) {
            return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                    null, null, null, null, null, List.of(), null, null, null, ViertelstundeRegeln.VORLAEUFIG, null,
                    null, null, null, OhneZahl.NOCH_NICHT_GEBILDET.wort(), List.of(), null, null);
        }
        WertVersionenRegeln.Wahl w = WertVersionenRegeln.wahl(nummern(spaetere), version);
        if (!w.gespeichert()) {
            return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                    null, null, null, null, null, List.of(), null, null, null, null, null, null, null, null,
                    OhneZahl.VERSION_NICHT_GESPEICHERT.wort(), List.of(), null, w.hoechste());
        }
        String endgueltigAb = zeile == null ? null : iso(zeile.endgueltigAb(), z.zone());
        if (w.version() > 1) {
            WertVersionenLeser.Version v = finde(spaetere, w.version());
            return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                    v.menge(), null, null, null, v.mengeZustand(), v.kennzeichen(), null, null, v.abdeckungProzent(),
                    v.zustand(), endgueltigAb, v.version(), gebildetAus(z.raster()), null, null, List.of(), herkunft,
                    w.hoechste());
        }
        if (zeile == null) {
            return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                    null, null, null, null, null, List.of(), null, null, null, ViertelstundeRegeln.VORLAEUFIG, null,
                    null, null, null, OhneZahl.NOCH_NICHT_GEBILDET.wort(), List.of(), null, w.hoechste());
        }
        return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                zeile.menge(), null, null, null, zeile.mengeZustand(), zeile.kennzeichen(), null, null,
                zeile.abdeckungProzent(), zeile.zustand(), endgueltigAb, zeile.version(), gebildetAus(z.raster()), null,
                null, List.of(), herkunft, w.hoechste());
    }

    // ------------------------------------------------------------------------ Ein Schritt

    private record Rahmen(String von, String bis, String beschriftung, Long stunden, String tagesdauer) {}

    private MessstelleWerteDto.Wert schritt(Lesung l, Schritt s, Deckung d, Integer version,
            Map<Instant, Map<String, Object>> herkuenfte) {
        Zeitraum z = l.z();
        ZoneId zone = l.zone().id();
        Rahmen r = new Rahmen(MessstelleWerteRegeln.iso(s.von(), zone), MessstelleWerteRegeln.iso(s.bis(), zone),
                l.beschriftung().von(s), stunden(z, s),
                z.raster() == Raster.TAG ? ErgebnisZustand.tagesdauer(TagRegeln.tag(s.von(), zone), zone) : null);
        if (ModulStichtag.reichtUeber(s.bis())) {
            return ohneReihe(r, OhneZahl.KEINE_QUELLE);
        }
        if (l.ablesung() != null && l.spur() != null && !l.spur().containsKey(s.von())
                && l.spurVersionen().getOrDefault(s.von(), List.of()).isEmpty()) {
            if (d.reihe() != null) return wert(r, s, d, l.gelesen().get(d.reihe()), z, version, l.jetzt());
            boolean ohneZuordnung = false;
            for (int i = 1; i < l.ablesewerte().size(); i++) {
                var a = l.ablesewerte().get(i - 1);
                var b = l.ablesewerte().get(i);
                if (b.monat() == null && a.zeitpunkt().isBefore(s.bis()) && b.zeitpunkt().isAfter(s.von())) {
                    ohneZuordnung = true;
                    break;
                }
            }
            return ohneReihe(r, OhneZahl.KEINE_QUELLE, ohneZuordnung
                    ? List.of(ErgebnisZustand.ABLESEZEITRAUM_OHNE_MONAT) : List.of());
        }
        if (l.spur() != null) {
            return berechnet(r, l.spur().get(s.von()), l.spurVersionen().getOrDefault(s.von(), List.of()), z, version,
                    herkuenfte.get(s.von()));
        }
        return d.reihe() == null ? ohneReihe(r, d.grund())
                : wert(r, s, d, l.gelesen().get(d.reihe()), z, version, l.jetzt());
    }

    /** Ein Schritt in genau einer Version — {@code null} = die neueste; für die Historie je Version einzeln. */
    private MessstelleWerteDto.Wert wertIn(Lesung l, Schritt s, Deckung d, Integer version) {
        Map<Instant, Map<String, Object>> herkuenfte = herkuenfte(l, beginn -> {
            WertVersionenRegeln.Wahl w = WertVersionenRegeln.wahl(
                    nummern(l.spurVersionen().getOrDefault(beginn, List.of())), version);
            return beginn.equals(s.von()) && w.gespeichert() ? w.version() : null;
        });
        return schritt(l, s, d, version, herkuenfte);
    }

    /** Die gespeicherten Versionen ab 2 eines Schritts, älteste zuerst. */
    private static List<WertVersionenLeser.Version> spaetereVersionen(Lesung l, Schritt s, Deckung d) {
        if (l.spur() != null) {
            return l.spurVersionen().getOrDefault(s.von(), List.of());
        }
        return d.reihe() == null ? List.of()
                : l.gelesen().get(d.reihe()).versionen().getOrDefault(s.von(), List.of());
    }

    /** Die neueste Version eines Schritts — an der Stunde die ihrer Viertelstunden (sie selbst hat keine). */
    private static int hoechsteVersion(Lesung l, Schritt s, Deckung d) {
        if (l.spur() == null && d.reihe() != null && l.z().raster() == Raster.STUNDE) {
            return hoechsteDerViertelstunden(l.gelesen().get(d.reihe()), s);
        }
        return WertVersionenRegeln.wahl(nummern(spaetereVersionen(l, s, d)), null).hoechste();
    }

    private static int hoechsteDerViertelstunden(Gelesen g, Schritt s) {
        int hoechste = 1;
        for (Instant q = s.von(); q.isBefore(s.bis()); q = q.plusSeconds(900)) {
            hoechste = Math.max(hoechste, WertVersionenRegeln.wahl(
                    nummern(g.versionen().getOrDefault(q, List.of())), null).hoechste());
        }
        return hoechste;
    }

    /** Wann die Verdichtung Version 1 des Schritts gebildet hat — {@code null} ohne Zeile. */
    private Instant ersteGebildet(Lesung l, Schritt s, Deckung d) {
        if (l.spur() != null) {
            return versionen.ersteGebildet(l.tenant(), l.z().raster().wort(), null, null, l.m().id(), s.von());
        }
        return versionen.ersteGebildet(l.tenant(), l.z().raster().wort(), d.reihe().entityId(), d.reihe().kanal(), null,
                s.von());
    }

    private MessstelleWerteDto.Wert wert(Rahmen r, Schritt s, Deckung d, Gelesen g, Zeitraum z, Integer version,
            Instant jetzt) {
        Bindung b = d.bindung();
        List<MessstelleWerteDto.Ereignis> ereignisse = ereignisse(g.ereignisse(), s, z.zone());
        Zeile zeile = g.zeilen().get(s.von());
        if (z.raster() == Raster.STUNDE) {
            // Die Stunde hat keine eigenen Versionen: trägt eine Viertelstunde eine spätere, als die gefragte Zahl
            // der Stunde gebildet wäre, steht keine Zahl da — nie die von Version 1 unter einem anderen Etikett.
            int spaetere = hoechsteDerViertelstunden(g, s);
            int gefragt = version == null ? spaetere : version;
            if (gefragt > 1) {
                return leer(r, b, spaetere >= gefragt ? OhneZahl.VERSION_NICHT_GEBILDET
                        : OhneZahl.VERSION_NICHT_GESPEICHERT, ereignisse, null);
            }
            return zeile != null ? stunde(r, s, b, zeile, g, z, jetzt, ereignisse)
                    : ohneZeile(r, s, b, g, z, jetzt, ereignisse, null);
        }
        List<WertVersionenLeser.Version> spaetere = g.versionen().getOrDefault(s.von(), List.of());
        WertVersionenRegeln.Wahl w = WertVersionenRegeln.wahl(nummern(spaetere), version);
        if (!w.gespeichert()) {
            return leer(r, b, OhneZahl.VERSION_NICHT_GESPEICHERT, ereignisse, w.hoechste());
        }
        if (w.version() > 1) {
            return ausVersion(r, s, b, zeile, finde(spaetere, w.version()), g, z, jetzt, ereignisse, w.hoechste());
        }
        if (zeile == null) {
            return ohneZeile(r, s, b, g, z, jetzt, ereignisse, w.hoechste());
        }
        if (zeile.mengeZustand() == null) {
            return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                    null, null, null, null, null, List.of(), zeile.erhalten(), zeile.erwartet(),
                    zeile.abdeckungProzent(), zeile.zustand(), iso(zeile.endgueltigAb(), z.zone()), zeile.version(),
                    gebildetAus(z.raster()), b.id(), OhneZahl.OHNE_MENGE_GESPEICHERT.wort(), ereignisse, null,
                    w.hoechste());
        }
        Zahlen n = zahlen(b, zeile);
        return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                n.menge(), n.mittel(), n.min(), n.max(), zeile.mengeZustand(), kennzeichen(zeile),
                zeile.erhalten(), zeile.erwartet(), zeile.abdeckungProzent(), zeile.zustand(),
                iso(zeile.endgueltigAb(), z.zone()), zeile.version(), gebildetAus(z.raster()), b.id(), null, ereignisse,
                null, w.hoechste());
    }

    /**
     * Ein Schritt in einer Version ab 2 — Zahl, Zustand und Kennzeichen stehen in der Version. Ihre Rohwert-Fakten
     * ebenfalls, wenn die Kaskade sie schrieb; eine Viertelstunde des Ersatzwert-Laufs hat die Fakten von Version 1
     * (in einer Lücke: 0 von den erwarteten Werten, wie Version 1 „keine Werte“ sie nennt). Vorläufig/endgültig der
     * Basis — eine Version ändert es nicht.
     */
    private MessstelleWerteDto.Wert ausVersion(Rahmen r, Schritt s, Bindung b, Zeile zeile, WertVersionenLeser.Version v,
            Gelesen g, Zeitraum z, Instant jetzt, List<MessstelleWerteDto.Ereignis> ereignisse, int hoechste) {
        Integer erhalten;
        Integer erwartet;
        Integer abdeckung;
        BigDecimal mittel = null;
        BigDecimal min = null;
        BigDecimal max = null;
        BigDecimal energie = null;
        if (v.mitFakten()) {
            erhalten = v.erhalten();
            erwartet = v.erwartet();
            abdeckung = v.abdeckungProzent();
            mittel = v.mittel();
            min = v.min();
            max = v.max();
            energie = v.energie();
        } else if (zeile != null) {
            erhalten = zeile.erhalten();
            erwartet = zeile.erwartet();
            abdeckung = zeile.abdeckungProzent();
            mittel = zeile.wert();
            min = zeile.minimum();
            max = zeile.maximum();
            energie = zeile.energie() == null ? null : zeile.energie().wert();
        } else {
            erhalten = 0;
            erwartet = erwartetOhneZeile(b, g, s.von(), s.bis());
            abdeckung = SpeicherklasseHistorie.abdeckung(0, erwartet);
        }
        String fassung = v.zustand() != null ? v.zustand() : zeile != null ? zeile.zustand()
                : TagRegeln.zustand(0, 0, TagRegeln.endgueltigAb(s.bis()), jetzt);
        Zahlen n = switch (b.herleitung()) {
            case "momentanwert" -> new Zahlen(null, mittel, min, max);
            case "integration" -> {
                EnergieAusLeistung e = EnergieAusLeistung.aus(energie, v.kennzeichen());
                yield new Zahlen(e == null ? null : e.wert(), null, null, null);
            }
            default -> new Zahlen(v.menge(), null, null, null);
        };
        return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                n.menge(), n.mittel(), n.min(), n.max(), v.mengeZustand(), v.kennzeichen(), erhalten, erwartet,
                abdeckung, fassung, zeile == null ? null : iso(zeile.endgueltigAb(), z.zone()), v.version(),
                gebildetAus(z.raster()), b.id(), null, ereignisse, null, hoechste);
    }

    /**
     * Die Stunde: Menge, Zustand, Kennzeichen UND Abdeckung aus dem Lesepfad (er bildet sie je Schritt aus
     * Zeitraum und Kadenz zur Messzeit — eine fehlende Viertelstunde zählt mit ihrer Erwartung, F8 17:00:
     * 29 von 60). Die Viertelstunden liest diese Route nur noch für das, was die Stundenzeile nicht sagt:
     * ob eine davon erst Rohwerte hat (noch nicht gebildet), ob alle dieselbe Version tragen, und
     * vorläufig/endgültig nach {@link TagRegeln#zustand} mit der Frist des Stunden-Endes. Gelesen wird sie nur
     * in Version 1 — eine spätere hat {@link #wert} schon benannt.
     */
    private MessstelleWerteDto.Wert stunde(Rahmen r, Schritt s, Bindung b, Zeile zeile, Gelesen g, Zeitraum z,
            Instant jetzt, List<MessstelleWerteDto.Ereignis> ereignisse) {
        int vorhanden = 0;
        int endgueltig = 0;
        Set<Integer> versionen = new HashSet<>();
        for (Instant q = s.von(); q.isBefore(s.bis()); q = q.plusSeconds(900)) {
            Zeile v = g.viertelstunden().get(q);
            if (v == null && g.mitDaten().contains(q)) {
                // Eine Viertelstunde der Stunde hat Rohwerte, aber noch keine Zeile: die Stunde ist nicht fertig gebildet.
                return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                        null, null, null, null, null, List.of(), null, null, null, ViertelstundeRegeln.VORLAEUFIG,
                        null, null, null, b.id(), OhneZahl.NOCH_NICHT_GEBILDET.wort(), ereignisse, null, null);
            }
            if (v == null) {
                continue;
            }
            vorhanden++;
            endgueltig += ViertelstundeRegeln.ENDGUELTIG.equals(v.zustand()) ? 1 : 0;
            versionen.add(v.version());
        }
        String fassung = TagRegeln.zustand(vorhanden, endgueltig, TagRegeln.endgueltigAb(s.bis()), jetzt);
        Instant endgueltigAb = TagRegeln.endgueltigAb(s.bis());
        if (zeile.mengeZustand() == null) {
            return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                    null, null, null, null, null, List.of(), zeile.erhalten(), zeile.erwartet(),
                    zeile.abdeckungProzent(), fassung, iso(endgueltigAb, z.zone()),
                    versionen.size() == 1 ? versionen.iterator().next() : null, "zeitraum", b.id(),
                    OhneZahl.OHNE_MENGE_GESPEICHERT.wort(), ereignisse, null, null);
        }
        Zahlen n = zahlen(b, zeile);
        return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                n.menge(), n.mittel(), n.min(), n.max(), zeile.mengeZustand(), kennzeichen(zeile), zeile.erhalten(),
                zeile.erwartet(), zeile.abdeckungProzent(), fassung, iso(endgueltigAb, z.zone()),
                versionen.size() == 1 ? versionen.iterator().next() : null, "zeitraum", b.id(), null, ereignisse, null,
                null);
    }

    /**
     * Ein Schritt ohne gespeicherte Zeile: noch nicht gebildet — oder wirklich „keine Werte“ (dann Version 1 einer
     * Periode, die {@code versionen} zählt; an der Stunde {@code null}).
     */
    private MessstelleWerteDto.Wert ohneZeile(Rahmen r, Schritt s, Bindung b, Gelesen g, Zeitraum z, Instant jetzt,
            List<MessstelleWerteDto.Ereignis> ereignisse, Integer versionen) {
        boolean darunter = z.raster() == Raster.STUNDE
                ? stundeMitDaten(s, g) : g.mitDaten().contains(s.von());
        if (darunter) {
            return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                    null, null, null, null, null, List.of(), null, null, null, ViertelstundeRegeln.VORLAEUFIG, null,
                    null, null, b.id(), OhneZahl.NOCH_NICHT_GEBILDET.wort(), ereignisse, null, null);
        }
        int erwartet = erwartetOhneZeile(b, g, s.von(), s.bis());
        return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                null, null, null, null, ErgebnisZustand.KEINE_WERTE, List.of(), 0, erwartet,
                SpeicherklasseHistorie.abdeckung(0, erwartet),
                TagRegeln.zustand(0, 0, TagRegeln.endgueltigAb(s.bis()), jetzt), null, null, null, b.id(), null,
                ereignisse, null, versionen);
    }

    private static boolean stundeMitDaten(Schritt s, Gelesen g) {
        for (Instant q = s.von(); q.isBefore(s.bis()); q = q.plusSeconds(900)) {
            if (g.mitDaten().contains(q)) {
                return true;
            }
        }
        return false;
    }

    /** Ein Schritt ohne Reihe: keine Quelle („keine Werte“) oder ein benannter Grund ohne Zustand — ohne Versionen. */
    private static MessstelleWerteDto.Wert ohneReihe(Rahmen r, OhneZahl grund) {
        return ohneReihe(r, grund, List.of());
    }

    private static MessstelleWerteDto.Wert ohneReihe(Rahmen r, OhneZahl grund, List<String> kennzeichen) {
        String zustand = grund == OhneZahl.KEINE_QUELLE ? ErgebnisZustand.KEINE_WERTE : null;
        return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                null, null, null, null, zustand, kennzeichen, null, null, null, null, null, null, null, null,
                grund.wort(), List.of(), null, null);
    }

    private static MessstelleWerteDto.Wert leer(Rahmen r, Bindung b, OhneZahl grund,
            List<MessstelleWerteDto.Ereignis> ereignisse, Integer versionen) {
        return new MessstelleWerteDto.Wert(r.von(), r.bis(), r.beschriftung(), r.stunden(), r.tagesdauer(),
                null, null, null, null, null, List.of(), null, null, null, null, null, null, null, b.id(),
                grund.wort(), ereignisse, null, versionen);
    }

    // ------------------------------------------------------------------------ Versionen (AP-08 IP-18)

    private static List<Integer> nummern(List<WertVersionenLeser.Version> versionen) {
        return versionen.stream().map(WertVersionenLeser.Version::version).toList();
    }

    private static WertVersionenLeser.Version finde(List<WertVersionenLeser.Version> versionen, int version) {
        return versionen.stream().filter(v -> v.version() == version).findFirst().orElse(null);
    }

    /**
     * Eine Entscheidung, wie sie gespeichert ist: Urheber und Zeitpunkt ihrer Fassung, das „warum“ als der Text, den
     * der Mensch DAZU geschrieben hat — fehlt er, nennt {@code fehlt} es, ein Grund wird nicht erfunden. Auch die
     * Versionen einer Kennzahl ({@link KennzahlWerteService}) sprechen ihre Korrekturen und Ersatzwerte hierüber.
     */
    static MessstelleWerteDto.Entscheidung entscheidung(WertVersionenRegeln.Schluessel k,
            List<WertVersionenLeser.Fassung> fassungen, ZoneId zone) {
        String vorgang = WertVersionenRegeln.Vorgang.aus(k.kennung()).wort();
        WertVersionenLeser.Fassung f = fassung(fassungen, k.kennung(), k.fassung());
        if (f == null) {
            return new MessstelleWerteDto.Entscheidung(vorgang, k.kennung(), k.fassung(), null, null, null, null, null,
                    null, null, List.of(WertVersionenRegeln.FEHLT_FASSUNG), null);
        }
        WertVersionenLeser.Fassung erste = f.fassung() == 1 ? f : fassung(fassungen, k.kennung(), 1);
        String warum = WertVersionenRegeln.begruendung(f.fassung(), f.begruendung(), f.grund());
        MessstelleWerteDto.Angelegt angelegt = f.fassung() == 1 || erste == null ? null
                : new MessstelleWerteDto.Angelegt(urheber(erste), iso(erste.am(), zone),
                        WertVersionenRegeln.begruendung(1, erste.begruendung(), erste.grund()), erste.beleg());
        return new MessstelleWerteDto.Entscheidung(vorgang, f.kennung(), f.fassung(), f.status(),
                erste == null ? null : erste.methode(), erste == null ? null : erste.art(), urheber(f),
                iso(f.am(), zone), warum, f.beleg(),
                warum == null ? List.of(WertVersionenRegeln.FEHLT_WARUM) : List.of(), angelegt);
    }

    private static WertVersionenLeser.Fassung fassung(List<WertVersionenLeser.Fassung> fassungen, String kennung,
            int fassung) {
        return fassungen.stream().filter(f -> f.kennung().equals(kennung) && f.fassung() == fassung).findFirst()
                .orElse(null);
    }

    private static MessstelleWerteDto.Urheber urheber(WertVersionenLeser.Fassung f) {
        return new MessstelleWerteDto.Urheber(f.actorName(), f.actorRolle(), f.actorArt());
    }

    private record Zahlen(BigDecimal menge, BigDecimal mittel, BigDecimal min, BigDecimal max) {}

    /**
     * Welche Zahl die Zeile für DIESE Messstelle trägt — jede in der Einheit ihrer Hauptgröße: ein
     * Zählerstand die Menge; eine Integration die Energie, und nur MIT ihrem Kennzeichen „aus Leistung
     * integriert“ ({@link EnergieAusLeistung}); ein Momentanwert Mittel, Min und Max, nie eine Menge.
     */
    private static Zahlen zahlen(Bindung b, Zeile zeile) {
        if ("momentanwert".equals(b.herleitung())) {
            return new Zahlen(null, zeile.wert(), zeile.minimum(), zeile.maximum());
        }
        if ("integration".equals(b.herleitung())) {
            EnergieAusLeistung energie = zeile.energie();
            return new Zahlen(energie == null ? null : energie.wert(), null, null, null);
        }
        return new Zahlen(zeile.wert(), null, null, null);
    }

    private static List<String> kennzeichen(Zeile zeile) {
        return zeile.kennzeichen() == null ? List.of() : zeile.kennzeichen();
    }

    /**
     * Die erwarteten Werte einer Periode OHNE Zeile: Länge ÷ Kadenz ({@code VerbrauchRegeln.erwarteteWerte}),
     * die Kadenz aus der Kette zum Beginn der Periode — Fassung der Bindung → Mess-Selektion → Katalog →
     * 300 s ({@link MesskanalService#kadenz}), dieselbe Kette, die jede gespeicherte Zeile trägt.
     */
    private int erwartetOhneZeile(Bindung b, Gelesen g, Instant von, Instant bis) {
        List<KadenzRegeln.Fassung> fassungen = g.fassungen().computeIfAbsent(b.id(), id ->
                kadenzen.derBindung(id).stream().map(QuelleKadenzRepository.Zeile::fuerRegeln).toList());
        KadenzRegeln.Fassung f = KadenzRegeln.fassungAm(fassungen, von);
        int kadenzS = kanaele.kadenz(b.kanal(), g.selektionS(), f == null ? null : f.erwartetS()).erwartetS();
        return VerbrauchRegeln.erwarteteWerte(von, bis, Duration.ofSeconds(kadenzS));
    }

    /** Die Kadenz der Mess-Selektion der Reihe — nur, wenn sie eindeutig ist; sonst weiter in der Kette. */
    private Integer selektionS(UUID tenant, UUID entity, String kanal) {
        // Kein DISTINCT (SkipScan, siehe SpeicherklasseHistorie.komponente) — entdoppelt wird hier.
        List<Integer> kadenz = jdbc.query("SELECT cadence_s FROM device_measurement_selection WHERE tenant_id = ? "
                + "AND entity_id = ? AND point_key = ? AND cadence_s IS NOT NULL LIMIT 50",
                (rs, n) -> rs.getInt(1), tenant, entity, kanal).stream().distinct().toList();
        return kadenz.size() == 1 ? kadenz.get(0) : null;
    }

    /**
     * Die Verweise, die einen Schritt berühren: ein Zeitraum-Ereignis, wenn es sich mit {@code [von, bis)}
     * überschneidet; ein Zeitpunkt-Ereignis in {@code (von, bis]} — dieselbe Zuordnung wie die Regel der
     * Viertelstunde (ein Wechsel um 10:45 gehört zu 10:30).
     */
    private static List<MessstelleWerteDto.Ereignis> ereignisse(List<Verweis> alle, Schritt s, ZoneId zone) {
        List<MessstelleWerteDto.Ereignis> out = new ArrayList<>();
        for (Verweis v : alle) {
            boolean trifft = v.bis() == null
                    ? v.von().isAfter(s.von()) && !v.von().isAfter(s.bis())
                    : v.von().isBefore(s.bis()) && v.bis().isAfter(s.von());
            if (trifft) {
                out.add(new MessstelleWerteDto.Ereignis(v.ereignisId(), v.art(), MessstelleWerteRegeln.iso(v.von(), zone),
                        v.bis() == null ? null : MessstelleWerteRegeln.iso(v.bis(), zone)));
            }
        }
        return List.copyOf(out);
    }

    // --------------------------------------------------------------------- Zeit und Zone

    private record Zone(ZoneId id, String herkunft) {}

    /**
     * Die Zeitzone der Antwort — dieselbe Kette wie die Tagesklasse (STANDORT der Anlage der Reihe →
     * UNTERNEHMEN → VORGABE), damit die Schritte genau auf den gespeicherten Perioden liegen.
     */
    private Zone zone(UUID tenant, List<Quelle> fuehrend, Form form) {
        return zone(tenant, fuehrend, stichtag(form));
    }

    /** Der Stichtag der Zonenwahl: der Zeitpunkt des Beginns, sonst sein Tag um 00:00 UTC. */
    private static Instant stichtag(Form form) {
        return form.von().zeitpunkt() != null ? form.von().zeitpunkt()
                : form.von().tag().atStartOfDay(ZoneId.of("UTC")).toInstant();
    }

    /** Die Anlage der Zonenwahl: die erste führende Bindung, die am Stichtag noch gilt, sonst die erste mit Anlage. */
    private static UUID zoneSite(List<Quelle> fuehrend, Instant stichtag) {
        return fuehrend.stream()
                .filter(q -> q.gueltigBis() == null || q.gueltigBis().isAfter(stichtag))
                .map(Quelle::siteId).filter(x -> x != null).findFirst()
                .orElse(fuehrend.stream().map(Quelle::siteId).filter(x -> x != null).findFirst().orElse(null));
    }

    private Zone zone(UUID tenant, List<Quelle> fuehrend, Instant stichtag) {
        return zone(tenant, fuehrend, stichtag, direkt);
    }

    private static Zone zone(UUID tenant, List<Quelle> fuehrend, Instant stichtag, Leser leser) {
        UUID site = zoneSite(fuehrend, stichtag);
        if (site != null) {
            List<String> standort = leser.standortZone(tenant, site, stichtag);
            if (!standort.isEmpty() && TagRegeln.ZONEN.contains(standort.get(0))) {
                return new Zone(TagRegeln.zone(standort.get(0)), TagRegeln.AUS_STANDORT);
            }
        }
        List<String> unternehmen = leser.unternehmenZone(tenant);
        if (!unternehmen.isEmpty() && TagRegeln.ZONEN.contains(unternehmen.get(0))) {
            return new Zone(TagRegeln.zone(unternehmen.get(0)), TagRegeln.AUS_UNTERNEHMEN);
        }
        return new Zone(TagRegeln.zone(TagRegeln.VORGABE_ZONE), TagRegeln.AUS_VORGABE);
    }

    /** Die Stunden eines Tages, Monats oder Jahres — gezählt von der Kette, nie hier. */
    private static Long stunden(Zeitraum z, Schritt s) {
        return switch (z.raster()) {
            case VIERTELSTUNDE, STUNDE -> null;
            case TAG -> (long) TagRegeln.stunden(TagRegeln.tag(s.von(), z.zone()), z.zone());
            case MONAT, JAHR -> VerbrauchRegeln.stunden(s.von(), s.bis());
        };
    }

    /** E10: die Beschriftung der Viertelstunden und Stunden aus {@link ErgebnisZustand#raster}, je Ortstag einmal. */
    private static final class Beschriftung {
        private final Zeitraum z;
        private final Map<LocalDate, Map<String, String>> jeTag = new HashMap<>();

        Beschriftung(Zeitraum z) {
            this.z = z;
        }

        String von(Schritt s) {
            if (z.raster() != Raster.VIERTELSTUNDE && z.raster() != Raster.STUNDE) {
                return null;
            }
            LocalDate tag = TagRegeln.tag(s.von(), z.zone());
            return jeTag.computeIfAbsent(tag, t -> ErgebnisZustand.raster(t, z.zone(), z.raster().wort()).stream()
                            .collect(Collectors.toMap(ErgebnisZustand.Feld::von, ErgebnisZustand.Feld::beschriftung)))
                    .get(MessstelleWerteRegeln.iso(s.von(), z.zone()));
        }
    }

    private static String gebildetAus(Raster r) {
        return r.wort();
    }

    private static String iso(Instant t, ZoneId zone) {
        return t == null ? null : MessstelleWerteRegeln.iso(t, zone);
    }

    private static <T> T pruefe(java.util.function.Supplier<T> regel) {
        try {
            return regel.get();
        } catch (Abgelehnt e) {
            throw MessstelleAbgelehnt.schnittstelle(MessstelleAbgelehnt.Schnittstelle.ANFRAGE_UNGUELTIG,
                    e.getMessage(), MessstelleWerteRegeln.fakten(e.ablehnung()));
        }
    }
}
