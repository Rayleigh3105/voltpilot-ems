package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import org.junit.jupiter.api.Test;

/**
 * Die ausgelieferten Profile von FENECON, Solar-Log und SAX Power: gültige Vorlagen, für Kunden gesperrt, bis
 * ein echtes Gerät geprüft ist, und mit der Adresse, die der Auftrag nennt.
 */
class SpeicherProfileTest {

    private static final ObjectMapper M = new ObjectMapper();

    private static JsonNode datei(String name) throws IOException {
        try (InputStream in = SpeicherProfileTest.class
                .getResourceAsStream("/componenttemplates/profile/" + name + ".json")) {
            return M.readTree(in);
        }
    }

    private static String text(JsonNode v, String field) {
        return v.hasNonNull(field) ? v.get(field).asText() : null;
    }

    private static void pruefe(String name, int unitId) throws IOException {
        JsonNode v = datei(name);
        ComponentTemplateDefinition.Input in = new ComponentTemplateDefinition.Input(text(v, "brand"),
                text(v, "brand_label"), text(v, "model"), text(v, "model_label"), null, null,
                Geraeteprofil.COMMUNICATION, text(v, "communication_label"), null, null, null, null, null,
                text(v, "certification_status"), text(v, "certification_note"), text(v, "note"), v.get("profile"),
                null);

        ComponentTemplateDefinition.Result r = ComponentTemplateDefinition.validate(in);

        assertThat(r.errors()).as(name).isEmpty();
        assertThat(v.has("customer_selectable")).as("%s: die Sperre folgt dem Prüfstand", name).isFalse();
        // Das Verbindungsformular schlägt Port und Geräteadresse der Baureihe vor.
        JsonNode felder = M.readTree(r.transportSchemaJson());
        assertThat(felder.get(1).path("default").asInt()).as("%s Port", name).isEqualTo(502);
        assertThat(felder.get(2).path("default").asInt()).as("%s Geräteadresse", name).isEqualTo(unitId);
        assertThat(Geraeteprofil.waehlbar(in.customerSelectable(), in.communication(), r.profileJson()))
                .as("%s ist ungeprüft und für Kunden gesperrt", name).isFalse();
        Geraeteprofil.Profile p = Geraeteprofil.gespeichert(r.profileJson());
        assertThat(p.proven()).isFalse();
        if (p.detect() != null) {
            assertThat(v.at("/profile/detect/port").asInt()).isEqualTo(502);
            assertThat(v.at("/profile/detect/unit_id").asInt()).isEqualTo(unitId);
        }
    }

    @Test
    void feneconSolarLogUndSaxSindGueltigUndGesperrt() throws IOException {
        pruefe("fenecon_fems", 1);
        pruefe("solarlog_datenlogger", 1);
        pruefe("sax_speicher", 100);
    }

    @Test
    void derSolarLogSagtWasAmGeraetEinzuschaltenIst() throws IOException {
        assertThat(datei("solarlog_datenlogger").path("note").asText())
                .contains("seit Firmware 6.4.2 ausgeschaltet");
    }
}
