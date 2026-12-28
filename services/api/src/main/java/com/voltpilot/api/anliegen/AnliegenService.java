package com.voltpilot.api.anliegen;

import com.voltpilot.api.anliegen.AnliegenRepository.Anliegen;
import com.voltpilot.api.repo.TenantRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.versand.EmailVersandAdapter;
import com.voltpilot.api.web.dto.TenantDto;
import java.time.Instant;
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
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Anliegen aus dem Portal (VOE-165): wo das Portal früher „Sprechen Sie uns an“ sagte, meldet der Kunde mit einem
 * Klick, was er braucht. Das Anliegen gilt, sobald es gespeichert ist; die Mail an VoltPilot geht danach auf einem
 * eigenen Faden ab, damit ein stockender SMTP-Server den Klick nicht festhält. Scheitert sie, bleibt das Anliegen
 * in der Kundenakte sichtbar, mit dem Mailstatus {@code fehlgeschlagen}. Der Empfänger ist derselbe wie beim
 * Interesse an Modulen.
 */
@Service
public class AnliegenService {

    private static final Logger LOG = LoggerFactory.getLogger(AnliegenService.class);
    private static final DateTimeFormatter TAG_UHR =
            DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm").withZone(java.time.ZoneId.of("Europe/Berlin"));
    static final int BEZUG_MAX = 120;
    static final int NOTIZ_MAX = 500;

    private final AnliegenRepository anliegen;
    private final TenantRepository tenants;
    private final EmailVersandAdapter mail;
    private final String empfaenger;
    private final Executor versand;

    @Autowired
    public AnliegenService(AnliegenRepository anliegen, TenantRepository tenants, EmailVersandAdapter mail,
            @Value("${voltpilot.module.anfrage-empfaenger:}") String empfaenger) {
        this(anliegen, tenants, mail, empfaenger, Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "anliegen-mail");
            t.setDaemon(true);
            return t;
        }));
    }

    AnliegenService(AnliegenRepository anliegen, TenantRepository tenants, EmailVersandAdapter mail,
            String empfaenger, Executor versand) {
        this.anliegen = anliegen;
        this.tenants = tenants;
        this.mail = mail;
        this.empfaenger = empfaenger == null ? "" : empfaenger.trim();
        this.versand = versand;
    }

    public List<Anliegen> offene() {
        return anliegen.offene();
    }

    /** Meldet ein Anliegen; ein schon offenes zu Art und Bezug bleibt das erste (kein zweiter Eintrag, keine zweite Mail). */
    public List<Anliegen> melden(String artKennung, String bezug, String notiz, String personSub, String personName) {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Kein Kunde gewählt");
        }
        AnliegenArt art = AnliegenArt.von(artKennung)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unbekanntes Anliegen"));
        String b = bezug == null ? "" : bezug.trim();
        String n = notiz == null ? "" : notiz.trim();
        if (b.length() > BEZUG_MAX || n.length() > NOTIZ_MAX) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Der Text ist zu lang");
        }
        if (art == AnliegenArt.DIREKTVERMARKTER && n.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Bitte nennen Sie den Direktvermarkter");
        }
        anliegen.anlegen(tenantId, art, b, n, personSub, personName)
                .ifPresent(id -> senden(id, tenantId, art, b, n, personName));
        return anliegen.offene();
    }

    private void senden(UUID id, UUID tenantId, AnliegenArt art, String bezug, String notiz, String personName) {
        TenantDto kunde = tenants.findById(tenantId);
        String kundenName = kunde == null ? tenantId.toString() : kunde.name();
        String betreff = art.mailThema() + ": " + kundenName;
        StringBuilder text = new StringBuilder(kundenName).append(" meldet ein Anliegen: ").append(art.mailThema())
                .append(".\n\n").append("Person: ").append(personName).append("\n");
        if (!bezug.isEmpty()) {
            text.append("Bezug: ").append(bezug).append("\n");
        }
        if (!notiz.isEmpty()) {
            text.append("Wunsch: ").append(notiz).append("\n");
        }
        text.append("Zeitpunkt: ").append(TAG_UHR.format(Instant.now())).append(" Uhr\n\n")
                .append("Erledigen: Kundenakte von ").append(kundenName).append(", Karte „Anliegen“.\n");
        String inhalt = text.toString();
        versand.execute(() -> {
            try {
                if (empfaenger.isEmpty()) {
                    throw new IllegalStateException("Kein Empfänger eingerichtet (voltpilot.module.anfrage-empfaenger)");
                }
                mail.senden(empfaenger, betreff, inhalt);
                anliegen.mailStatus(id, AnliegenRepository.MAIL_GESENDET, null);
            } catch (RuntimeException e) {
                LOG.warn("Mail zum Anliegen {} nicht gesendet: {}", id, e.toString());
                String grund = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                anliegen.mailStatus(id, AnliegenRepository.MAIL_FEHLGESCHLAGEN,
                        grund.length() > 300 ? grund.substring(0, 300) : grund);
            }
        });
    }

    // ---- Verwaltung ----------------------------------------------------------------------

    public List<Anliegen> liste(UUID tenantId) {
        return anliegen.liste(tenantId);
    }

    public List<Anliegen> erledigen(UUID tenantId, UUID id, String von) {
        if (anliegen.erledigen(tenantId, id, von) == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Dieses Anliegen ist schon erledigt");
        }
        return anliegen.liste(tenantId);
    }
}
