package com.voltpilot.api.versand;

import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.versand.telegram.TelegramAdapter;
import com.voltpilot.api.versand.telegram.TelegramException;
import com.voltpilot.api.versand.webhook.WebhookException;
import com.voltpilot.api.versand.webhook.WebhookVersandAdapter;
import com.voltpilot.api.versand.webpush.WebPushAdapter;
import com.voltpilot.api.versand.webpush.WebPushException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.MailException;
import org.springframework.stereotype.Service;

/**
 * Der zentrale Versand (Alerting Scheibe 0/1/3, Konzept §6.2/§6.6/§6.7): nimmt fällige Zeilen aus dem
 * Ausgang {@code benachrichtigung}, löst den Weg auf - E-Mail über den bestätigten
 * {@link ZustellwegRepository}, Web-Push über alle aktiven Geräte-Abos der Person - und sendet.
 *
 * <p>Läuft je Kundenbereich unter {@link TenantContext} (der Läufer selbst hat keinen
 * Zugriffs-Kontext, §2.5). Für {@code quelle = "alarm"} prüft {@link #sicht} VOR dem Senden die Sicht
 * je Empfänger ({@code RechteAbleitung.darf}, §6.6) und {@link #ruhezeit} (Alerting Scheibe 3, §6.4),
 * ob JETZT überhaupt zugestellt werden darf: fehlt die Sicht, wird die Zeile {@code unterdrueckt} mit
 * Grund {@code keine_sicht}; eine aktive Ruhezeit verschiebt sie (Warnung kommt nach) oder unterdrückt
 * sie endgültig (Stummschaltung, oder der Alarm ist inzwischen erledigt/gesehen - Grund {@code stumm}).
 * Für {@code quelle = "unterstuetzung_hinweis"} (Scheibe 0) und die Tages-Zusammenfassung
 * ({@code quelle = "zusammenfassung"}, Scheibe 3) gilt beides nicht - keine Sicht-/Ruhezeit-Prüfung
 * nötig.
 *
 * <p>Ein Takt trägt die Meldungen ALLER Kundenbereiche, und Ziele wie Schlüssel stammen aus den Konten.
 * Darum trifft jeder Fehler nur das eine Gerät oder Ziel, sonst höchstens die eine Zeile, und zählt dort
 * als Versuch. Den Takt beendet nur ein Fehler beim Verbuchen: dann fehlt die Datenbank, und jede weitere
 * Nachricht ginge ohne Nachweis hinaus und nach Ablauf der Pacht noch einmal.
 */
@Service
public class Zusteller {

    private static final Logger log = LoggerFactory.getLogger(Zusteller.class);

    /** Nach drei erfolglosen Versuchen gilt eine Zustellung als endgültig fehlgeschlagen. */
    static final int HOECHSTVERSUCHE = 3;
    private static final Duration WARTEZEIT_NACH_FEHLER = Duration.ofMinutes(5);
    private static final int STAPEL = 50;

    private final VersandRepository ausgang;
    private final ZustellwegRepository zustellwege;
    private final EmailVersandAdapter email;
    private final WebPushAdapter push;
    private final WebhookVersandAdapter webhook;
    private final TelegramAdapter telegram;
    private final JdbcTemplate jdbc;

    /** Alerting Scheibe 1: die Sicht-Prüfung je Empfänger (§6.6); ohne Spring greift {@link UeberwachungSichtPruefung#IMMER_SICHTBAR}. */
    private UeberwachungSichtPruefung sicht = UeberwachungSichtPruefung.IMMER_SICHTBAR;
    /** Alerting Scheibe 3: Ruhezeit/Stummschaltung (§6.4); ohne Spring greift {@link RuhezeitPruefung#IMMER_SOFORT}. */
    private RuhezeitPruefung ruhezeit = RuhezeitPruefung.IMMER_SOFORT;

    @Autowired(required = false)
    void setSicht(UeberwachungSichtPruefung sicht) {
        this.sicht = sicht == null ? UeberwachungSichtPruefung.IMMER_SICHTBAR : sicht;
    }

