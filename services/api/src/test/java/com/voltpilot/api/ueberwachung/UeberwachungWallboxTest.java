package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.geraetesuche.KlopftAnSpeicher;
import com.voltpilot.api.ocpp.OcppRepository;
import com.voltpilot.api.repo.DeviceChargerStatusRepository;
import com.voltpilot.api.repo.PeakShavingRepository;
import com.voltpilot.api.repo.PriceRepository;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.AlarmZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.InstanzZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.TextAngaben;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.uems.EnergiezielService;
import com.voltpilot.api.uems.KennzahlService;
import com.voltpilot.api.uems.MessstelleRepository;
import com.voltpilot.api.verbraucher.VerbraucherService;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import com.voltpilot.api.web.dto.SiteChargingDto;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * „Wallbox meldet sich nicht“ nach der Wahl vom 01.01.2027 („Uhrzeit und Text berichtigen, alte Ausfälle nur noch im
 * Portal zeigen“), Takt und Leser zusammen. Die Zeiten sind die des Anlassfalls: letzter Kontakt 02.12.2026 15:01,
 * Boxtausch 15:04, erkannt 31.12.2026 16:05, ausgelöst 16:20 (deutsche Zeit).
 */
class UeberwachungWallboxTest {

    private static final UUID REGEL = UUID.randomUUID();
    private static final UUID ANLAGE = UUID.randomUUID();
    private static final UUID ALARM = UUID.randomUUID();
    private static final String BEZUG = "anlage:" + ANLAGE;
    private static final String BEDINGUNG =
            "{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"],\"dauer_s\":900,\"erholen_s\":300}";
    private static final Instant KONTAKT = Instant.parse("2026-12-02T14:01:00Z");
    private static final Instant TAUSCH = Instant.parse("2026-12-02T14:04:00Z");
    private static final Instant ERKANNT = Instant.parse("2026-12-31T15:05:00Z");
    private static final Instant AUSGELOEST = Instant.parse("2026-12-31T15:20:05Z");
    private static final String ANLASS_SATZ = "Seit 2.12., 15:01 Uhr: Die Wallbox kennt die neue Box noch nicht. "
            + "Tragen Sie in der Wallbox die Adresse der neuen Box ein.";

    private final UeberwachungRepository repo = mock(UeberwachungRepository.class);
    private final DeviceChargerStatusRepository chargers = mock(DeviceChargerStatusRepository.class);
    private final BenachrichtigungAusgang ausgang = mock(BenachrichtigungAusgang.class);
    private final UeberwachungsService dienst = new UeberwachungsService(repo, new WerteKatalog(),
            mock(ZustandWerteLeser.class), mock(EreignisWerteLeser.class), mock(AnlagenflussWerteLeser.class),
            mock(MessreiheWerteLeser.class), mock(MengeWerteLeser.class), mock(GeldWerteLeser.class),
            mock(KennzahlWerteLeser.class), mock(ZaehlungWerteLeser.class),
            new LadepunktWerteLeser(mock(OcppRepository.class), mock(VerbraucherService.class), chargers,
                    mock(KlopftAnSpeicher.class)),
            mock(ZugriffRepository.class), mock(PriceRepository.class), mock(PeakShavingRepository.class),
            mock(MessstelleRepository.class), mock(KennzahlService.class), mock(EnergiezielService.class));

    private static JsonNode json(String text) {
        try {
            return new ObjectMapper().readTree(text);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @BeforeEach
    void einrichten() {
        dienst.setAusgang(ausgang);
        when(repo.anlagenMitAngenommenerBox()).thenReturn(List.of());
        when(repo.anlagenMitDatenquelle()).thenReturn(List.of());
        when(repo.aktive()).thenReturn(List.of(new UeberwachungZeile(REGEL, null, 1, "Wallbox meldet sich nicht",
                "ladepunkt.wallbox_meldet_sich_nicht", json("{\"anlage\":\"" + ANLAGE + "\"}"), json(BEDINGUNG),
                "warnung", json("[{\"person\":\"sub\"}]"), "ab_werk", "system", null, null)));
        when(repo.alarmErzeugen(any(), any(), any(), any(), any(), anyBoolean(), any())).thenReturn(ALARM);
        alarmZeile(AUSGELOEST);
    }

    private static SiteChargingDto.ChargePointDto wallbox(String kennung, Instant kontakt, Instant tausch) {
        return new SiteChargingDto.ChargePointDto(UUID.randomUUID(), kennung, null, false, false, null, null, null,
                false, null, null, null, null, null, null, null, List.of(), null, null, kontakt, UUID.randomUUID(),
                tausch, List.of());
    }

    private void wallboxen(SiteChargingDto.ChargePointDto... punkte) {
        when(chargers.forSite(ANLAGE)).thenReturn(new SiteChargingDto(null, List.of(punkte), List.of()));
    }

    private void zeilenAnIrgendeinerBox(String... kennungen) {
        when(chargers.chargePointIdsOfSite(ANLAGE)).thenReturn(List.of(kennungen));
    }

    private AlarmZeile alarmZeile(Instant ausgeloest) {
        AlarmZeile zeile = new AlarmZeile(ALARM, "AL-2026-000004", REGEL, null, BEZUG,
                "ladepunkt.wallbox_meldet_sich_nicht", "warnung", ausgeloest, "aktiv", null, null, null, null, false,
                0, null, null);
        when(repo.alarm(ALARM)).thenReturn(Optional.of(zeile));
        return zeile;
    }

    private void instanz(String zustand, Instant seit, UUID offen) {
        when(repo.instanz(REGEL, BEZUG)).thenReturn(new InstanzZeile(zustand, seit, null, null, offen, null, null));
    }

    /** Löst aus (Wartezeit seit {@code erkannt} abgelaufen) und gibt den gespeicherten Wert beim Auslösen zurück. */
    private JsonNode ausloesen(Instant erkannt, Instant jetzt) {
        instanz("ausstehend", erkannt, null);
        alarmZeile(jetzt);
        dienst.lauf(jetzt);
        ArgumentCaptor<String> wert = ArgumentCaptor.forClass(String.class);
        verify(repo).alarmErzeugen(any(), eq(BEZUG), any(), eq(jetzt), wert.capture(), anyBoolean(), any());
        when(repo.textAngaben(List.of(ALARM))).thenReturn(Map.of(ALARM,
                new TextAngaben("ab_werk", "Wallbox meldet sich nicht", json(BEDINGUNG), json(wert.getValue()))));
        return json(wert.getValue());
    }

    private String mail(String anlass) {
        ArgumentCaptor<String> text = ArgumentCaptor.forClass(String.class);
        verify(ausgang).email(eq("alarm"), eq(ALARM), eq("sub"), eq(anlass), anyInt(), anyString(), text.capture(),
                any(), anyString(), any());
        return text.getValue();
    }

    @Test
    void dasPortalNenntDenLetztenKontaktMitTagUndKeinenRatZuStromUndSicherung() {
        wallboxen(wallbox("wallbox", KONTAKT, TAUSCH));
        ausloesen(ERKANNT, AUSGELOEST);

        MeldungsText text = new WerteKatalog().meldungsText();
        assertThat(text.ausgeloest(dienst.textEingabe(alarmZeile(AUSGELOEST)), AUSGELOEST).saetze())
                .containsExactly(ANLASS_SATZ);
    }

    @Test
    void dieMailBeginntBeimLetztenKontaktUndNenntNurDieUrsache() {
        Instant jetzt = KONTAKT.plus(Duration.ofHours(3));
        wallboxen(wallbox("wallbox", KONTAKT, TAUSCH));
        ausloesen(jetzt.minus(Duration.ofMinutes(15)), jetzt);

        assertThat(mail("ausgeloest")).startsWith("Seit 15:01 Uhr: Die Wallbox kennt die neue Box noch nicht. "
                + "Tragen Sie in der Wallbox die Adresse der neuen Box ein.\n\nAnsehen: ");
    }

    @Test
    void ohneGenannteUrsacheBleibtDerRatUndDerTagStehtDabei() {
        Instant jetzt = KONTAKT.plus(Duration.ofHours(20));
        wallboxen(wallbox("wallbox", KONTAKT, null));
        ausloesen(jetzt.minus(Duration.ofMinutes(15)), jetzt);

        assertThat(mail("ausgeloest")).startsWith("Seit gestern, 15:01 Uhr: ")
                .contains("Meist hat die Wallbox keinen Strom", "ihre Sicherung nicht ausgelöst hat");
    }

    @Test
    void einAusfallUeberEinenTagBeimErkennenStehtNurImPortal() {
        wallboxen(wallbox("wallbox", KONTAKT, TAUSCH));
        ausloesen(ERKANNT, AUSGELOEST);
        verifyNoInteractions(ausgang);

        // Auch die Rückkehr dieser Meldung geht an niemanden.
        instanz("erholend", AUSGELOEST.plusSeconds(3600), ALARM);
        wallboxen(wallbox("wallbox", AUSGELOEST.plusSeconds(3900), null));
        zeilenAnIrgendeinerBox("wallbox");
        dienst.lauf(AUSGELOEST.plusSeconds(3960));

        verify(repo).alarmWiederNormal(eq(ALARM), any(), eq(true));
        verifyNoInteractions(ausgang);
    }

    /** Die Meldung ist offen und die Erholdauer abgelaufen: was der Leser jetzt sieht, entscheidet. */
    private Instant offeneMeldungNachDerErholdauer() {
        Instant los = KONTAKT.plus(Duration.ofHours(3));
        wallboxen(wallbox("wallbox", KONTAKT, null));
        ausloesen(los.minus(Duration.ofMinutes(15)), los);
        org.mockito.Mockito.clearInvocations(ausgang);
        instanz("erholend", los.plusSeconds(600), ALARM);
        return los.plusSeconds(960);
    }

    @Test
    void wiederErreichbarNachEinerWirklichenMeldung() {
        Instant jetzt = offeneMeldungNachDerErholdauer();
        wallboxen(wallbox("wallbox", jetzt.minusSeconds(60), null));
        zeilenAnIrgendeinerBox("wallbox");

        dienst.lauf(jetzt);

        assertThat(mail("wieder_normal")).contains("ist die Wallbox wieder erreichbar");
    }

    /** Boxtausch: die neue Box führt die Wallbox noch nicht, ihre Zeile steht an der ausgebauten. */
    @Test
    void unbekannterKontaktHaeltDieMeldungOffen() {
        Instant jetzt = offeneMeldungNachDerErholdauer();
        wallboxen();
        zeilenAnIrgendeinerBox("wallbox");

        dienst.lauf(jetzt);

        verify(repo, never()).alarmWiederNormal(any(), any(), anyBoolean());
        verify(repo, never()).alarmSchliessenSichtVerloren(any(), any());
        verifyNoInteractions(ausgang);
    }

    @Test
    void eineEntfernteWallboxSchliesstDieMeldungOhneNachricht() {
        Instant jetzt = offeneMeldungNachDerErholdauer();
        wallboxen();
        zeilenAnIrgendeinerBox();

        dienst.lauf(jetzt);

        verify(repo).alarmSchliessenSichtVerloren(ALARM, jetzt);
        verify(repo, never()).alarmWiederNormal(any(), any(), anyBoolean());
        verifyNoInteractions(ausgang);
    }

    @Test
    void eineAndereErreichbareWallboxMeldetDieEntfernteNichtZurueck() {
        Instant jetzt = offeneMeldungNachDerErholdauer();
        wallboxen(wallbox("carport", jetzt.minusSeconds(60), null));
        zeilenAnIrgendeinerBox("carport");

        dienst.lauf(jetzt);

        verify(repo).alarmSchliessenSichtVerloren(ALARM, jetzt);
        verifyNoInteractions(ausgang);
    }
}
