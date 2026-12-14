package com.voltpilot.api.erzeuger;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.voltpilot.api.web.dto.LeistungsgrenzeDto;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

/** „Leistung begrenzen“ in {@code docs/contracts/openapi.yaml}: dieselben Felder wie das DTO, beide Routen. */
class LeistungsgrenzeSchnittstelleVertragTest {

    private static final Path OPENAPI = Path.of("..", "..", "docs", "contracts", "openapi.yaml");
    private static final PropertyNamingStrategies.SnakeCaseStrategy SNAKE =
            new PropertyNamingStrategies.SnakeCaseStrategy();

    private static Map<String, Object> schemas;
    private static Map<String, Object> paths;

    @BeforeAll
    static void lade() throws IOException {
        try (InputStream in = Files.newInputStream(OPENAPI)) {
            Map<String, Object> openapi = new Yaml().load(in);
            schemas = map(map(openapi, "components"), "schemas");
            paths = map(openapi, "paths");
        }
    }

    @Test
    void jedesFeldDerAntwortStehtInDerOpenApiUndIstPflicht() {
        Map<String, Object> stand = map(schemas, "Leistungsgrenze");
        Map<String, Object> felder = map(stand, "properties");
        gleich(stand, LeistungsgrenzeDto.Stand.class);
        gleich(map(felder, "regler"), LeistungsgrenzeDto.Regler.class);
        gleich(map(felder, "sperre"), LeistungsgrenzeDto.Sperre.class);
        gleich(map(felder, "grenze"), LeistungsgrenzeDto.Grenze.class);
        gleich(map(felder, "box"), LeistungsgrenzeDto.Box.class);
    }

    @Test
    void jedeAnfrageUndJedeRouteStehtInDerOpenApi() {
        assertThat(map(map(schemas, "LeistungsgrenzeSetzen"), "properties").keySet())
                .containsExactlyInAnyOrderElementsOf(felder(LeistungsgrenzeDto.Anfrage.class));
        assertThat(map(paths, "/api/v1/sites/{siteId}/anlagensteuerungen/{geraetId}/leistungsgrenze"))
                .containsKeys("get", "put", "delete");
        assertThat(map(paths, "/api/v1/geraete/{id}/betriebsgrenzen")).containsKey("put");
    }

    private static void gleich(Map<String, Object> schema, Class<?> dto) {
        assertThat(map(schema, "properties").keySet()).as(dto.getSimpleName())
                .containsExactlyInAnyOrderElementsOf(felder(dto));
        assertThat(schema.get("required")).as(dto.getSimpleName()).asInstanceOf(
                org.assertj.core.api.InstanceOfAssertFactories.list(String.class))
                .containsExactlyInAnyOrderElementsOf(felder(dto));
    }

    private static List<String> felder(Class<?> record) {
        return Arrays.stream(record.getRecordComponents()).map(c -> SNAKE.translate(c.getName())).toList();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Map<String, Object> m, String key) {
        assertThat(m).containsKey(key);
        return (Map<String, Object>) m.get(key);
    }
}
