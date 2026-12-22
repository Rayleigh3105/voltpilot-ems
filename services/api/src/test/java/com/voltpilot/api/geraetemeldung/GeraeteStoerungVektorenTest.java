package com.voltpilot.api.geraetemeldung;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.geraetemeldung.GeraeteStoerungVertrag.Wort;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die Vektoren zu {@code docs/contracts/v2/geraete-stoerung.md}: Go (Box) und Java (API) lesen dieselben Fälle.
 * Absicht: ein Wort wird zu denselben Codes, und die Tabelle liefert Klartext je Familie - oder nur Code, wo sie
 * nichts weiß.
 */
class GeraeteStoerungVektorenTest {

    private static final Path VEKTOREN = Path.of("../../docs/contracts/v2/geraete-stoerung-vectors.json");
    private static final Path VERTRAG = Path.of("../../docs/contracts/v2/geraete-stoerung.json");
    private static final GeraeteMeldungTabelle TABELLE = GeraeteMeldungTabelle.tabelle();

    private static JsonNode vektoren() throws Exception {
        return new ObjectMapper().readTree(Files.readAllBytes(VEKTOREN));
    }

    private static Wort wort(String punkt) {
        return GeraeteStoerungVertrag.vertrag().wort(punkt);
    }

    @Test
    void derVertragImKlassenpfadIstDieVertragsdatei() throws Exception {
        try (var in = GeraeteStoerungVertrag.class.getResourceAsStream("/uems/geraete-stoerung.json")) {
            assertThat(in.readAllBytes()).isEqualTo(Files.readAllBytes(VERTRAG));
        }
        assertThat(GeraeteStoerungVertrag.vertrag().woerter()).hasSize(56);
        assertThat(GeraeteStoerungVertrag.vertrag().weicheGrenzeJeMinute()).isEqualTo(120);
    }

    @Test
    void registerWerdenZuDenCodesDesVertrags() throws Exception {
        for (JsonNode c : vektoren().path("dekodieren")) {
            Wort w = wort(c.path("punkt").asText());
            assertThat(w).as(c.path("id").asText()).isNotNull();
            JsonNode raw = c.path("raw");
            BigInteger wert = raw.isTextual() ? GeraeteStoerung.wertAusHex(raw.asText(), w.niedrigesWortZuerst())
                    : GeraeteStoerung.wertAusZahl(raw.decimalValue());
            assertThat(wert).as(c.path("id").asText()).isEqualTo(new BigInteger(c.path("wert").asText()));
            List<Integer> erwartet = new java.util.ArrayList<>();
            c.path("codes").forEach(n -> erwartet.add(n.asInt()));
            assertThat(GeraeteStoerung.codes(w.istBitfeld(), wert)).as(c.path("id").asText()).isEqualTo(erwartet);
        }
    }

    @Test
    void dieTabelleLiefertKlartextOderNurCode() throws Exception {
        for (JsonNode c : vektoren().path("klartext")) {
            var e = TABELLE.eintrag(c.path("familie").asText(), c.path("wort").asText(), c.path("code").asInt());
            String fall = c.path("familie").asText() + "/" + c.path("wort").asText() + "/" + c.path("code").asInt();
            if (c.path("titel").isNull()) {
                assertThat(e).as(fall).isNull();
            } else {
                assertThat(e).as(fall).isNotNull();
                assertThat(e.titel()).as(fall).isEqualTo(c.path("titel").asText());
                assertThat(e.herstellertext()).as(fall).isEqualTo(c.path("hersteller").asText());
                assertThat(e.lage()).as(fall).isEqualTo(c.path("lage").asText());
            }
        }
    }

    @Test
    void jedeFamilieNenntIhreHerkunft() {
        for (String f : List.of("deye", "sunspec", "kaco", "kostal", "huawei")) {
            assertThat(TABELLE.herkunft(f)).as(f).isNotBlank();
        }
        assertThat(TABELLE.herkunft("kostal")).contains("Revision 2.7");
        assertThat(TABELLE.herkunft("huawei")).contains("32089").contains("nur Code");
    }

    @Test
    void dieWertungLoestNurDieMeldungenDesVertragsAus() throws Exception {
        for (JsonNode c : vektoren().path("aktiv")) {
            Wort w = GeraeteStoerungVertrag.vertrag().woerter().stream()
                    .filter(x -> x.familie().equals(c.path("familie").asText()) && x.wort().equals(c.path("wort").asText()))
                    .findFirst().orElseThrow();
            var meldungen = GeraeteStoerung.aktiv(w, GeraeteStoerung.wertAusZahl(new BigDecimal(c.path("wert").asText())),
                    TABELLE);
            List<String> ist = meldungen.stream().map(m -> m.code() + "|" + m.titel() + "|" + m.lage()).toList();
            List<String> soll = new java.util.ArrayList<>();
            c.path("meldungen").forEach(m -> soll.add(m.path("code").asInt() + "|"
                    + (m.path("titel").isNull() ? "null" : m.path("titel").asText()) + "|" + m.path("lage").asText()));
            assertThat(ist).as(c.path("id").asText()).isEqualTo(soll);
        }
    }
}
