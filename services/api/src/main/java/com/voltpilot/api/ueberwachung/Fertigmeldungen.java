package com.voltpilot.api.ueberwachung;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Die fertigen Meldungen je Ding (Konzept VOE-460, „Am Gerät“): höchstens fünf Ereignisse je Ding in Alltagsworten,
 * jedes auf genau eine Wertart des Wertekatalogs abgebildet, mit der Vorgabe für neue Kundenbereiche.
 *
 * <p>Die Vorgaben sind die im Konzept freigegebenen. Bestandskunden bekommen sie nicht: für sie bleibt, was ab Werk
 * gesät wurde, und jedes andere Ereignis steht aus, bis jemand es einschaltet.
 */
public final class Fertigmeldungen {

    public static final String BOX = "box";
    public static final String WECHSELRICHTER = "wechselrichter";
    public static final String SPEICHER = "speicher";
    public static final String WALLBOX = "wallbox";
    public static final String PREIS = "preis";
    public static final String NETZ = "netz";
    public static final String MESSSTELLE = "messstelle";
    public static final String KENNZAHL = "kennzahl";
    public static final String ENERGIEZIEL = "energieziel";
    public static final String MOTOR = "motor";
    public static final String GAS = "gas";
    public static final String DIREKTVERMARKTUNG = "dv";
    /** Alles, was keinem Ding gehört. */
    public static final String ANLAGE = "anlage";
    /** Eine Datenquelle ohne Wechselrichter oder Speicher dahinter: sie behält ihre eigene Meldung an der Anlage. */
    public static final String QUELLE = "quelle";

    /** Bei diesen Dingen gibt es mehrere gleiche je Anlage; jedes wird für sich ausgewertet und eingestellt. */
    static final List<String> MEHRFACH = List.of(BOX, WECHSELRICHTER, SPEICHER, WALLBOX, MOTOR);

    public enum Bedingung {
        ZUSTAND, UNTER, UEBER, VORPERIODE
    }

    /**
     * @param ereignis  stabiler Schlüssel innerhalb des Dings
     * @param schwelle  feste Grenze für {@code UNTER}/{@code UEBER}; {@code null}, wenn sie aus den Daten der Anlage
     *                  kommt
     * @param an        Vorgabe für neue Kundenbereiche
     */
    public record Ereignis(String ding, String ereignis, String name, String wertart, Bedingung bedingung,
            Double schwelle, boolean an, String wichtigkeit, int wartezeitMinuten) {

        int wartezeitSekunden() {
            return wartezeitMinuten * 60;
        }
    }

    private static Ereignis e(String ding, String ereignis, String name, String wertart, boolean an,
            String wichtigkeit, int minuten) {
        return new Ereignis(ding, ereignis, name, wertart, Bedingung.ZUSTAND, null, an, wichtigkeit, minuten);
    }

    private static Ereignis s(String ding, String ereignis, String name, String wertart, Bedingung bedingung,
            Double schwelle, boolean an, String wichtigkeit, int minuten) {
        return new Ereignis(ding, ereignis, name, wertart, bedingung, schwelle, an, wichtigkeit, minuten);
    }