    @Autowired(required = false)
    void setRuhezeit(RuhezeitPruefung ruhezeit) {
        this.ruhezeit = ruhezeit == null ? RuhezeitPruefung.IMMER_SOFORT : ruhezeit;
    }

    /** Die Adresse des Portals für den Abmelde-Link (dieselbe wie der Bestätigungs-Link, {@code ZustellwegService}). */
    private String basisUrl = "http://localhost:5173";

    @Autowired(required = false)
    void setBasisUrl(@Value("${voltpilot.versand.bestaetigung-basis-url:http://localhost:5173}") String basisUrl) {
        this.basisUrl = basisUrl;
    }

    public Zusteller(VersandRepository ausgang, ZustellwegRepository zustellwege, EmailVersandAdapter email,
            WebPushAdapter push, WebhookVersandAdapter webhook, TelegramAdapter telegram, JdbcTemplate jdbc) {
        this.ausgang = ausgang;
        this.zustellwege = zustellwege;
        this.email = email;
        this.push = push;
        this.webhook = webhook;
        this.telegram = telegram;
        this.jdbc = jdbc;
    }

    /**
     * Ein Takt: fällige Zeilen quer über alle Kundenbereiche, jede unter ihrem eigenen Mandanten.
     * Gruppiert zuerst je Mandant + Bündel-Schlüssel + Empfänger + Weg (Alerting Scheibe 4, §6.4
     * Nr. 6, §6.6): Zeilen OHNE Schlüssel (Scheibe 0-3, unverändert) bleiben Einzelgängerinnen;
     * Zeilen MIT demselben Schlüssel - eine Mehrfach-Regel, die binnen 30 s mehrfach auslöst - gehen
     * in {@link #sendeBuendel} und werden dort je Empfänger zu EINER Nachricht.
     */
    public int lauf(Instant jetzt) {
        Map<String, List<VersandRepository.Zeile>> gruppen = new LinkedHashMap<>();
        for (VersandRepository.Zeile zeile : ausgang.faellig(jetzt, STAPEL)) {
            String schluessel = zeile.buendelSchluessel() == null ? "einzel:" + zeile.id()
                    : zeile.tenantId() + "|" + zeile.buendelSchluessel() + "|" + zeile.empfaengerSub() + "|"
                            + zeile.weg();
            gruppen.computeIfAbsent(schluessel, k -> new ArrayList<>()).add(zeile);
        }
        int gesendet = 0;
        for (List<VersandRepository.Zeile> gruppe : gruppen.values()) {
            UUID vorher = TenantContext.get();
            TenantContext.set(gruppe.get(0).tenantId());
            try {
                gesendet += gruppe.size() == 1 ? (sende(gruppe.get(0), jetzt) ? 1 : 0) : sendeBuendel(gruppe, jetzt);
            } finally {
                if (vorher == null) TenantContext.clear(); else TenantContext.set(vorher);
            }
        }
        return gesendet;
    }

    private enum Vorpruefung { SENDEN, UNTERDRUECKT, VERSCHOBEN }

    /** Sicht + Ruhezeit (§6.6/§6.4), OHNE zu senden - gemeinsam für {@link #sende} und {@link #sendeBuendel}. */
    private Vorpruefung vorpruefung(VersandRepository.Zeile zeile, Instant jetzt) {
        if (!"alarm".equals(zeile.quelle())) {
            return Vorpruefung.SENDEN;
        }
        if (!sicht.sichtbar(zeile.quelleId(), zeile.empfaengerSub(), jetzt)) {
            ausgang.unterdrueckt(zeile.id(), "keine_sicht");
            return Vorpruefung.UNTERDRUECKT;
        }
        Vorpruefung beruhigung = beruhigung(zeile, jetzt);
        if (beruhigung != Vorpruefung.SENDEN) {
            return beruhigung;
        }
        Instant wann = ruhezeit.wannSenden(zeile.quelleId(), zeile.empfaengerSub(), zeile.weg(), zeile.anlass(),
                jetzt);
        if (wann.isAfter(jetzt)) {
            if (Instant.MAX.equals(wann)) {
                ausgang.unterdrueckt(zeile.id(), "stumm");
            } else {
                ausgang.verschieben(zeile.id(), wann);
            }
            return Vorpruefung.VERSCHOBEN;
        }
        return Vorpruefung.SENDEN;
    }

