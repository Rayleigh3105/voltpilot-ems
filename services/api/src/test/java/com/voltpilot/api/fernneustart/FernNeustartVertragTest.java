package com.voltpilot.api.fernneustart;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.uems.EdgeSupports;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

/**
 * Die Cloud-Seite des Fern-Neustarts gegen {@code docs/contracts/v2/fern-neustart-vectors.json} - dieselben Fälle,
 * die die Box (Go {@code internal/fernneustart}) und das Portal ({@code fernNeustart.test.ts}) lesen.
 */
class FernNeustartVertragTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Path VEKTOREN = Path.of("..", "..", "docs", "contracts", "v2", "fern-neustart-vectors.json");

    private static JsonNode v() throws Exception {
        return JSON.readTree(Files.readString(VEKTOREN));
    }

    @Test
    void vokabularUndGrenzenSindDieDerVektoren() throws Exception {
        JsonNode v = v();
        assertThat(v.path("faehigkeit").asText()).isEqualTo(FernNeustartVertrag.FAEHIGKEIT);
        assertThat(EdgeSupports.NAMES).as("das Wort im Herzschlag ist bekannt").contains(FernNeustartVertrag.FAEHIGKEIT);
        assertThat(v.path("topics").path("auftrag").asText()).isEqualTo("v2/" + FernNeustartVertrag.TOPIC_AUFTRAG);
        assertThat(v.path("topics").path("quittung").asText()).isEqualTo("v2/" + FernNeustartVertrag.TOPIC_QUITTUNG);
        List<String> stufen = new ArrayList<>();
        for (JsonNode s : v.path("stufen")) {
            String stufe = s.path("stufe").asText();
            stufen.add(stufe);
            assertThat(FernNeustartVertrag.abstand(stufe)).as(stufe).isEqualTo(Duration.ofSeconds(s.path("abstand_s").asLong()));
            assertThat(FernNeustartVertrag.rueckmeldung(stufe)).as(stufe)
                    .isEqualTo(Duration.ofSeconds(s.path("rueckmeldung_s").asLong()));
        }
        assertThat(stufen).isEqualTo(FernNeustartVertrag.STUFEN);
        assertThat(FernNeustartVertrag.abstand(FernNeustartVertrag.BOX)).as("höchstens ein Box-Neustart je 15 min")
                .isEqualTo(Duration.ofMinutes(15));
        Map<String, List<String>> zustaende = new LinkedHashMap<>();
        v.path("zustaende").fields().forEachRemaining(e -> {
            List<String> g = new ArrayList<>();
            e.getValue().forEach(x -> g.add(x.asText()));
            zustaende.put(e.getKey(), g);
        });
        assertThat(zustaende).isEqualTo(FernNeustartVertrag.GRUENDE);
        List<String> lese = new ArrayList<>();
        v.path("lesezustaende").forEach(x -> lese.add(x.asText()));
        assertThat(lese).isEqualTo(FernNeustartVertrag.LESEZUSTAENDE);
        JsonNode g = v.path("grenzen");
        assertThat(Duration.ofSeconds(g.path("frist_s").asLong())).isEqualTo(FernNeustartVertrag.FRIST);
        assertThat(Duration.ofSeconds(g.path("antwort_s").asLong())).isEqualTo(FernNeustartVertrag.ANTWORT);
        assertThat(Duration.ofSeconds(g.path("offline_nach_s").asLong())).isEqualTo(FernNeustartVertrag.OFFLINE_NACH);
    }

    @Test
    void derLeserDerQuittungUrteiltWieDieVektoren() throws Exception {
        JsonNode v = v();
        String topic = v.path("quittung").path("topic").asText();
        int gueltig = 0;
        for (JsonNode f : v.path("quittung").path("faelle")) {
            FernNeustartVertrag.Quittung q = FernNeustartVertrag.quittung(topic,
                    JSON.writeValueAsBytes(f.path("nutzlast")), JSON);
            String erwartet = f.path("erwartet").asText();
            assertThat(q == null ? "ungueltig" : "gueltig").as(f.path("name").asText()).isEqualTo(erwartet);
            if (q != null) {
                gueltig++;
                assertThat(q.zustand()).isEqualTo(f.path("nutzlast").path("zustand").asText());
                assertThat(q.auftragId().toString()).isEqualTo(f.path("nutzlast").path("auftrag_id").asText());
            }
        }
        assertThat(gueltig).isGreaterThanOrEqualTo(5);
        // Fremdes Topic und kein JSON: verworfen.
        byte[] ok = JSON.writeValueAsBytes(v.path("quittung").path("faelle").get(0).path("nutzlast"));
        assertThat(FernNeustartVertrag.quittung(topic.replace("fern-neustart-quittung", "fern-neustart"), ok, JSON))
                .isNull();
        assertThat(FernNeustartVertrag.quittung(topic, "{".getBytes(StandardCharsets.UTF_8), JSON)).isNull();
        assertThat(FernNeustartVertrag.quittung(null, ok, JSON)).isNull();
    }

    @Test
    void uebergaengeNurVorwaerts() throws Exception {
        for (JsonNode f : v().path("uebergaenge").path("faelle")) {
            String nach = f.path("nach").isNull() ? null : f.path("nach").asText();
            assertThat(FernNeustartVertrag.weiter(f.path("von").asText(), f.path("meldung").asText()))
                    .as(f.toString()).isEqualTo(nach);
        }
        for (String ende : List.of("ausgefuehrt", "abgelehnt", "fehlgeschlagen")) {
            for (String m : FernNeustartVertrag.GRUENDE.keySet()) {
                assertThat(FernNeustartVertrag.weiter(ende, m)).as(ende + " + " + m).isNull();
            }
        }
    }

    @Test
    void lesezustandWieDieVektoren() throws Exception {
        for (JsonNode f : v().path("lesezustand").path("faelle")) {
            Instant angenommen = f.path("angenommen_am").isNull() ? null : Instant.parse(f.path("angenommen_am").asText());
            assertThat(FernNeustartVertrag.lesezustand(f.path("zustand").asText(), f.path("stufe").asText(),
                    Instant.parse(f.path("gesendet_am").asText()), angenommen, Instant.parse(f.path("jetzt").asText())))
                    .as(f.path("name").asText()).isEqualTo(f.path("erwartet").asText());
        }
    }

    /** Die Route im OpenAPI-Vertrag: Tag, Stufen, Lesezustände und Codes wie im Code. */
    @Test
    @SuppressWarnings("unchecked")
    void openapiNenntDieselbenWoerter() throws Exception {
        Map<String, Object> api;
        try (var in = Files.newInputStream(Path.of("..", "..", "docs", "contracts", "openapi.yaml"))) {
            api = new Yaml().load(in);
        }
        Map<String, Object> pfad = (Map<String, Object>) ((Map<String, Object>) api.get("paths"))
                .get("/api/v1/admin/geraete/{ref}/fern-neustart");
        assertThat(pfad).containsKeys("get", "post");
        for (String m : List.of("get", "post")) {
            assertThat((List<String>) ((Map<String, Object>) pfad.get(m)).get("tags")).containsExactly("fern-neustart");
        }
        Map<String, Object> schemas = (Map<String, Object>) ((Map<String, Object>) api.get("components")).get("schemas");
        Map<String, Object> auftrag = (Map<String, Object>) ((Map<String, Object>) schemas.get("FernNeustartAuftrag"))
                .get("properties");
        assertThat((List<String>) ((Map<String, Object>) auftrag.get("stufe")).get("enum"))
                .isEqualTo(FernNeustartVertrag.STUFEN);
        assertThat((List<String>) ((Map<String, Object>) auftrag.get("zustand")).get("enum"))
                .isEqualTo(FernNeustartVertrag.LESEZUSTAENDE);
        Map<String, Object> abgelehnt = (Map<String, Object>) ((Map<String, Object>) schemas.get("FernNeustartAbgelehnt"))
                .get("properties");
        assertThat((List<String>) ((Map<String, Object>) abgelehnt.get("code")).get("enum")).containsExactlyInAnyOrder(
                "stufe_unbekannt", "bestaetigung_fehlt", "unbekannt", "ausgebaut", "box_offline", "nicht_unterstuetzt",
                "laeuft_schon", "zu_oft", "nicht_gesendet");
        // Jeder Code, den der Dienst wirft, steht im Vertrag (aus dem Quelltext gelesen, nicht von Hand).
        String quelle = Files.readString(Path.of("src", "main", "java", "com", "voltpilot", "api", "fernneustart",
                "FernNeustartDienst.java"));
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("HttpStatus\\.[A-Z_]+, \"([a-z_]+)\"").matcher(quelle);
        List<String> geworfen = new ArrayList<>();
        while (m.find()) {
            geworfen.add(m.group(1));
        }
        assertThat(geworfen).isNotEmpty();
        assertThat((List<String>) ((Map<String, Object>) abgelehnt.get("code")).get("enum")).containsAll(geworfen);
    }

    /**
     * Der Auftrag der Cloud ist einer, den die Box annimmt: genau die Felder des Schemas, gültig FRIST lang, und
     * nie ein Feld, das ein Befehl sein könnte.
     */
    @Test
    void derAuftragTraegtNurDieFestenFelder() throws Exception {
        JsonNode id = v().path("identitaet");
        UUID t = UUID.fromString(id.path("tenant_id").asText());
        UUID s = UUID.fromString(id.path("site_id").asText());
        UUID d = UUID.fromString(id.path("device_id").asText());
        UUID a = UUID.fromString("44444444-4444-4444-8444-444444444444");
        Instant am = Instant.parse("2026-12-08T10:00:00Z");
        JsonNode n = JSON.readTree(FernNeustartVertrag.auftrag(JSON, t, s, d, a, "box", am, "sub-1"));
        List<String> felder = new ArrayList<>();
        n.fieldNames().forEachRemaining(felder::add);
        assertThat(felder).containsExactlyInAnyOrder("schema_version", "tenant_id", "site_id", "device_id",
                "auftrag_id", "stufe", "ausgeloest_am", "gueltig_bis", "ausgeloest_von");
        assertThat(n.path("gueltig_bis").asText()).isEqualTo("2026-12-08T10:02:00Z");
        assertThat(n.path("schema_version").asText()).isEqualTo("1.0");
        // Der Fall box_gueltig der Box-Vektoren ist genau dieser Auftrag.
        for (JsonNode f : v().path("auftrag").path("faelle")) {
            if ("box_gueltig".equals(f.path("name").asText())) {
                JsonNode erwartet = f.path("nutzlast");
                for (String feld : List.of("schema_version", "tenant_id", "site_id", "device_id", "stufe")) {
                    assertThat(n.path(feld)).as(feld).isEqualTo(erwartet.path(feld));
                }
            }
        }
        assertThat(FernNeustartVertrag.topicAuftrag(t, s, d)).isEqualTo("ems/" + t + "/" + s + "/" + d + "/v2/fern-neustart");
        org.assertj.core.api.Assertions.assertThatThrownBy(
                () -> FernNeustartVertrag.auftrag(JSON, t, s, d, a, "rm -rf /", am, null))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