    public static final List<Ereignis> ALLE = List.of(
            e(BOX, "meldet_sich_nicht", "Meldet sich nicht", "box.erreichbar", true, "warnung", 15),
            e(BOX, "startet_neu", "Startet immer wieder neu", "box.neustarts", false, "warnung", 0),
            e(WECHSELRICHTER, "liefert_nichts", "Liefert nichts, obwohl die Sonne scheint",
                    "pv.wechselrichter_liefert_nichts", true, "dringend", 15),
            e(WECHSELRICHTER, "stoerung", "Meldet eine Störung", "geraet.meldet_stoerung", true, "warnung", 15),
            e(WECHSELRICHTER, "zu_wenig", "Liefert weniger als erwartet", "pv.unter_erwartung", true, "warnung", 0),
            e(WECHSELRICHTER, "keine_daten", "Liefert keine Daten", "datenquelle.liefert_daten", true, "warnung",
                    60),
            e(SPEICHER, "keine_daten", "Liefert keine Daten", "datenquelle.liefert_daten", true, "warnung", 60),
            s(SPEICHER, "fast_leer", "Fast leer", "anlage.speicher.ladestand", Bedingung.UNTER, 10.0, false,
                    "hinweis", 0),
            s(SPEICHER, "voll", "Voll geladen", "anlage.speicher.ladestand", Bedingung.UEBER, 95.0, false,
                    "hinweis", 0),
            e(WALLBOX, "meldet_sich_nicht", "Meldet sich nicht", "ladepunkt.wallbox_meldet_sich_nicht", true,
                    "warnung", 15),
            e(WALLBOX, "ziel_knapp", "Auto wird nicht rechtzeitig voll", "ladepunkt.ziel_wird_knapp", true,
                    "warnung", 0),
            e(WALLBOX, "fertig", "Auto fertig geladen", "ladepunkt.ladung_fertig", false, "hinweis", 0),
            e(WALLBOX, "angesteckt", "Auto angesteckt", "ladepunkt.auto_angesteckt", false, "hinweis", 0),
            s(PREIS, "guenstig", "Strom gerade günstig", "anlage.preis.jetzt", Bedingung.UNTER, null, true,
                    "hinweis", 0),
            s(PREIS, "teuer", "Strom gerade teuer", "anlage.preis.jetzt", Bedingung.UEBER, null, false, "hinweis", 0),
            s(NETZ, "lastspitze", "Neue Lastspitze droht", "anlage.netz.lastspitze_laufend", Bedingung.UEBER, null,
                    true, "warnung", 0),
            s(NETZ, "hoher_bezug", "Ungewöhnlich hoher Netzbezug", "anlage.netz.leistung", Bedingung.UEBER, null,
                    false, "hinweis", 60),
            e(MESSSTELLE, "keine_daten", "Liefert keine Daten", "messstelle.beobachtung", true, "warnung", 60),
            s(MESSSTELLE, "ungewoehnlich", "Verbrauch ungewöhnlich hoch", "messstelle.menge", Bedingung.VORPERIODE,
                    30.0, true, "hinweis", 0),
            e(MESSSTELLE, "monat_luecke", "Monat hat Datenlücken", "messstelle.monat_unvollstaendig", false,
                    "hinweis", 0),
            e(ENERGIEZIEL, "verfehlt", "Ziel gerät in Gefahr", "energieziel.kurs", true, "hinweis", 0),
            s(KENNZAHL, "abweichung", "Weicht von der Bezugsbasis ab", "kennzahl.bezugsbasis", Bedingung.UEBER,
                    10.0, false, "hinweis", 0),
            e(MOTOR, "steht", "Steht, obwohl Gas da ist", "biogas.motor_steht", true, "dringend", 15),
            e(MOTOR, "stoerung", "Meldet eine Störung", "geraet.motorsteuerung_meldet_stoerung", true, "warnung", 15),
            e(GAS, "voll", "Läuft voll", "biogas.gasspeicher_voll", true, "warnung", 0),
            e(GAS, "voll_motor_steht", "Läuft voll, ein Motor steht", "biogas.gasspeicher_voll_motor_steht", true,
                    "dringend", 0),
            e(GAS, "fast_leer", "Fast leer", "biogas.gasspeicher_fast_leer", false, "hinweis", 0),
            e(DIREKTVERMARKTUNG, "verbindung", "Verbindung unterbrochen", "direktvermarktung.verbindung_weg", true,
                    "warnung", 15),
            e(DIREKTVERMARKTUNG, "folgt_nicht", "Anlage folgt nicht", "direktvermarktung.anlage_folgt_nicht", true,
                    "warnung", 15),
            e(DIREKTVERMARKTUNG, "zugang", "Zugang läuft bald ab", "direktvermarktung.zugang_laeuft_ab", true,
                    "hinweis", 0));