    /** Kunden-Alarmierung P4 (§6.5): dieselbe Meldungsart am selben Bezug meldet höchstens einmal in diesem Abstand. */
    static final Duration BERUHIGUNG = Duration.ofHours(6);

    /**
     * Beruhigung (Kunden-Alarmierung P4, Konzept §6.5) - je Person und Weg, damit sie genau das zählt, was diese
     * Person wirklich erreicht hat:
     * <ul>
     *   <li><b>Auslösung:</b> ging ihr über diesen Weg in den letzten sechs Stunden schon eine andere Meldung derselben
     *       Regel am selben Bezug zu, wartet diese Zeile bis sechs Stunden nach jener (Grund {@code beruhigt}). Ist die
     *       Meldung bis dahin erledigt, entfällt sie (Grund {@code beruhigt}); gilt sie noch, geht sie dann hinaus -
     *       eine Box, die nach einem kurzen Aussetzer endgültig weg ist, bleibt also nicht ungemeldet. Dasselbe Muster
     *       wie die Ruhezeit, die danach unverändert prüft.</li>
     *   <li><b>Entwarnung und Erinnerung</b> zu einer Meldung, deren Auslösung die Beruhigung für diese Person und
     *       diesen Weg zurückhält oder entfallen ließ, entfallen (Grund {@code beruhigt}) - sie sprächen von etwas,
     *       das nie ankam.</li>
     * </ul>
     * Was dazwischen passiert, steht in der Liste und mit seinem Zustellstand an der Meldung, und in der
     * Tages-Zusammenfassung. Folge-Meldungen, Bündel, Erinnern und Ruhezeit bleiben, wie sie sind.
     */
    private Vorpruefung beruhigung(VersandRepository.Zeile zeile, Instant jetzt) {
        if (zeile.quelleId() == null) {
            return Vorpruefung.SENDEN;
        }
        if ("ausgeloest".equals(zeile.anlass())) {
            var zuletzt = ausgang.zuletztGemeldetGleicheArt(zeile.tenantId(), zeile.quelleId(), zeile.empfaengerSub(),
                    zeile.weg(), jetzt.minus(BERUHIGUNG));
            if (zuletzt != null && zuletzt.isPresent()) {
                ausgang.beruhigen(zeile.id(), zuletzt.get().plus(BERUHIGUNG));
                return Vorpruefung.VERSCHOBEN;
            }
            if (ausgang.wurdeBeruhigt(zeile.id()) && ausgang.alarmErledigt(zeile.quelleId())) {
                ausgang.unterdrueckt(zeile.id(), VersandRepository.GRUND_BERUHIGT);
                return Vorpruefung.UNTERDRUECKT;
            }
            return Vorpruefung.SENDEN;
        }
        if (("wieder_normal".equals(zeile.anlass()) || "erinnerung".equals(zeile.anlass()))
                && ausgang.ausloesungBeruhigt(zeile.quelleId(), zeile.empfaengerSub(), zeile.weg())) {
            ausgang.unterdrueckt(zeile.id(), VersandRepository.GRUND_BERUHIGT);
            return Vorpruefung.UNTERDRUECKT;
        }
        return Vorpruefung.SENDEN;
    }

    private boolean sende(VersandRepository.Zeile zeile, Instant jetzt) {
        return freigegeben(zeile, jetzt) && sendeUeberWeg(zeile, jetzt);
    }

    private boolean freigegeben(VersandRepository.Zeile zeile, Instant jetzt) {
        try {
            return vorpruefung(zeile, jetzt) == Vorpruefung.SENDEN;
        } catch (RuntimeException e) {
            fehlschlagVerbuchen(zeile, unerwartet(zeile, e), jetzt);
            return false;
        }
    }

