package com.voltpilot.api.uems;

import com.voltpilot.api.modul.ModulStichtag;
import com.voltpilot.api.uems.MessstelleRegisterRepository.QuelleZeile;
import com.voltpilot.api.uems.MessstelleRegisterRepository.Werte;
import com.voltpilot.api.web.dto.MessstelleDto;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;

/**
 * Die Beobachtung EINER Größe einer Messstelle (UEMS AP-04 IP-15): „liefert Daten“ · „liefert
 * keine Daten seit …“ · „wartet auf erste Daten (von Z-5b)“ · „keine Datenquelle“, dazu ihr
 * letzter Wert.
 *
 * <p><b>Die Regel steht hier NICHT.</b> Welcher der vier Zustände gilt, entscheidet allein die
 * reine Ableitung des Zustandsvertrags ({@link ZustandAbleitung#liefertDaten}, Vektoren
 * {@code docs/contracts/v2/uems-zustand-vectors.json}, Zwilling {@code uemsZustand.ts}). Diese
 * Klasse sammelt nur ihre Eingänge — führende Bindung, letzter GUTER Wert, Kadenz, Zeitzone des
 * Standorts — und gibt das Ergebnis in der Form der Schnittstelle zurück.
 *
 * <p><b>⚠ 3 × Kadenz ist die Beobachtung, 2 × Kadenz ist die Lücke.</b> Die Toleranz ist
 * {@code min( max( 3 × Kadenz , 300 s ) , 86 400 s )} und die Kante gehört zu „liefert“
 * (AP-07 E9, in {@link ZustandAbleitung} umgesetzt). Der ältere Wortlaut „2 × Kadenz“ des
 * AP-04-Berichts meint die LÜCKE — eine andere Aussage ohne Boden und Deckel, die fehlende WERTE
 * zählt und kein Abzeichen zeigt (AP-07 IP-9). Sie kommt hier nicht vor.
 *
 * <p><b>Schweigen ist nie ein bewiesener Fehlschlag.</b> Es gibt keinen Fehler- und keinen
 * Störungszustand: eine Größe ohne Werte wartet, eine ohne Quelle hat keine — ein bekannter Grund
 * ist nie eine Störung, und „nicht gemessen“ wird nie zu „gemessen 0“.
 */
final class MessstelleBeobachtung {

    private MessstelleBeobachtung() {}

    /** Beobachtung und letzter Wert einer Größe — beide aus denselben Fakten. */
    record Ergebnis(MessstelleDto.RegisterBeobachtung beobachtung, MessstelleDto.RegisterWert letzterWert) {}

    /**
     * @param fuehrend die führende Bindung der Größe zum Zeitpunkt; {@code null} = keine
     * @param werte was über ihren Messwert bekannt ist; {@code null} = nichts (kein Wert, keine
     *     eigene Kadenz) — nie als 0 gelesen
     * @param kadenzS die wirksame Kadenz des Kanals (Mess-Selektion, sonst Katalog)
     * @param einheit die Einheit des Messkanals — ohne jede Umrechnung
     * @param zeitpunkt der Augenblick, zu dem gefragt wird (der {@code zeitpunkt} des Registers)
     * @param zeitzone die des Standorts, in der der Kundensatz seine Uhrzeit nennt
     */
    static Ergebnis ableiten(QuelleZeile fuehrend, Werte werte, long kadenzS, String einheit,
            Instant zeitpunkt, ZoneId zeitzone) {
        // Der Zustand spricht über die REIHE: nur zugeordnete Werte zählen (dasselbe Kriterium wie die Werte-Karte).
        ZustandAbleitung.LiefertDatenErgebnis e = liefert(fuehrend, werte == null ? null : werte.nurReihe(),
                kadenzS, zeitpunkt, zeitzone);
        // Die Box liefert, die Reihe nicht: die Werte kommen an, gehören aber zu keiner Reihe — das wird gesagt,
        // nicht verschwiegen und nicht als „liefert“ ausgegeben. Keine Zahl ändert sich (der letzte Wert bleibt).
        boolean nichtZugeordnet = e.zustand() != ZustandAbleitung.LiefertDaten.LIEFERT
                && liefert(fuehrend, werte, kadenzS, zeitpunkt, zeitzone).zustand()
                        == ZustandAbleitung.LiefertDaten.LIEFERT;
        String einbau = fuehrend == null ? null : fuehrend.quelle().einbau();
        // Ohne Quelle gibt es keinen Kanal — also auch keine Kadenz und kein Fenster. Die Vorgabe,
        // mit der die Ableitung gerufen wurde, ist eine RECHENGRÖSSE, keine Auskunft: sie bleibt drin.
        MessstelleDto.RegisterBeobachtung b = new MessstelleDto.RegisterBeobachtung(
                e.zustand().code(), nichtZugeordnet ? SATZ_NICHT_ZUGEORDNET : satz(e, einbau),
                MessstelleService.zeit(e.seit()),
                fuehrend == null ? null : e.toleranzS(), fuehrend == null ? null : kadenzS, einbau,
                nichtZugeordnet ? NICHT_ZUGEORDNET : null);
        return new Ergebnis(b, letzterWert(werte, einheit, fuehrend == null ? null : fuehrend.quelle().anteil()));
    }

