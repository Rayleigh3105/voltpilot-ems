package com.voltpilot.api.modul;

import com.voltpilot.api.modul.ModulBuchungRepository.Kunde;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Die EINE Stelle, an der die API fragt, ob ein Kunde etwas darf, das an einem Modul hängt (VOE-156). Routen
 * ({@code RechtInterceptor}), Läufer, Auftragsversand und Optimierer-Anbindung fragen HIER - wie die Wege eines beendeten
 * Kundenbereichs {@code BeendeteKundenbereiche} fragen.
 *
 * <p><b>Aus heißt aus.</b> Solange {@code voltpilot.module.durchsetzung} und die Umstellung im Portal aus sind, antwortet jede Frage "erlaubt" und
 * liest die Buchung nicht einmal. Das ist der Zustand von vor den Modulen ({@code ModulSperreTest} und {@code ModulGateApiTest}).
 *
 * <p><b>Der Stand</b> eines Kunden wird je Kunde höchstens alle {@link #ALTER} neu gelesen (Admin-Verbindung, ohne
 * Anfrage-Kontext). Scheitert das Lesen, gilt der letzte Stand; gab es noch keinen, ist es "erlaubt" mit einer WARN-Zeile:
 * ein Steuerweg hält nie an, weil die Datenbank kurz fehlt - dieselbe Regel wie bei beendeten Kundenbereichen. Eine neue
 * Buchung oder ein Ende wirkt in dieser Instanz nach {@link #vergessen()}, in einer zweiten nach spätestens einer Minute.
 *
 * <p><b>Nie am Paket</b> (Schutzgrenzen, Netzbetreiber-Vorgaben, Anhalten von Hand, Datenexport und Löschen,
 * Fernwartung, Box-Updates, die fünf Meldungen der Basis) steht im Katalog als {@code immer}; diese Klasse sperrt sie nicht, und
 * {@code ModulSperreArchitekturTest} hält fest, dass kein solches Recht je einem Modul zugeordnet wird.
 */
@Component
public class ModulSperre {

    /** Wie lange ein gelesener Stand gilt. */
    public static final Duration ALTER = Duration.ofSeconds(60);

    private static final Logger log = LoggerFactory.getLogger(ModulSperre.class);

    private record Eintrag(Kunde kunde, Instant gelesen) {
    }

    private final ModulKatalog katalog;
    private final ModulBuchungRepository buchungen;
    private final ModulProperties einstellungen;
    private final Clock uhr;
    private final Map<UUID, Eintrag> stand = new ConcurrentHashMap<>();

    @Autowired
    public ModulSperre(ModulKatalog katalog, ModulBuchungRepository buchungen, ModulProperties einstellungen) {
        this(katalog, buchungen, einstellungen, Clock.system(ModulLage.BETRIEBSZEIT));
    }

    ModulSperre(ModulKatalog katalog, ModulBuchungRepository buchungen, ModulProperties einstellungen, Clock uhr) {
        this.katalog = katalog;
        this.buchungen = buchungen;
        this.einstellungen = einstellungen;
        this.uhr = uhr;
    }

    private ModulUmstellung umstellung;

    /** Der Schalter, den die Verwaltung im Portal setzt; ohne ihn gilt nur die Umgebung. */
    @Autowired(required = false)
    void setModulUmstellung(ModulUmstellung umstellung) {
        this.umstellung = umstellung;
    }

    /**
     * Ist die Durchsetzung an - in der Umgebung oder durch die Umstellung im Portal? Aus: nichts wird gesperrt,
     * gefiltert oder zurückgezogen.
     */
    public boolean durchsetzung() {
        return einstellungen.durchsetzung() || (umstellung != null && umstellung.laeuft());
    }

    /** Die nächste Frage liest neu - nach einer Buchung oder einem Ende in dieser Instanz. */
    public void vergessen() {
        stand.clear();
    }

    /** Hat der Kunde das Modul heute? Aus: ja. */
    public boolean gebucht(UUID kundenbereich, String modul) {
        if (!durchsetzung()) {
            return true;
        }
        return kunde(kundenbereich).map(k -> k.gebucht().contains(modul)).orElse(true);
    }

    /** Hatte der Kunde das Modul je (auch beendet)? Für den Verlauf, der nach dem Ende lesbar bleibt. Aus: ja. */
    public boolean warGebucht(UUID kundenbereich, String modul) {
        if (!durchsetzung()) {
            return true;
        }
        return kunde(kundenbereich).map(k -> k.jemals().contains(modul)).orElse(true);
    }

    /**
     * Darf der Kunde Geräte dieser Zielart steuern? Der Heizstab und die Wallbox gehören zur Basis Zuhause, alles
     * andere zum Modul der {@code nach_ziel_regel}. {@link ZielArt#IMMER} darf jeder. Aus: ja.
     */
    public boolean darfSteuern(UUID kundenbereich, ZielArt art) {
        return fehlendesModulFuer(kundenbereich, art).isEmpty();
    }

    /**
     * Darf der Kunde dieses Gerät steuern? Für Versand und Läufer, die nur die Kennung des Geräts haben. Ein Gerät, das
     * es nicht gibt oder dessen Typ nicht lesbar ist, hält keinen Weg an. Aus: ja.
     */
    public boolean darfEntitaetSteuern(UUID kundenbereich, UUID entitaet) {
        if (!durchsetzung()) {
            return true;
        }
        try {
            return darfSteuern(kundenbereich, buchungen.entitaetstyp(entitaet).map(ZielArt::ausEntitaetstyp)
                    .orElse(ZielArt.IMMER));
        } catch (RuntimeException e) {
            log.warn("Typ von {} nicht lesbar, der Weg bleibt offen: {}", entitaet, e.getMessage());
            return true;
        }
    }

    /**
     * Das Modul, das dem Kunden fehlt, um Geräte dieser Zielart zu steuern; leer, wenn er es darf.
     */
    public Optional<String> fehlendesModulFuer(UUID kundenbereich, ZielArt art) {
        if (!durchsetzung() || art == ZielArt.IMMER) {
            return Optional.empty();
        }
        Optional<Kunde> kunde = kunde(kundenbereich);
        if (kunde.isEmpty()) {
            return Optional.empty();
        }
        ModulKatalog.NachZiel regel = katalog.nachZiel(art).orElseThrow();
        String basis = katalog.basisFuerSegment(kunde.get().segment()).map(ModulKatalog.Basis::id).orElse(null);
        if (basis != null && regel.inBasis().contains(basis)) {
            return Optional.empty();
        }
        return kunde.get().gebucht().contains(regel.sonst()) ? Optional.empty() : Optional.of(regel.sonst());
    }

    /**
     * Das Modul, das einer Schreibroute mit diesen Rechten fehlt; leer, wenn sie läuft. Mehrere Rechte nur bei
     * {@code RechtZiel.DIENST}: wie die Vorprüfung dort genügt eines, das der Kunde darf - welches Recht der Handler dann
     * wirklich braucht, entscheidet er selbst ({@link #pruefeSteuern}).
     *
     * @param art die Zielart des Befehls aus {@link ModulZiel}; {@code null} wo die Route keine trägt (dann gilt
     *     {@link ZielArt#ANDERES}: eine Route ohne Angabe wird nie still zur Basis)
     */
    public Optional<String> fehlendesModul(UUID kundenbereich, String[] kennungen, ZielArt art) {
        if (!durchsetzung() || kundenbereich == null) {
            return Optional.empty();
        }
        Optional<String> erstes = Optional.empty();
        for (String kennung : kennungen) {
            Optional<String> fehlt = fehltFuer(kundenbereich, kennung, art == null ? ZielArt.ANDERES : art);
            if (fehlt.isEmpty()) {
                return Optional.empty();
            }
            if (erstes.isEmpty()) {
                erstes = fehlt;
            }
        }
        return erstes;
    }

    private Optional<String> fehltFuer(UUID kundenbereich, String kennung, ZielArt art) {
        String zuordnung = katalog.zuordnungDesRechts(kennung).orElse(null);
        if (zuordnung == null) {
            return Optional.empty();
        }
        return switch (zuordnung) {
            case "basis", "immer", "plattform" -> Optional.empty();
            case "nach-ziel" -> fehlendesModulFuer(kundenbereich, art);
            default -> gebucht(kundenbereich, zuordnung) ? Optional.empty() : Optional.of(zuordnung);
        };
    }

    /**
     * Das Modul, das zu einer Anwendung fehlt ({@code zuordnung.anwendungen} im Katalog); leer, wenn der Kunde sie
     * einschalten darf. Eine Anwendung "nach Ziel" kann er, sobald er irgendein Verbrauchsgerät steuern darf.
     */
    public Optional<String> fehlendesModulAnwendung(UUID kundenbereich, String anwendung) {
        if (!durchsetzung() || kundenbereich == null) {
            return Optional.empty();
        }
        String zuordnung = katalog.anwendungen().get(anwendung);
        if (zuordnung == null || zuordnung.equals("basis") || zuordnung.equals("immer")) {
            return Optional.empty();
        }
        if (zuordnung.equals("nach-ziel")) {
            return darfSteuern(kundenbereich, ZielArt.HEIZSTAB) || darfSteuern(kundenbereich, ZielArt.WALLBOX)
                    ? Optional.empty()
                    : fehlendesModulFuer(kundenbereich, ZielArt.ANDERES);
        }
        if (katalog.modul(zuordnung).isEmpty()) {
            return fehlendesModulFuer(kundenbereich, ZielArt.ANDERES); // nicht angeboten: wie jede eigene Regel
        }
        return gebucht(kundenbereich, zuordnung) ? Optional.empty() : Optional.of(zuordnung);
    }

    /** Das Modul, zu dem eigene Überwachungen (Grenzwert, Empfänger, Ruhezeiten) gehören. */
    public static final String MODUL_ALARME = "alarme";

    /**
     * Läuft diese Überwachung für den Kunden? Eine Meldung ab Werk läuft, wenn ihre Zuordnung {@code immer} ist (die
     * fünf Meldungen der Basis) oder ihr Modul gebucht ist; eine Wertart ohne Zuordnung und jede selbst angelegte
     * Überwachung brauchen {@link #MODUL_ALARME}. Eine ruhende Überwachung bleibt gespeichert und läuft nach der
     * Buchung weiter. Aus: ja.
     */
    public boolean ueberwachungLaeuft(UUID kundenbereich, String herkunft, String wertart) {
        if (!durchsetzung()) {
            return true;
        }
        String zuordnung = "ab_werk".equals(herkunft)
                ? katalog.zuordnungDerMeldung(wertart).orElse(MODUL_ALARME)
                : MODUL_ALARME;
        return "immer".equals(zuordnung) || gebucht(kundenbereich, zuordnung);
    }

    /** Für den Handler, der sein Ziel erst aus dem Anfragekörper kennt: wirft, wenn das Paket es nicht trägt. */
    public void pruefeSteuern(UUID kundenbereich, ZielArt art) {
        fehlendesModulFuer(kundenbereich, art).ifPresent(m -> {
            throw new ModulNichtGebucht(m);
        });
    }

    private Optional<Kunde> kunde(UUID kundenbereich) {
        if (kundenbereich == null) {
            return Optional.empty();
        }
        Instant jetzt = uhr.instant();
        Eintrag eintrag = stand.get(kundenbereich);
        if (eintrag != null && jetzt.isBefore(eintrag.gelesen().plus(ALTER))) {
            return Optional.of(eintrag.kunde());
        }
        try {
            Optional<Kunde> gelesen = buchungen.kunde(kundenbereich, LocalDate.now(uhr));
            if (gelesen.isEmpty()) {
                stand.remove(kundenbereich);
                return Optional.empty();
            }
            stand.put(kundenbereich, new Eintrag(gelesen.get(), jetzt));
            return gelesen;
        } catch (RuntimeException e) {
            log.warn("Buchung von {} nicht lesbar, es gilt der letzte Stand ({}): {}", kundenbereich,
                    eintrag == null ? "keiner: erlaubt" : "vorhanden", e.getMessage());
            return Optional.ofNullable(eintrag).map(Eintrag::kunde);
        }
    }

    /** Das Lesen eines Moduls: bucht der Kunde es nicht (mehr), und ist es kein Verlauf, den es nach dem Ende gibt? */
    public Optional<String> fehlendesModulLesen(UUID kundenbereich, String modul, boolean verlauf) {
        if (!durchsetzung() || kundenbereich == null) {
            return Optional.empty();
        }
        boolean ok = verlauf ? warGebucht(kundenbereich, modul) : gebucht(kundenbereich, modul);
        return ok ? Optional.empty() : Optional.of(modul);
    }

    /**
     * Bis wann ein Verlauf Werte zeigt, den es nur noch wegen früherer Buchung gibt: der letzte gebuchte Tag. Leer,
     * solange das Modul gebucht ist (oder die Durchsetzung aus). Ohne beendete Buchung - das Modul ist erst für später
     * gebucht - gibt es keinen Tag, dessen Werte dazugehören.
     */
    public Optional<LocalDate> verlaufBis(UUID kundenbereich, String modul) {
        if (!durchsetzung()) {
            return Optional.empty();
        }
        return kunde(kundenbereich).filter(k -> !k.gebucht().contains(modul))
                .map(k -> k.zuletzt().getOrDefault(modul, LocalDate.EPOCH));
    }
}
