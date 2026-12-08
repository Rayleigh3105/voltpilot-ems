package com.voltpilot.api.components;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Die Regeln, nach denen das Portal übernimmt, was das Wiederfinden einer Box auf einer
 * PORTAL-verwalteten Anlage meldet (Befund 3, Seegmüller 26.11./07.12.2026) - ohne Datenbank,
 * ohne Uhr: {@link WiederfindenUebernahme} liest und schreibt, hier wird nur entschieden.
 *
 * <p>Auf einer box-verwalteten Anlage schreibt die Box eine gelernte MAC und eine bestätigte neue
 * Adresse selbst in ihre Konfiguration. Auf einer portal-verwalteten lehnt sie jede lokale Änderung
 * ab; dort meldet sie beides im Herzschlag ({@code component_apply.wiederfinden}), und das Portal
 * schreibt es in die Verbindung der Komponente. Zwei Meldungsarten:
 * <ul>
 *   <li><b>MAC gelernt</b> (ohne {@code new_ip}): das Gerät antwortet unter seiner Adresse mit
 *       dieser MAC; die Box meldet das nur, solange sie es dort liest. Hinterlegt wird sie nur an
 *       einer Komponente, die noch keine trägt und genau unter dieser Adresse steht.</li>
 *   <li><b>Adresse gewandert</b> (mit {@code new_ip}): das Gerät mit dieser MAC antwortet jetzt
 *       unter {@code new_ip}, und sein eigenes Protokoll hat es dort bestätigt. Übernommen wird
 *       sie nur bei eindeutigem MAC-Treffer.</li>
 * </ul>
 *
 * <p><b>Eindeutig</b> heißt: die gemeldete Komponente trägt diese MAC, und an der Anlage führt die
 * MAC zu genau EINER Adresse - der, unter der die Box bisher las. Mehrere Komponenten hinter einem
 * Wandler (ein RS485-Gateway, zwei Unit-IDs) tragen dieselbe MAC unter derselben Adresse; das ist
 * ein Gerät im Netz, nicht zwei. Steht dieselbe MAC dagegen unter zwei Adressen, ist der Stand im
 * Portal widersprüchlich, und nichts wird übernommen ({@link Ergebnis#MEHRDEUTIG}).
 *
 * <p>Eine Adresse wird außerdem nie auf eine übernommen, unter der im Portal (nach allen
 * Übernahmen derselben Meldung) noch ein anderes Gerät steht: die Box lehnte sonst den ganzen
 * Push ab („zwei Geräte haben dieselbe Verbindung"), und die Anlage läse gar nichts mehr. Zwei
 * Geräte, die ihre Adressen tauschen (ein Router vergibt nach einem Neustart neu), kommen in
 * EINEM Herzschlag und werden zusammen übernommen.
 *
 * <p>Steuer-Einstellungen bleiben unberührt: geändert wird ausschließlich {@code ip} bzw.
 * {@code mac} in der Verbindung (siehe {@link WiederfindenUebernahme}).
 */
public final class Wiederfinden {

    private Wiederfinden() {}

    /** Die Ereignistypen im Änderungsprotokoll der Komponente ({@code component_change_event}). */
    public static final String EREIGNIS_MAC = "mac_gelernt";
    public static final String EREIGNIS_ADRESSE = "adresse_wiedergefunden";

    /** Der Urheber im Protokoll und in der Fassung - kein Mensch, die Box über das Portal. */
    public static final String AKTEUR = "system:wiederfinden";

    /** Obergrenze je Herzschlag; mehr meldet keine Anlage. */
    public static final int MAX_MELDUNGEN = 50;

    private static final Pattern MAC = Pattern.compile("[0-9a-f]{2}(:[0-9a-f]{2}){5}");
    private static final Pattern IPV4 = Pattern.compile(
            "(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)(\\.(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)){3}");

    /** Eine Meldung der Box. {@code neueIp == null} = MAC gelernt. */
    public record Meldung(UUID entityId, String mac, String ip, String neueIp) {
        public boolean umzug() {
            return neueIp != null;
        }
    }

    /** Eine Komponente der Anlage, wie sie im Portal steht ({@code mac} {@code null} = keine). */
    public record Komponente(UUID entityId, String ip, String mac, int fassung) {}

    public enum Ergebnis {
        /** Die MAC wird an der Komponente hinterlegt. */
        MAC_HINTERLEGT,
        /** Die neue Adresse wird übernommen. */
        ADRESSE_UEBERNOMMEN,
        /** Das Portal steht schon so (die Box kennt den Push noch nicht). */
        UNVERAENDERT,
        /** Keine Komponente der Anlage passt zur Meldung. */
        KEIN_TREFFER,
        /** Dieselbe MAC steht im Portal unter mehr als einer Adresse. */
        MEHRDEUTIG,
        /** Unter der neuen Adresse steht im Portal ein anderes Gerät. */
        ADRESSE_BELEGT,
        /** Die Komponente steht im Portal nicht mehr unter der Adresse, von der die Meldung ausgeht. */
        VERALTET
    }

    /** Was mit einer Meldung geschieht; {@code komponente} ist der Stand VOR der Übernahme. */
    public record Entscheid(Meldung meldung, Ergebnis ergebnis, Komponente komponente) {
        public boolean schreibt() {
            return ergebnis == Ergebnis.MAC_HINTERLEGT || ergebnis == Ergebnis.ADRESSE_UEBERNOMMEN;
        }
    }

    /** MAC in die Form der Box ({@code 00:54:2c:84:9b:90}); {@code null}, wenn es keine ist. */
    public static String mac(String raw) {
        if (raw == null) {
            return null;
        }
        String m = raw.trim().toLowerCase(Locale.ROOT).replace('-', ':');
        if (!MAC.matcher(m).matches() || "00:00:00:00:00:00".equals(m) || "ff:ff:ff:ff:ff:ff".equals(m)) {
            return null;
        }
        return m;
    }

    /** Eine private IPv4-Adresse in Literal-Form; {@code null} sonst (nie ein Name, nie DNS). */
    public static String ip(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim();
        if (!IPV4.matcher(s).matches() || !SelfBuildDefinition.isPrivateHost(s)) {
            return null;
        }
        return s;
    }

    /**
     * Entscheidet alle Meldungen eines Herzschlags gemeinsam (der Adresstausch zweier Geräte ist nur
     * zusammen übernehmbar). Je Komponente zählt die erste Meldung; die Reihenfolge der Antwort ist
     * die der Meldungen.
     */
    public static List<Entscheid> entscheiden(List<Meldung> meldungen, List<Komponente> anlage) {
        Map<UUID, Komponente> stand = new LinkedHashMap<>();
        for (Komponente k : anlage) {
            stand.put(k.entityId(), k);
        }
        List<Entscheid> out = new ArrayList<>();
        Set<UUID> gesehen = new HashSet<>();
        for (Meldung m : meldungen) {
            if (!gesehen.add(m.entityId())) {
                continue;
            }
            Komponente k = stand.get(m.entityId());
            Ergebnis e = m.umzug() ? umzug(m, k, stand.values()) : lernen(m, k, stand.values());
            out.add(new Entscheid(m, e, k));
            if (e == Ergebnis.MAC_HINTERLEGT) {
                // Eine zweite Komponente hinter demselben Wandler sieht diese MAC schon.
                stand.put(k.entityId(), new Komponente(k.entityId(), k.ip(), m.mac(), k.fassung()));
            }
        }
        return belegtePruefen(out, anlage);
    }

    private static Ergebnis lernen(Meldung m, Komponente k, Iterable<Komponente> anlage) {
        if (k == null || k.ip() == null) {
            return Ergebnis.KEIN_TREFFER;
        }
        if (m.mac().equals(k.mac())) {
            return Ergebnis.UNVERAENDERT;
        }
        if (k.mac() != null || !m.ip().equals(k.ip())) {
            return Ergebnis.VERALTET;
        }
        for (Komponente andere : anlage) {
            if (!andere.entityId().equals(k.entityId()) && m.mac().equals(andere.mac())
                    && !Objects.equals(andere.ip(), m.ip())) {
                return Ergebnis.MEHRDEUTIG;
            }
        }
        return Ergebnis.MAC_HINTERLEGT;
    }

    private static Ergebnis umzug(Meldung m, Komponente k, Iterable<Komponente> anlage) {
        if (k != null && m.neueIp().equals(k.ip())) {
            return Ergebnis.UNVERAENDERT;
        }
        if (k == null || !m.mac().equals(k.mac())) {
            return Ergebnis.KEIN_TREFFER;
        }
        Set<String> adressen = new HashSet<>();
        for (Komponente t : anlage) {
            if (m.mac().equals(t.mac())) {
                adressen.add(t.ip());
            }
        }
        if (adressen.size() != 1) {
            return Ergebnis.MEHRDEUTIG;
        }
        if (!m.ip().equals(k.ip())) {
            return Ergebnis.VERALTET;
        }
        return Ergebnis.ADRESSE_UEBERNOMMEN;
    }

    /**
     * Nimmt jede Übernahme zurück, deren neue Adresse im Stand NACH allen übrigen Übernahmen noch ein
     * Gerät mit anderer (oder keiner) MAC trägt - bis nichts mehr wegfällt. Weil nur weggenommen wird,
     * endet die Schleife.
     */
    private static List<Entscheid> belegtePruefen(List<Entscheid> entscheide, List<Komponente> anlage) {
        List<Entscheid> out = new ArrayList<>(entscheide);
        boolean geaendert = true;
        while (geaendert) {
            geaendert = false;
            Map<UUID, String> ipDanach = new LinkedHashMap<>();
            Map<UUID, String> macDanach = new LinkedHashMap<>();
            for (Komponente k : anlage) {
                ipDanach.put(k.entityId(), k.ip());
                macDanach.put(k.entityId(), k.mac());
            }
            for (Entscheid e : out) {
                if (e.ergebnis() == Ergebnis.ADRESSE_UEBERNOMMEN) {
                    ipDanach.put(e.meldung().entityId(), e.meldung().neueIp());
                } else if (e.ergebnis() == Ergebnis.MAC_HINTERLEGT) {
                    macDanach.put(e.meldung().entityId(), e.meldung().mac());
                }
            }
            for (int i = 0; i < out.size(); i++) {
                Entscheid e = out.get(i);
                if (e.ergebnis() != Ergebnis.ADRESSE_UEBERNOMMEN) {
                    continue;
                }
                for (Map.Entry<UUID, String> andere : ipDanach.entrySet()) {
                    if (!andere.getKey().equals(e.meldung().entityId())
                            && e.meldung().neueIp().equals(andere.getValue())
                            && !e.meldung().mac().equals(macDanach.get(andere.getKey()))) {
                        out.set(i, new Entscheid(e.meldung(), Ergebnis.ADRESSE_BELEGT, e.komponente()));
                        geaendert = true;
                        break;
                    }
                }
            }
        }
        return out;
    }
}
