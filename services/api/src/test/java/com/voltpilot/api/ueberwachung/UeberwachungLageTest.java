package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.repo.PeakShavingRepository;
import com.voltpilot.api.repo.PriceRepository;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.InstanzZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.uems.EnergiezielService;
import com.voltpilot.api.uems.KennzahlService;
import com.voltpilot.api.uems.MessstelleRepository;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * Warnungen, solange Werte nur unterwegs sind oder es an VoltPilot liegt (Konzept „Live zuerst, der Rest kommt nach“,
 * E3 = A): nur die falschen schweigen, ein offener Alarm bleibt offen, und was die Box selbst meldet, kommt durch.
 * Jede Regel steht hier auf {@code ausstehend} nach Ablauf ihrer Dauer: ohne die Lage löste sie sofort aus.
 */
class UeberwachungLageTest {

    private static final UUID REGEL = UUID.randomUUID();
    private static final UUID ANLAGE = UUID.randomUUID();
    private static final String BEZUG = "anlage:" + ANLAGE;
    private static final Instant JETZT = Instant.parse("2026-12-12T08:33:00Z");
    private static final String SCHWELLE = "{\"art\":\"ueber\",\"schwelle\":50,\"dauer_s\":300,\"erholen_s\":300}";

    private final UeberwachungRepository repo = mock(UeberwachungRepository.class);
    private final ZustandWerteLeser zustand = mock(ZustandWerteLeser.class);
    private final AnlagenflussWerteLeser fluss = mock(AnlagenflussWerteLeser.class);
    private final MessreiheWerteLeser messreihe = mock(MessreiheWerteLeser.class);
    private final LadepunktWerteLeser ladepunkt = mock(LadepunktWerteLeser.class);
    private final ErzeugerWerteLeser erzeuger = mock(ErzeugerWerteLeser.class);
    private final LageDienst lage = mock(LageDienst.class);
    private final UeberwachungsService dienst = new UeberwachungsService(repo, new WerteKatalog(), zustand,
            mock(EreignisWerteLeser.class), fluss, messreihe, mock(MengeWerteLeser.class), mock(GeldWerteLeser.class),
            mock(KennzahlWerteLeser.class), mock(ZaehlungWerteLeser.class), ladepunkt, mock(ZugriffRepository.class),
            mock(PriceRepository.class), mock(PeakShavingRepository.class), mock(MessstelleRepository.class),
            mock(KennzahlService.class), mock(EnergiezielService.class));
    private final List<String> geschrieben = new ArrayList<>();

    @BeforeEach
    void einrichten() {
        dienst.setAusgang(mock(BenachrichtigungAusgang.class));
        dienst.setErzeugerLeser(erzeuger);
        dienst.setLage(lage);
        when(repo.anlagenMitAngenommenerBox()).thenReturn(List.of());
        when(repo.anlagenMitDatenquelle()).thenReturn(List.of());
        when(repo.alarmErzeugen(any(), any(), any(), any(), any(), anyBoolean(), any())).thenReturn(UUID.randomUUID());
        when(repo.alarm(any())).thenReturn(java.util.Optional.empty());
        org.mockito.Mockito.doAnswer(a -> geschrieben.add(a.getArgument(2))).when(repo)
                .instanzSpeichern(any(), anyString(), anyString(), any(), any(), any(), any(), any());
    }