    private void fehlschlagVerbuchen(VersandRepository.Zeile zeile, String fehler, Instant jetzt) {
        ausgang.fehlgeschlagen(zeile.id(), fehler, jetzt.plus(WARTEZEIT_NACH_FEHLER), HOECHSTVERSUCHE);
    }

    /**
     * Protokolliert einen Fehler, den kein Adapter vorgesehen hat, und liefert den Text für die Zeile. Der nennt nur
     * die Art: eine fremde Meldung kann Zeichen enthalten, die Postgres ablehnt (0x00), und dann scheiterte auch das
     * Verbuchen.
     */
    private static String unerwartet(VersandRepository.Zeile zeile, RuntimeException e) {
        log.warn("Versand: unerwarteter Fehler bei Meldung {} über {}", zeile.id(), zeile.weg(), e);
        return "Unerwarteter Fehler: " + e.getClass().getSimpleName();
    }

    /** Dispatch über den Weg (Alerting Scheibe 0/3/6) - jeder Weg prüft seine Sicht/Ruhezeit vorher,
     * siehe {@link #vorpruefung}. */
    private boolean sendeUeberWeg(VersandRepository.Zeile zeile, Instant jetzt) {
        try {
            return switch (zeile.weg()) {
                case "webpush" -> sendePush(zeile, jetzt);
                case "webhook" -> sendeWebhook(zeile, jetzt);
                case "telegram" -> sendeTelegram(zeile, jetzt);
                default -> sendeEmail(zeile, jetzt);
            };
        } catch (RuntimeException e) {
            fehlschlagVerbuchen(zeile, unerwartet(zeile, e), jetzt);
            return false;
        }
    }

    /**
     * EIN Empfänger, EIN Weg, mehrere gleichzeitig ausgelöste Meldungen derselben Regel (§6.4 Nr. 6):
     * jede Zeile prüft ihre EIGENE Sicht/Ruhezeit zuerst (§6.6 "nur aus den Meldungen, die dieser
     * sieht") - nur die sichtbaren, nicht-stummen gehen in die gebündelte Nachricht. Bleibt nach
     * dieser Prüfung nur EINE übrig, wird sie wie gewohnt einzeln verschickt (keine Nachricht
     * "1 Anlage über ..."). Jede Zeile bekommt trotzdem ihr eigenes Versandergebnis im Verlauf
     * (§6.1 Nr. 10) - auch wenn die gebündelte Nachricht technisch nur EINMAL verschickt wird.
     */
    private int sendeBuendel(List<VersandRepository.Zeile> gruppe, Instant jetzt) {
        List<VersandRepository.Zeile> sendbar = new ArrayList<>();
        for (VersandRepository.Zeile zeile : gruppe) {
            if (freigegeben(zeile, jetzt)) {
                sendbar.add(zeile);
            }
        }
        if (sendbar.isEmpty()) {
            return 0;
        }
        if (sendbar.size() == 1) {
            boolean ok = sendeUeberWeg(sendbar.get(0), jetzt);
            return ok ? 1 : 0;
        }
        VersandRepository.Zeile erste = sendbar.get(0);
        // Kunden-Alarmierung P1: je Meldung ihr ganzer Text (Mail) bzw. ihr Titel (Push) - der Titel nennt die
        // Anlage, der kurze Push-Text allein täte das nicht.
        boolean push = "webpush".equals(erste.weg());
        StringBuilder inhalt = new StringBuilder(push ? "" : sendbar.size() + " Meldungen:\n\n");
        for (VersandRepository.Zeile zeile : sendbar) {
            if (push) {
                inhalt.append(inhalt.isEmpty() ? "" : "; ").append(zeile.betreff());
            } else {
                inhalt.append(zeile.inhalt()).append('\n');
            }
        }
        VersandRepository.Zeile gebuendelt = new VersandRepository.Zeile(erste.id(), erste.tenantId(),
                erste.quelle(), erste.quelleId(), erste.empfaengerSub(), erste.weg(), erste.anlass(), erste.nr(),
                erste.ziel(), sendbar.size() + " Meldungen: " + erste.betreff(), inhalt.toString(), erste.versuche(),
                erste.schwere(), erste.buendelSchluessel());
        boolean ok = sendeUeberWeg(gebuendelt, jetzt);
        if (!ok) {
            return 0;
        }
        for (int i = 1; i < sendbar.size(); i++) {
            ausgang.gesendet(sendbar.get(i).id(), jetzt);
        }
        return sendbar.size();
    }

