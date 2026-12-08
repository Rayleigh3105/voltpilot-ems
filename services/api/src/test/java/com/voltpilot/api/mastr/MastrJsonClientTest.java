package com.voltpilot.api.mastr;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.math.BigDecimal;
import java.net.URI;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Offline tests of the keyless JSON source against the VERBATIM-recorded
 * public-backend responses (fixtures recorded 2026-07-02), plus the two hard
 * guards against the backend's silently-ignored-filter failure mode.
 */
class MastrJsonClientTest {

    private static final URI BASE = URI.create(
            "https://www.marktstammdatenregister.de/MaStR/Einheit/EinheitJson/"
                    + "GetErweiterteOeffentlicheEinheitStromerzeugung");

    @Test
    void lookupUriUsesTheExactKendoFilterSyntax() {
        MastrJsonClient client = new MastrJsonClient(null, BASE);
        assertThat(client.lookupUri("SEE966831669444").toString())
                .isEqualTo(BASE + "?sort=InbetriebnahmeDatum-desc&page=1&pageSize=1"
                        + "&filter=MaStR-Nr.+der+Einheit%7Eeq%7E%27SEE966831669444%27");
    }

    @Test
    void parsesTheRecordedPvRecord() throws Exception {
        MastrUnit unit = client("json_pv_SEE966831669444.json").fetchUnit("SEE966831669444");

        assertThat(unit.kind()).isEqualTo(MastrUnit.Kind.SOLAR);
        assertThat(unit.grossPowerKw()).isEqualByComparingTo(new BigDecimal("6.05"));
        assertThat(unit.netPowerKw()).isEqualByComparingTo(new BigDecimal("6.0"));
        assertThat(unit.moduleCount()).isEqualTo(13);
        assertThat(unit.azimuthCatalogId()).isEqualTo(699);
        assertThat(unit.tiltCatalogId()).isEqualTo(809);
        assertThat(unit.commissionedOn()).isEqualTo(LocalDate.of(2026, 7, 1));
        assertThat(unit.plantTypeLabel()).isEqualTo("Gebäudesolaranlage");
        assertThat(unit.operatingStatus()).isEqualTo("In Betrieb");
        assertThat(unit.postalCode()).isEqualTo("89150");
        assertThat(unit.city()).isEqualTo("Laichingen");
        assertThat(unit.name()).isEqualTo("PV Anlage");
        // Masked / not present for residential units and on this backend:
        assertThat(unit.storageCapacityKwh()).isNull();
        assertThat(unit.chargePowerKw()).isNull();
        assertThat(unit.linkedUnitNumber()).isNull();
    }

    @Test
    void parsesTheRecordedStorageRecord() throws Exception {
        MastrUnit unit = client("json_storage_SEE972142227037.json").fetchUnit("SEE972142227037");

        assertThat(unit.kind()).isEqualTo(MastrUnit.Kind.STORAGE);
        assertThat(unit.storageCapacityKwh()).isEqualByComparingTo(new BigDecimal("12.8"));
        assertThat(unit.grossPowerKw()).isEqualByComparingTo(new BigDecimal("8.76"));
        assertThat(unit.batteryTechnologyId()).isEqualTo(727);
        assertThat(unit.postalCode()).isEqualTo("79674");
        assertThat(unit.city()).isEqualTo("Todtnau");
        // No charging-power field on this backend - stays null, the service
        // layer assumes symmetric and says so.
        assertThat(unit.chargePowerKw()).isNull();
    }

    @Test
    void zeroResultsIsNotFound() {
        RegistryLookupException e = catchThrowableOfType(
                () -> clientWithBody("{\"Data\":[],\"Total\":0}").fetchUnit("SEE000000000000"),
                RegistryLookupException.class);
        assertThat(e.reason()).isEqualTo(RegistryLookupException.Reason.NOT_FOUND);
        assertThat(e.getMessage()).contains("keine Einheit");
    }

