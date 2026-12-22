package com.voltpilot.api.consumers;

import com.voltpilot.api.repo.ConsumerStageEventRepository.Row;
import com.voltpilot.api.web.dto.StufenVerlaufDto.AbschnittDto;
import com.voltpilot.api.web.dto.StufenVerlaufDto.LueckeDto;
import com.voltpilot.api.web.dto.StufenVerlaufDto.PhasenSumme;
import com.voltpilot.api.web.dto.StufenVerlaufDto.QuellenSumme;
import com.voltpilot.api.web.dto.StufenVerlaufDto.SummenDto;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Die reine Rechnung der Leseseite des Stufen-Verlaufs: aus den gespeicherten Zeilen (Wechsel, Tageswechsel,
 * Lücken) und dem letzten Herzschlag die ABSCHNITTE, LÜCKEN und SUMMEN je Berliner Tag. Ohne Datenbank, ohne Uhr.
 *
 * <p><b>Energie ist eine Rechnung.</b> Die Zeilen tragen den Tagesstand {@code stufe_energie_kwh_heute} ihres
 * Herzschlags; die Energie eines Abschnitts ist die Differenz seines Endes und seines Beginns, der offene Abschnitt
 * endet im heutigen Wert der Box. Eine Zahl kommt hier nirgends aus einer eigenen kW-Annahme: die Summe des
 * heutigen Tages ist {@code stufe_energie_kwh_heute}.
 */
public final class StufenVerlaufRechnung {

    public static final ZoneId ZONE = ZoneId.of("Europe/Berlin");

    /** Wie ein Stück Zeit zu lesen ist. */
    enum Art { AKTIV, AUS, UNBEKANNT, BOX_STILL }

    /** Ein Stück Zeit zwischen zwei Zeilen; {@code energie} = Energie des GANZEN Stücks (null = unbekannt). */
    record Stueck(Instant von, Instant bis, Art art, List<Integer> phasen, String quelle, Row beginn, Row ende,
            BigDecimal energie, boolean offen) {
    }

    /** Der letzte Herzschlag der Box: Zeit und Tagesenergie (beides null = es gibt keinen). */
    public record Herzschlag(Instant zeit, BigDecimal energieHeuteKwh) {
    }

    /** Ein Stück Zeit, auf einen Tag zugeschnitten. */
    record Teil(Instant von, Instant bis, Art art, List<Integer> phasen, String quelle, Row beginn, Row ende,
            BigDecimal energie, boolean offen, boolean beginntHier, boolean endetHier) {
    }

    private StufenVerlaufRechnung() {
    }