    private boolean sendeEmail(VersandRepository.Zeile zeile, Instant jetzt) {
        if (zeile.schwere() != null
                && !zustellwege.hatAktivenEmailWeg(zeile.tenantId(), zeile.empfaengerSub(), zeile.schwere())) {
            ausgang.unterdrueckt(zeile.id(), "kein_weg"); // §6.4 "Zustell-Vorgabe je Stufe"
            return false;
        }
        String ziel = zeile.ziel() != null ? zeile.ziel()
                : zustellwege.bestaetigtesZiel(zeile.tenantId(), zeile.empfaengerSub()).orElse(null);
        if (ziel == null) {
            ausgang.unterdrueckt(zeile.id(), "kein_weg");
            return false;
        }
        String inhalt = zeile.inhalt();
        if (zeile.ziel() == null) {
            // Kunden-Alarmierung P2 (KA-1 A): die Anmelde-Adresse gilt nur für Meldungen ab dem Einschalten.
            if ("alarm".equals(zeile.quelle())
                    && zustellwege.meldungVorDemAnmeldeWeg(zeile.tenantId(), zeile.empfaengerSub(), zeile.quelleId())) {
                ausgang.unterdrueckt(zeile.id(), "vor_dem_weg");
                return false;
            }
            inhalt = mitAbmelden(inhalt, zustellwege.abmeldeToken(zeile.tenantId(), zeile.empfaengerSub()).orElse(null));
        }
        try {
            email.senden(ziel, zeile.betreff(), inhalt);
        } catch (MailException e) {
            log.warn("Versand: E-Mail an Meldung {} fehlgeschlagen (Versuch {}): {}", zeile.id(),
                    zeile.versuche() + 1, e.toString());
            fehlschlagVerbuchen(zeile, e.getMessage(), jetzt);
            return false;
        }
        ausgang.gesendet(zeile.id(), jetzt);
        nachwirkung(zeile, jetzt);
        return true;
    }

    /** Der Wortlaut unter jeder Mail eines Weges (KA-1 A); der Link funktioniert ohne Anmeldung. */
    static final String ABMELDEN = "Keine E-Mails mehr von VoltPilot zu Meldungen: ";

    /**
     * Hängt „Abmelden“ an (Kunden-Alarmierung P2, KA-1 A): jede Mail über einen Weg trägt den Link, der den Weg ohne
     * Anmeldung abschaltet ({@code #/zustellweg/abmelden}, {@code POST /api/v1/zustellwege/abmelden}). Ohne Schlüssel
     * (kein Weg mehr) bleibt der Text, wie er ist.
     */
    String mitAbmelden(String inhalt, String token) {
        if (token == null || token.isBlank()) {
            return inhalt;
        }
        String basis = basisUrl == null ? "" : basisUrl.replaceAll("/+$", "");
        String text = inhalt == null ? "" : inhalt;
        return text + (text.endsWith("\n") ? "" : "\n") + "\n" + ABMELDEN + basis + "/#/zustellweg/abmelden?token="
                + token + "\n";
    }