    @Test
    void aBiogasUnitIsAnErzeugerNeverSolar() throws Exception {
        // Konzept Anlagenarten P6: before, every non-storage unit became SOLAR (a 100 kW CHP as 100 kWp PV).
        String body = "{\"Data\":[{\"MaStRNummer\":\"SEE900000000001\",\"EnergietraegerName\":\"Biomasse\","
                + "\"EinheitName\":\"BHKW Hof\",\"Bruttoleistung\":100.0,\"AnzahlSolarModule\":13,"
                + "\"HauptausrichtungSolarModule\":699,\"ArtDerSolaranlageBezeichnung\":\"Gebäudesolaranlage\"}],"
                + "\"Total\":1}";
        MastrUnit unit = clientWithBody(body).fetchUnit("SEE900000000001");

        assertThat(unit.kind()).isEqualTo(MastrUnit.Kind.ERZEUGER);
        assertThat(unit.plantTypeLabel()).isEqualTo("Biomasse");
        assertThat(unit.grossPowerKw()).isEqualByComparingTo(new BigDecimal("100.0"));
        // No PV field leaks onto a non-solar unit.
        assertThat(unit.moduleCount()).isNull();
        assertThat(unit.azimuthCatalogId()).isNull();
    }

    @Test
    void theEnergietraegerDecidesTheKind() {
        assertThat(MastrJsonClient.kindAusEnergietraeger("Solare Strahlungsenergie")).isEqualTo(MastrUnit.Kind.SOLAR);
        assertThat(MastrJsonClient.kindAusEnergietraeger("Speicher")).isEqualTo(MastrUnit.Kind.STORAGE);
        assertThat(MastrJsonClient.kindAusEnergietraeger("Wind")).isEqualTo(MastrUnit.Kind.ERZEUGER);
        assertThat(MastrJsonClient.kindAusEnergietraeger("Wasser")).isEqualTo(MastrUnit.Kind.ERZEUGER);
        assertThat(MastrJsonClient.kindAusEnergietraeger("Erdgas")).isEqualTo(MastrUnit.Kind.ERZEUGER);
        // Unknown is not solar.
        assertThat(MastrJsonClient.kindAusEnergietraeger(null)).isEqualTo(MastrUnit.Kind.ERZEUGER);
    }

    @Test
    void hugeResultSetMeansTheFilterWasIgnoredAndNothingIsTrusted() {
        // A misspelled filter column silently returns the FULL result set
        // (verified live); the guard must refuse rather than show unit #1.
        String body = "{\"Data\":[{\"MaStRNummer\":\"SEE111111111111\","
                + "\"EnergietraegerName\":\"Solare Strahlungsenergie\"}],\"Total\":6262962}";
        RegistryLookupException e = catchThrowableOfType(
                () -> clientWithBody(body).fetchUnit("SEE966831669444"),
                RegistryLookupException.class);
        assertThat(e.reason()).isEqualTo(RegistryLookupException.Reason.UNAVAILABLE);
    }

    @Test
    void echoMismatchIsRefused() {
        String body = "{\"Data\":[{\"MaStRNummer\":\"SEE999999999999\","
                + "\"EnergietraegerName\":\"Solare Strahlungsenergie\"}],\"Total\":1}";
        RegistryLookupException e = catchThrowableOfType(
                () -> clientWithBody(body).fetchUnit("SEE966831669444"),
                RegistryLookupException.class);
        assertThat(e.reason()).isEqualTo(RegistryLookupException.Reason.UNAVAILABLE);
    }

    @Test
    void httpErrorIsUnavailableGerman() {
        MastrJsonClient client = new MastrJsonClient(
                new MastrSoapClientTest.RecordingHttp(
                        List.of(new MastrHttp.Response(503, "maintenance"))), BASE);
        RegistryLookupException e = catchThrowableOfType(
                () -> client.fetchUnit("SEE966831669444"), RegistryLookupException.class);
        assertThat(e.reason()).isEqualTo(RegistryLookupException.Reason.UNAVAILABLE);
        assertThat(e.getMessage()).contains("nicht erreichbar");
    }

    // ---- S2: Lokations-Suche --------------------------------------------------

    @Test
    void locationLookupUriUsesTheExactKendoFilterSyntax() {
        MastrJsonClient client = new MastrJsonClient(null, BASE);
        assertThat(client.locationLookupUri("SEL926735321862").toString())
                .isEqualTo(BASE + "?sort=InbetriebnahmeDatum-asc&page=1&pageSize=50"
                        + "&filter=MaStR-Nr.+der+Lokation%7Eeq%7E%27SEL926735321862%27");
    }

