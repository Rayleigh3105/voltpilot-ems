package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.erzeuger.LeistungsgrenzeRepository.Grenze;
import com.voltpilot.api.erzeuger.LeistungsgrenzeRepository;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.uems.RechteAbleitung.Rolle;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import com.voltpilot.api.versand.UeberwachungSichtPruefung;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Die tägliche Erinnerung an eine Grenze von Hand, die „bis jemand sie aufhebt“ gilt (Entscheid E4 vom 14.12.2026): sie
 * hat kein Ende, also vergisst man sie. Jeden Tag ab {@link #UHRZEIT} Ortszeit geht eine Nachricht an alle, die
 * Meldungen zu dieser Anlage bekommen, und an die Person, die sie gesetzt hat - nicht nur an sie: hat sie keinen Zugang
 * mehr, merkte es sonst niemand. Zum ersten Mal am Tag nach dem Setzen.
 *
 * <p>Läuft wie {@link TagesZusammenfassungService} im Takt des {@link UeberwachungsLaeufer} je Kundenbereich. Ohne
 * Zeitfenster: stand die Cloud am Morgen, kommt die Erinnerung, sobald sie wieder läuft. Doppelt sendet sie nie, der
 * Zähler an der Grenze gilt je Lauf nur einmal.
 */
@Service
public class GrenzeErinnerungService {

    /** Quelle im Versandprotokoll. */
    static final String QUELLE = "grenze_von_hand";
    static final LocalTime UHRZEIT = LocalTime.of(7, 0);
    private static final ZoneId STANDARD_ZEITZONE = ZoneId.of("Europe/Berlin");
    private static final DateTimeFormatter SEIT = DateTimeFormatter.ofPattern("d. MMMM, HH:mm 'Uhr'", Locale.GERMANY);

    private final LeistungsgrenzeRepository grenzen;
    private final UeberwachungRepository repo;
    private final UeberwachungsService dienst;
    private final ZugriffRepository zugriffe;
    private final String basisUrl;
    private BenachrichtigungAusgang ausgang = BenachrichtigungAusgang.STUMM;
    private UeberwachungSichtPruefung sicht = UeberwachungSichtPruefung.IMMER_SICHTBAR;

    public GrenzeErinnerungService(LeistungsgrenzeRepository grenzen, UeberwachungRepository repo,
            UeberwachungsService dienst, ZugriffRepository zugriffe,
            @Value("${voltpilot.versand.bestaetigung-basis-url:http://localhost:5173}") String basisUrl) {
        this.grenzen = grenzen;
        this.repo = repo;
        this.dienst = dienst;
        this.zugriffe = zugriffe;
        this.basisUrl = basisUrl.replaceAll("/+$", "");
    }

    @Autowired(required = false)
    void setAusgang(BenachrichtigungAusgang ausgang) {
        this.ausgang = ausgang == null ? BenachrichtigungAusgang.STUMM : ausgang;
    }

    @Autowired(required = false)
    void setSicht(UeberwachungSichtPruefung sicht) {
        this.sicht = sicht == null ? UeberwachungSichtPruefung.IMMER_SICHTBAR : sicht;
    }

    /** Ein Durchlauf im Mandanten des Aufrufers; die Zahl der Grenzen, an die erinnert wurde. */
    @Transactional
    public int lauf(Instant jetzt) {
        int n = 0;
        for (Grenze g : grenzen.ohneEnde()) {
            UUID standort = repo.standortHeute(g.siteId());
            ZoneId zone = zone(repo.standortZeitzone(standort));
            if (faellig(g.erinnertAt() != null ? g.erinnertAt() : g.gesetztAt(), jetzt, zone)
                    && grenzen.erinnert(g.id(), g.erinnertNr(), jetzt)) {
                senden(g, standort, zone, jetzt);
                n++;
            }
        }
        return n;
    }

    /** Höchstens einmal je Kalendertag der Anlage, ab der Uhrzeit, nie am Tag des Setzens. */
    static boolean faellig(Instant zuletzt, Instant jetzt, ZoneId zone) {
        ZonedDateTime hier = jetzt.atZone(zone);
        return zuletzt.atZone(zone).toLocalDate().isBefore(hier.toLocalDate())
                && !hier.toLocalTime().isBefore(UHRZEIT);
    }

    private void senden(Grenze g, UUID standort, ZoneId zone, Instant jetzt) {
        String anlage = repo.anlageName(g.siteId());
        String wert = kw(g.wertKw());
        boolean aus = g.wertKw().signum() == 0;
        String titel = anlage + ": " + (aus ? "von Hand abgestellt" : "von Hand auf " + wert + " begrenzt");
        String seit = SEIT.format(g.gesetztAt().atZone(zone));
        String link = basisUrl + "/#/anlage/" + g.siteId() + "/steuerung";
        String mail = (aus ? "Die Erzeugung ist seit " + seit + " von Hand abgestellt."
                : "Die Leistung ist seit " + seit + " von Hand auf " + wert + " begrenzt.")
                + "\nGesetzt von " + g.gesetztName() + ".\n"
                + (aus ? "Das gilt, bis jemand sie wieder freigibt." : "Die Grenze gilt, bis jemand sie aufhebt.")
                + "\nVoltPilot erinnert Sie jeden Tag daran.\n\nÄndern oder aufheben: " + link + "\n";
        String push = "Seit " + seit + ", gesetzt von " + g.gesetztName() + ". Gilt, bis jemand sie aufhebt.";
        int nr = g.erinnertNr() + 1;
        for (String sub : empfaenger(g, standort, jetzt)) {
            ausgang.email(QUELLE, g.id(), sub, "erinnerung", nr, titel, mail, jetzt);
            ausgang.webpush(QUELLE, g.id(), sub, "erinnerung", nr, titel, push, jetzt, null);
        }
    }

    /** Alle Empfänger der Meldungen dieser Anlage und wer sie gesetzt hat; ohne einen die Kundenadministratoren. */
    private Set<String> empfaenger(Grenze g, UUID standort, Instant jetzt) {
        Set<String> alle = new LinkedHashSet<>();
        for (UeberwachungZeile regel : repo.aktive()) {
            if (dienst.betrifftAnlage(regel, g.siteId())) {
                alle.addAll(dienst.empfaengerAufloesen(regel, standort));
            }
        }
        alle.add(g.gesetztSub());
        alle.removeIf(sub -> !sicht.anlageSichtbar(standort, sub, jetzt));
        if (alle.isEmpty()) {
            zugriffe.wirksamImKundenbereich(Rolle.KUNDENADMINISTRATOR, jetzt)
                    .forEach(m -> alle.add(m.zeile().benutzerSub()));
        }
        return alle;
    }

    private static ZoneId zone(String name) {
        return name == null ? STANDARD_ZEITZONE : ZoneId.of(name);
    }

    /** „60 kW“, „62,5 kW“. */
    private static String kw(BigDecimal kw) {
        return kw.stripTrailingZeros().toPlainString().replace('.', ',') + " kW";
    }
}