    private static JsonNode json(String text) {
        try {
            return new ObjectMapper().readTree(text);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private void regel(String wertart, String bedingung, String zustandDerInstanz) {
        regel(wertart, "{\"anlage\":\"" + ANLAGE + "\"}", BEZUG, bedingung, zustandDerInstanz);
    }

    private void regel(String wertart, String bezug, String kennung, String bedingung, String zustandDerInstanz) {
        when(repo.aktive()).thenReturn(List.of(new UeberwachungZeile(REGEL, null, 1, "Regel", wertart, json(bezug),
                json(bedingung), "warnung", json("[]"), "eigen", "sub", null, null)));
        when(repo.instanz(REGEL, kennung)).thenReturn(new InstanzZeile(zustandDerInstanz, JETZT.minusSeconds(3600),
                null, null, "aktiv".equals(zustandDerInstanz) ? UUID.randomUUID() : null, null, null));
    }

    private void kommtDurch() {
        verify(repo).alarmErzeugen(any(), any(), any(), any(), any(), anyBoolean(), any());
    }

    private void schweigt() {
        verify(repo, never()).alarmErzeugen(any(), any(), any(), any(), any(), anyBoolean(), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"anlage.netz.leistung", "anlage.pv.leistung", "anlage.speicher.leistung",
            "anlage.speicher.ladestand", "anlage.verbrauch.leistung", "anlage.netz.lastspitze_laufend"})
    void eineSchwelleRechnetNichtMitStundenaltenWerten(String wertart) {
        regel(wertart, SCHWELLE, "ausstehend");
        when(fluss.lese(any(), any(), any())).thenReturn(WerteLeser.Lesung.zahl(80d, "kW", JETZT));
        when(lage.werteUnterwegs(ANLAGE)).thenReturn(true);

        dienst.lauf(JETZT);
        schweigt();

        when(lage.werteUnterwegs(ANLAGE)).thenReturn(false);
        dienst.lauf(JETZT);
        kommtDurch();
    }

    /** Ein alter Wert unter der Schwelle sagt nicht, dass es vorbei ist. */
    @Test
    void einOffenerAlarmBleibtOffenBisEinWertVonJetztDaIst() {
        regel("anlage.netz.leistung", SCHWELLE, "aktiv");
        when(fluss.lese(any(), any(), any())).thenReturn(WerteLeser.Lesung.zahl(1d, "kW", JETZT));
        when(lage.werteUnterwegs(ANLAGE)).thenReturn(true);

        dienst.lauf(JETZT);
        assertThat(geschrieben).isEmpty();

        when(lage.werteUnterwegs(ANLAGE)).thenReturn(false);
        dienst.lauf(JETZT);
        assertThat(geschrieben).containsExactly("erholend");
    }

    /** Wallboxen meldet der Herzschlag, Preise die Börse: beides ist auch beim Nachliefern von jetzt. */
    @ParameterizedTest
    @ValueSource(strings = {"anlage.ladepunkte.leistung", "anlage.preis.jetzt"})
    void wasNichtAusDerMesskettKommtUrteiltWeiter(String wertart) {
        regel(wertart, SCHWELLE, "ausstehend");
        when(fluss.lese(any(), any(), any())).thenReturn(WerteLeser.Lesung.zahl(80d, "kW", JETZT));
        when(lage.werteUnterwegs(ANLAGE)).thenReturn(true);

        dienst.lauf(JETZT);

        kommtDurch();
    }

    @Test
    void derMesswertEinesGeraetsMeldetBeimNachliefernKeineFehlendenDaten() {
        UUID komponente = UUID.randomUUID();
        regel("geraet.messwert", "{\"komponente\":\"" + komponente + "\",\"kanal\":\"power_kw\"}",
                WerteLeser.Bezug.komponente(komponente, "power_kw").kennung(),
                "{\"art\":\"keine_daten\",\"dauer_s\":300,\"erholen_s\":300}", "ausstehend");
        when(repo.anlageDerKomponente(komponente)).thenReturn(ANLAGE);
        when(messreihe.lese(any(), any(), any())).thenReturn(WerteLeser.Lesung.unbekannt());
        when(lage.werteUnterwegs(ANLAGE)).thenReturn(true);

        dienst.lauf(JETZT);
        schweigt();

        when(lage.werteUnterwegs(ANLAGE)).thenReturn(false);
        dienst.lauf(JETZT);
        kommtDurch();
    }

    /** „Anlagensteuerung liefert keine aktuellen Werte“ nannte am 12.12.2026 die falsche Ursache. */
    @Test
    void dieAnlagensteuerungGiltNichtAlsStummWaehrendIhreWerteUnterwegsSind() {
        regel("erzeuger.daten_veraltet",
                "{\"art\":\"zustand\",\"ziel\":[\"veraltet\"],\"dauer_s\":300,\"erholen_s\":300}", "ausstehend");
        when(erzeuger.lese(any(), any(), any(), any()))
                .thenReturn(WerteLeser.Lesung.zustand("veraltet", JETZT, "keine aktuellen Werte"));
        when(lage.liefertNach(ANLAGE)).thenReturn(true);

        dienst.lauf(JETZT);
        schweigt();

        when(lage.liefertNach(ANLAGE)).thenReturn(false);
        dienst.lauf(JETZT);
        kommtDurch();
    }

    @Test
    void beiEinerStoerungVonUnsHeisstEsNichtDieBoxMeldeSichNicht() {
        regel("box.erreichbar",
                "{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"],\"dauer_s\":900,\"erholen_s\":300}", "ausstehend");
        when(zustand.lese(any(), any(), any())).thenReturn(WerteLeser.Lesung.zustand("nicht_erreichbar", JETZT));
        when(lage.boxUrteilOffen()).thenReturn(true);

        dienst.lauf(JETZT);
        schweigt();

        when(lage.boxUrteilOffen()).thenReturn(false);
        dienst.lauf(JETZT);
        kommtDurch();
    }

    /** Dass die Box schweigt, stimmt auch dann, wenn ihre Werte seit Stunden alt sind. */
    @ParameterizedTest
    @CsvSource({
        "box.erreichbar, nicht_erreichbar",
        "datenquelle.liefert_daten, stale",
    })
    void wasDieBoxUeberSichSelbstSagtBleibtEineWarnung(String wertart, String ziel) {
        regel(wertart, "{\"art\":\"zustand\",\"ziel\":[\"" + ziel + "\"],\"dauer_s\":300,\"erholen_s\":300}",
                "ausstehend");
        when(zustand.lese(any(), any(), any())).thenReturn(WerteLeser.Lesung.zustand(ziel, JETZT));
        when(lage.werteUnterwegs(ANLAGE)).thenReturn(true);
        when(lage.liefertNach(ANLAGE)).thenReturn(true);

        dienst.lauf(JETZT);

        kommtDurch();
    }

    @Test
    void dieWallboxWirdBeiEinerStoerungVonUnsNichtBeschuldigt() {
        regel("ladepunkt.wallbox_meldet_sich_nicht",
                "{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"],\"dauer_s\":300,\"erholen_s\":300}", "ausstehend");
        when(ladepunkt.lese(any(), any(), any())).thenReturn(WerteLeser.Lesung.zustand("nicht_erreichbar", JETZT));
        when(lage.boxUrteilOffen()).thenReturn(true);

        dienst.lauf(JETZT);

        schweigt();
        verify(repo).instanzSpeichern(eq(REGEL), eq(BEZUG), eq("normal"), any(), any(), any(), any(), any());
    }
}