    /** Je Wertart das erste Ereignis: zwei Ereignisse derselben Wertart teilen Wartezeit und Wichtigkeit. */
    private static final Map<String, Ereignis> JE_WERTART = ALLE.stream()
            .collect(Collectors.toMap(Ereignis::wertart, x -> x, (a, b) -> a));

    private Fertigmeldungen() {
    }

    /** Das Ereignis, dessen Vorgabe die Aussaat ab Werk für diese Wertart nimmt; {@code null} ohne Ereignis. */
    static Ereignis jeWertart(String wertart) {
        return JE_WERTART.get(wertart);
    }

    /** Zielzustände der Wertarten, für die der Katalog weder Vorschlag noch Vorlage führt. */
    private static final Map<String, List<String>> ZIELE = Map.of(
            "box.neustarts", List.of("box_restart"),
            "messstelle.beobachtung", List.of("liefert_nicht_seit"),
            "messstelle.monat_unvollstaendig", List.of("unvollstaendig"),
            "energieziel.kurs", List.of("knapp_dahinter", "nicht_auf_kurs"));

    /** 5 % Abstand zur Grenze, bis die Meldung sich erledigt - wie jede freie Schwelle ab Werk. */
    private static final double RUECKKEHR = 0.05;

    /**
     * Die Bedingung, mit der ein Ereignis als Regel angelegt wird. {@code schwelle} ersetzt die feste Grenze, wo sie
     * aus den Daten der Anlage kommt.
     */
    static String bedingung(Ereignis e, WerteKatalog.Eintrag eintrag, Double schwelle) {
        int dauer = e.wartezeitSekunden();
        int erholen = eintrag.vorschlag() != null ? eintrag.vorschlag().erholenS()
                : eintrag.vorlage() != null ? eintrag.vorlage().erholenS() : 300;
        double grenze = schwelle != null ? schwelle : e.schwelle() != null ? e.schwelle() : 0;
        return switch (e.bedingung()) {
            case ZUSTAND -> {
                List<String> ziel = eintrag.vorschlag() != null ? eintrag.vorschlag().ziel()
                        : eintrag.vorlage() != null ? eintrag.vorlage().ziel() : ZIELE.get(eintrag.wertart());
                yield "{\"art\":\"zustand\",\"ziel\":[" + ziel.stream().map(z -> "\"" + z + "\"")
                        .collect(Collectors.joining(",")) + "],\"dauer_s\":" + dauer + ",\"erholen_s\":" + erholen
                        + "}";
            }
            case UNTER -> schwellenBedingung("unter", grenze, grenze * (1 + RUECKKEHR), dauer);
            case UEBER -> schwellenBedingung("ueber", grenze, grenze * (1 - RUECKKEHR), dauer);
            case VORPERIODE -> "{\"art\":\"aenderung\",\"periode\":\"monat\",\"richtung\":\"hoeher\","
                    + "\"schwelle_prozent\":" + grenze + ",\"dauer_s\":" + dauer + ",\"erholen_s\":300}";
        };
    }

    private static String schwellenBedingung(String art, double schwelle, double rueckkehr, int dauer) {
        return "{\"art\":\"" + art + "\",\"schwelle\":" + schwelle + ",\"rueckkehr\":" + rueckkehr
                + ",\"dauer_s\":" + dauer + ",\"erholen_s\":300}";
    }

    /** Die Art der Bedingung, an der sich zwei Ereignisse derselben Wertart unterscheiden. */
    static String bedingungsart(Ereignis e) {
        return switch (e.bedingung()) {
            case ZUSTAND -> "zustand";
            case UNTER -> "unter";
            case UEBER -> "ueber";
            case VORPERIODE -> "aenderung";
        };
    }

    static List<Ereignis> fuer(String ding) {
        return ALLE.stream().filter(x -> x.ding().equals(ding)).toList();
    }

    static Ereignis ereignis(String ding, String ereignis) {
        return ALLE.stream().filter(x -> x.ding().equals(ding) && x.ereignis().equals(ereignis)).findFirst()
                .orElse(null);
    }
}
