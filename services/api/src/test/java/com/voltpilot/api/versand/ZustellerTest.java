package com.voltpilot.api.versand;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.voltpilot.api.versand.telegram.TelegramAdapter;
import com.voltpilot.api.versand.webhook.WebhookVersandAdapter;
import com.voltpilot.api.versand.webpush.WebPushAdapter;
import com.voltpilot.api.versand.webpush.WebPushException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.MailSendException;

/**
 * Der Zusteller rein (keine Datenbank, kein SMTP, kein echter Push-Dienst) - wer eine Zeile bekommt,
 * wie sie aufgelöst, versandt und nachgewirkt wird (Alerting Scheibe 0/1/3). Die eigentliche
 * Zustellung prüft {@link ZustellungGreenMailIT} gegen einen echten SMTP-Fänger; dieser Test prüft
 * die Entscheidungen drumherum.
 */
class ZustellerTest {

    private static final UUID TENANT = UUID.randomUUID();

    private final VersandRepository ausgang = mock(VersandRepository.class);
    private final ZustellwegRepository zustellwege = mock(ZustellwegRepository.class);
    private final EmailVersandAdapter email = mock(EmailVersandAdapter.class);
    private final WebPushAdapter push = mock(WebPushAdapter.class);
    private final WebhookVersandAdapter webhook = mock(WebhookVersandAdapter.class);
    private final TelegramAdapter telegram = mock(TelegramAdapter.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final Zusteller zusteller = new Zusteller(ausgang, zustellwege, email, push, webhook, telegram, jdbc);

    private static VersandRepository.Zeile zeile(String quelle, UUID quelleId, String ziel) {
        return zeile(quelle, quelleId, "email", ziel, null);
    }

    private static VersandRepository.Zeile zeile(String quelle, UUID quelleId, String weg, String ziel,
            String schwere) {
        return new VersandRepository.Zeile(UUID.randomUUID(), TENANT, quelle, quelleId, "sub-jonas", weg,
                "ausgeloest", 0, ziel, "Betreff", "Inhalt", 0, schwere, null);
    }

    /** Trägt ihr eigenes {@code ziel} (wie jede Alarm-Zeile mit Stufe "warnung") - braucht darum
     * einen aktiven Zustellweg dieser Stufe ({@code zustellwege.hatAktivenEmailWeg}, siehe
     * {@link #gebuendelteZeile}-Tests, die das pauschal auf {@code true} stellen). */
    private static VersandRepository.Zeile gebuendelteZeile(UUID quelleId, String buendelSchluessel, String inhalt) {
        return new VersandRepository.Zeile(UUID.randomUUID(), TENANT, "alarm", quelleId, "sub-jonas", "email",
                "ausgeloest", 0, "warnung@example.test", "Betreff " + inhalt, inhalt, 0, "warnung",
                buendelSchluessel);
    }

    @Test
    void erfolgreicherVersandTraegtDieUnterstuetzungsNachwirkungNach() {
        UUID hinweisId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("unterstuetzung_hinweis", hinweisId, "ziel-direkt@example.test");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(1);
        verify(email).senden("ziel-direkt@example.test", "Betreff", "Inhalt");
        verify(ausgang).gesendet(eq(z.id()), any());
        verify(jdbc).update(anyString(), any(), eq(hinweisId), eq(TENANT));
    }

    @Test
    void andereQuelleBekommtKeineNachwirkung() {
        VersandRepository.Zeile z = zeile("zustellweg_bestaetigung", UUID.randomUUID(), "ziel@example.test");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));

        zusteller.lauf(Instant.now());