    /**
     * Die Beobachtung einer Größe, deren führende Quelle Ablesungen sind (AP-09 IP-8): kein Kanal, keine Kadenz — die
     * Frist ist die der überfälligen Ablesung ({@link AblesungRegeln#ueberfaelligAb}, derselbe Maßstab wie die Lücke des
     * {@code AblesungLueckenLauf}). Bis dahin „liefert“ mit „Abgelesen am …“, danach „liefert nicht seit“ der Frist;
     * kein neues Zustandswort. Der letzte Wert ist der zuletzt abgelesene Stand in der Einheit der Messstelle.
     */
    static Ergebnis ausAblesungen(MessstelleRegisterRepository.Ablesung a, String einheit, Instant zeitpunkt,
            ZoneId zeitzone) {
        if (a.zuletzt() == null) {
            return new Ergebnis(new MessstelleDto.RegisterBeobachtung(
                    ZustandAbleitung.LiefertDaten.LIEFERT_NICHT_SEIT.code(), SATZ_KEINE_ABLESUNG,
                    MessstelleService.zeit(a.seit()), null, null, null, null), null);
        }
        Instant faellig = AblesungRegeln.ueberfaelligAb(a.zuletzt(), zeitzone);
        boolean liefert = zeitpunkt.isBefore(faellig);
        String tag = TAG.format(a.zuletzt().atZone(zeitzone));
        MessstelleDto.RegisterBeobachtung b = new MessstelleDto.RegisterBeobachtung(
                (liefert ? ZustandAbleitung.LiefertDaten.LIEFERT : ZustandAbleitung.LiefertDaten.LIEFERT_NICHT_SEIT).code(),
                liefert ? SATZ_ABGELESEN.replace("{tag}", tag)
                        : SATZ_UEBERFAELLIG.replace("{tag}", TAG.format(faellig.atZone(zeitzone))),
                MessstelleService.zeit(liefert ? a.zuletzt() : faellig), null, null, null, null);
        return new Ergebnis(b, a.stand() == null ? null : new MessstelleDto.RegisterWert(a.stand().doubleValue(), null,
                einheit, MessstelleService.zeit(a.zuletzt())));
    }

    private static final java.time.format.DateTimeFormatter TAG = java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy");
    static final String SATZ_ABGELESEN = "Abgelesen am {tag}";
    static final String SATZ_UEBERFAELLIG = "Ablesung überfällig seit {tag}";
    static final String SATZ_KEINE_ABLESUNG = "Noch keine Ablesung";

    /** Das Wort von {@code beobachtung.zuordnung}: Werte kommen an der Box an, gehören aber zu keiner Reihe. */
    static final String NICHT_ZUGEORDNET = "nicht_zugeordnet";

    /**
     * Der Kundensatz dazu — sagt, was das System sieht, ohne Technikwort. Die Werte-Karte spricht denselben
     * Anfang ({@code werteOhneReihe.ts}); den Weg nennt nur sie, die Liste hat dafür keinen Platz.
     */
    static final String SATZ_NICHT_ZUGEORDNET = "Daten kommen an – noch keiner Messreihe zugeordnet";

    private static ZustandAbleitung.LiefertDatenErgebnis liefert(QuelleZeile fuehrend, Werte werte, long kadenzS,
            Instant zeitpunkt, ZoneId zeitzone) {
        return ZustandAbleitung.liefertDaten(new ZustandAbleitung.LiefertDatenEingang(fuehrend != null,
                werte == null ? null : werte.letzterGuterWert(), werte != null && werte.jeEinWert(), kadenzS,
                zeitpunkt, zeitzone));
    }

    /**
     * Der Kundensatz. Er ist der des Vertrags — nur „Wartet auf erste Daten“ nennt zusätzlich das
     * Gerät, aus dem sie erwartet werden („Wartet auf erste Daten von Z-5b“, AP-04 §4.5/§5.13).
     * Das ist KEINE zweite Fassung der Regel: der Zustand kommt unverändert aus dem Vertrag, der
     * Name ist ein FAKT der führenden Bindung, der an genau dieser einen Stelle angehängt wird.
     */
    private static String satz(ZustandAbleitung.LiefertDatenErgebnis e, String einbau) {
        return e.zustand() == ZustandAbleitung.LiefertDaten.WARTET_AUF_ERSTE_DATEN && einbau != null
                ? e.text() + " von " + einbau
                : e.text();
    }

    /**
     * Der letzte gute Wert; {@code null}, solange es keinen gibt — nie eine 0. Liest die Bindung einen
     * Anteil (AP-08 IP-7), ist der Wert der Anteil DIESES Rohwerts ({@link VerbrauchRegeln#anteilDesWerts}):
     * −10,0 kW an K-3 zeigt MS-01 als 0,0 kW Bezug und MS-02 als 10,0 kW Abgabe.
     *
     * <p>Seit AP-04 IP-14 liest auch die Quelle-Karte ({@code GET …/quellen}) hier — die führende und
     * die Vergleichsquelle nennen ihren Wert nach DERSELBEN Regel, sonst stünden zwei Zahlen
     * nebeneinander, die verschieden gebildet wurden (E3).
     */
    static MessstelleDto.RegisterWert letzterWert(Werte werte, String einheit, String anteil) {
        if (werte == null || werte.letzterGuterWert() == null || ModulStichtag.nach(werte.letzterGuterWert())) {
            return null;
        }
        Double zahl = anteil == null || werte.zahl() == null ? werte.zahl()
                : VerbrauchRegeln.anteilDesWerts(BigDecimal.valueOf(werte.zahl()), anteil).doubleValue();
        return new MessstelleDto.RegisterWert(zahl, werte.text(), einheit,
                MessstelleService.zeit(werte.letzterGuterWert()));
    }
}