    /**
     * Web-Push (Alerting Scheibe 3, §6.7): EINE Zeile fächert sich auf ALLE aktiven Geräte-Abos der
     * Person auf, deren eigene Zustell-Vorgabe diese Stufe zulässt ("Abo je Gerät"). Gilt mindestens
     * ein Versuch als erfolgreich (2xx), ist die Zeile {@code gesendet}; schlagen ALLE fehl, zählt
     * das als EIN Fehlschlag der Zeile. Ein 404/410 eines einzelnen Geräts räumt nur dieses Abo auf
     * (§7 Scheibe 3 Punkt 1) und hält den Gesamt-Erfolg der Zeile nicht auf.
     */
    private boolean sendePush(VersandRepository.Zeile zeile, Instant jetzt) {
        List<WebPushAdapter.Abo> abos = zustellwege.pushAbosFuerVersand(zeile.tenantId(), zeile.empfaengerSub(),
                zeile.schwere() == null ? "dringend" : zeile.schwere());
        if (abos.isEmpty()) {
            ausgang.unterdrueckt(zeile.id(), "kein_weg");
            return false;
        }
        String payload = pushPayload(zeile);
        boolean mindestensEinErfolg = false;
        String letzterFehler = null;
        for (WebPushAdapter.Abo abo : abos) {
            try {
                push.senden(abo, payload);
                mindestensEinErfolg = true;
                zustellwege.pushAboErfolgVermerken(abo.endpoint(), jetzt);
            } catch (WebPushException e) {
                if (e.abgelaufen()) {
                    zustellwege.pushAboAlsAbgelaufenMarkieren(abo.endpoint(), jetzt);
                } else {
                    log.warn("Versand: Push an Meldung {} fehlgeschlagen ({}): {}", zeile.id(), e.status(),
                            e.getMessage());
                }
                letzterFehler = e.getMessage();
            } catch (RuntimeException e) {
                letzterFehler = unerwartet(zeile, e);
            }
        }
        if (!mindestensEinErfolg) {
            fehlschlagVerbuchen(zeile, letzterFehler == null ? "keine Geräte erreichbar" : letzterFehler, jetzt);
            return false;
        }
        ausgang.gesendet(zeile.id(), jetzt);
        return true;
    }

    /** Knappe JSON-Nutzlast für den {@code push}-Handler des Service-Workers (§6.8 Entwurf 4/frontend/public/sw.js). */
    private static String pushPayload(VersandRepository.Zeile zeile) {
        // Kunden-Alarmierung P1: ein Tipp führt zu DIESER Meldung (das Portal sucht sie über ihre Kennung);
        // ein Bündel aus mehreren Meldungen öffnet die Liste.
        String url = "alarm".equals(zeile.quelle()) && zeile.quelleId() != null && zeile.buendelSchluessel() == null
                ? "#/meldungen?meldung=" + zeile.quelleId() : "#/meldungen";
        return "{\"titel\":" + jsonText(zeile.betreff()) + ",\"text\":" + jsonText(zeile.inhalt())
                + ",\"url\":" + jsonText(url) + "}";
    }

    /**
     * Webhook (Alerting Scheibe 6, §7 Scheibe 6): EINE Zeile fächert sich auf ALLE aktiven Ziele der
     * Person auf, deren eigene Zustell-Vorgabe diese Stufe zulässt - derselbe Aufbau wie
     * {@link #sendePush}. Ein unsicheres oder dauerhaft totes Ziel ({@link WebhookException#abgelaufen()})
     * räumt nur dieses Ziel auf und hält den Gesamt-Erfolg der Zeile nicht auf.
     */
    private boolean sendeWebhook(VersandRepository.Zeile zeile, Instant jetzt) {
        List<ZustellwegRepository.WebhookZiel> ziele = zustellwege.webhookZieleFuerVersand(zeile.tenantId(),
                zeile.empfaengerSub(), zeile.schwere() == null ? "dringend" : zeile.schwere());
        if (ziele.isEmpty()) {
            ausgang.unterdrueckt(zeile.id(), "kein_weg");
            return false;
        }
        String payload = webhookPayload(zeile);
        boolean mindestensEinErfolg = false;
        String letzterFehler = null;
        for (ZustellwegRepository.WebhookZiel ziel : ziele) {
            try {
                webhook.senden(ziel.url(), ziel.geheimnis(), payload);
                mindestensEinErfolg = true;
                zustellwege.webhookZielErfolgVermerken(ziel.id(), jetzt);
            } catch (WebhookException e) {
                if (e.abgelaufen()) {
                    zustellwege.webhookZielAlsAbgelaufenMarkieren(ziel.id(), jetzt);
                } else {
                    log.warn("Versand: Webhook an Meldung {} fehlgeschlagen ({}): {}", zeile.id(), e.status(),
                            e.getMessage());
                }
                letzterFehler = e.getMessage();
            } catch (RuntimeException e) {
                letzterFehler = unerwartet(zeile, e);
            }
        }
        if (!mindestensEinErfolg) {
            fehlschlagVerbuchen(zeile, letzterFehler == null ? "keine Ziele erreichbar" : letzterFehler, jetzt);
            return false;
        }
        ausgang.gesendet(zeile.id(), jetzt);
        return true;
    }

