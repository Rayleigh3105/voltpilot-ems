package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die drei mitgelieferten FOX-ESS-Reihen bestehen die Prüfung einer Vorlage, sind für Kunden gesperrt
 * (Entscheid VOE-612) und im Anlege-Formular mit Port 502 und Unit-ID 247 vorbelegt.
 */
class FoxEssProfileTest {

    @Test
    void gueltigGesperrtUndVorbelegt() throws IOException {
        ObjectMapper mapper = new ObjectMapper();
        for (String model : List.of("h3_smart", "p3_smart", "h3_m")) {
            JsonNode datei = mapper.readTree(
                    Path.of("src/main/resources/componenttemplates/profile/fox_ess_" + model + ".json").toFile());
            ComponentTemplateDefinition.Result result = ComponentTemplateDefinition.validate(
                    new ComponentTemplateDefinition.Input(text(datei, "brand"), text(datei, "brand_label"),
                            text(datei, "model"), text(datei, "model_label"), text(datei, "family"),
                            text(datei, "family_label"), Geraeteprofil.COMMUNICATION,
                            text(datei, "communication_label"), null, null, null, null, 0,
                            text(datei, "certification_status"), text(datei, "certification_note"),
                            text(datei, "note"), datei.get("profile"), null));

            assertThat(result.errors()).as(model).isEmpty();
            assertThat(Geraeteprofil.waehlbar(null, Geraeteprofil.COMMUNICATION, result.profileJson())).as(model)
                    .isFalse();
            JsonNode felder = mapper.readTree(result.transportSchemaJson());
            assertThat(felder.get(1).path("default").asInt()).as(model).isEqualTo(502);
            assertThat(felder.get(2).path("default").asInt()).as(model).isEqualTo(247);
        }
    }

    private static String text(JsonNode datei, String feld) {
        return datei.path(feld).asText(null);
    }
}