        verify(jdbc, never()).update(anyString(), any(), any(), any());
    }

    @Test
    void ohneZielOderBestaetigtenZustellwegWirdUnterdrueckt() {
        VersandRepository.Zeile z = zeile("unterstuetzung_hinweis", UUID.randomUUID(), null);
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(zustellwege.bestaetigtesZiel(TENANT, "sub-jonas")).thenReturn(Optional.empty());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(ausgang).unterdrueckt(z.id(), "kein_weg");
        verify(email, never()).senden(any(), any(), any());
    }

    @Test
    void einFehlgeschlagenerVersandBleibtWartenBisZurObergrenze() {
        VersandRepository.Zeile z = zeile("unterstuetzung_hinweis", UUID.randomUUID(), "ziel@example.test");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        doThrow(new MailSendException("SMTP weg")).when(email).senden(any(), any(), any());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(ausgang).fehlgeschlagen(eq(z.id()), anyString(), any(), eq(Zusteller.HOECHSTVERSUCHE));
        verify(ausgang, never()).gesendet(any(), any());
    }

    @Test
    void alarmOhneSichtWirdUnterdrueckt() {
        UeberwachungSichtPruefung sicht = mock(UeberwachungSichtPruefung.class);
        zusteller.setSicht(sicht);
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "warnung@example.test");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(sicht.sichtbar(eq(alarmId), eq("sub-jonas"), any())).thenReturn(false);

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(ausgang).unterdrueckt(z.id(), "keine_sicht");
        verify(email, never()).senden(any(), any(), any());
    }

    /** Audit-Fund: eine Meldung, deren Prüfung scheitert, hält die übrigen desselben Takts nicht auf. */
    @Test
    void einFehlerInDerSichtPruefungTrifftNurDieseMeldung() {
        UUID kaputt = UUID.randomUUID();
        VersandRepository.Zeile z1 = zeile("alarm", kaputt, "warnung@example.test");
        VersandRepository.Zeile z2 = zeile("alarm", UUID.randomUUID(), "warnung@example.test");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z1, z2));
        zusteller.setSicht((alarmId, sub, jetzt) -> {
            if (kaputt.equals(alarmId)) {
                throw new IllegalStateException("Sicht nicht bestimmbar");
            }
            return true;
        });

        assertThat(zusteller.lauf(Instant.now())).isEqualTo(1);

        verify(ausgang).gesendet(eq(z2.id()), any());
        verify(ausgang).fehlgeschlagen(eq(z1.id()), anyString(), any(), eq(Zusteller.HOECHSTVERSUCHE));
        verify(ausgang, never()).gesendet(eq(z1.id()), any());
    }

    @Test
    void alarmInRuhezeitWirdVerschobenStattSofortGesendet() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "warnung@example.test");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        Instant jetzt = Instant.now();
        Instant ruhezeitEnde = jetzt.plusSeconds(3600);
        RuhezeitPruefung ruhezeit = (id, sub, weg, anlass, j) -> ruhezeitEnde;
        zusteller.setRuhezeit(ruhezeit);

        int gesendet = zusteller.lauf(jetzt);

        assertThat(gesendet).isEqualTo(0);
        verify(ausgang).verschieben(z.id(), ruhezeitEnde);
        verify(email, never()).senden(any(), any(), any());
    }

    @Test
    void alarmEndgueltigUnterdruecktDurchRuhezeitWirdAlsStummVerbucht() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "warnung@example.test");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        zusteller.setRuhezeit((id, sub, weg, anlass, j) -> Instant.MAX);

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(ausgang).unterdrueckt(z.id(), "stumm");
        verify(ausgang, never()).verschieben(any(), any());
    }

    @Test
    void pushFaechertAufAlleAktivenAbosAufUndGiltAlsErfolgBeiMindestensEinem() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "webpush", null, "dringend");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        WebPushAdapter.Abo abo1 = new WebPushAdapter.Abo("https://push.example/1", "p1", "a1");
        WebPushAdapter.Abo abo2 = new WebPushAdapter.Abo("https://push.example/2", "p2", "a2");
        when(zustellwege.pushAbosFuerVersand(TENANT, "sub-jonas", "dringend")).thenReturn(List.of(abo1, abo2));
        doThrow(new WebPushException(500, "vorübergehend")).when(push).senden(eq(abo1), any());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(1);
        verify(push).senden(eq(abo2), any());
        verify(ausgang).gesendet(eq(z.id()), any());
        verify(zustellwege, never()).pushAboAlsAbgelaufenMarkieren(any(), any());
    }

    @Test
    void abgelaufenesPushAboWirdAufgeraeumtOhneDenGesamtversandZuBlockieren() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "webpush", null, "warnung");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        WebPushAdapter.Abo veraltet = new WebPushAdapter.Abo("https://push.example/veraltet", "p", "a");
        when(zustellwege.pushAbosFuerVersand(TENANT, "sub-jonas", "warnung")).thenReturn(List.of(veraltet));
        doThrow(new WebPushException(410, "Gone")).when(push).senden(eq(veraltet), any());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(zustellwege).pushAboAlsAbgelaufenMarkieren(eq("https://push.example/veraltet"), any());
        verify(ausgang).fehlgeschlagen(eq(z.id()), anyString(), any(), eq(Zusteller.HOECHSTVERSUCHE));
    }

    @Test
    void pushOhneJedesAktivesAboWirdUnterdrueckt() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "webpush", null, "dringend");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(zustellwege.pushAbosFuerVersand(TENANT, "sub-jonas", "dringend")).thenReturn(List.of());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(ausgang).unterdrueckt(z.id(), "kein_weg");
    }

    private static int anyInt() {
        return org.mockito.ArgumentMatchers.anyInt();
    }

    // =================================================================== Scheibe 6: Webhook (§7 Scheibe 6)

    @Test
    void webhookFaechertAufAlleAktivenZieleAufUndGiltAlsErfolgBeiMindestensEinem() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "webhook", null, "dringend");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        ZustellwegRepository.WebhookZiel ziel1 = new ZustellwegRepository.WebhookZiel(UUID.randomUUID(),
                "https://hooks.example/1", "geheimnis1");
        ZustellwegRepository.WebhookZiel ziel2 = new ZustellwegRepository.WebhookZiel(UUID.randomUUID(),
                "https://hooks.example/2", "geheimnis2");
        when(zustellwege.webhookZieleFuerVersand(TENANT, "sub-jonas", "dringend")).thenReturn(List.of(ziel1, ziel2));
        doThrow(new com.voltpilot.api.versand.webhook.WebhookException(500, "vorübergehend"))
                .when(webhook).senden(eq("https://hooks.example/1"), eq("geheimnis1"), any());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(1);
        verify(webhook).senden(eq("https://hooks.example/2"), eq("geheimnis2"), any());
        verify(ausgang).gesendet(eq(z.id()), any());
        verify(zustellwege, never()).webhookZielAlsAbgelaufenMarkieren(any(), any());
    }

    @Test
    void dauerhaftTotesOderUnsicheresWebhookZielWirdAufgeraeumtOhneDenGesamtversandZuBlockieren() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "webhook", null, "warnung");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        ZustellwegRepository.WebhookZiel veraltet = new ZustellwegRepository.WebhookZiel(UUID.randomUUID(),
                "https://hooks.example/veraltet", "geheimnis");
        when(zustellwege.webhookZieleFuerVersand(TENANT, "sub-jonas", "warnung")).thenReturn(List.of(veraltet));
        doThrow(new com.voltpilot.api.versand.webhook.WebhookException(410, "Gone"))
                .when(webhook).senden(eq("https://hooks.example/veraltet"), eq("geheimnis"), any());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(zustellwege).webhookZielAlsAbgelaufenMarkieren(eq(veraltet.id()), any());
        verify(ausgang).fehlgeschlagen(eq(z.id()), anyString(), any(), eq(Zusteller.HOECHSTVERSUCHE));
    }

    @Test
    void webhookOhneJedesAktivesZielWirdUnterdrueckt() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "webhook", null, "dringend");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(zustellwege.webhookZieleFuerVersand(TENANT, "sub-jonas", "dringend")).thenReturn(List.of());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(ausgang).unterdrueckt(z.id(), "kein_weg");
    }

    // =================================================================== Scheibe 6: Telegram (§7 Scheibe 6)

    @Test
    void telegramFaechertAufAlleAktivenVerbindungenAufUndGiltAlsErfolgBeiMindestensEinem() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "telegram", null, "dringend");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        ZustellwegRepository.TelegramZiel ziel1 = new ZustellwegRepository.TelegramZiel(UUID.randomUUID(), "111");
        ZustellwegRepository.TelegramZiel ziel2 = new ZustellwegRepository.TelegramZiel(UUID.randomUUID(), "222");
        when(zustellwege.telegramZieleFuerVersand(TENANT, "sub-jonas", "dringend")).thenReturn(List.of(ziel1, ziel2));
        doThrow(new com.voltpilot.api.versand.telegram.TelegramException(429, "zu viele Anfragen"))
                .when(telegram).senden(eq("111"), any());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(1);
        verify(telegram).senden(eq("222"), any());
        verify(ausgang).gesendet(eq(z.id()), any());
        verify(zustellwege, never()).telegramZielAlsAbgelaufenMarkieren(any(), any());
    }

    @Test
    void blockierteOderNichtMehrExistierendeTelegramVerbindungWirdAufgeraeumtOhneDenGesamtversandZuBlockieren() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "telegram", null, "warnung");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        ZustellwegRepository.TelegramZiel blockiert = new ZustellwegRepository.TelegramZiel(UUID.randomUUID(), "999");
        when(zustellwege.telegramZieleFuerVersand(TENANT, "sub-jonas", "warnung")).thenReturn(List.of(blockiert));
        doThrow(new com.voltpilot.api.versand.telegram.TelegramException(403, "blockiert"))
                .when(telegram).senden(eq("999"), any());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(zustellwege).telegramZielAlsAbgelaufenMarkieren(eq(blockiert.id()), any());
        verify(ausgang).fehlgeschlagen(eq(z.id()), anyString(), any(), eq(Zusteller.HOECHSTVERSUCHE));
    }

    @Test
    void telegramOhneJedeAktiveVerbindungWirdUnterdrueckt() {
        UUID alarmId = UUID.randomUUID();
        VersandRepository.Zeile z = zeile("alarm", alarmId, "telegram", null, "dringend");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(zustellwege.telegramZieleFuerVersand(TENANT, "sub-jonas", "dringend")).thenReturn(List.of());

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        verify(ausgang).unterdrueckt(z.id(), "kein_weg");
    }

    // =================================================================== Scheibe 4: Bündeln (§6.4 Nr. 6)

    @Test
    void zweiZeilenMitDemselbenBuendelSchluesselWerdenZuEinerNachrichtZusammengefasst() {
        VersandRepository.Zeile z1 = gebuendelteZeile(UUID.randomUUID(), "regel-x:ausgeloest:100", "Halle 1 über 120 kW");
        VersandRepository.Zeile z2 = gebuendelteZeile(UUID.randomUUID(), "regel-x:ausgeloest:100", "Halle 2 über 120 kW");
        when(zustellwege.hatAktivenEmailWeg(any(), any(), any())).thenReturn(true);
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z1, z2));

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(2); // beide Zeilen bekommen ihr eigenes Versandergebnis (§6.1 Nr. 10)
        ArgumentCaptor<String> inhalt = ArgumentCaptor.forClass(String.class);
        verify(email, times(1)).senden(eq("warnung@example.test"), anyString(), inhalt.capture());
        assertThat(inhalt.getValue()).contains("Halle 1 über 120 kW").contains("Halle 2 über 120 kW");
        verify(ausgang).gesendet(eq(z1.id()), any());
        verify(ausgang).gesendet(eq(z2.id()), any());
    }

    @Test
    void nurDieSichtbarenZeilenGehenInDieGebuendelteNachricht() {
        UeberwachungSichtPruefung sicht = mock(UeberwachungSichtPruefung.class);
        zusteller.setSicht(sicht);
        UUID unsichtbareId = UUID.randomUUID();
        VersandRepository.Zeile z1 = gebuendelteZeile(UUID.randomUUID(), "regel-x:ausgeloest:100", "Halle 1 über 120 kW");
        VersandRepository.Zeile z2 = gebuendelteZeile(unsichtbareId, "regel-x:ausgeloest:100", "Halle 2 über 120 kW");
        VersandRepository.Zeile z3 = gebuendelteZeile(UUID.randomUUID(), "regel-x:ausgeloest:100", "Halle 3 über 120 kW");
        when(zustellwege.hatAktivenEmailWeg(any(), any(), any())).thenReturn(true);
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z1, z2, z3));
        when(sicht.sichtbar(any(), eq("sub-jonas"), any())).thenReturn(true);
        when(sicht.sichtbar(eq(unsichtbareId), eq("sub-jonas"), any())).thenReturn(false);

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(2); // nur z1 und z3 - z2 sieht dieser Empfänger nicht (§6.6)
        ArgumentCaptor<String> inhalt = ArgumentCaptor.forClass(String.class);
        verify(email, times(1)).senden(eq("warnung@example.test"), anyString(), inhalt.capture());
        assertThat(inhalt.getValue()).contains("Halle 1 über 120 kW").contains("Halle 3 über 120 kW")
                .doesNotContain("Halle 2 über 120 kW");
        verify(ausgang).unterdrueckt(z2.id(), "keine_sicht");
    }

    @Test
    void bleibtNachDerSichtPruefungNurEineZeileUebrigSendetSieEinzeln() {
        UeberwachungSichtPruefung sicht = mock(UeberwachungSichtPruefung.class);
        zusteller.setSicht(sicht);
        UUID unsichtbareId = UUID.randomUUID();
        VersandRepository.Zeile z1 = gebuendelteZeile(UUID.randomUUID(), "regel-x:ausgeloest:100", "Halle 1 über 120 kW");
        VersandRepository.Zeile z2 = gebuendelteZeile(unsichtbareId, "regel-x:ausgeloest:100", "Halle 2 über 120 kW");
        when(zustellwege.hatAktivenEmailWeg(any(), any(), any())).thenReturn(true);
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z1, z2));
        when(sicht.sichtbar(eq(z1.quelleId()), eq("sub-jonas"), any())).thenReturn(true);
        when(sicht.sichtbar(eq(unsichtbareId), eq("sub-jonas"), any())).thenReturn(false);

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(1);
        // Keine Bündel-Vorsilbe ("N Meldungen: ...") bei nur einer übrig gebliebenen Zeile.
        verify(email).senden(eq("warnung@example.test"), eq(z1.betreff()), eq(z1.inhalt()));
    }

    @Test
    void verschiedeneBuendelSchluesselWerdenNichtVermischt() {
        VersandRepository.Zeile z1 = gebuendelteZeile(UUID.randomUUID(), "regel-x:ausgeloest:100", "Halle 1 über 120 kW");
        VersandRepository.Zeile z2 = gebuendelteZeile(UUID.randomUUID(), "regel-y:ausgeloest:100", "Halle 2 über 50 kW");
        when(zustellwege.hatAktivenEmailWeg(any(), any(), any())).thenReturn(true);
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z1, z2));

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(2);
        verify(email, times(2)).senden(eq("warnung@example.test"), anyString(), anyString());
    }

    // ------------------------------------------------------------------ Beruhigung (Kunden-Alarmierung P4, §6.5)

    private static VersandRepository.Zeile alarmZeile(UUID alarmId, String anlass) {
        return new VersandRepository.Zeile(UUID.randomUUID(), TENANT, "alarm", alarmId, "sub-jonas", "email",
                anlass, 0, "warnung@example.test", "Betreff", "Inhalt", 0, "warnung", null);
    }

    @Test
    void eineAuslösungKurzNachDerselbenMeldungsartWartetSechsStundenNachDerLetzten() {
        Instant jetzt = Instant.parse("2026-11-13T12:00:00Z");
        Instant zuletzt = Instant.parse("2026-11-13T10:30:00Z");
        VersandRepository.Zeile z = alarmZeile(UUID.randomUUID(), "ausgeloest");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(zustellwege.hatAktivenEmailWeg(any(), any(), any())).thenReturn(true);
        when(ausgang.zuletztGemeldetGleicheArt(TENANT, z.quelleId(), "sub-jonas", "email",
                jetzt.minus(Zusteller.BERUHIGUNG))).thenReturn(Optional.of(zuletzt));

        assertThat(zusteller.lauf(jetzt)).isZero();

        verify(ausgang).beruhigen(z.id(), Instant.parse("2026-11-13T16:30:00Z"));
        verify(email, never()).senden(anyString(), anyString(), anyString());
        verify(ausgang, never()).unterdrueckt(any(), any());
    }

    @Test
    void eineZurueckgehalteneAuslösungEntfaelltWennDieMeldungInzwischenErledigtIst() {
        VersandRepository.Zeile z = alarmZeile(UUID.randomUUID(), "ausgeloest");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(ausgang.zuletztGemeldetGleicheArt(any(), any(), any(), any(), any())).thenReturn(Optional.empty());
        when(ausgang.wurdeBeruhigt(z.id())).thenReturn(true);
        when(ausgang.alarmErledigt(z.quelleId())).thenReturn(true);

        assertThat(zusteller.lauf(Instant.now())).isZero();

        verify(ausgang).unterdrueckt(z.id(), VersandRepository.GRUND_BERUHIGT);
        verify(email, never()).senden(anyString(), anyString(), anyString());
    }

    @Test
    void eineZurueckgehalteneAuslösungGehtHinausWennDieMeldungNochGilt() {
        VersandRepository.Zeile z = alarmZeile(UUID.randomUUID(), "ausgeloest");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(zustellwege.hatAktivenEmailWeg(any(), any(), any())).thenReturn(true);
        when(ausgang.zuletztGemeldetGleicheArt(any(), any(), any(), any(), any())).thenReturn(Optional.empty());
        when(ausgang.wurdeBeruhigt(z.id())).thenReturn(true);
        when(ausgang.alarmErledigt(z.quelleId())).thenReturn(false);

        assertThat(zusteller.lauf(Instant.now())).isEqualTo(1);

        verify(email).senden("warnung@example.test", "Betreff", "Inhalt");
    }

    @Test
    void entwarnungUndErinnerungZuEinerBeruhigtenMeldungEntfallen() {
        UUID alarm = UUID.randomUUID();
        VersandRepository.Zeile entwarnung = alarmZeile(alarm, "wieder_normal");
        VersandRepository.Zeile erinnerung = alarmZeile(alarm, "erinnerung");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(entwarnung, erinnerung));
        when(ausgang.ausloesungBeruhigt(alarm, "sub-jonas", "email")).thenReturn(true);

        assertThat(zusteller.lauf(Instant.now())).isZero();

        verify(ausgang).unterdrueckt(entwarnung.id(), VersandRepository.GRUND_BERUHIGT);
        verify(ausgang).unterdrueckt(erinnerung.id(), VersandRepository.GRUND_BERUHIGT);
        verify(email, never()).senden(anyString(), anyString(), anyString());
    }

    @Test
    void ohneFruehereMeldungDerselbenArtGehtDieAuslösungSofortHinaus() {
        VersandRepository.Zeile z = alarmZeile(UUID.randomUUID(), "ausgeloest");
        when(ausgang.faellig(any(), anyInt())).thenReturn(List.of(z));
        when(zustellwege.hatAktivenEmailWeg(any(), any(), any())).thenReturn(true);
        when(ausgang.zuletztGemeldetGleicheArt(any(), any(), any(), any(), any())).thenReturn(Optional.empty());

        assertThat(zusteller.lauf(Instant.now())).isEqualTo(1);

        verify(ausgang, never()).beruhigen(any(), any());
    }
}
