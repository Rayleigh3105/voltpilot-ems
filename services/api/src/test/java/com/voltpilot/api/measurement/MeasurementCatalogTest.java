package com.voltpilot.api.measurement;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class MeasurementCatalogTest {

    private final MeasurementCatalog catalog = new MeasurementCatalog(new ObjectMapper());

    @Test
    void canonicalArtifactSupportsSearchFacetsAndSemanticHonesty() {
        var result = catalog.search("Batteriestrom", Set.of("hybrid_1p"), null, null,
                null, false, false, Set.of(), Map.of(), Set.of(), Map.of(), 0, 20);

        assertThat(result.catalogVersion()).isEqualTo("2027.01.01.1");
        assertThat(result.customPointActionLabel()).isEqualTo("Eigenen Messwert hinzufügen");
        assertThat(result.points()).isNotEmpty();
        assertThat(result.points()).allSatisfy(p -> {
            assertThat(p.family()).isEqualTo("hybrid_1p");
            assertThat(p.semanticStatus()).isIn("known", "vendor_label_only", "unknown");
            assertThat(p.retention().rawRetentionDays()).isEqualTo(90);
            assertThat(p.sourceUrl()).startsWith("https://");
            assertThat(p.sourceCommit()).isNotBlank();
        });
        assertThat(result.semanticStatuses()).extracting(MeasurementCatalog.Facet::value)
                .isNotEmpty();
    }

    @Test
    void selectorsAndUnitsAreSearchableAndRecordedFilterUsesCurrentSelection() {
        String key = "deye.hybrid_1p.battery.battery-current";
        var bySelector = catalog.search("holding:0x00bf", Set.of(), null, null, null,
                false, false, Set.of(), Map.of(key, 30), Set.of(key), Map.of(), 0, 10);
        assertThat(bySelector.points()).extracting(MeasurementCatalog.Point::pointKey)
                .contains(key);

        var recorded = catalog.search("", Set.of(), null, null, true,
                false, false, Set.of(), Map.of(key, 30), Set.of(key), Map.of(), 0, 10);
        assertThat(recorded.total()).isEqualTo(1);
        assertThat(recorded.points().get(0).selected()).isTrue();
        assertThat(recorded.points().get(0).selectedCadenceS()).isEqualTo(30);
    }

    @Test
    void selectedOnlyReturnsASelectedPointBeyondTheFirstCatalogPage() {
        String key = "deye.hybrid_3p.pv.pv2-voltage";
        var firstPage = catalog.search("", Set.of("hybrid_3p"), null, null, null,
                false, false, Set.of("hybrid_3p"), Map.of(key, 30), Set.of(key),
                Map.of(), 0, 250);
        assertThat(firstPage.total()).isGreaterThan(250);
        assertThat(firstPage.points()).extracting(MeasurementCatalog.Point::pointKey)
                .doesNotContain(key);

        var selected = catalog.search("", Set.of(), null, null, null,
                false, true, Set.of("hybrid_3p"), Map.of(key, 30), Set.of(key),
                Map.of(), 0, 250);
        assertThat(selected.total()).isEqualTo(1);
        assertThat(selected.points()).extracting(MeasurementCatalog.Point::pointKey)
                .containsExactly(key);
        assertThat(selected.points().get(0).selected()).isTrue();
    }

    /**
     * Der geräteseitige Summenwert-Assistent (Konzept vp-agg-konzept3-r8) braucht die
     * Katalog-Größe/Richtung JE ROHEM Register - nicht nur für die selektierten Messkanäle -,
     * damit sein Guard ehrlich sperren (kW ≠ kWh) und den Gen-Port-Haken (direction == null)
     * nur dort anbieten kann. Darum trägt {@link MeasurementCatalog.Point} quantity/direction
     * additiv, deckungsgleich mit der {@code semantik}-Map; ältere Clients ignorieren die Felder.
     */
    @Test
    void pointsCarryCatalogQuantityAndDirectionForTheSumValueGuard() {
        MeasurementCatalog.Point pv = catalog.resolve("deye.hybrid_3p.pv.pv1-power");
        assertThat(pv).isNotNull();
        assertThat(pv.quantity()).isEqualTo("active_power");
        assertThat(pv.direction()).isEqualTo("generation");

        // Der Gen-Port ist richtungslos (direction == null) - nur hier gilt der AP-08-Haken.
        MeasurementCatalog.Point genPort = catalog.resolve("deye.hybrid_1p.load.generator-power");
        assertThat(genPort).isNotNull();
        assertThat(genPort.quantity()).isEqualTo("active_power");
        assertThat(genPort.direction()).isNull();

        // Ein dynamischer Modul-Punkt trägt die Semantik seiner Vorlage über instantiate().
        MeasurementCatalog.Point modul = catalog.resolve("sunspec.model_160.module[7].dcwh");
        assertThat(modul).isNotNull();
        assertThat(modul.quantity()).isEqualTo("active_energy");
        assertThat(modul.direction()).isEqualTo("generation");

        // Die Point-Felder sind deckungsgleich mit der bestehenden semantik()-Map.
        for (MeasurementCatalog.Point p : List.of(pv, genPort, modul)) {
            assertThat(new MeasurementCatalog.Semantik(p.quantity(), p.direction()))
                    .isEqualTo(catalog.semantik(p.pointKey()));
        }
    }

    @Test
    void sunspecModel160InstancesResolvePerReportedModule() {
        var point = catalog.resolve("sunspec.model_160.module[7].dcw");

        assertThat(point).isNotNull();
        assertThat(point.pointKey()).isEqualTo("sunspec.model_160.module[7].dcw");
        assertThat(point.selector()).contains("module[7]");
        assertThat(point.retention().longTermCadenceS()).isEqualTo(300);
        assertThat(catalog.resolve("sunspec.model_160.module[999].dcw")).isNull();
    }

    /**
     * Zwei Stände: die api veröffentlicht und speichert weiter den LAUFZEITSTAND der Box (die
     * Palette lehnt jede fremde catalog_version ab); Größe und Richtung kommen aus dem
     * paketierten Inhaltsstand.
     */
    @Test
    void theBoxKeepsItsRuntimeVersionWhileTheContentVersionCarriesQuantityAndDirection() {
        // Seit dem Inhaltsstand 2026.10.26.1 (die dritte KACO-Plattform, seriell) weichen Laufzeit-
        // und Inhaltsstand wieder ab: ihr Lesepfad hat noch keinen generischen Mess-Runtime-Adapter.
        // 2026.12.07.1 brachte nur Cloud-Wissen (d_kanal 3); 2026.12.18.1 hebt beide Stände wieder gleich (Messeingänge);
        // 2026.12.18.2 bringt nur neue Takt-Vorschläge des Erzeuger-Registerbilds (default_cadence_s ist Cloud-Vorgabe);
        // 2026.12.22.1 hebt beide Stände wieder gleich (Gerätestörungen: Huawei Alarm 1 bis 3, Device status),
        // 2026.12.23.1 ebenso (Biogas-Bild), 2027.01.01.1 ebenso (Wind-Bild).
        assertThat(catalog.version()).isEqualTo("2027.01.01.1");
        assertThat(catalog.inhaltsstand()).isEqualTo("2027.01.01.1");

        assertThat(catalog.semantik("sunspec.model_203.totwhimp"))
                .isEqualTo(new MeasurementCatalog.Semantik("active_energy", "import"));
        assertThat(catalog.semantik("sunspec.model_203.w"))
                .isEqualTo(new MeasurementCatalog.Semantik("active_power", "import_export"));
        assertThat(catalog.semantik("sunspec.model_160.module[7].dcwh"))
                .isEqualTo(new MeasurementCatalog.Semantik("active_energy", "generation"));
        assertThat(catalog.semantik("goe.api_v2.eto")).as("Wh heißt Wirkenergie, go-e nennt keine Richtung")
                .isEqualTo(new MeasurementCatalog.Semantik("active_energy", null));
        assertThat(catalog.semantik("goe.api_v2.amp"))
                .isEqualTo(new MeasurementCatalog.Semantik(null, null));
        assertThat(catalog.semantik("gibt.es.nicht")).isNull();
    }

    @Test
    void herstellerGenauigkeitBleibtCloudOnlyUndTrifftModellvarianten() {
        var karte = catalog.herstellerGenauigkeit("WAGO", "750-494/000-001 (5 A)");
        assertThat(karte).isNotNull();
        assertThat(karte.modell()).isEqualTo("750-494");
        assertThat(karte.zustand()).isEqualTo("belegt");
        assertThat(karte.wert()).isEqualTo("± 0,5 %");
        assertThat(karte.bezug()).isEqualTo("Messbereichsendwert der Wirkleistung");
        assertThat(karte.sourceSha256()).matches("^[0-9a-f]{64}$");

        var zaehler = catalog.herstellerGenauigkeit("wago", "879-3020");
        assertThat(zaehler).isNotNull();
        assertThat(zaehler.modell()).isEqualTo("879-30xx");
        assertThat(zaehler.klasse()).isEqualTo("MID");
        assertThat(catalog.herstellerGenauigkeit("WAGO", "879-3100")).isNull();
        assertThat(catalog.herstellerGenauigkeit("anderer Hersteller", "750-494")).isNull();
        assertThat(catalog.version()).isEqualTo("2027.01.01.1");
    }

    /**
     * Die Einheit eines OCPP-Messwerts steht nicht im Katalog, sondern im konkreten Schlüssel der Reihe —
     * die Station nennt sie je SampledValue. Ohne genannte Einheit ({@code unit[none]}) und an der Vorlage
     * bleibt sie unbekannt; jeder andere Punkt behält die Katalog-Einheit, auch eine ohne.
     */
    @Test
    void einOcppZaehlerNenntDieEinheitSeinesSchluessels() {
        String vorlage = "ocpp.1_6.metervalues.energy.active.import.register.context[*].format[*].phase[*]"
                + ".location[*].unit[*]";
        String reihe = "ocpp.1_6.metervalues.energy.active.import.register.context[sample-periodic].format[raw]"
                + ".phase[none].location[outlet]";
        assertThat(catalog.resolve(vorlage).unit()).as("der Katalog selbst nennt keine").isNull();
        assertThat(catalog.einheit(reihe + ".unit[wh]")).isEqualTo("Wh");
        assertThat(catalog.einheit(reihe + ".unit[kwh]")).isEqualTo("kWh");
        assertThat(catalog.einheit(reihe.replace(".active.", ".reactive.") + ".unit[kvarh]")).isEqualTo("kvarh");
        assertThat(catalog.einheit(reihe + ".unit[none]")).as("nie der OCPP-Vorgabewert Wh geraten").isNull();
        assertThat(catalog.einheit(reihe + ".unit[gibt-es-nicht]")).isNull();
        assertThat(catalog.einheit(vorlage)).isNull();

        assertThat(catalog.einheit("sunspec.model_203.totwhimp")).isEqualTo("Wh");
        assertThat(catalog.einheit("kaco_http.energy-total")).as("seit Laufzeitstand 2026.09.23.2 ohne Faktor im Namen")
                .isEqualTo("kWh");
        assertThat(catalog.einheit("goe.api_v2.eto")).as("go-e nennt „measured in Wh“").isEqualTo("Wh");
        assertThat(catalog.einheit("goe.api_v2.amp")).isNull();
        assertThat(catalog.einheit("gibt.es.nicht[wh].unit[wh]")).isNull();
    }

    /**
     * UEMS AP-05 IP-6b: die WAGO-Karten gehen mit dem Laufzeitstand 2026.09.23.3 an die Box — die api bietet
     * sie in Suche und Auswahl an und veröffentlicht diesen Stand. Wirksam mit dem Box-Release: eine Box mit
     * älterer Palette lehnt jede Mess-Konfiguration dieses Standes ab (unsupported_catalog).
     */
    @Test
    void wagoCardsAreOfferedWithTheRuntimeVersionThatReachesTheBox() throws Exception {
        JsonNode paket;
        try (InputStream in = getClass().getResourceAsStream(
                "/measurementcatalog/measurement-point-catalog-" + catalog.inhaltsstand() + ".json")) {
            paket = new ObjectMapper().readTree(in);
        }
        long wago = 0;
        for (JsonNode p : paket.path("points")) {
            if (p.path("family").asText().startsWith("wago.")) {
                wago++;
            }
        }
        assertThat(wago).as("27 Punkte je Karte im Inhaltsstand").isEqualTo(54);

        // kaco_serial (Powador-Altgeräte, seriell): noch kein generischer Mess-Runtime-Adapter.
        assertThat(catalog.familienNochNichtAnDerBox()).containsExactly("kaco_serial");
        assertThat(catalog.families()).contains("wago.pm494", "wago.pm495", "voltpilot.erzeuger_registerbild_v1");
        assertThat(catalog.resolve("wago.pm495.karte[*].energy_import_total")).isNotNull();
        assertThat(catalog.search("", Set.of("wago.pm494", "wago.pm495"), null, null, null, false, false,
                Set.of("wago.pm494", "wago.pm495"), Map.of(), Set.of(), Map.of(), 0, 250).total()).isPositive();
        assertThat(catalog.version()).isEqualTo("2027.01.01.1");
    }

    /**
     * Biogas-Bild v1 (docs/contracts/v2/biogas-bild.md §15): die Familie geht mit dem Laufzeitstand 2026.12.23.1 an
     * die Box, die api bietet ihre Punkte an und löst einen konkreten Block-Schlüssel auf seine Vorlage auf.
     */
    @Test
    void biogasImageIsOfferedWithTheRuntimeVersionThatReachesTheBox() {
        assertThat(catalog.version()).isEqualTo("2027.01.01.1");
        assertThat(catalog.families()).contains("voltpilot.biogas_bild_v1");
        assertThat(catalog.familienNochNichtAnDerBox()).doesNotContain("voltpilot.biogas_bild_v1");

        var methan = catalog.resolve("biogas.gas.methan");
        assertThat(methan.sourceKind()).isEqualTo("biogas_bild");
        assertThat(methan.address().path("base").asInt()).isEqualTo(3000);
        assertThat(methan.address().path("offset_words").asInt()).as("Register 3010").isEqualTo(10);
        assertThat(methan.minCadenceS()).isEqualTo(60);

        var behaelter = catalog.resolve("biogas.b[2].temperatur");
        assertThat(behaelter.pointKey()).isEqualTo("biogas.b[2].temperatur");
        assertThat(behaelter.address().path("offset_words").asText())
                .as("Behälter 2 Temperatur: Register 3030 + 8 + 1 = 3000 + 22 + 2 * 8 + 1").isEqualTo("22+index*8+1");
        assertThat(behaelter.unit()).isEqualTo("°C");
        assertThat(behaelter.dynamic()).isFalse();

        assertThat(catalog.search("", Set.of("voltpilot.biogas_bild_v1"), null, null, null, false, false,
                Set.of("voltpilot.biogas_bild_v1"), Map.of(), Set.of(), Map.of(), 0, 250).total()).isEqualTo(35);
    }

    /**
     * Auftrag „Wind im Vertrag“: die api bietet die Punkte des Wind-Bilds mit dem Laufzeitstand an, der sie an die
     * Box bringt, und löst ein konkretes Windrad auf seine Vorlage auf (wind-bild.md §11).
     */
    @Test
    void windImageIsOfferedWithTheRuntimeVersionThatReachesTheBox() {
        assertThat(catalog.familienNochNichtAnDerBox()).doesNotContain("voltpilot.wind_bild_v1");
        var zustand = catalog.resolve("wind.rad[3].zustand");
        assertThat(zustand.sourceKind()).isEqualTo("wind_bild");
        assertThat(zustand.address().path("base").asInt()).isEqualTo(4000);
        assertThat(zustand.address().path("offset_words").asText()).isEqualTo("14+index*16+5");
        assertThat(catalog.search("", Set.of("voltpilot.wind_bild_v1"), null, null, null, false, false,
                Set.of("voltpilot.wind_bild_v1"), Map.of(), Set.of(), Map.of(), 0, 250).total()).isEqualTo(13);
    }

    @Test void missingOrUnknownFamilyIsNamedInsteadOfAnUnexplainedEmptyCatalog() {
        var missing = catalog.search(null, Set.of(), null, null, null, true, false,
                Set.of(), Map.of(), Set.of(), Map.of(), 0, 250);
        assertThat(missing.total()).isZero();
        assertThat(missing.availabilityReason()).isEqualTo("registerfamilie_nicht_zugeordnet");
        var available = catalog.search(null, Set.of(), null, null, null, true, false,
                Set.of("hybrid_3p"), Map.of(), Set.of(), Map.of(), 0, 250);
        assertThat(available.total()).isGreaterThan(250);
        assertThat(available.availabilityReason()).isNull();
    }
}
