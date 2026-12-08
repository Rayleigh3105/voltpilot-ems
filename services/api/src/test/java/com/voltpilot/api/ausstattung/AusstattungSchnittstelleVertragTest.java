package com.voltpilot.api.ausstattung;

import static org.assertj.core.api.Assertions.assertThat;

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

/**
 * Rein, ohne Docker: {@link AusstattungDto} und {@code docs/contracts/openapi.yaml} → {@code AnlageAusstattung} nennen
 * dieselben Felder und Wörter, und die Route kennt GET und PUT. Das Portal liest denselben Vertrag
 * ({@code ausstattung.ts} {@code AnlageAusstattung}).
 */
class AusstattungSchnittstelleVertragTest {

    private static final Path OPENAPI = Path.of("..", "..", "docs", "contracts", "openapi.yaml");

    private static Map<String, Object> schemas;
    private static Map<String, Object> pfad;

    @BeforeAll
    static void lade() throws IOException {
        try (InputStream in = Files.newInputStream(OPENAPI)) {
            Map<String, Object> openapi = new Yaml().load(in);
            schemas = map(map(openapi, "components"), "schemas");
            pfad = map(map(openapi, "paths"), "/api/v1/sites/{siteId}/ausstattung");
        }
    }

    @Test
    void jedesFeldStehtImVertrag() {
        Map<String, Object> props = map(map(schemas, "AnlageAusstattung"), "properties");
        assertThat(props.keySet()).containsExactlyElementsOf(felder(AusstattungDto.class));
        assertThat(map(map(props, "angabe"), "properties").keySet())
                .containsExactlyElementsOf(felder(AusstattungDto.AngabeDto.class));
        assertThat(map(map(map(props, "abgeleitet"), "items"), "properties").keySet())
                .containsExactlyElementsOf(felder(AusstattungRegel.Abgeleitet.class));
        assertThat(map(map(props, "faehigkeiten"), "properties").keySet())
                .containsExactlyElementsOf(felder(AusstattungRegel.Faehigkeiten.class));
    }

    @Test
    void dieWoerterSindDieDerRegel() {
        assertThat(woerter(map(schemas, "AusstattungArt"))).isEqualTo(AusstattungRegel.IDS);
        Map<String, Object> props = map(map(schemas, "AnlageAusstattung"), "properties");
        assertThat(woerter(map(props, "quelle"))).containsExactly(AusstattungRegel.QUELLE_ANGABE,
                AusstattungRegel.QUELLE_ABGELEITET, AusstattungRegel.QUELLE_UNBEKANNT);
        assertThat(woerter(map(map(map(map(map(props, "abgeleitet"), "items"), "properties"), "belege"), "items")))
                .isEqualTo(AusstattungRegel.BELEGE);
        assertThat(woerter(map(map(map(map(props, "faehigkeiten"), "properties"), "prognosen"), "items")))
                .isEqualTo(AusstattungRegel.PROGNOSEN);
    }

    @Test
    @SuppressWarnings("unchecked")
    void dieRouteKenntLesenUndAendernMitRecht() {
        assertThat(pfad).containsKeys("get", "put");
        Map<String, Object> put = map(pfad, "put");
        assertThat((String) put.get("description")).contains("anlage.verwalten");
        Map<String, Object> fehler = map(map(map(map(map(map(put, "responses"), "400"), "content"),
                "application/json"), "schema"), "properties");
        assertThat(woerter(map(fehler, "grund"))).containsExactly(AusstattungRegel.GRUND_LEER,
                AusstattungRegel.GRUND_UNBEKANNT, AusstattungRegel.GRUND_NICHT_ALLEIN);
        List<String> pflicht = (List<String>) map(map(map(map(put, "requestBody"), "content"), "application/json"),
                "schema").get("required");
        assertThat(pflicht).containsExactly("arten");
    }

    private static List<String> felder(Class<? extends Record> typ) {
        return Arrays.stream(typ.getRecordComponents()).map(c -> c.getName()).toList();
    }

    @SuppressWarnings("unchecked")
    private static List<String> woerter(Map<String, Object> m) {
        return (List<String>) m.get("enum");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Map<String, Object> m, String key) {
        Object v = m.get(key);
        assertThat(v).as(key).isInstanceOf(Map.class);
        return (Map<String, Object>) v;
    }
}
