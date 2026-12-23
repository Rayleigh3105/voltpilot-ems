package com.voltpilot.api.web;

import com.voltpilot.api.versand.ZustellwegRepository;
import com.voltpilot.api.versand.ZustellwegService;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * „So erreichen wir Sie“ (Alerting Scheibe 0/3, §6.6, §6.8 Entwurf 4): der eigene E-Mail-Zustellweg
 * (erst wirksam nach Bestätigung über einen Link) und die eigenen Web-Push-Geräte-Abos
 * ("Abo je Gerät", §7 Scheibe 3). Recht {@code konto.eigenes} — jede Person liest/ändert nur sich
 * selbst, wie {@link MeController}; der E-Mail-Bestätigungs-Endpunkt hat ausdrücklich KEINE
 * Anmeldung (die Person hat zu diesem Zeitpunkt noch keinen bestätigten Weg und damit keinen Grund,
 * sich extra anzumelden - der Token selbst ist der Nachweis). Push braucht keinen solchen Link: die
 * Browser-Erlaubnis selbst ist die Bestätigung (§5 [K1]).
 */
@RestController
@RequestMapping("/api/v1/zustellwege")
public class ZustellwegController {

    /** Anfrage, eine E-Mail-Adresse als eigenen Zustellweg zu bestätigen. */
    public record Anfrage(String ziel) {}

    /** Der eigene Zustand, wie „So erreichen wir Sie“ ihn zeigt. */
    /** {@code herkunft} (P2, KA-1 A): {@code eigen} oder {@code anmeldung} (die Adresse des Kontos, ab Werk). */
    public record Zustand(String ziel, boolean bestaetigt, boolean aktiv, String abSchwere,
            boolean zusammenfassungAktiv, LocalTime zusammenfassungUhrzeit, String herkunft) {
        static Zustand aus(ZustellwegRepository.Zustellweg z) {
            return new Zustand(z.ziel(), z.bestaetigt(), z.aktiv(), z.abSchwere(), z.zusammenfassungAktiv(),
                    z.zusammenfassungUhrzeit(), z.herkunft());
        }
    }

    /** „Abmelden“ aus einer Mail (P2, KA-1 A): der Schlüssel aus dem Link. */
    public record AbmeldenAnfrage(String token) {}

    /** Zustell-Vorgabe und Tages-Zusammenfassung ändern (§6.4, §6.4 Nr. 6). */
    public record EmailEinstellungen(String abSchwere, boolean zusammenfassungAktiv, LocalTime zusammenfassungUhrzeit) {}

    /** "E-Mail-Weg abschalten" (Scheibe 2, B12). */
    public record EmailAktivAnfrage(boolean aktiv) {}

    /** Das Ergebnis von "Probe senden" (Entscheid 10A) - kein Fehlschlag wirft, die Fläche zeigt ihn an. */
    public record ProbeAntwort(boolean erfolgreich, String fehler) {
        static ProbeAntwort aus(com.voltpilot.api.versand.ZustellwegService.ProbeErgebnis p) {
            return new ProbeAntwort(p.erfolgreich(), p.fehler());
        }
    }

    /** Ein neues Geräte-Abo - die Form von {@code PushSubscription.toJSON()} des Browsers. */
    public record PushAnfrage(String endpoint, String p256dh, String auth, String geraet, String userAgent) {}

    /**
     * Ein Geräte-Abo, wie die Einstellungsfläche es zeigt. {@code endpoint} (Scheibe 2, Befund M4)
     * lässt das Portal "dieses Gerät" selbst erkennen (Vergleich mit der eigenen
     * {@code PushSubscription} des Browsers) - der Server weiß nie, welches Gerät gerade fragt.
     */
    public record PushAboDto(String id, String geraet, boolean aktiv, String abSchwere,
            java.time.Instant erstelltAm, String endpoint) {
        static PushAboDto aus(ZustellwegRepository.PushAbo a) {
            return new PushAboDto(a.id().toString(), a.geraet(), a.aktiv(), a.abSchwere(), a.erstelltAm(),
                    a.endpoint());
        }
    }

    public record PushEinstellungen(boolean aktiv, String abSchwere) {}