    /**
     * Die Stücke im Fenster {@code [von, bis)}.
     *
     * @param stand   die Zeile, deren Stand in das Fenster hineinreicht (Wechsel/Tag vor {@code von}), oder null
     * @param zeilen  die Zeilen im Fenster, aufsteigend (eine Lücke, die erst nach dem Fenster endet, steht dabei)
     * @param jetzt   die Uhr; liegt sie im Fenster, endet das Fenster dort
     * @param zuletzt der letzte Herzschlag der Box
     */
    static List<Stueck> stuecke(Row stand, List<Row> zeilen, Instant von, Instant bis, Instant jetzt,
            Herzschlag zuletzt) {
        Instant ende = jetzt.isBefore(bis) ? jetzt : bis;
        List<Stueck> out = new ArrayList<>();
        Row offen = stand;
        Instant offenVon = stand == null ? null : stand.occurredAt();
        for (Row z : zeilen) {
            switch (z.kind()) {
                case StufenVerlauf.WECHSEL, StufenVerlauf.TAG -> {
                    if (offen != null) {
                        BigDecimal endEnergie = StufenVerlauf.TAG.equals(z.kind()) ? z.energieVorherKwh()
                                : z.energieTagKwh();
                        out.add(stueck(offen, offenVon, z.occurredAt(), z, endEnergie, false));
                    }
                    offen = z;
                    offenVon = z.occurredAt();
                }
                case StufenVerlauf.LUECKE_ART -> {
                    if (offen != null) {
                        out.add(stueck(offen, offenVon, z.gapFrom(), z, z.energieVorherKwh(), false));
                    }
                    out.add(new Stueck(z.gapFrom(), z.occurredAt(), Art.BOX_STILL, null, null, z, z, null, false));
                    offen = null;
                    offenVon = null;
                }
                default -> {
                }
            }
        }
        if (offen != null && offenVon.isBefore(ende)) {
            boolean beiJetzt = !jetzt.isBefore(von) && jetzt.isBefore(bis);
            Instant letzter = zuletzt == null || zuletzt.zeit() == null ? null : zuletzt.zeit();
            if (beiJetzt && letzter != null && Duration.between(letzter, jetzt).compareTo(StufenVerlauf.LUECKE) > 0
                    && letzter.isAfter(offenVon)) {
                // Die Box schweigt gerade: der Stand endet mit ihrem letzten Herzschlag, danach ist es eine offene Lücke.
                out.add(stueck(offen, offenVon, letzter, null, zuletzt.energieHeuteKwh(), false));
                out.add(new Stueck(letzter, ende, Art.BOX_STILL, null, null, null, null, null, true));
            } else if (beiJetzt) {
                out.add(stueck(offen, offenVon, ende, null, zuletzt == null ? null : zuletzt.energieHeuteKwh(), true));
            } else {
                // Ein vergangenes Fenster ohne schließende Zeile: die Energie des Endes ist unbekannt.
                out.add(stueck(offen, offenVon, ende, null, null, false));
            }
        }
        return out;
    }

    private static Stueck stueck(Row beginn, Instant von, Instant bis, Row ende, BigDecimal endEnergie,
            boolean offen) {
        Art art = beginn.phasen() == null ? Art.UNBEKANNT : beginn.phasen().isEmpty() ? Art.AUS : Art.AKTIV;
        BigDecimal start = beginn.energieTagKwh();
        BigDecimal energie = null;
        if (start != null && endEnergie != null) {
            // Fällt der Tageszähler (neuer Tag der Box), beginnt er bei 0: dann gilt der Endstand selbst.
            energie = endEnergie.compareTo(start) >= 0 ? endEnergie.subtract(start) : endEnergie;
        }
        return new Stueck(von, bis, art, beginn.phasen(), beginn.quelle(), beginn, ende, energie, offen);
    }

    /** Ein Stück auf {@code [tagVon, tagBis)} zugeschnitten; null, wenn nichts übrig bleibt. */
    static Teil zuschneiden(Stueck s, Instant tagVon, Instant tagBis) {
        Instant v = s.von().isAfter(tagVon) ? s.von() : tagVon;
        Instant b = s.bis().isBefore(tagBis) ? s.bis() : tagBis;
        long ganz = Duration.between(s.von(), s.bis()).toMillis();
        long teil = Duration.between(v, b).toMillis();
        if (teil <= 0 || ganz <= 0) {
            return null;
        }
        BigDecimal energie = s.energie();
        if (energie != null && teil != ganz) {
            // Ein Stück über Mitternacht ist selten (die Tag-Zeile schneidet es); dann nach Zeit verteilt.
            energie = energie.multiply(BigDecimal.valueOf(teil)).divide(BigDecimal.valueOf(ganz), 6,
                    RoundingMode.HALF_UP);
        }
        return new Teil(v, b, s.art(), s.phasen(), s.quelle(), s.beginn(), s.ende(), energie,
                s.offen() && b.equals(s.bis()), v.equals(s.von()), b.equals(s.bis()));
    }

    /** Die Berliner Tage {@code [bis - tage + 1, bis]}, älteste zuerst. */
    public static List<LocalDate> tage(LocalDate letzter, int anzahl) {
        List<LocalDate> out = new ArrayList<>(anzahl);
        for (int i = anzahl - 1; i >= 0; i--) {
            out.add(letzter.minusDays(i));
        }
        return out;
    }

