package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.flows.FlowActivationService;
import com.voltpilot.api.modul.ModulBuchungRepository.Kunde;
import com.voltpilot.api.profile.AnwendungKatalog;
import com.voltpilot.api.repo.FlowRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * Die Frage "darf dieser Kunde das?" (VOE-156, Teil modul-sperre): Basis und Modul entscheiden, die sieben Rechte nach
 * Ziel entscheiden am Gerät, nie am Paket bleibt offen, und mit ausgeschalteter Durchsetzung ändert sich nichts. Die
 * Erwartungen stammen aus dem Auftrag (Heizstab über Shelly und Wallbox: Basis Zuhause; Speicher: Speicher-Fahrplan;
 * Erzeuger: Erzeuger und Vermarktung; sonst Weitere Geräte und Regeln). Rein; läuft ohne Docker.
 */
class ModulSperreTest {

    private static final ModulKatalog KATALOG = new ModulKatalog(new ObjectMapper());
    private static final UUID ZUHAUSE = UUID.randomUUID();
    private static final UUID INDUSTRIE = UUID.randomUUID();

    private final ModulBuchungRepository buchungen = mock(ModulBuchungRepository.class);

    private ModulSperre sperre(boolean an) {
        return new ModulSperre(KATALOG, buchungen, new ModulProperties(an),
                Clock.fixed(Instant.parse("2026-12-18T10:00:00Z"), ZoneOffset.UTC));
    }

    private void kunde(UUID id, String segment, String... gebucht) {
        when(buchungen.kunde(org.mockito.ArgumentMatchers.eq(id), any(LocalDate.class)))
                .thenReturn(Optional.of(new Kunde(segment, Set.of(gebucht), Set.of(gebucht), Map.of())));
    }

    @Test
    void zuhauseSteuertHeizstabUndWallboxOhneBuchung() {
        kunde(ZUHAUSE, "B2C");
        ModulSperre s = sperre(true);
        assertThat(s.darfSteuern(ZUHAUSE, ZielArt.HEIZSTAB)).isTrue();
        assertThat(s.darfSteuern(ZUHAUSE, ZielArt.WALLBOX)).isTrue();
    }

    @Test
    void zuhauseBrauchtFuerAlleAnderenZieleDasModulDerRegel() {
        kunde(ZUHAUSE, "B2C");
        ModulSperre s = sperre(true);
        assertThat(s.fehlendesModulFuer(ZUHAUSE, ZielArt.SPEICHER)).contains("speicher-fahrplan");
        assertThat(s.fehlendesModulFuer(ZUHAUSE, ZielArt.ERZEUGER)).contains("erzeuger-vermarktung");
        assertThat(s.fehlendesModulFuer(ZUHAUSE, ZielArt.ANDERES)).contains("weitere-geraete-regeln");
    }

    @Test
    void industrieBrauchtAuchFuerDenHeizstabEinModulUndFuerDieWallboxDenLadepark() {
        kunde(INDUSTRIE, "CI");
        ModulSperre s = sperre(true);
        assertThat(s.fehlendesModulFuer(INDUSTRIE, ZielArt.HEIZSTAB)).contains("weitere-geraete-regeln");
        assertThat(s.fehlendesModulFuer(INDUSTRIE, ZielArt.WALLBOX)).contains("ladepark");
    }

    @Test
    void einGebuchtesModulOeffnetNurSeineZiele() {
        kunde(ZUHAUSE, "B2C", "speicher-fahrplan");
        ModulSperre s = sperre(true);
        assertThat(s.darfSteuern(ZUHAUSE, ZielArt.SPEICHER)).isTrue();
        assertThat(s.darfSteuern(ZUHAUSE, ZielArt.ERZEUGER)).isFalse();
        assertThat(s.darfSteuern(ZUHAUSE, ZielArt.ANDERES)).isFalse();
    }