    /** "Gerät umbenennen" (Scheibe 2, §4.12). */
    public record PushNameAnfrage(String geraet) {}

    /**
     * Welche Wege diese Installation anbietet (VOE-167): nur eingerichtete. E-Mail geht immer, Push mit gesetztem
     * VAPID-Schlüssel, Telegram mit Bot, der Team-Kanal nur auf Wunsch der Installation. Ein Weg, den eine Person
     * schon hat, bleibt in ihrer Liste und sendet weiter; das Angebot betrifft nur, was neu hinzukommen kann.
     */
    public record Angebot(boolean email, boolean webpush, boolean telegram, boolean webhook) {}

    @org.springframework.beans.factory.annotation.Value("${voltpilot.push.vapid-public-key:}")
    private String vapidPublicKey = "";

    @org.springframework.beans.factory.annotation.Value("${voltpilot.versand.webhook-angebot:false}")
    private boolean webhookAngebot;

    private final ZustellwegService zustellwege;

    public ZustellwegController(ZustellwegService zustellwege) {
        this.zustellwege = zustellwege;
    }

    @GetMapping("/email")
    public ResponseEntity<Zustand> eigener(Authentication auth) {
        return zustellwege.eigener(sub(auth)).map(Zustand::aus).map(ResponseEntity::ok)
                .orElse(ResponseEntity.noContent().build());
    }

    @PostMapping("/email")
    public ResponseEntity<Void> anfordern(@RequestBody Anfrage anfrage, Authentication auth) {
        if (istLeer(anfrage.ziel())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ziel ist ein Pflichtfeld.");
        }
        zustellwege.anfordern(sub(auth), anfrage.ziel());
        return ResponseEntity.accepted().build();
    }