    /** Generisch, Slack-kompatibel (liest {@code text} direkt) und für einen Teams-Workflow lesbar. */
    private static String webhookPayload(VersandRepository.Zeile zeile) {
        return "{\"text\":" + jsonText(zeile.betreff() + "\n" + zeile.inhalt()) + ",\"titel\":"
                + jsonText(zeile.betreff()) + ",\"inhalt\":" + jsonText(zeile.inhalt()) + "}";
    }

    /**
     * Telegram (Alerting Scheibe 6, §7 Scheibe 6): EINE Zeile fächert sich auf ALLE aktiven,
     * bestätigten Verbindungen der Person auf - derselbe Aufbau wie {@link #sendePush}. Blockiert die
     * Person den Bot oder existiert der Chat nicht mehr ({@link TelegramException#abgelaufen()}),
     * räumt das nur diese Verbindung auf.
     */
    private boolean sendeTelegram(VersandRepository.Zeile zeile, Instant jetzt) {
        List<ZustellwegRepository.TelegramZiel> ziele = zustellwege.telegramZieleFuerVersand(zeile.tenantId(),
                zeile.empfaengerSub(), zeile.schwere() == null ? "dringend" : zeile.schwere());
        if (ziele.isEmpty()) {
            ausgang.unterdrueckt(zeile.id(), "kein_weg");
            return false;
        }
        String text = zeile.betreff() + "\n\n" + zeile.inhalt();
        boolean mindestensEinErfolg = false;
        String letzterFehler = null;
        for (ZustellwegRepository.TelegramZiel ziel : ziele) {
            try {
                telegram.senden(ziel.chatId(), text);
                mindestensEinErfolg = true;
                zustellwege.telegramZielErfolgVermerken(ziel.id(), jetzt);
            } catch (TelegramException e) {
                if (e.abgelaufen()) {
                    zustellwege.telegramZielAlsAbgelaufenMarkieren(ziel.id(), jetzt);
                } else {
                    log.warn("Versand: Telegram an Meldung {} fehlgeschlagen ({}): {}", zeile.id(), e.status(),
                            e.getMessage());
                }
                letzterFehler = e.getMessage();
            } catch (RuntimeException e) {
                letzterFehler = unerwartet(zeile, e);
            }
        }
        if (!mindestensEinErfolg) {
            fehlschlagVerbuchen(zeile, letzterFehler == null ? "keine Verbindung erreichbar" : letzterFehler, jetzt);
            return false;
        }
        ausgang.gesendet(zeile.id(), jetzt);
        return true;
    }

    private static String jsonText(String text) {
        String sicher = text == null ? "" : text.replace("\\", "\\\\").replace("\"", "\\\"")
                .replace("\n", " ").replace("\r", "");
        return "\"" + sicher + "\"";
    }

    /**
     * Die EINE bestehende Nebenwirkung dieser Scheibe: die Unterstützungs-Hinweise warten auf
     * {@code email_versandt_am} (Konzept §7 Scheibe 0, Punkt 4). Keine zweite Versand-Insel - der
     * Zusteller trägt es direkt nach dem erfolgreichen Senden nach, idempotent (nur beim ersten Mal).
     */
    private void nachwirkung(VersandRepository.Zeile zeile, Instant jetzt) {
        if ("unterstuetzung_hinweis".equals(zeile.quelle())) {
            jdbc.update("UPDATE unterstuetzung_hinweis SET email_versandt_am = ? "
                    + "WHERE id = ? AND tenant_id = ? AND email_versandt_am IS NULL",
                    java.sql.Timestamp.from(jetzt), zeile.quelleId(), zeile.tenantId());
        }
    }
}
