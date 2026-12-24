package com.voltpilot.api.erzeuger;

import com.voltpilot.api.uems.GeraetRepository.Teil;
import java.math.BigDecimal;
import java.util.List;
import java.util.Set;

/**
 * Der Name einer Erzeugungseinheit in Befunden und Meldungen, derselbe wie in den Einheitenzeilen des Portals
 * ({@code einheitName} in {@code frontend/portal/src/anlagensteuerung.ts}): die Bezeichnung, sonst die Art mit der
 * TE-Nummer („Motor 2“, „Wechselrichter 1“, ohne bekannte Art „Einheit 3“). Der Typ aus dem Bild ist kein Name, denn
 * zwei Motoren gleichen Typs hießen sonst gleich. Java und Portal prüfen dieselben Fälle aus
 * {@code docs/contracts/v2/erzeuger-einheit-name-vectors.json}.
 */
public final class EinheitName {

    public static final String ART_WECHSELRICHTER = "pv_wechselrichter";
    public static final String ART_MOTOR = "bhkw_motor";
    /** Qualitäten, mit denen ein Wert keiner ist; dieselben wie {@code wertVon} im Portal. */
    private static final Set<String> SCHLECHT = Set.of("invalid", "device_error");

    private EinheitName() {
    }

    /**
     * @param tArt {@code t_art} aus dem Erzeuger-Bild (1 Wechselrichter, 2 BHKW-Motor); zählt nur, wenn die Stammdaten
     *     keine Art tragen, wie im Portal; {@code null} = kein Wert
     */
    public static String von(String bezeichnung, String einheitArt, Integer tArt, int teNr) {
        if (bezeichnung != null && !bezeichnung.isBlank()) {
            return bezeichnung;
        }
        String art = einheitArt != null ? einheitArt : tArt == null ? null : switch (tArt) {
            case 1 -> ART_WECHSELRICHTER;
            case 2 -> ART_MOTOR;
            default -> null;
        };
        String kurz = ART_WECHSELRICHTER.equals(art) ? "Wechselrichter" : ART_MOTOR.equals(art) ? "Motor" : "Einheit";
        return kurz + " " + teNr;
    }

    /**
     * {@code t_art} aus dem jüngsten Wert des Bilds, wie das Portal ihn liest: auch ein alter Wert zählt, denn die Art
     * beschreibt die Einheit und misst nichts; ein ungültiger zählt nicht. {@code null} = kein Wert.
     */
    public static Integer artAusBild(BigDecimal zahl, String qualitaet) {
        return zahl == null || qualitaet != null && SCHLECHT.contains(qualitaet) ? null : zahl.intValue();
    }

    /** Der Name einer eingebauten Einheit; {@code tArt} wie bei {@link #von(String, String, Integer, int)}. */
    public static String von(Teil t, Integer tArt) {
        return von(t.bezeichnung(), t.einheitArt(), tArt, t.teNr());
    }

    /**
     * Der Name der Einheit {@code teNr} unter den eingebauten Einheiten einer Steuerung; eine Nummer, die keine
     * eingebaute Einheit trägt, heißt nach Art aus dem Bild und Nummer.
     */
    public static String von(List<Teil> einheiten, Integer tArt, int teNr) {
        for (Teil t : einheiten) {
            if (t.teNr() != null && t.teNr() == teNr) {
                return von(t, tArt);
            }
        }
        return von(null, null, tArt, teNr);
    }
}