    @PutMapping("/email/einstellungen")
    public ResponseEntity<Void> emailEinstellungen(@RequestBody EmailEinstellungen einstellungen,
            Authentication auth) {
        if (istLeer(einstellungen.abSchwere())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "abSchwere ist ein Pflichtfeld.");
        }
        boolean geaendert = zustellwege.emailEinstellungenSetzen(sub(auth), einstellungen.abSchwere(),
                einstellungen.zusammenfassungAktiv(), einstellungen.zusammenfassungUhrzeit());
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "kein E-Mail-Zustellweg angelegt");
        }
        return ResponseEntity.noContent().build();
    }

    /** "E-Mail-Weg abschalten"/wieder einschalten (Scheibe 2, B12) - die Adresse bleibt erhalten. */
    @PutMapping("/email/aktiv")
    public ResponseEntity<Void> emailAktiv(@RequestBody EmailAktivAnfrage anfrage, Authentication auth) {
        boolean geaendert = zustellwege.emailAktivSetzen(sub(auth), anfrage.aktiv());
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "kein E-Mail-Zustellweg angelegt");
        }
        return ResponseEntity.noContent().build();
    }

    /** "E-Mail-Weg entfernen" (Scheibe 2, B12). */
    @DeleteMapping("/email")
    public ResponseEntity<Void> emailEntfernen(Authentication auth) {
        boolean geaendert = zustellwege.emailEntfernen(sub(auth));
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "kein E-Mail-Zustellweg angelegt");
        }
        return ResponseEntity.noContent().build();
    }

    /** "Probe-Mail senden" (Entscheid 10A) - die Ruhezeit gilt dafür nicht, sie geht sofort. */
    @PostMapping("/email/probe")
    public ProbeAntwort emailProbe(Authentication auth) {
        return ProbeAntwort.aus(zustellwege.emailProbeSenden(sub(auth)));
    }

    /**
     * Öffentlich, ohne Anmeldung - „Abmelden“ unter jeder Mail (Kunden-Alarmierung P2, KA-1 A). Ein POST, kein GET:
     * Link-Prüfer von Mail-Diensten rufen Links aus Mails selbst auf und dürfen dabei niemanden abmelden; die
     * Portal-Seite hinter dem Link fragt erst und sendet dann diesen Aufruf. 204 = abgeschaltet (auch wenn er es
     * schon war), 410 = der Schlüssel kennt keinen Weg.
     */
    @PostMapping("/abmelden")
    public ResponseEntity<Void> abmelden(@RequestBody AbmeldenAnfrage anfrage) {
        if (anfrage == null || istLeer(anfrage.token())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "token ist ein Pflichtfeld.");
        }
        return zustellwege.abmelden(anfrage.token()) ? ResponseEntity.noContent().build()
                : ResponseEntity.status(410).build();
    }

    /** Öffentlich, ohne Anmeldung - der Link aus der Bestätigungs-Mail. */
    @GetMapping("/bestaetigen")
    public ResponseEntity<Void> bestaetigen(@RequestParam String token) {
        return zustellwege.bestaetigen(token) ? ResponseEntity.ok().build() : ResponseEntity.status(410).build();
    }

    // --------------------------------------------------------------------- Web-Push (Alerting Scheibe 3, §7)

    /** Ein ausgefallener Weg (Kunden-Alarmierung P4) - siehe {@link ZustellwegService#ausfaelle}. */
    public record AusfallDto(String weg, String id, String name, java.time.Instant seit) {
        static AusfallDto aus(ZustellwegService.Ausfall a) {
            return new AusfallDto(a.weg(), a.id() == null ? null : a.id().toString(), a.name(), a.seit());
        }
    }

    /**
     * „Ein Weg fällt aus“ (Kunden-Alarmierung P4): die eigenen Wege, über die gerade nichts ankommt - sichtbar in
     * „Einstellen“ und als Karte in „Jetzt“. Wie jede Route hier nur für das eigene Konto ({@code sub} aus dem Token).
     */
    @GetMapping("/angebot")
    public Angebot angebot() {
        return new Angebot(true, !vapidPublicKey.isBlank(), zustellwege.telegramVerfuegbar(), webhookAngebot);
    }

    @GetMapping("/ausfaelle")
    public List<AusfallDto> ausfaelle(Authentication auth) {
        return zustellwege.ausfaelle(sub(auth)).stream().map(AusfallDto::aus).toList();
    }

    @GetMapping("/push")
    public List<PushAboDto> pushAbos(Authentication auth) {
        return zustellwege.pushAboEigene(sub(auth)).stream().map(PushAboDto::aus).toList();
    }

    @PostMapping("/push")
    public ResponseEntity<PushAboDto> pushAbonnieren(@RequestBody PushAnfrage anfrage, Authentication auth) {
        pruefePushAnfrage(anfrage);
        String sub = sub(auth);
        UUID id = zustellwege.pushAbonnieren(sub, anfrage.endpoint(), anfrage.p256dh(), anfrage.auth(),
                anfrage.geraet(), anfrage.userAgent());
        PushAboDto dto = zustellwege.pushAboEigene(sub).stream().filter(a -> a.id().equals(id))
                .findFirst().map(PushAboDto::aus)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR));
        return ResponseEntity.status(HttpStatus.CREATED).body(dto);
    }

    @PutMapping("/push/{id}")
    public ResponseEntity<Void> pushEinstellungen(@PathVariable UUID id, @RequestBody PushEinstellungen einstellungen,
            Authentication auth) {
        boolean geaendert = zustellwege.pushAboEinstellungenSetzen(id, sub(auth), einstellungen.aktiv(),
                einstellungen.abSchwere());
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/push/{id}")
    public ResponseEntity<Void> pushEntfernen(@PathVariable UUID id, Authentication auth) {
        boolean geaendert = zustellwege.pushAboEntfernen(id, sub(auth));
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    /** "Gerät umbenennen" (Scheibe 2, §4.12). */
    @PutMapping("/push/{id}/name")
    public ResponseEntity<Void> pushName(@PathVariable UUID id, @RequestBody PushNameAnfrage anfrage,
            Authentication auth) {
        if (istLeer(anfrage.geraet())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "geraet ist ein Pflichtfeld.");
        }
        boolean geaendert = zustellwege.pushAboNameSetzen(id, sub(auth), anfrage.geraet());
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    /** "Probe-Mitteilung senden" (Entscheid 10A). */
    @PostMapping("/push/{id}/probe")
    public ProbeAntwort pushProbe(@PathVariable UUID id, Authentication auth) {
        return ProbeAntwort.aus(zustellwege.pushProbeSenden(id, sub(auth)));
    }

    /**
     * Beim Abmelden (B8, Entscheid 9A): DIESES Geräts Abo beenden, erkannt über seinen Endpunkt (die
     * Person kennt die Zeilen-ID an dieser Stelle nie). Bestmöglich - ein bereits fehlendes oder
     * fremdes Abo bleibt ohne Fehler, damit das eigentliche Abmelden nie daran scheitert.
     */
    @DeleteMapping("/push")
    public ResponseEntity<Void> pushAbmelden(@RequestParam String endpoint, Authentication auth) {
        zustellwege.pushAboEntfernenNachEndpoint(sub(auth), endpoint);
        return ResponseEntity.noContent().build();
    }

    // --------------------------------------------------------------------- Webhook (Alerting Scheibe 6, §7)

    public record WebhookAnfrage(String url, String name) {}

    public record WebhookZielDto(String id, String url, String name, boolean aktiv, String abSchwere,
            java.time.Instant erstelltAm) {
        static WebhookZielDto aus(ZustellwegRepository.WebhookZielEigen z) {
            return new WebhookZielDto(z.id().toString(), z.url(), z.name(), z.aktiv(), z.abSchwere(), z.erstelltAm());
        }
    }

    /** Wie {@link WebhookZielDto}, aber einmalig MIT Geheimnis - nur die Antwort auf das Anlegen. */
    public record NeuesWebhookZielDto(String id, String geheimnis) {}

    public record ZielEinstellungen(boolean aktiv, String abSchwere) {}

    @GetMapping("/webhook")
    public List<WebhookZielDto> webhookZiele(Authentication auth) {
        return zustellwege.webhookZieleEigene(sub(auth)).stream().map(WebhookZielDto::aus).toList();
    }

    @PostMapping("/webhook")
    public ResponseEntity<NeuesWebhookZielDto> webhookZielAnlegen(@RequestBody WebhookAnfrage anfrage,
            Authentication auth) {
        if (istLeer(anfrage.url())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "url ist ein Pflichtfeld.");
        }
        var neu = zustellwege.webhookZielAnlegen(sub(auth), anfrage.url(), anfrage.name());
        return ResponseEntity.status(HttpStatus.CREATED).body(new NeuesWebhookZielDto(neu.id().toString(), neu.geheimnis()));
    }

    @PutMapping("/webhook/{id}")
    public ResponseEntity<Void> webhookZielEinstellungen(@PathVariable UUID id,
            @RequestBody ZielEinstellungen einstellungen, Authentication auth) {
        pruefeZielEinstellungen(einstellungen);
        boolean geaendert = zustellwege.webhookZielEinstellungenSetzen(id, sub(auth), einstellungen.aktiv(),
                einstellungen.abSchwere());
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/webhook/{id}")
    public ResponseEntity<Void> webhookZielEntfernen(@PathVariable UUID id, Authentication auth) {
        boolean geaendert = zustellwege.webhookZielEntfernen(id, sub(auth));
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    /** "Team-Kanal bearbeiten" (Scheibe 2, §4.12) - Adresse/Name ändern, dieselbe SSRF-Prüfung wie beim Anlegen. */
    @PutMapping("/webhook/{id}/adresse")
    public ResponseEntity<Void> webhookZielBearbeiten(@PathVariable UUID id, @RequestBody WebhookAnfrage anfrage,
            Authentication auth) {
        if (istLeer(anfrage.url())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "url ist ein Pflichtfeld.");
        }
        boolean geaendert = zustellwege.webhookZielBearbeiten(id, sub(auth), anfrage.url(), anfrage.name());
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    /** "Probe senden" VOR dem Anlegen (Entscheid 10A, §4.12) - nichts wird gespeichert. */
    @PostMapping("/webhook/probe")
    public ProbeAntwort webhookProbeVorAnlegen(@RequestBody WebhookAnfrage anfrage) {
        if (istLeer(anfrage.url())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "url ist ein Pflichtfeld.");
        }
        return ProbeAntwort.aus(zustellwege.webhookProbeVorAnlegen(anfrage.url()));
    }

    /** "Probe senden" für ein bereits verbundenes Ziel (Entscheid 10A). */
    @PostMapping("/webhook/{id}/probe")
    public ProbeAntwort webhookProbe(@PathVariable UUID id, Authentication auth) {
        return ProbeAntwort.aus(zustellwege.webhookProbeSenden(id, sub(auth)));
    }

    // --------------------------------------------------------------------- Telegram (Alerting Scheibe 6, §7)

    public record TelegramZielDto(String id, boolean bestaetigt, boolean aktiv, String abSchwere,
            java.time.Instant erstelltAm) {
        static TelegramZielDto aus(ZustellwegRepository.TelegramZielEigen z) {
            return new TelegramZielDto(z.id().toString(), z.bestaetigt(), z.aktiv(), z.abSchwere(), z.erstelltAm());
        }
    }

    public record TelegramVerbindungsLinkDto(String link) {}

    /**
     * {@code verfuegbar}: ob diese Installation einen Telegram-Bot eingerichtet hat - das Portal
     * fragt dies ab, statt selbst zu raten und aus einem leeren Bot-Username einen kaputten
     * {@code t.me}-Link zu bauen (Go-Live-Prüfung).
     */
    public record TelegramStatusDto(boolean verfuegbar, List<TelegramZielDto> ziele) {}

    @GetMapping("/telegram")
    public TelegramStatusDto telegramStatus(Authentication auth) {
        List<TelegramZielDto> ziele = zustellwege.telegramZieleEigene(sub(auth)).stream()
                .map(TelegramZielDto::aus).toList();
        return new TelegramStatusDto(zustellwege.telegramVerfuegbar(), ziele);
    }

    /** "Telegram verbinden": erzeugt den Start-Link, den die Person in Telegram öffnet. */
    @PostMapping("/telegram/verbinden")
    public TelegramVerbindungsLinkDto telegramVerbinden(Authentication auth) {
        var link = zustellwege.telegramVerbindungAnfordern(sub(auth));
        return new TelegramVerbindungsLinkDto(link.link());
    }

    @PutMapping("/telegram/{id}")
    public ResponseEntity<Void> telegramZielEinstellungen(@PathVariable UUID id,
            @RequestBody ZielEinstellungen einstellungen, Authentication auth) {
        pruefeZielEinstellungen(einstellungen);
        boolean geaendert = zustellwege.telegramZielEinstellungenSetzen(id, sub(auth), einstellungen.aktiv(),
                einstellungen.abSchwere());
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    /** "Trennen" (§7 Scheibe 6 Punkt 2). */
    @DeleteMapping("/telegram/{id}")
    public ResponseEntity<Void> telegramZielEntfernen(@PathVariable UUID id, Authentication auth) {
        boolean geaendert = zustellwege.telegramZielEntfernen(id, sub(auth));
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    /** "Probe senden" (Entscheid 10A) - nur für eine bereits bestätigte Verbindung. */
    @PostMapping("/telegram/{id}/probe")
    public ProbeAntwort telegramProbe(@PathVariable UUID id, Authentication auth) {
        return ProbeAntwort.aus(zustellwege.telegramProbeSenden(id, sub(auth)));
    }

    private static String sub(Authentication auth) {
        return auth != null && auth.getPrincipal() instanceof Jwt jwt ? jwt.getSubject() : auth.getName();
    }

    /** Die Pflichtfelder der Browser-{@code PushSubscription} (RFC 8291) und des Geräte-Namens - wie {@code push_abo}. */
    private static void pruefePushAnfrage(PushAnfrage anfrage) {
        if (istLeer(anfrage.endpoint()) || istLeer(anfrage.p256dh()) || istLeer(anfrage.auth())
                || istLeer(anfrage.geraet())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "endpoint, p256dh, auth und geraet sind Pflichtfelder.");
        }
    }

    /** Die Zustell-Vorgabe einer Webhook-/Telegram-Einstellung (Alerting Scheibe 6, §7 Scheibe 6) - wie {@link #pruefePushAnfrage}. */
    private static void pruefeZielEinstellungen(ZielEinstellungen einstellungen) {
        if (istLeer(einstellungen.abSchwere())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "abSchwere ist ein Pflichtfeld.");
        }
    }

    private static boolean istLeer(String s) {
        return s == null || s.isBlank();
    }
}
