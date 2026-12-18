package com.voltpilot.api.modul;

import com.voltpilot.api.modul.ModulAnfrageRepository.Anfrage;
import com.voltpilot.api.repo.TenantRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.versand.EmailVersandAdapter;
import com.voltpilot.api.web.dto.TenantDto;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * „Interesse melden“ (VOE-156, Teil interesse): der Kunde meldet Interesse an einem buchbaren Modul, die Anfrage
 * wird mit Person und Zeitpunkt gespeichert und per Mail an VoltPilot gemeldet. Die Anfrage gilt, sobald sie
 * gespeichert ist - scheitert die Mail, bleibt sie in der Kundenakte sichtbar, mit dem Mailstatus
 * {@code fehlgeschlagen}. Die Mail geht nach dem Speichern auf einem eigenen Faden ab, damit ein stockender
 * SMTP-Server den Klick nicht festhält.
 */
@Service
public class ModulAnfrageService {

    private static final Logger LOG = LoggerFactory.getLogger(ModulAnfrageService.class);
    private static final DateTimeFormatter TAG_UHR =
            DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm").withZone(ModulLage.BETRIEBSZEIT);

    public record KundeSicht(List<Anfrage> angefragt, List<String> ausgeblendet) {
    }

    private final ModulKatalog katalog;
    private final ModulLage lage;
    private final ModulAnfrageRepository anfragen;
    private final JdbcTemplate app;
    private final TenantRepository tenants;
    private final EmailVersandAdapter mail;
    private final String empfaenger;
    private final Executor versand;

    @Autowired
    public ModulAnfrageService(ModulKatalog katalog, ModulLage lage, ModulAnfrageRepository anfragen,
            JdbcTemplate app, TenantRepository tenants, EmailVersandAdapter mail,
            @Value("${voltpilot.module.anfrage-empfaenger:}") String empfaenger) {
        this(katalog, lage, anfragen, app, tenants, mail, empfaenger, Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "modul-anfrage-mail");
            t.setDaemon(true);
            return t;
        }));
    }

    ModulAnfrageService(ModulKatalog katalog, ModulLage lage, ModulAnfrageRepository anfragen, JdbcTemplate app,
            TenantRepository tenants, EmailVersandAdapter mail, String empfaenger, Executor versand) {
        this.katalog = katalog;
        this.lage = lage;
        this.anfragen = anfragen;
        this.app = app;
        this.tenants = tenants;
        this.mail = mail;
        this.empfaenger = empfaenger == null ? "" : empfaenger.trim();
        this.versand = versand;
    }

    public KundeSicht sicht(String personSub) {
        return new KundeSicht(anfragen.offene(), anfragen.ausgeblendet(personSub));
    }

    /** Meldet Interesse; eine schon offene Anfrage zum Modul bleibt die erste (kein zweiter Eintrag, keine zweite Mail). */
    public KundeSicht interesse(String modul, String personSub, String personName) {
        UUID tenantId = tenant();
        pruefeBuchbar(modul);
        anfragen.anlegen(tenantId, modul, personSub, personName).ifPresent(id -> melden(id, tenantId, modul, personName));
        return sicht(personSub);
    }

    public KundeSicht ausblenden(String modul, String personSub) {
        UUID tenantId = tenant();
        katalog.modul(modul).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unbekanntes Modul"));
        anfragen.ausblenden(tenantId, personSub, modul);
        return sicht(personSub);
    }

    private UUID tenant() {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Kein Kunde gewählt");
        }
        return tenantId;
    }

    private void pruefeBuchbar(String modul) {
        katalog.modul(modul).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unbekanntes Modul"));
        String segment = app.queryForList("SELECT segment FROM tenant", String.class).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No tenant context"));
        if (!lage.fuer(segment).buchbar().contains(modul)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Dieses Angebot gibt es für Sie nicht");
        }
    }

    private void melden(UUID id, UUID tenantId, String modul, String personName) {
        TenantDto kunde = tenants.findById(tenantId);
        String kundenName = kunde == null ? tenantId.toString() : kunde.name();
        String name = katalog.modul(modul).map(ModulKatalog.Modul::name).orElse(modul);
        String betreff = "Interesse an " + name + ": " + kundenName;
        String text = kundenName + " hat Interesse an „" + name + "“ gemeldet.\n\n"
                + "Person: " + personName + "\n"
                + "Zeitpunkt: " + TAG_UHR.format(java.time.Instant.now()) + " Uhr\n\n"
                + "Buchen oder ablehnen: Kundenakte von " + kundenName + ", Karte „Paket und Module“.\n";
        versand.execute(() -> {
            try {
                if (empfaenger.isEmpty()) {
                    throw new IllegalStateException("Kein Empfänger eingerichtet (voltpilot.module.anfrage-empfaenger)");
                }
                mail.senden(empfaenger, betreff, text);
                anfragen.mailStatus(id, ModulAnfrageRepository.MAIL_GESENDET, null);
            } catch (RuntimeException e) {
                LOG.warn("Mail zur Modul-Anfrage {} nicht gesendet: {}", id, e.toString());
                String grund = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                anfragen.mailStatus(id, ModulAnfrageRepository.MAIL_FEHLGESCHLAGEN,
                        grund.length() > 300 ? grund.substring(0, 300) : grund);
            }
        });
    }
}