    public static Instant tagesbeginn(LocalDate tag) {
        return tag.atStartOfDay(ZONE).toInstant();
    }

    static int minute(Instant t, Instant tagBeginn, int maxMinuten, boolean aufrunden) {
        long sek = Duration.between(tagBeginn, t).getSeconds();
        long min = aufrunden ? Math.floorDiv(sek + 59, 60) : Math.floorDiv(sek, 60);
        return (int) Math.max(0, Math.min(maxMinuten, min));
    }

    static AbschnittDto abschnitt(Teil t, Instant tagBeginn, int minuten) {
        int vonMin = minute(t.von(), tagBeginn, minuten, false);
        int bisMin = Math.max(vonMin + 1, minute(t.bis(), tagBeginn, minuten, true));
        String beginnRegler = t.beginntHier() && t.beginn() != null ? t.beginn().reglerCode() : null;
        String beginnGrund = t.beginntHier() && t.beginn() != null ? t.beginn().reasonCode() : null;
        Row e = t.endetHier() ? t.ende() : null;
        return new AbschnittDto(t.von(), t.bis(), vonMin, Math.min(bisMin, minuten), t.phasen(), t.phasen().size(),
                t.quelle(), beginnRegler, beginnGrund, e == null ? null : e.reglerCode(),
                e == null ? null : e.reasonCode(), t.offen(), skaliert(t.energie()));
    }

    static LueckeDto luecke(Teil t, Instant tagBeginn, int minuten) {
        int vonMin = minute(t.von(), tagBeginn, minuten, false);
        int bisMin = Math.max(vonMin + 1, minute(t.bis(), tagBeginn, minuten, true));
        return new LueckeDto(t.von(), t.bis(), vonMin, Math.min(bisMin, minuten),
                t.art() == Art.BOX_STILL ? "box_still" : "ohne_rueckmeldung", t.offen());
    }

    private static BigDecimal skaliert(BigDecimal e) {
        return e == null ? null : e.setScale(3, RoundingMode.HALF_UP);
    }