    @Test
    void dieFuenfMeldungenDerBasisLaufenOhneBuchungJedeAndereBrauchtIhrModul() {
        kunde(INDUSTRIE, "CI");
        ModulSperre s = sperre(true);
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "box.erreichbar")).isTrue();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "datenquelle.liefert_daten")).isTrue();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "ladepunkt.wallbox_meldet_sich_nicht")).isTrue();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "pv.wechselrichter_liefert_nichts")).isTrue();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "geraet.meldet_stoerung")).isTrue();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "pv.unter_erwartung")).as("bleibt bei Alarme").isFalse();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "biogas.motor_steht")).isTrue();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "biogas.sammelstoerung")).as("bleibt im Modul").isFalse();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "anlage.preis.jetzt")).isFalse();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "ladepunkt.ziel_wird_knapp")).isFalse();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "ab_werk", "anlage.netz.lastspitze_laufend")).isFalse();
    }

    @Test
    void eigeneUeberwachungenBrauchenAlarmeAuchWennDieWertartZurBasisGehoert() {
        kunde(INDUSTRIE, "CI");
        kunde(ZUHAUSE, "B2C", "speicher-fahrplan");
        ModulSperre s = sperre(true);
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "eigen", "box.erreichbar")).isFalse();
        assertThat(s.ueberwachungLaeuft(INDUSTRIE, "steuerung", "anlage.pv.leistung")).isFalse();
        // Zuhause kann Alarme nicht buchen: seine eigenen Überwachungen ruhen, bis es sie dort gibt.
        assertThat(s.ueberwachungLaeuft(ZUHAUSE, "eigen", "anlage.pv.leistung")).isFalse();
        assertThat(s.ueberwachungLaeuft(ZUHAUSE, "ab_werk", "anlage.preis.jetzt")).isTrue();
    }

    @Test
    void einGebuchtesAlarmeOeffnetDieEigenenUeberwachungen() {
        kunde(INDUSTRIE, "CI", "alarme");
        assertThat(sperre(true).ueberwachungLaeuft(INDUSTRIE, "eigen", "anlage.pv.leistung")).isTrue();
    }

    @Test
    void ohneDurchsetzungLaeuftJedeUeberwachung() {
        kunde(INDUSTRIE, "CI");
        assertThat(sperre(false).ueberwachungLaeuft(INDUSTRIE, "eigen", "anlage.pv.leistung")).isTrue();
        assertThat(sperre(false).ueberwachungLaeuft(INDUSTRIE, "ab_werk", "anlage.preis.jetzt")).isTrue();
    }

    @Test
    void nieAmPaketDasAnhaltenVonHandAberAuchSchutzgrenzeUndExport() {
        kunde(INDUSTRIE, "CI");
        ModulSperre s = sperre(true);
        assertThat(s.darfSteuern(INDUSTRIE, ZielArt.IMMER)).isTrue();
        for (String recht : new String[] {"steuerung.anhalten_fortsetzen", "grenze.eintragen", "netzanschluss.verwalten",
                "export.standort",
                "export.unternehmen", "komponente.loeschen", "aufzeichnungen.loeschen"}) {
            assertThat(KATALOG.zuordnungDesRechts(recht).orElseThrow()).as(recht).isIn("immer", "basis");
            assertThat(s.fehlendesModul(INDUSTRIE, new String[] {recht}, ZielArt.ANDERES)).as(recht).isEmpty();
        }
    }

    @Test
    void einRechtEinesModulsBrauchtDasModulUnabhaengigVomZiel() {
        kunde(ZUHAUSE, "B2C");
        ModulSperre s = sperre(true);
        String recht = KATALOG.rechte().entrySet().stream().filter(e -> e.getValue().equals("ladepark"))
                .map(java.util.Map.Entry::getKey).findFirst().orElseThrow();
        assertThat(s.fehlendesModul(ZUHAUSE, new String[] {recht}, ZielArt.IMMER)).contains("ladepark");
    }

    @Test
    void mehrereRechteEinesGenuegt() {
        kunde(ZUHAUSE, "B2C");
        ModulSperre s = sperre(true);
        String basis = KATALOG.rechte().entrySet().stream().filter(e -> e.getValue().equals("basis"))
                .map(java.util.Map.Entry::getKey).findFirst().orElseThrow();
        assertThat(s.fehlendesModul(ZUHAUSE, new String[] {"betriebsweise.aendern", basis}, ZielArt.ANDERES)).isEmpty();
    }

    @Test
    void einBeendetesModulSperrtDenSteuerwegAberDerVerlaufBleibtLesbar() {
        when(buchungen.kunde(any(UUID.class), any(LocalDate.class)))
                .thenReturn(Optional.of(new Kunde("B2C", Set.of(), Set.of("messstellen-berichte"), Map.of())));
        ModulSperre s = sperre(true);
        assertThat(s.fehlendesModulLesen(ZUHAUSE, "messstellen-berichte", false)).contains("messstellen-berichte");
        assertThat(s.fehlendesModulLesen(ZUHAUSE, "messstellen-berichte", true)).isEmpty();
        assertThat(s.fehlendesModulLesen(ZUHAUSE, "ladepark", true)).contains("ladepark");
    }

    @Test
    void eineAnwendungBrauchtDasModulDesKatalogs() {
        kunde(ZUHAUSE, "B2C");
        ModulSperre s = sperre(true);
        assertThat(s.fehlendesModulAnwendung(ZUHAUSE, "monitoring")).isEmpty();
        assertThat(s.fehlendesModulAnwendung(ZUHAUSE, "ueberschuss")).as("Heizstab und Wallbox: Basis").isEmpty();
        assertThat(s.fehlendesModulAnwendung(ZUHAUSE, "speicher-fahrplan")).contains("speicher-fahrplan");
        assertThat(s.fehlendesModulAnwendung(ZUHAUSE, "lastspitzenkappung")).contains("lastspitzen");
        assertThat(s.fehlendesModulAnwendung(ZUHAUSE, "atypische-netznutzung")).contains("weitere-geraete-regeln");
        kunde(INDUSTRIE, "CI");
        s.vergessen();
        assertThat(s.fehlendesModulAnwendung(INDUSTRIE, "ueberschuss")).contains("weitere-geraete-regeln");
    }

    /** Ein Flow mit dem Strategie-Knoten einer Anwendung folgt deren Modul, jede andere Regel dem Regel-Modul. */
    @Test
    void einFlowImSollSatzFolgtDemModulSeinerAnwendung() {
        kunde(ZUHAUSE, "B2C", "speicher-fahrplan");
        FlowActivationService flows = new FlowActivationService(null, null, null, null, null, null, null,
                new ObjectMapper(), false, null);
        flows.setModulSperre(sperre(true), null);
        ReflectionTestUtils.invokeMethod(flows, "setAnwendungen", new AnwendungKatalog(new ObjectMapper()));

        assertThat(traegt(flows, "vp.strategy.market")).as("gebucht").isTrue();
        assertThat(traegt(flows, "vp.strategy.peakshaving")).as("Lastspitzen fehlt").isFalse();
        assertThat(traegt(flows, "vp.consumer.reactive")).as("eigene Regel").isFalse();
    }

    private static boolean traegt(FlowActivationService flows, String knoten) {
        FlowRepository.FlowVersionRow row = new FlowRepository.FlowVersionRow(UUID.randomUUID(), 1, UUID.randomUUID(),
                "Regel", "edge", "active", "{\"nodes\":[{\"id\":\"n\",\"type\":\"" + knoten + "\"}]}", null,
                "{}", null, null, null, null);
        return ReflectionTestUtils.invokeMethod(flows, "paketTraegt", ZUHAUSE, row, Map.<UUID, ZielArt>of());
    }

    @Test
    void pruefeSteuernWirftDenModulFehler() {
        kunde(ZUHAUSE, "B2C");
        assertThatThrownBy(() -> sperre(true).pruefeSteuern(ZUHAUSE, ZielArt.SPEICHER))
                .isInstanceOf(ModulNichtGebucht.class);
    }

    @Test
    void ausgeschaltetErlaubtAllesUndLiestDieBuchungNicht() {
        ModulSperre s = sperre(false);
        for (ZielArt art : ZielArt.values()) {
            assertThat(s.darfSteuern(ZUHAUSE, art)).as(art.name()).isTrue();
        }
        assertThat(s.gebucht(ZUHAUSE, "ladepark")).isTrue();
        assertThat(s.warGebucht(ZUHAUSE, "ladepark")).isTrue();
        assertThat(s.fehlendesModulLesen(ZUHAUSE, "ladepark", false)).isEmpty();
        assertThat(s.fehlendesModul(ZUHAUSE, new String[] {"betriebsweise.aendern"}, null)).isEmpty();
        verifyNoInteractions(buchungen);
    }

    @Test
    void unbekannterKundeUndLesefehlerHaltenKeinenSteuerwegAn() {
        when(buchungen.kunde(any(UUID.class), any(LocalDate.class))).thenReturn(Optional.empty());
        assertThat(sperre(true).darfSteuern(UUID.randomUUID(), ZielArt.SPEICHER)).isTrue();

        ModulBuchungRepository kaputt = mock(ModulBuchungRepository.class);
        when(kaputt.kunde(any(UUID.class), any(LocalDate.class))).thenThrow(new IllegalStateException("db weg"));
        ModulSperre s = new ModulSperre(KATALOG, kaputt, new ModulProperties(true), Clock.systemUTC());
        assertThat(s.darfSteuern(ZUHAUSE, ZielArt.SPEICHER)).as("noch kein Stand: erlaubt").isTrue();
    }

    @Test
    void derStandWirdEineMinuteGehaltenUndNachVergessenNeuGelesen() {
        kunde(ZUHAUSE, "B2C");
        ModulSperre s = sperre(true);
        s.darfSteuern(ZUHAUSE, ZielArt.SPEICHER);
        s.darfSteuern(ZUHAUSE, ZielArt.SPEICHER);
        verify(buchungen, org.mockito.Mockito.times(1)).kunde(any(UUID.class), any(LocalDate.class));
        s.vergessen();
        s.darfSteuern(ZUHAUSE, ZielArt.SPEICHER);
        verify(buchungen, org.mockito.Mockito.times(2)).kunde(any(UUID.class), any(LocalDate.class));
    }

    @Test
    void jederEntitaetstypDesKatalogsHatSeineZielart() throws Exception {
        // Die Typen kommen aus dem Katalog, nicht aus diesem Test: ein neuer Typ fällt hier auf, bis er eingeordnet ist.
        Map<String, ZielArt> erwartet = new HashMap<>(Map.of(
                "heating-rod", ZielArt.HEIZSTAB, "wallbox", ZielArt.WALLBOX, "ev-charger", ZielArt.WALLBOX,
                "battery-hybrid", ZielArt.SPEICHER, "producer", ZielArt.ERZEUGER, "anlagensteuerung", ZielArt.ERZEUGER));
        for (String anderes : List.of("grid-meter", "house-load", "heat-pump-sgready", "pump", "generic-load",
                "sub-meter", "io-module", "modbus-generic", "modbus-device", "modbus-load", "fuehler")) {
            erwartet.put(anderes, ZielArt.ANDERES);
        }
        List<String> katalog = new ArrayList<>();
        try (var in = getClass().getResourceAsStream("/entitytypes/catalog.json")) {
            new ObjectMapper().readTree(in).path("types").forEach(t -> katalog.add(t.path("type").asText()));
        }
        assertThat(katalog).containsExactlyInAnyOrderElementsOf(erwartet.keySet());
        erwartet.forEach((typ, art) -> assertThat(ZielArt.ausEntitaetstyp(typ)).as(typ).isEqualTo(art));
    }

}
