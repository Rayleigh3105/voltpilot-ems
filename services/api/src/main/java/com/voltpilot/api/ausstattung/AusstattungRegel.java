package com.voltpilot.api.ausstattung;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Die Ausstattung einer Anlage - „Was gehört zu Ihrer Anlage?“ (Konzept vp-portal-anlagenarten-konzept, P1/P2;
 * AK-2 A und AK-8 A vom 08.12.2026). Rein, ohne Datenbank: die geschlossene Liste der Arten mit ihren Eigenschaften,
 * die Prüfung einer Angabe, die Fähigkeiten, die Ableitung aus vorhandenen Daten und die wirksame Ausstattung.
 *
 * <p>Zwilling von {@code frontend/portal/src/ausstattung.ts}; Vertrag {@code docs/contracts/anlage-ausstattung-v1.md},
 * Vektoren {@code docs/contracts/anlage-ausstattung-vectors.json} ({@code AusstattungVertragTest} liest alle
 * Abschnitte). Die Liste der Arten steht ein drittes Mal im CHECK {@code site_ausstattung_chk}
 * (V20261208140000); {@code SiteAusstattungMigrationTest} hält beide gleich.
 *
 * <p>Unbekannt ist keine Null: ohne Angabe und ohne Beleg ist die Ausstattung {@code null}, nie „nur Verbrauch“.
 */
public final class AusstattungRegel {

    private AusstattungRegel() {}

    /** Eine Art der Liste und ihre Eigenschaften (Vertrag §1). */
    public record Art(String id, String wort, String rolle, List<String> groessen, String prognose,
            List<String> katalog, boolean allein) {}

    /** Die Liste - ihre Reihenfolge ist die Reihenfolge jeder Antwort. Eine neue Art ist eine Zeile mehr. */
    public static final List<Art> ARTEN = List.of(
            new Art("solar", "Solar", "erzeugt", List.of("kWp"), "sonne", List.of("wechselrichter_speicher"), false),
            new Art("bhkw", "BHKW / Biogas", "erzeugt", List.of("kW elektrisch"), "keine",
                    List.of("anlagensteuerung"), false),
            new Art("wind", "Wind", "erzeugt", List.of("kW"), "keine", List.of("anlagensteuerung", "stromzaehler"),
                    false),
            new Art("wasserkraft", "Wasserkraft", "erzeugt", List.of("kW"), "keine",
                    List.of("anlagensteuerung", "stromzaehler"), false),
            new Art("batteriespeicher", "Batteriespeicher", "speichert", List.of("kWh", "kW"), "keine",
                    List.of("wechselrichter_speicher"), false),
            new Art("wallbox", "Wallbox", "verbraucht_steuerbar", List.of("kW"), "verbrauch", List.of("wallbox"),
                    false),
            new Art("waermepumpe", "Wärmepumpe", "verbraucht_steuerbar", List.of("kW"), "verbrauch",
                    List.of("waermepumpe"), false),
            new Art("heizstab", "Heizstab", "verbraucht_steuerbar", List.of("kW"), "verbrauch", List.of("heizstab"),
                    false),
            new Art("nur_verbrauch", "Nur Verbrauch", "keine", List.of(), "verbrauch", List.of("stromzaehler"), true));

    public static final List<String> IDS = ARTEN.stream().map(Art::id).toList();

    public static final String ROLLE_ERZEUGT = "erzeugt";
    public static final String ROLLE_SPEICHERT = "speichert";
    public static final String ROLLE_VERBRAUCHT_STEUERBAR = "verbraucht_steuerbar";
    public static final String PROGNOSE_SONNE = "sonne";
    public static final String PROGNOSE_KEINE = "keine";

    /** Die Prognosen der Fähigkeiten in ihrer Reihenfolge (§3); {@code keine} zählt nicht. */
    public static final List<String> PROGNOSEN = List.of(PROGNOSE_SONNE, "verbrauch");

    // --- Prüfung einer Angabe (§2) --------------------------------------------------------------------------------

    public static final String GRUND_LEER = "leer";
    public static final String GRUND_UNBEKANNT = "unbekannt";
    public static final String GRUND_NICHT_ALLEIN = "nicht_allein";

    /** Das Ergebnis der Prüfung: entweder die normalisierte Angabe oder ein Grund. */
    public record Pruefung(List<String> normal, String grund) {
        public boolean gueltig() {
            return grund == null;
        }
    }

