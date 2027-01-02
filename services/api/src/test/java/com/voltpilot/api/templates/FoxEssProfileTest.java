package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.DeserializationFeature;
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
        ObjectMapper mapper = new ObjectMapper().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
        for (String model : List.of("h3_smart", "p3_smart", "h3_m")) {
            JsonNode datei = mapper.readTree(
                    Path.of("src/main/resources/componenttemplates/profile/fox_ess_" + model + ".json").toFile());
            ComponentTemplateDefinition.Result result = ComponentTemplateDefinition.validate(
                    mapper.treeToValue(datei, ComponentTemplateDefinition.Input.class));

            assertThat(result.errors()).as(model).isEmpty();
            assertThat(Geraeteprofil.waehlbar(null, Geraeteprofil.COMMUNICATION, result.profileJson())).as(model)
                    .isFalse();
            JsonNode felder = mapper.readTree(result.transportSchemaJson());
            assertThat(felder.get(1).path("default").asInt()).as(model).isEqualTo(502);
            assertThat(felder.get(2).path("default").asInt()).as(model).isEqualTo(247);
        }
    }
}
