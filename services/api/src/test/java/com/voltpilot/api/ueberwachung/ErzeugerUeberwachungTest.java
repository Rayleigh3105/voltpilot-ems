package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.ArgumentMatchers.notNull;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Fassung;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Jungster;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.repo.PriceRepository;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.AlarmZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.InstanzZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.uems.GeraetRepository.Teil;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * Die Erzeuger-Vorlagen (UEMS EZ-11) als Wertefolgen durch den ECHTEN Zustandsautomaten der Überwachung: auslösen
 * erst nach der Dauer, keine zweite Meldung solange der Alarm steht, veraltete Werte halten ihn statt zu entwarnen,
 * Entwarnung nach der Erholdauer, Versand auf allen vier Wegen ({@code quelle = alarm}, damit der Zusteller die
 * Ruhezeiten anwendet) - und je Einheit eine eigene, gebündelte Meldung. Ohne Datenbank: die Instanzen leben in einer
 * Map, das Bild der Steuerung in {@link #bild}. Die Auswertung selbst prüft {@link ErzeugerAlarmeTest}.
 */
class ErzeugerUeberwachungTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final UUID REGEL = UUID.randomUUID();
    private static final UUID ANLAGE = UUID.randomUUID();
    private static final UUID GERAET = UUID.randomUUID();
    private static final UUID KOMPONENTE = UUID.randomUUID();
    private static final Instant T0 = Instant.parse("2026-10-21T12:00:00Z");
    private final Map<UUID, JsonNode> werteBeimAusloesen = new HashMap<>();

    private final UeberwachungRepository repo = mock(UeberwachungRepository.class);
    private final AnlagensteuerungRepository steuerungen = mock(AnlagensteuerungRepository.class);
    private final com.voltpilot.api.erzeuger.KoppelbildRepository koppel =
            mock(com.voltpilot.api.erzeuger.KoppelbildRepository.class);
    private final BenachrichtigungAusgang ausgang = mock(BenachrichtigungAusgang.class);
    private final UeberwachungsService dienst = new UeberwachungsService(repo, new WerteKatalog(),
            mock(ZustandWerteLeser.class), mock(EreignisWerteLeser.class), mock(AnlagenflussWerteLeser.class),
            mock(MessreiheWerteLeser.class), mock(MengeWerteLeser.class), mock(GeldWerteLeser.class),
            mock(KennzahlWerteLeser.class), mock(ZaehlungWerteLeser.class), mock(LadepunktWerteLeser.class),
            mock(ZugriffRepository.class),
            mock(PriceRepository.class), mock(com.voltpilot.api.repo.PeakShavingRepository.class),
            mock(com.voltpilot.api.uems.MessstelleRepository.class), mock(com.voltpilot.api.uems.KennzahlService.class),
            mock(com.voltpilot.api.uems.EnergiezielService.class));

    /** Das Bild der Steuerung: Punktschlüssel → Rohwert. Jeder Wert ist 5 s vor dem Takt gemessen, außer die Box liefert nicht. */
    private final Map<String, Long> bild = new HashMap<>();
    private Instant takt = T0;
    /** Ab diesem Zeitpunkt kommen keine neuen Werte mehr (Lücke); {@code null} = die Box liefert. */
    private Instant liefertBis;
    private final Map<String, InstanzZeile> instanzen = new HashMap<>();
    private final List<UUID> alarme = new ArrayList<>();
    private final Map<UUID, AlarmZeile> alarmZeilen = new HashMap<>();

    ErzeugerUeberwachungTest() {
        dienst.setAusgang(ausgang);
        dienst.setErzeugerLeser(new ErzeugerWerteLeser(steuerungen, koppel));
        when(repo.anlageName(ANLAGE)).thenReturn("Gore");
        when(repo.offeneAlarmeAufAnlage(any(), any())).thenReturn(java.util.List.of());
        when(repo.instanz(eq(REGEL), anyString()))
                .thenAnswer(a -> instanzen.getOrDefault(a.<String>getArgument(1), InstanzZeile.NEU));
        doAnswer(a -> {
            instanzen.put(a.getArgument(1), new InstanzZeile(a.getArgument(2), a.getArgument(3), null,
                    a.getArgument(5), a.getArgument(6), a.getArgument(7), null));
            return null;
        }).when(repo).instanzSpeichern(eq(REGEL), anyString(), anyString(), any(), any(), any(), any(), any());
        when(repo.alarmErzeugen(any(), anyString(), any(), any(), any(), anyBoolean(), any())).thenAnswer(a -> {
            UUID id = UUID.randomUUID();
            alarme.add(id);
            alarmZeilen.put(id, new AlarmZeile(id, "A-2026-" + alarme.size(), REGEL, null, a.getArgument(1),
                    "erzeuger", "warnung", takt, "aktiv", null, null, null, null, false, 0, null, null));
            // Kunden-Alarmierung P1: der Wert beim Auslösen trägt den Text auch der Entwarnung.
            werteBeimAusloesen.put(id, a.getArgument(4) == null ? null : json(a.<String>getArgument(4)));
            return id;
        });
        when(repo.textAngaben(any())).thenAnswer(a -> {
            Map<UUID, UeberwachungRepository.TextAngaben> out = new HashMap<>();
            for (UUID id : a.<java.util.Collection<UUID>>getArgument(0)) {
                out.put(id, new UeberwachungRepository.TextAngaben("eigen", null, null, werteBeimAusloesen.get(id)));
            }
            return out;
        });
        when(repo.alarm(any())).thenAnswer(a -> Optional.ofNullable(alarmZeilen.get(a.<UUID>getArgument(0))));

        Steuerung s = new Steuerung(GERAET, ANLAGE, "G-1", "G-1", "PFC200", "WAGO", "750-8212", T0.minusSeconds(86400),
                KOMPONENTE, UUID.randomUUID(), "Q-1", "10.0.0.5:502", 1);
        when(steuerungen.steuerungen(ANLAGE)).thenReturn(List.of(s));
        when(steuerungen.steuerung(GERAET)).thenReturn(Optional.of(s));
        when(steuerungen.fassung(GERAET)).thenReturn(Optional.of(new Fassung(UUID.randomUUID(), "erzeuger", 0, 4,
                "big", 2, "bhkw", 1L, "[]", 120, null, T0.minusSeconds(86400))));
        when(steuerungen.einheiten(GERAET)).thenReturn(List.of(einheit(1, "Motor 1"), einheit(2, "Motor 2")));
        when(steuerungen.juengste(any(), eq(KOMPONENTE), any())).thenAnswer(a -> {
            List<String> keys = a.getArgument(2);
            Instant gemessen = (liefertBis == null ? takt : liefertBis).minusSeconds(5);
            return keys.stream().map(k -> bild.containsKey(k)
                    ? new Jungster(k, gemessen, BigDecimal.valueOf(bild.get(k)), "good")
                    : new Jungster(k, null, null, null)).toList();
        });
    }

    private static Teil einheit(int teNr, String name) {
        return new Teil(UUID.randomUUID(), GERAET, Teil.ERZEUGUNGSEINHEIT, null, name, null, null,
                T0.minusSeconds(86400), null, teNr, "bhkw_motor", BigDecimal.valueOf(500), null, null);
    }

    /** Ein Motor, wie der Assistent ihn aus dem Bild anlegt: ohne Bezeichnung, mit dem Typ, den das Bild nennt. */
    private static Teil einheitOhneBezeichnung(int teNr) {
        return new Teil(UUID.randomUUID(), GERAET, Teil.ERZEUGUNGSEINHEIT, null, null, "MAN E0836LE", null,
                T0.minusSeconds(86400), null, teNr, "bhkw_motor", BigDecimal.valueOf(500), null, "MAN E0836LE");
    }

    private static JsonNode json(String text) {
        try {
            return JSON.readTree(text);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private void regel(String wertart, String bedingung) {
        when(repo.aktive()).thenReturn(List.of(new UeberwachungZeile(REGEL, null, 1, null, wertart,
                json("{\"anlage\":\"" + ANLAGE + "\"}"), json(bedingung), "warnung", json("[{\"person\":\"sub-mo\"}]"),
                "eigen", "sub-mo", null, null)));
    }

    /** Die Regel, wie das Anlegen sie aus der Vorlage vorbelegt (Katalog `vorlage`). */
    private void vorlage(String wertart) {
        WerteKatalog.Eintrag e = new WerteKatalog().eintrag(wertart);
        regel(wertart, UeberwachungAnlegenService.vorlageAnwenden(e,
                (com.fasterxml.jackson.databind.node.ObjectNode) json("{\"art\":\"zustand\"}")).toString());
    }

    private void lauf(long sekundenSeitT0) {
        takt = T0.plusSeconds(sekundenSeitT0);
        dienst.lauf(takt);
    }

    private void folgtNicht() {
        bild.put("erzeuger.wirkung.quelle_p", 1L);
        bild.put("erzeuger.wirkung.p_grenze_w", 600_000L);
        bild.put("erzeuger.a.p_erzeugung_w", 700_000L);
        bild.put("erzeuger.a.p_installiert_kw", 1000L);
    }

    private void verifyVersand(String anlass, int mal) {
        verify(ausgang, times(mal)).email(eq("alarm"), any(), eq("sub-mo"), eq(anlass), eq(0), anyString(),
                anyString(), any(), eq("warnung"), any());
        verify(ausgang, times(mal)).webpush(eq("alarm"), any(), eq("sub-mo"), eq(anlass), eq(0), anyString(),
                anyString(), any(), eq("warnung"), any());
        verify(ausgang, times(mal)).webhook(eq("alarm"), any(), eq("sub-mo"), eq(anlass), eq(0), anyString(),
                anyString(), any(), eq("warnung"), any());
        verify(ausgang, times(mal)).telegram(eq("alarm"), any(), eq("sub-mo"), eq(anlass), eq(0), anyString(),
                anyString(), any(), eq("warnung"), any());
    }

    /** „Leistung begrenzen“: die Grenze von Hand ist die Quelle 0 der Steuerung, „Anlage folgt nicht“ kennt sie nicht. */
    @Test
    void grenzeVonHandNichtEingehaltenNenntMotorUndWertUndEntwarntNachDemAufheben() {
        var grenzen = mock(com.voltpilot.api.erzeuger.LeistungsgrenzeRepository.class);
        ErzeugerWerteLeser leser = new ErzeugerWerteLeser(steuerungen, koppel);
        leser.setGrenzen(grenzen);
        dienst.setErzeugerLeser(leser);
        when(grenzen.juengste(KOMPONENTE)).thenReturn(Optional.of(new com.voltpilot.api.erzeuger
                .LeistungsgrenzeRepository.Grenze(UUID.randomUUID(), ANLAGE, GERAET, KOMPONENTE, new BigDecimal("600"),
                        new BigDecimal("1000"), T0.minusSeconds(60), "sub-mo", "Mo", null, null, null, null, 0, null)));
        bild.put("erzeuger.a.p_installiert_kw", 1000L);
        bild.put("erzeuger.a.p_erzeugung_w", 640_000L);
        regel("erzeuger.grenze_von_hand",
                "{\"art\":\"zustand\",\"ziel\":[\"folgt_nicht\"],\"dauer_s\":300,\"erholen_s\":300}");
        lauf(0);
        lauf(600);
        assertThat(alarme).as("40 kW darüber liegen in der Toleranz von 5 %").isEmpty();

        bild.put("erzeuger.a.p_erzeugung_w", 700_000L);
        lauf(900);
        lauf(1200);
        assertThat(alarme).hasSize(1);
        ArgumentCaptor<String> inhalt = ArgumentCaptor.forClass(String.class);
        verify(ausgang).email(eq("alarm"), any(), any(), eq("ausgeloest"), anyInt(),
                eq("Gore: Grenze von Hand wird nicht eingehalten"), inhalt.capture(), any(), any(), isNull());
        assertThat(inhalt.getValue().replace('\u00a0', ' '))
                .contains("Der Motor läuft mit 700,0 kW, von Hand sind höchstens 600,0 kW gesetzt.");

        when(grenzen.juengste(KOMPONENTE)).thenReturn(Optional.empty());
        lauf(1500);
        lauf(1800);
        verifyVersand("wieder_normal", 1);
    }

    @Test
    void anlageFolgtNichtLoestNachDerDauerEinmalAusHaeltBeiVeraltetenWertenUndEntwarntNachDerErholdauer() {
        vorlage("erzeuger.anlage_folgt_nicht");
        folgtNicht();

        lauf(0); // normal → ausstehend
        lauf(285); // Dauer (300 s) läuft noch
        assertThat(alarme).isEmpty();
        lauf(300); // ausgelöst
        assertThat(alarme).hasSize(1);
        verifyVersand("ausgeloest", 1);
        ArgumentCaptor<String> betreff = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> inhalt = ArgumentCaptor.forClass(String.class);
        verify(ausgang).email(eq("alarm"), any(), any(), eq("ausgeloest"), anyInt(), betreff.capture(),
                inhalt.capture(), any(), any(), isNull());
        assertThat(betreff.getValue()).isEqualTo("Gore: Anlage folgt der Vorgabe nicht");
        assertThat(inhalt.getValue()).startsWith("Seit 14:00 Uhr: Die Anlage erzeugt 100,0 kW mehr als die wirksame "
                + "Grenze erlaubt").contains("/#/meldungen?meldung=A-2026-1").endsWith("Meldung A-2026-1\n");

        lauf(600); // weiter erfüllt: keine zweite Meldung
        liefertBis = takt; // die Box liefert nicht mehr: die Werte veralten
        lauf(900);
        lauf(1500);
        assertThat(instanzen.get("anlage:" + ANLAGE).zustand()).isEqualTo("aktiv"); // Unbekannt entwarnt nicht
        verify(repo, never()).alarmWiederNormal(any(), any(), anyBoolean());

        liefertBis = null;
        bild.put("erzeuger.a.p_erzeugung_w", 590_000L); // folgt wieder
        lauf(1515); // aktiv → erholend
        lauf(1700); // Erholdauer (300 s) läuft noch
        verify(repo, never()).alarmWiederNormal(any(), any(), anyBoolean());
        lauf(1815);
        verify(repo).alarmWiederNormal(alarme.get(0), T0.plusSeconds(1815), true);
        verifyVersand("ausgeloest", 1);
        verifyVersand("wieder_normal", 1);
        verify(ausgang).email(eq("alarm"), any(), any(), eq("wieder_normal"), anyInt(), betreff.capture(),
                inhalt.capture(), any(), any(), isNull());
        assertThat(betreff.getValue()).isEqualTo("Gore: Anlage folgt der Vorgabe wieder");
        assertThat(inhalt.getValue()).startsWith("Seit 14:25 Uhr folgt die Anlage wieder der Vorgabe.\n"
                + "Das dauerte 25 Minuten.\n");
        assertThat(alarme).hasSize(1);
    }

    @Test
    void einRueckfallVorDerDauerLoestNichtsAus() {
        vorlage("erzeuger.anlage_folgt_nicht");
        folgtNicht();
        lauf(0);
        lauf(200);
        bild.put("erzeuger.a.p_erzeugung_w", 600_000L);
        lauf(215); // ausstehend → normal
        folgtNicht();
        lauf(230); // beginnt von vorn
        lauf(500);
        assertThat(alarme).isEmpty();
        lauf(530);
        assertThat(alarme).hasSize(1);
    }

    @Test
    void fernsteuerungNichtBereitMeldetJeEinheitGebuendeltMitGrund() {
        vorlage("erzeuger.fernsteuerung_nicht_bereit");
        bild.put("erzeuger.dv.d_kanal", 1L);
        bild.put("erzeuger.te[1].t_bits", 0b0111L); // bereit
        bild.put("erzeuger.te[2].t_bits", 0b0011L | (1L << 7)); // nicht bereit, Wartung

        lauf(0);
        lauf(300);

        assertThat(alarme).hasSize(1);
        verify(repo).alarmErzeugen(any(), eq("einheit:" + GERAET + ";te=2"), any(), any(), any(), anyBoolean(),
                any());
        verify(repo, never()).alarmErzeugen(any(), eq("einheit:" + GERAET + ";te=1"), any(), any(), any(),
                anyBoolean(), any());
        ArgumentCaptor<String> inhalt = ArgumentCaptor.forClass(String.class);
        // je Einheit = eine Auswahl: mit Bündel-Schlüssel, damit mehrere Einheiten in EINER Nachricht ankommen
        verify(ausgang).email(eq("alarm"), any(), any(), eq("ausgeloest"), anyInt(), anyString(), inhalt.capture(),
                any(), any(), notNull());
        assertThat(inhalt.getValue()).startsWith("Seit ")
                .contains("Motor 2 ist nicht bereit für den Direktvermarkter. Grund: Wartung.");
    }

    /**
     * Fehlerbehebung (Meldung nannte den Motor nach dem Typ aus dem Bild): zwei Motoren gleichen Typs ohne
     * Bezeichnung. Die Meldung nennt den nicht bereiten so wie seine Motorzeile im Portal („Motor 2“), nicht nach dem
     * Typ aus dem Bild, der beide gleich nennen würde.
     */
    @Test
    void fernsteuerungNichtBereitNenntEinenMotorOhneBezeichnungWieDasPortal() {
        when(steuerungen.einheiten(GERAET)).thenReturn(List.of(einheitOhneBezeichnung(1), einheitOhneBezeichnung(2)));
        vorlage("erzeuger.fernsteuerung_nicht_bereit");
        bild.put("erzeuger.dv.d_kanal", 1L);
        bild.put("erzeuger.te[1].t_bits", 0b0111L);
        bild.put("erzeuger.te[2].t_bits", 0b0011L | (1L << 7));

        lauf(0);
        lauf(300);

        ArgumentCaptor<String> inhalt = ArgumentCaptor.forClass(String.class);
        verify(ausgang).email(eq("alarm"), any(), any(), eq("ausgeloest"), anyInt(), anyString(), inhalt.capture(),
                any(), any(), notNull());
        assertThat(inhalt.getValue()).contains("Motor 2 ist nicht bereit für den Direktvermarkter. Grund: Wartung.")
                .doesNotContain("MAN E0836LE");
    }

    @Test
    void ohneDirektvermarkterKanalMeldetFernsteuerungNichts() {
        vorlage("erzeuger.fernsteuerung_nicht_bereit");
        bild.put("erzeuger.dv.d_kanal", 0L);
        bild.put("erzeuger.te[1].t_bits", 0L);
        bild.put("erzeuger.te[2].t_bits", 0L);
        lauf(0);
        lauf(900);
        assertThat(alarme).isEmpty();
    }

    @Test
    void netzbetreiberAbschaltungMeldetImNaechstenTakt() {
        vorlage("erzeuger.netzbetreiber_abgeschaltet");
        bild.put("erzeuger.wirkung.quelle_p", 1L);
        bild.put("erzeuger.nb.n_bits", 0b1011L); // Not-Aus des Netzbetreibers
        lauf(0);
        lauf(15);
        assertThat(alarme).hasSize(1);
        verifyVersand("ausgeloest", 1);
    }

    @Test
    void fernwirkVerbindungWegErstNachZehnMinutenUndNurBeiFernwirktechnik() {
        vorlage("erzeuger.fernwirk_verbindung_weg");
        bild.put("erzeuger.nb.n_kanal", 3L);
        bild.put("erzeuger.nb.n_bits", 0b0001L);
        lauf(0);
        lauf(585);
        assertThat(alarme).isEmpty();
        lauf(600);
        assertThat(alarme).hasSize(1);
    }

    @Test
    void datenVeraltetMeldetEineLueckeNachDerDauer() {
        vorlage("erzeuger.daten_veraltet");
        bild.put("erzeuger.a.a_gueltig", 8L);
        bild.put("erzeuger.nb.n_kanal", 3L);
        bild.put("erzeuger.dv.d_kanal", 1L);
        bild.put("erzeuger.wirkung.quelle_p", 0L);
        bild.put("erzeuger.te[1].t_art", 2L);
        bild.put("erzeuger.te[2].t_art", 2L);
        lauf(0);
        assertThat(instanzen.get("anlage:" + ANLAGE)).isNull(); // aktuell: nichts zu speichern
        liefertBis = takt;
        lauf(60); // noch innerhalb der 120 s
        lauf(130); // veraltet → ausstehend
        lauf(420);
        assertThat(alarme).isEmpty();
        lauf(430);
        assertThat(alarme).hasSize(1);
        verifyVersand("ausgeloest", 1);
    }

    @Test
    void programmstandVeraltetMeldetErstNach24StundenHaeltBeiVeraltetenWertenUndEntwarnt() {
        vorlage("erzeuger.programmstand_veraltet");
        bild.put("erzeuger.kopf.programmstand", 2608L); // Soll: Bibliothek 26.10 (die Fassung nennt keinen)

        lauf(0); // aelter → ausstehend
        lauf(86_385); // die 24 h laufen noch
        assertThat(alarme).isEmpty();
        lauf(86_400);
        assertThat(alarme).hasSize(1);
        verifyVersand("ausgeloest", 1);
        ArgumentCaptor<String> betreff = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> inhalt = ArgumentCaptor.forClass(String.class);
        verify(ausgang).email(eq("alarm"), any(), any(), eq("ausgeloest"), anyInt(), betreff.capture(),
                inhalt.capture(), any(), any(), isNull());
        assertThat(betreff.getValue()).isEqualTo("Gore: Programmstand veraltet");
        assertThat(inhalt.getValue()).startsWith("Seit gestern, 14:00 Uhr: Die Anlagensteuerung fährt den "
                + "Programmstand 26.08, erwartet ist 26.10 (Stand der VoltPilot-Bibliothek).\n")
                .endsWith("Meldung A-2026-1\n");

        liefertBis = takt; // die Box liefert nicht mehr
        lauf(87_000);
        assertThat(instanzen.get("anlage:" + ANLAGE).zustand()).isEqualTo("aktiv"); // Unbekannt entwarnt nicht

        liefertBis = null;
        bild.put("erzeuger.kopf.programmstand", 2610L); // SPS-Programm aktualisiert
        lauf(87_015); // aktiv → erholend
        verify(repo, never()).alarmWiederNormal(any(), any(), anyBoolean());
        lauf(87_315);
        verify(repo).alarmWiederNormal(alarme.get(0), T0.plusSeconds(87_315), true);
        verifyVersand("wieder_normal", 1);
        verify(ausgang).email(eq("alarm"), any(), any(), eq("wieder_normal"), anyInt(), betreff.capture(),
                inhalt.capture(), any(), any(), isNull());
        assertThat(betreff.getValue()).isEqualTo("Gore: Programmstand aktuell");
        assertThat(inhalt.getValue()).startsWith("Seit 14:10 Uhr läuft der erwartete Programmstand.\n");
        assertThat(alarme).hasSize(1);
    }

    @Test
    void einAktuellerProgrammstandMeldetNichts() {
        vorlage("erzeuger.programmstand_veraltet");
        bild.put("erzeuger.kopf.programmstand", 2610L);
        lauf(0);
        lauf(90_000);
        assertThat(alarme).isEmpty();
    }

    /** Der Koppelbild-Stand, wie die Box ihn zuletzt meldete (5 s vor dem Takt, außer die Box liefert nicht). */
    private void koppelStand(String lage, int freigegeben) {
        when(koppel.aktiveAnzahl(GERAET)).thenReturn(freigegeben);
        when(koppel.juengsterStand(KOMPONENTE)).thenAnswer(a -> Optional.of(new com.voltpilot.api.erzeuger
                .KoppelbildRepository.StandZeile(UUID.randomUUID(), KOMPONENTE,
                        "{\"lage\":\"" + lage + "\",\"bibliothek\":\"1.0\",\"plaetze\":[]}",
                        (liefertBis == null ? takt : liefertBis).minusSeconds(5))));
    }

    @Test
    void steuerungNimmtWuenscheNichtAnMeldetNachFuenfMinutenHaeltBeimSchweigenUndEntwarnt() {
        vorlage("erzeuger.koppel_nimmt_nicht_an");
        koppelStand("keine_antwort", 1);

        lauf(0);
        lauf(285);
        assertThat(alarme).isEmpty();
        lauf(300);
        assertThat(alarme).hasSize(1);
        verifyVersand("ausgeloest", 1);
        ArgumentCaptor<String> betreff = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> inhalt = ArgumentCaptor.forClass(String.class);
        verify(ausgang).email(eq("alarm"), any(), any(), eq("ausgeloest"), anyInt(), betreff.capture(),
                inhalt.capture(), any(), any(), isNull());
        assertThat(betreff.getValue()).isEqualTo("Gore: Steuerung nimmt Wünsche nicht an");
        assertThat(inhalt.getValue()).startsWith("Seit 14:00 Uhr: Die Steuerung nimmt die Wünsche der Box nicht an: "
                + "die Steuerung antwortet der Box nicht.\n");

        liefertBis = takt; // die Box schweigt
        lauf(900);
        assertThat(instanzen.get("anlage:" + ANLAGE).zustand()).isEqualTo("aktiv"); // Unbekannt entwarnt nicht

        liefertBis = null;
        koppelStand("bereit", 1);
        lauf(915);
        lauf(1215);
        verify(repo).alarmWiederNormal(alarme.get(0), T0.plusSeconds(1215), true);
        verifyVersand("wieder_normal", 1);
    }

    @Test
    void ohneFreigegebenenStellplatzMeldetDieAnnahmeNichts() {
        vorlage("erzeuger.koppel_nimmt_nicht_an");
        koppelStand("keine_antwort", 0);
        lauf(0);
        lauf(900);
        assertThat(alarme).isEmpty();
    }

    @Test
    void zweiterSchreiberMeldetNachEinerMinute() {
        vorlage("erzeuger.zweiter_schreiber");
        koppelStand("zweiter_schreiber", 1);
        lauf(0);
        lauf(45);
        assertThat(alarme).isEmpty();
        lauf(60);
        assertThat(alarme).hasSize(1);
        verifyVersand("ausgeloest", 1);
    }

    @Test
    void ohneAnlagensteuerungRuhtDieVorlage() {
        vorlage("erzeuger.anlage_folgt_nicht");
        when(steuerungen.steuerungen(ANLAGE)).thenReturn(List.of());
        folgtNicht();
        lauf(0);
        lauf(900);
        assertThat(alarme).isEmpty();
        assertThat(instanzen).isEmpty();
    }
}
