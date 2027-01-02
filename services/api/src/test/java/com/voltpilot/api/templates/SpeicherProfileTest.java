package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import org.junit.jupiter.api.Test;

/**
 * Was die Profile von FENECON, Solar-Log und SAX Power dem Kunden beim Einrichten vorgeben: Port und
 * Geräteadresse aus dem Auftrag, und beim Solar-Log der Satz zum Einschalten. Gültigkeit und Sperre prüft
 * {@link ShippedProfilesTest}.
 */
class SpeicherProfileTest {

    private static final ObjectMapper M = new ObjectMapper();

    private static ShippedProfile datei(String name) {
        return ShippedProfile.all(M).stream().filter(p -> p.file().equals(name + ".json")).findFirst().orElseThrow();
    }

    private static void erwarte(String name, int unitId) throws IOException {
        JsonNode felder = M.readTree(ComponentTemplateDefinition.validate(datei(name).input()).transportSchemaJson());
        assertThat(felder.get(1).path("default").asInt()).as("%s Port", name).isEqualTo(502);
        assertThat(felder.get(2).path("default").asInt()).as("%s Geräteadresse", name).isEqualTo(unitId);
    }

    @Test
    void dasFormularSchlaegtPortUndGeraeteadresseVor() throws IOException {
        erwarte("fenecon_fems", 1);
        erwarte("solarlog_datenlogger", 1);
        erwarte("sax_speicher", 100);
    }

    @Test
    void derSolarLogSagtWasAmGeraetEinzuschaltenIst() {
        assertThat(datei("solarlog_datenlogger").input().note()).contains("seit Firmware 6.4.2 ausgeschaltet");
    }
}
