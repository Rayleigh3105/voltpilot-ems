package com.voltpilot.api.consumers;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.repo.ConsumerRuntimeStatusRepository.Row;
import com.voltpilot.api.rules.RuleEvents;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Die reine Ableitung des Stufen-Verlaufs eines Heizstabs: aus dem ALTEN und dem NEUEN Herzschlag-Schnappschuss
 * die Zeilen, die {@code consumer_stage_event} anhängt - nur bei einem Wechsel (dasselbe Alt-gegen-Neu wie
 * {@link RuleEvents}). Ohne Datenbank, ohne Uhr: alles, was sie braucht, kommt als Argument.
 *
 * <p>Was sie ehrlich hält: ohne bestätigte Rücklesung ({@code stage.confirmed} fehlt) sind die Phasen
 * UNBEKANNT ({@code null}), nie "aus"; ein Schweigen der Box von mehr als {@link #LUECKE} ist eine eigene
 * Zeile, nie ein Abschnitt mit dem alten Stand.
 */
public final class StufenVerlauf {

    /** Schweigt die Box länger als das, steht die Zeitspanne als Lücke im Verlauf. */
    public static final Duration LUECKE = Duration.ofSeconds(60);

    public static final String WECHSEL = "wechsel";
    public static final String TAG = "tag";
    public static final String ZAEHLER = "zaehler";
    public static final String LUECKE_ART = "luecke";
    public static final String GEDECKELT = "gedeckelt";

    public static final String SONNE = "sonne";
    public static final String HAND = "hand";
    public static final String PLAN = "plan";

    /** Gründe des Verbrauchers (§15), aus denen der Plan den Stab laufen lässt (günstige Stunden, Frist, Fenster). */
    static final Set<String> PLAN_GRUENDE = Set.of("price_below_threshold", "optimizer_selected_low_cost",
            "fixed_window", "flex_deadline", "flex_deadline_fallback");

    /** Gründe, aus denen der Stab mit Überschuss läuft, auch wenn die Box keinen Reglerbefund mitschickt. */
    static final Set<String> SONNEN_GRUENDE = Set.of("soc_above_threshold");

    private static final ObjectMapper JSON = new ObjectMapper();

    private StufenVerlauf() {
    }

    /** Eine anzuhängende Zeile (der Mandant kommt aus der RLS-Sitzung, nie aus der Zeile). */
    public record Zeile(String kind, Instant occurredAt, Instant gapFrom, List<Integer> phasen, String quelle,
            String reglerCode, String reasonCode, String state, BigDecimal energieTagKwh,
            BigDecimal energieVorherKwh) {
    }

    /**
     * Die Zeilen dieses Herzschlags.
     *
     * @param vorher  der Schnappschuss des vorigen Herzschlags (mit {@code reportedAt}), oder null
     * @param jetzt   der neue Schnappschuss; null (der Stab fehlt im Herzschlag) oder ohne Stufe (Box gerade neu
     *                gestartet, Relais-Gruppe ruht) heißt UNBEKANNT, nie "aus" und nie der alte Stand
     * @param kanaele die Ausgangsmenge des Stabs in Phasenfolge (L1 = erster), null = unbekannt; erst gelesen, wenn
     *                wirklich eine Zeile entsteht (der Vergleich Alt gegen Neu braucht sie nicht)
     * @param at      die Zeit dieses Herzschlags
     */
    public static List<Zeile> ableiten(Row vorher, Row jetzt, java.util.function.Supplier<List<Integer>> kanaele,
            Instant at) {
        boolean stufeVorher = vorher != null && vorher.stufe() != null;
        boolean stufeJetzt = jetzt != null && jetzt.stufe() != null;
        if (!stufeVorher && !stufeJetzt) {
            return List.of();
        }
        List<Zeile> out = new ArrayList<>(2);
        boolean wechselt = vorher == null || !schluessel(vorher).equals(schluessel(jetzt));
        boolean luecke = stufeVorher && vorher.reportedAt() != null
                && Duration.between(vorher.reportedAt(), at).compareTo(LUECKE) > 0;
        if (luecke) {
            // Der alte Abschnitt endet mit dem letzten Herzschlag davor; sein Energie-Endstand steht an der Lücke.
            out.add(new Zeile(LUECKE_ART, at, vorher.reportedAt(), null, null, null, null, null, null,
                    vorher.stufeEnergieKwhHeute()));
            out.add(wechsel(jetzt, kanaele.get(), at));
            return out;
        }
        boolean tagWechsel = stufeVorher && vorher.reportedAt() != null
                && !RuleEvents.berlinDayStart(vorher.reportedAt()).equals(RuleEvents.berlinDayStart(at));
        if (tagWechsel) {
            // Mitternacht Berlin mitten in einem Abschnitt: er wird dort geschlossen, damit kein Abschnitt zwei Tage
            // trägt. Der Zähler der Box läuft über diese Mitternacht weiter (sie zählt ihren Tag in UTC), also trägt
            // die Zeile ihn in beiden Feldern und die Energie bleibt eine Differenz.
            Zeile alt = wechsel(vorher, kanaele.get(), RuleEvents.berlinDayStart(at));
            out.add(new Zeile(TAG, alt.occurredAt(), null, alt.phasen(), alt.quelle(), alt.reglerCode(),
                    alt.reasonCode(), alt.state(), vorher.stufeEnergieKwhHeute(), vorher.stufeEnergieKwhHeute()));
        }
        if (stufeVorher && zaehlerFiel(vorher, jetzt)) {
            // Der Tageszähler der Box fiel (ihr UTC-Tageswechsel, ein Neustart): der Abschnitt davor endet mit dem
            // alten Stand, der nächste beginnt beim neuen - der Verlauf rechnet nie über den Sprung hinweg.
            Zeile basis = wechsel(wechselt ? vorher : jetzt, kanaele.get(), at);
            out.add(new Zeile(ZAEHLER, at, null, basis.phasen(), basis.quelle(), basis.reglerCode(),
                    basis.reasonCode(), basis.state(), jetzt.stufeEnergieKwhHeute(), vorher.stufeEnergieKwhHeute()));
        }
        if (wechselt) {
            out.add(wechsel(jetzt, kanaele.get(), at));
        }
        return out;
    }

    private static boolean zaehlerFiel(Row vorher, Row jetzt) {
        return jetzt != null && vorher.stufeEnergieKwhHeute() != null && jetzt.stufeEnergieKwhHeute() != null
                && jetzt.stufeEnergieKwhHeute().compareTo(vorher.stufeEnergieKwhHeute()) < 0;
    }

    private static Zeile wechsel(Row r, List<Integer> kanaele, Instant at) {
        List<Integer> phasen = r == null ? null : phasen(r, kanaele);
        return new Zeile(WECHSEL, at, null, phasen, phasen == null || phasen.isEmpty() ? null : quelle(r),
                r == null ? null : reglerCode(r), r == null ? null : r.reasonCode(), r == null ? null : r.state(),
                r == null ? null : r.stufeEnergieKwhHeute(), null);
    }

    /** Was einen Wechsel ausmacht: die bestätigten Phasen und - nur solange der Stab heizt - die Quelle. */
    private static List<Object> schluessel(Row r) {
        // Die Zuordnung Kanal -> Position ist eineindeutig, der Vergleich braucht die Ausgangsmenge also nicht.
        List<Integer> phasen = r == null ? null : phasen(r, null);
        String quelle = phasen == null || phasen.isEmpty() ? null : quelle(r);
        return java.util.Arrays.asList(phasen, quelle);
    }

    /**
     * Die bestätigt eingeschalteten Phasen als Position in der Ausgangsmenge (1 = L1); leer = bestätigt aus;
     * null = keine Rücklesung, also unbekannt.
     */
    static List<Integer> phasen(Row r, List<Integer> kanaele) {
        HeizstabStufe.Stufe s = r.stufe();
        if (s == null || s.bestaetigt() == null) {
            return null;
        }
        List<Integer> phasen = new ArrayList<>();
        for (int ch : s.ausgaengeAn()) {
            int pos = kanaele == null ? ch + 1 : kanaele.indexOf(ch) + 1;
            if (pos > 0 && !phasen.contains(pos)) {
                phasen.add(pos);
            }
        }
        phasen.sort(Integer::compare);
        return List.copyOf(phasen);
    }

    /**
     * Warum der Stab läuft: ein Handeingriff, der Plan (günstige Stunden, Frist) oder die Sonne (Überschuss-Regler);
     * null, wenn der Herzschlag keinen dieser Gründe hergibt - nie geraten.
     */
    static String quelle(Row r) {
        if ("running_manual".equals(r.state())) {
            return HAND;
        }
        if (r.reasonCode() != null && PLAN_GRUENDE.contains(r.reasonCode())) {
            return PLAN;
        }
        if (reglerCode(r) != null || (r.reasonCode() != null && SONNEN_GRUENDE.contains(r.reasonCode()))) {
            return SONNE;
        }
        return null;
    }

    static String reglerCode(Row r) {
        if (r.reglerJson() == null) {
            return null;
        }
        try {
            JsonNode n = JSON.readTree(r.reglerJson());
            String code = n.path("code").asText("");
            return code.isEmpty() ? null : code;
        } catch (Exception e) {
            return null;
        }
    }
}