    /**
     * Die Summen aus den zugeschnittenen Teilen.
     *
     * @param gewichte Nennleistung je Phase (Position 1 = Index 0); fehlt sie, zählen alle Phasen gleich
     */
    static SummenDto summen(List<Teil> teile, int phasenAnzahl, List<Double> gewichteRoh) {
        // Fehlt die Nennleistung einer Phase, zählen ALLE gleich - nie ein halb gewichteter Anteil.
        List<Double> gewichte = gewichteRoh != null && gewichteRoh.size() >= phasenAnzahl
                && gewichteRoh.stream().noneMatch(g -> g == null || g <= 0) ? gewichteRoh : null;
        long geheizt = 0;
        long keineDaten = 0;
        BigDecimal energie = BigDecimal.ZERO;
        boolean vollstaendig = true;
        Map<Integer, long[]> phaseSek = new TreeMap<>();
        Map<Integer, BigDecimal> phaseKwh = new TreeMap<>();
        Map<Integer, Map<String, long[]>> phaseQuelleSek = new TreeMap<>();
        Map<Integer, Map<String, BigDecimal>> phaseQuelleKwh = new TreeMap<>();
        Map<String, long[]> quelleSek = new LinkedHashMap<>();
        Map<String, BigDecimal> quelleKwh = new LinkedHashMap<>();
        for (int p = 1; p <= phasenAnzahl; p++) {
            phaseSek.put(p, new long[1]);
            phaseKwh.put(p, BigDecimal.ZERO);
        }
        for (Teil t : teile) {
            long sek = Duration.between(t.von(), t.bis()).getSeconds();
            if (t.art() == Art.BOX_STILL || t.art() == Art.UNBEKANNT) {
                keineDaten += sek;
                continue;
            }
            if (t.art() != Art.AKTIV) {
                continue;
            }
            geheizt += sek;
            String q = t.quelle() == null ? "unbekannt" : t.quelle();
            quelleSek.computeIfAbsent(q, k -> new long[1])[0] += sek;
            if (t.energie() == null) {
                vollstaendig = false;
            } else {
                energie = energie.add(t.energie());
                quelleKwh.merge(q, t.energie(), BigDecimal::add);
            }
            double summeGewicht = 0;
            for (int p : t.phasen()) {
                summeGewicht += gewicht(gewichte, p);
            }
            for (int p : t.phasen()) {
                phaseSek.computeIfAbsent(p, k -> new long[1])[0] += sek;
                phaseQuelleSek.computeIfAbsent(p, k -> new LinkedHashMap<>()).computeIfAbsent(q, k -> new long[1])[0]
                        += sek;
                if (t.energie() != null && summeGewicht > 0) {
                    BigDecimal anteil = t.energie().multiply(BigDecimal.valueOf(gewicht(gewichte, p) / summeGewicht));
                    phaseKwh.merge(p, anteil, BigDecimal::add);
                    phaseQuelleKwh.computeIfAbsent(p, k -> new LinkedHashMap<>()).merge(q, anteil, BigDecimal::add);
                }
            }
        }
        List<PhasenSumme> jePhase = new ArrayList<>();
        for (Map.Entry<Integer, long[]> e : phaseSek.entrySet()) {
            List<QuellenSumme> quellen = new ArrayList<>();
            Map<String, long[]> sek = phaseQuelleSek.getOrDefault(e.getKey(), Map.of());
            for (Map.Entry<String, long[]> qe : sek.entrySet()) {
                quellen.add(new QuellenSumme(qe.getKey(), qe.getValue()[0],
                        skaliert(phaseQuelleKwh.getOrDefault(e.getKey(), Map.of()).get(qe.getKey()))));
            }
            jePhase.add(new PhasenSumme(e.getKey(), e.getValue()[0], skaliert(phaseKwh.get(e.getKey())), quellen));
        }
        List<QuellenSumme> jeQuelle = new ArrayList<>();
        for (Map.Entry<String, long[]> e : quelleSek.entrySet()) {
            jeQuelle.add(new QuellenSumme(e.getKey(), e.getValue()[0], skaliert(quelleKwh.get(e.getKey()))));
        }
        return new SummenDto(geheizt, keineDaten, skaliert(energie), vollstaendig, jePhase, jeQuelle);
    }

    private static double gewicht(List<Double> gewichte, int phase) {
        return gewichte == null || phase < 1 || phase > gewichte.size() ? 1.0 : gewichte.get(phase - 1);
    }

    /**
     * Der heutige Tag geht auf: der OFFENE Abschnitt bekommt, was von {@code stufe_energie_kwh_heute} nach den
     * geschlossenen übrig ist - so ist die Summe des Tages genau der Wert der Box und nie eine zweite Zahl. Ein
     * Fenster ohne offenen aktiven Abschnitt bleibt, wie es ist.
     */
    static List<Teil> heuteAbgleichen(List<Teil> teile, BigDecimal energieHeute) {
        if (energieHeute == null) {
            return teile;
        }
        int offen = -1;
        BigDecimal geschlossen = BigDecimal.ZERO;
        for (int i = 0; i < teile.size(); i++) {
            Teil t = teile.get(i);
            if (t.art() != Art.AKTIV) {
                continue;
            }
            if (t.offen()) {
                offen = i;
            } else if (t.energie() != null) {
                geschlossen = geschlossen.add(t.energie());
            }
        }
        if (offen < 0 || !teile.get(offen).beginntHier()) {
            return teile;
        }
        BigDecimal rest = energieHeute.subtract(geschlossen).max(BigDecimal.ZERO);
        List<Teil> neu = new ArrayList<>(teile);
        Teil t = teile.get(offen);
        neu.set(offen, new Teil(t.von(), t.bis(), t.art(), t.phasen(), t.quelle(), t.beginn(), t.ende(), rest,
                t.offen(), t.beginntHier(), t.endetHier()));
        return neu;
    }
}
