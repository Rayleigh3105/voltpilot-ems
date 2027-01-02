package com.voltpilot.api.netzentgelt;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.IntStream;

/**
 * Von Hand eingetragene Stufen vom Preisblatt: ct/kWh netto und die Zeitfenster der teuren und günstigen Stufe im
 * 15-Minuten-Raster. Die Schreibweise der Fenster ist die aus {@code netz_modul3} („17:00-21:00|22:45-06:00“; ein
 * Ende vor dem Beginn reicht über Mitternacht).
 */
public record Modul3Eigen(BigDecimal htCt, BigDecimal stCt, BigDecimal ntCt, String htFenster, String ntFenster,
        List<Integer> quartale) {

    private static final Pattern FENSTER =
            Pattern.compile("([01]\\d|2[0-3]):(00|15|30|45)-(?:([01]\\d|2[0-3]):(00|15|30|45)|(24):(00))");
    private static final BigDecimal HOECHSTENS = new BigDecimal("999.999");

    public Modul3Eigen {
        // Ein leeres Fenster steht als "" in der Fassung: die Rechnung je Viertelstunde liest kein Leerzeichen.
        htFenster = htFenster != null && htFenster.isBlank() ? "" : htFenster;
        ntFenster = ntFenster != null && ntFenster.isBlank() ? "" : ntFenster;
    }

    /** Die vier Quartale des Jahres; ein nicht gewähltes ist ausgesetzt, es gilt die normale Stufe. */
    public List<Modul3Repository.Quartal> alsQuartale(int jahr) {
        return IntStream.rangeClosed(1, 4).mapToObj(q -> new Modul3Repository.Quartal(jahr, q, quartale.contains(q),
                htCt, stCt, ntCt, htFenster, ntFenster, "endgueltig", "", null)).toList();
    }

    /** Der Grund, warum die Angaben nicht stimmen können, oder {@code null}. */
    public String fehler() {
        if (htCt == null || stCt == null || ntCt == null) {
            return "Bitte tragen Sie alle drei Netzentgelt-Preise vom Preisblatt ein.";
        }
        if (ntCt.signum() < 0 || htCt.compareTo(HOECHSTENS) > 0) {
            return "Die Preise müssen zwischen 0 und 999,999 ct/kWh liegen.";
        }
        if (htCt.compareTo(stCt) < 0 || stCt.compareTo(ntCt) < 0) {
            return "Der teure Preis darf nicht unter dem normalen liegen und der günstige nicht darüber.";
        }
        if (quartale == null || quartale.isEmpty()
                || quartale.stream().anyMatch(q -> q == null || q < 1 || q > 4)) {
            return "Bitte wählen Sie die Quartale (1 bis 4), in denen die Stufen gelten.";
        }
        boolean[] belegt = new boolean[96];
        for (String fenster : new String[] {htFenster, ntFenster}) {
            List<int[]> teile = teile(fenster);
            if (teile == null) {
                return "Zeitfenster bitte als 17:00-21:00 in Viertelstunden angeben.";
            }
            for (int[] t : teile) {
                for (int i = t[0]; i != t[1] % 96; i = (i + 1) % 96) {
                    if (belegt[i]) {
                        return "Die Zeitfenster dürfen sich nicht überschneiden.";
                    }
                    belegt[i] = true;
                }
            }
        }
        if (htFenster.isEmpty() && ntFenster.isEmpty()) {
            return "Bitte geben Sie mindestens ein Zeitfenster für den teuren oder günstigen Preis an.";
        }
        return null;
    }

    /** Beginn und Ende je Fenster als Viertelstunde des Tages; {@code null} = nicht lesbar. */
    private static List<int[]> teile(String fenster) {
        if (fenster == null) {
            return null;
        }
        List<int[]> out = new ArrayList<>();
        if (fenster.isEmpty()) {
            return out;
        }
        for (String teil : fenster.split("\\|", -1)) {
            Matcher m = FENSTER.matcher(teil);
            if (!m.matches()) {
                return null;
            }
            int von = viertel(m.group(1), m.group(2));
            int bis = m.group(5) != null ? 96 : viertel(m.group(3), m.group(4));
            if (von == bis % 96) {
                return null;
            }
            out.add(new int[] {von, bis});
        }
        return out;
    }

    private static int viertel(String stunde, String minute) {
        return Integer.parseInt(stunde) * 4 + Integer.parseInt(minute) / 15;
    }
}
