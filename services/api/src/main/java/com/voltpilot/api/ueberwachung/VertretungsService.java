package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.ueberwachung.UeberwachungRepository.AlarmZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.VertretungZeile;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import java.time.Instant;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Die Vertretung (Meldungen verlässlich, Teil 1): eine dringende Meldung, die nach der Frist ihrer Überwachung
 * (Vorgabe 30 Minuten, {@code ueberwachung.vertretung_nach_s}) niemand als gesehen markiert hat, geht EINMAL an die
 * Vertretung derselben Überwachung. Endet mit "Gesehen" oder "Erledigt" wie die Erinnerung - die Abfrage verlangt
 * {@code zustand = 'aktiv'}. Die Vertretung ersetzt die Erinnerung nicht: beide laufen nebeneinander, die Erinnerung
 * geht weiter an die Empfänger, die Vertretung ist die zweite Person.
 *
 * <p>Eigener Dienst wie {@link ErinnerungsService}: derselbe Takt, ein Aufruf je Kundenbereich unter
 * {@code TenantContext}.
 */
@Service
public class VertretungsService {

    private final UeberwachungRepository repo;
    private BenachrichtigungAusgang ausgang = BenachrichtigungAusgang.STUMM;
    private MeldungsText texte = new WerteKatalog().meldungsText();
    private UeberwachungsService dienst;
    private String basisUrl = "http://localhost:5173";

    public VertretungsService(UeberwachungRepository repo) {
        this.repo = repo;
    }

    @Autowired(required = false)
    void setAusgang(BenachrichtigungAusgang ausgang) {
        this.ausgang = ausgang == null ? BenachrichtigungAusgang.STUMM : ausgang;
    }

    @Autowired(required = false)
    void setTexte(WerteKatalog katalog, UeberwachungsService dienst,
            @Value("${voltpilot.versand.bestaetigung-basis-url:http://localhost:5173}") String basisUrl) {
        this.texte = katalog.meldungsText();
        this.dienst = dienst;
        this.basisUrl = basisUrl;
    }

    /** Reiht die Vertretungs-Meldungen ein, die jetzt fällig sind; liefert ihre Zahl. */
    public int lauf(Instant jetzt) {
        int n = 0;
        for (AlarmZeile alarm : repo.dringendFuerVertretung(jetzt)) {
            UeberwachungZeile regel = repo.einzelneRegel(alarm.ueberwachungId()).orElse(null);
            Optional<VertretungZeile> vertretung = repo.vertretung(alarm.ueberwachungId());
            if (regel == null || vertretung.isEmpty() || !vertretung.get().gesetzt()) {
                continue; // Regel inzwischen gelöscht oder die Vertretung entfernt
            }
            Set<String> subs = dienst != null
                    ? dienst.empfaengerAufloesen(vertretung.get().vertretung(), alarm.standortId())
                    : Set.of();
            MeldungsText.Eingabe eingabe = dienst != null ? dienst.textEingabe(alarm)
                    : UeberwachungsService.textEingabeNurRepo(repo, alarm);
            MeldungsText.Nachricht nachricht = texte.vertretung(eingabe, jetzt);
            String inhalt = texte.mailText(nachricht, alarm.kennzeichen(), basisUrl);
            for (String sub : subs) {
                ausgang.email("alarm", alarm.id(), sub, "vertretung", 1, nachricht.betreff(), inhalt, jetzt);
                ausgang.webpush("alarm", alarm.id(), sub, "vertretung", 1, nachricht.pushTitel(),
                        nachricht.pushText(), jetzt, alarm.schwere());
            }
            if (repo.vertretungVermerken(alarm.id(), jetzt)) {
                repo.alarmVerlauf(alarm.id(), "versand", null, subs.isEmpty()
                        ? "Vertretung gefragt, aber niemand erreichbar"
                        : "Vertretung gefragt (" + subs.size() + (subs.size() == 1 ? " Person" : " Personen") + ")",
                        null);
                n++;
            }
        }
        return n;
    }
}