    @Test
    void fetchUnitsAtLocationReturnsEveryUnitSharingTheLocation() throws Exception {
        String body = "{\"Data\":["
                + "{\"MaStRNummer\":\"SEE966831669444\",\"LokationMastrNr\":\"SEL926735321862\","
                + "\"EnergietraegerName\":\"Solare Strahlungsenergie\",\"Bruttoleistung\":8.4},"
                + "{\"MaStRNummer\":\"SEE912345678901\",\"LokationMastrNr\":\"SEL926735321862\","
                + "\"EnergietraegerName\":\"Speicher\",\"Bruttoleistung\":6.3}"
                + "],\"Total\":2}";
        List<MastrUnit> units = clientWithBody(body).fetchUnitsAtLocation("SEL926735321862");

        assertThat(units).hasSize(2);
        assertThat(units.get(0).unitNumber()).isEqualTo("SEE966831669444");
        assertThat(units.get(0).kind()).isEqualTo(MastrUnit.Kind.SOLAR);
        assertThat(units.get(1).unitNumber()).isEqualTo("SEE912345678901");
        assertThat(units.get(1).kind()).isEqualTo(MastrUnit.Kind.STORAGE);
        assertThat(units).allSatisfy(u -> assertThat(u.locationNumber()).isEqualTo("SEL926735321862"));
    }

    @Test
    void fetchUnitsAtLocationIsEmptyWithoutResults() throws Exception {
        assertThat(clientWithBody("{\"Data\":[],\"Total\":0}").fetchUnitsAtLocation("SEL000000000000"))
                .isEmpty();
    }

    @Test
    void fetchUnitsAtLocationRefusesASuspiciouslyLargeResult() {
        // Same silently-ignored-filter trap as the single-unit lookup.
        String body = "{\"Data\":[{\"MaStRNummer\":\"SEE111111111111\",\"LokationMastrNr\":\"SEL926735321862\","
                + "\"EnergietraegerName\":\"Solare Strahlungsenergie\"}],\"Total\":6262962}";
        RegistryLookupException e = catchThrowableOfType(
                () -> clientWithBody(body).fetchUnitsAtLocation("SEL926735321862"),
                RegistryLookupException.class);
        assertThat(e.reason()).isEqualTo(RegistryLookupException.Reason.UNAVAILABLE);
    }

    @Test
    void fetchUnitsAtLocationRefusesARowAtAnotherLocation() {
        String body = "{\"Data\":[{\"MaStRNummer\":\"SEE966831669444\",\"LokationMastrNr\":\"SEL926735321862\","
                + "\"EnergietraegerName\":\"Solare Strahlungsenergie\"},"
                + "{\"MaStRNummer\":\"SEE999999999999\",\"LokationMastrNr\":\"SEL999999999999\","
                + "\"EnergietraegerName\":\"Solare Strahlungsenergie\"}],\"Total\":2}";
        RegistryLookupException e = catchThrowableOfType(
                () -> clientWithBody(body).fetchUnitsAtLocation("SEL926735321862"),
                RegistryLookupException.class);
        assertThat(e.reason()).isEqualTo(RegistryLookupException.Reason.UNAVAILABLE);
    }

    @Test
    void wcfDateDecodesEpochMillis() {
        assertThat(MastrJsonClient.wcfDate("/Date(1782864000000)/"))
                .isEqualTo(LocalDate.of(2026, 7, 1));
        assertThat(MastrJsonClient.wcfDate("2026-07-01")).isNull();
        assertThat(MastrJsonClient.wcfDate(null)).isNull();
    }

    private MastrJsonClient client(String fixtureName) {
        return clientWithBody(MastrSoapClientTest.fixture(fixtureName));
    }

    private MastrJsonClient clientWithBody(String body) {
        return new MastrJsonClient(
                new MastrSoapClientTest.RecordingHttp(
                        List.of(new MastrHttp.Response(200, body))), BASE);
    }
}