    /** Prüft eine Angabe in der Reihenfolge leer → unbekannt → nicht allein und normalisiert eine gültige. */
    public static Pruefung pruefe(Collection<String> eingabe) {
        if (eingabe == null || eingabe.isEmpty()) {
            return new Pruefung(null, GRUND_LEER);
        }
        for (String id : eingabe) {
            if (id == null || !IDS.contains(id)) {
                return new Pruefung(null, GRUND_UNBEKANNT);
            }
        }
        List<String> normal = IDS.stream().filter(eingabe::contains).toList();
        if (normal.size() > 1 && normal.stream().anyMatch(id -> art(id).allein())) {
            return new Pruefung(null, GRUND_NICHT_ALLEIN);
        }
        return new Pruefung(normal, null);
    }

    /** Die Art zur Kennung; wirft für eine Kennung außerhalb der Liste. */
    public static Art art(String id) {
        return ARTEN.stream().filter(a -> a.id().equals(id)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Unbekannte Art: " + id));
    }

    // --- Fähigkeiten (§3) -----------------------------------------------------------------------------------------

    public record Faehigkeiten(boolean erzeugt, boolean sonne, boolean erzeugtOhneSonne, boolean speichert,
            boolean steuerbareVerbraucher, List<String> prognosen) {}

    /** Die Fähigkeiten einer Menge von Arten; {@code null} für eine unbekannte Ausstattung (nie „alles falsch“). */
    public static Faehigkeiten faehigkeiten(Collection<String> arten) {
        if (arten == null) {
            return null;
        }
        List<Art> liste = arten.stream().map(AusstattungRegel::art).toList();
        boolean erzeugt = liste.stream().anyMatch(a -> ROLLE_ERZEUGT.equals(a.rolle()));
        boolean sonne = liste.stream().anyMatch(a -> PROGNOSE_SONNE.equals(a.prognose()));
        boolean ohneSonne = liste.stream()
                .anyMatch(a -> ROLLE_ERZEUGT.equals(a.rolle()) && PROGNOSE_KEINE.equals(a.prognose()));
        boolean speichert = liste.stream().anyMatch(a -> ROLLE_SPEICHERT.equals(a.rolle()));
        boolean steuerbar = liste.stream().anyMatch(a -> ROLLE_VERBRAUCHT_STEUERBAR.equals(a.rolle()));
        List<String> prognosen = PROGNOSEN.stream()
                .filter(p -> liste.stream().anyMatch(a -> p.equals(a.prognose()))).toList();
        return new Faehigkeiten(erzeugt, sonne, ohneSonne, speichert, steuerbar, prognosen);
    }

    // --- Ableitung beim Lesen (§4, AK-8 A) ------------------------------------------------------------------------

    public static final String BELEG_ASSET = "asset";
    public static final String BELEG_REGISTERBILD = "registerbild";
    public static final String BELEG_MESSUNG = "messung";
    public static final String BELEG_GERAET = "geraet";

    /** Die Belege in der Reihenfolge, in der eine abgeleitete Art sie nennt. */
    public static final List<String> BELEGE = List.of(BELEG_ASSET, BELEG_REGISTERBILD, BELEG_MESSUNG, BELEG_GERAET);

    /** Belege, die ein BEFUND sind (Box, Steuerung, Geräte) - nur sie ergänzen eine Angabe (§5). */
    public static final Set<String> BEFUND = Set.of(BELEG_REGISTERBILD, BELEG_MESSUNG, BELEG_GERAET);

    /** Je Beleg: Wort der Quelle → Arten. Jedes andere Wort trägt nichts bei. */
    public static final Map<String, Map<String, List<String>>> REGELN = Map.of(
            BELEG_ASSET, Map.of("pv", List.of("solar"), "battery", List.of("batteriespeicher"),
                    "bhkw", List.of("bhkw")),
            BELEG_REGISTERBILD, Map.of("pv", List.of("solar"), "bhkw", List.of("bhkw"),
                    "gemischt", List.of("solar", "bhkw"), "wind", List.of("wind")),
            // Die Rollen von TopologyDeriver.defaultRole (ROLE_PV, ROLE_STORAGE) - dieselbe Regel wie hasPv/hasStorage.
            BELEG_MESSUNG, Map.of("pv", List.of("solar"), "storage", List.of("batteriespeicher")),
            BELEG_GERAET, Map.of("ev-charger", List.of("wallbox"), "wallbox", List.of("wallbox"),
                    "heat-pump-sgready", List.of("waermepumpe"), "heating-rod", List.of("heizstab")));

    /**
     * Die vorhandenen Daten einer Anlage, je Beleg die Wörter der Quelle: {@code asset.type}, die Anlagenart der
     * laufenden Registerbild-Fassungen, die gemessenen Rollen und die Gerätetypen der Komponenten.
     */
    public record Bestand(Collection<String> asset, Collection<String> registerbild, Collection<String> messung,
            Collection<String> geraet) {

        Collection<String> woerter(String beleg) {
            Collection<String> w = switch (beleg) {
                case BELEG_ASSET -> asset;
                case BELEG_REGISTERBILD -> registerbild;
                case BELEG_MESSUNG -> messung;
                case BELEG_GERAET -> geraet;
                default -> throw new IllegalArgumentException(beleg);
            };
            return w == null ? List.of() : w;
        }
    }

    /** Eine abgeleitete Art und woher sie kommt. */
    public record Abgeleitet(String art, List<String> belege) {}

    /** Die Ableitung (§4): in der Reihenfolge der Liste; leer, wenn nichts belegt ist - nie {@code nur_verbrauch}. */
    public static List<Abgeleitet> ableiten(Bestand bestand) {
        Map<String, Set<String>> belege = new LinkedHashMap<>();
        for (String beleg : BELEGE) {
            Map<String, List<String>> regel = REGELN.get(beleg);
            for (String wort : bestand.woerter(beleg)) {
                for (String art : regel.getOrDefault(wort, List.of())) {
                    belege.computeIfAbsent(art, k -> new LinkedHashSet<>()).add(beleg);
                }
            }
        }
        List<Abgeleitet> out = new ArrayList<>();
        for (String id : IDS) {
            Set<String> b = belege.get(id);
            if (b != null) {
                out.add(new Abgeleitet(id, BELEGE.stream().filter(b::contains).toList()));
            }
        }
        return List.copyOf(out);
    }

    // --- Wirksame Ausstattung (§5) --------------------------------------------------------------------------------

    public static final String QUELLE_ANGABE = "angabe";
    public static final String QUELLE_ABGELEITET = "abgeleitet";
    public static final String QUELLE_UNBEKANNT = "unbekannt";

    /** Die wirksame Ausstattung ({@code null} = unbekannt) und ihre Quelle. */
    public record Wirksam(List<String> arten, String quelle) {}

    /**
     * Ohne Angabe gilt die Ableitung (oder unbekannt). Mit Angabe gilt sie, ergänzt um jede Art mit einem
     * Befund-Beleg; eine Art, die allein stehen muss, fällt weg, sobald eine andere dabei ist - der Befund hat Vorrang.
     * Stammdaten ({@code asset}) allein ergänzen eine Angabe nicht.
     */
    public static Wirksam wirksam(List<String> angabe, List<Abgeleitet> abgeleitet) {
        if (angabe == null) {
            if (abgeleitet.isEmpty()) {
                return new Wirksam(null, QUELLE_UNBEKANNT);
            }
            return new Wirksam(abgeleitet.stream().map(Abgeleitet::art).toList(), QUELLE_ABGELEITET);
        }
        Set<String> menge = new LinkedHashSet<>(angabe);
        for (Abgeleitet a : abgeleitet) {
            if (a.belege().stream().anyMatch(BEFUND::contains)) {
                menge.add(a.art());
            }
        }
        List<String> arten = IDS.stream().filter(menge::contains).toList();
        if (arten.size() > 1) {
            arten = arten.stream().filter(id -> !art(id).allein()).toList();
        }
        return new Wirksam(arten, QUELLE_ANGABE);
    }

    // ---- §8 · Energieträger aus dem Marktstammdatenregister (P6) -------------------------------------------------

    /**
     * Der Energieträger einer MaStR-Einheit ({@code EnergietraegerName} des öffentlichen Registers) als Art der
     * Ausstattung. Jeder andere Energieträger (Erdgas, Klärschlamm, Geothermie …) und ein fehlender bleiben ohne Art:
     * aus „unbekannt“ wird nie Solar (vorher machte der Abruf jede Einheit, die kein Speicher ist, zu Solar).
     */
    public static final Map<String, String> MASTR_ENERGIETRAEGER = Map.of(
            "Solare Strahlungsenergie", "solar",
            "Speicher", "batteriespeicher",
            "Biomasse", "bhkw",
            "Wind", "wind",
            "Wasser", "wasserkraft");

    /** Die Art zu einem Energieträger des Registers; {@code null} ohne Art (Groß- und Kleinschreibung zählt). */
    public static String artAusMastrEnergietraeger(String energietraeger) {
        return energietraeger == null ? null : MASTR_ENERGIETRAEGER.get(energietraeger.trim());
    }
}
