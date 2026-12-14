package com.voltpilot.api.interventions;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.consumers.ConsumerOverridePublisher;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;

/**
 * Die Grenze von Hand gegen {@code docs/contracts/v2/override-vectors.json} (Blöcke {@code grenze_*}). Den Umschlag liest
 * derselbe Block im Go-Core, die Sperre derselbe Block im Portal.
 */
class GrenzeRegelVectorsTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Path VECTORS = Path.of("..", "..", "docs", "contracts", "v2", "override-vectors.json");
    private static final Instant JETZT = Instant.parse("2026-12-14T12:10:00Z");

    private static Stream<DynamicTest> faelle(String block, Consumer<JsonNode> pruefung) throws Exception {
        JsonNode faelle = MAPPER.readTree(Files.readString(VECTORS)).path(block);
        assertThat(faelle.size()).as("Block " + block + " ist nicht leer").isPositive();
        List<DynamicTest> tests = new ArrayList<>();
        faelle.forEach(f -> tests.add(DynamicTest.dynamicTest(block + ": " + f.path("name").asText(),
                () -> pruefung.accept(f))));
        return tests.stream();
    }

    private static Instant zeit(JsonNode n) {
        return n.isNull() || n.isMissingNode() ? null : Instant.parse(n.asText());
    }

    @TestFactory
    Stream<DynamicTest> auftrag() throws Exception {
        return faelle("grenze_auftrag", f -> {
            JsonNode in = f.path("input");
            Instant jetzt = zeit(in.path("jetzt"));
            JsonNode umschlag = ConsumerOverridePublisher.grenzeUmschlag(MAPPER,
                    UUID.fromString(in.path("entity_id").asText()), in.path("wert_kw").decimalValue(),
                    GrenzeRegel.ttlSekunden(zeit(in.path("ends_at")), jetzt), jetzt);
            assertThat(umschlag.toString()).isEqualTo(f.path("expected").path("umschlag").toString());
        });
    }

    @TestFactory
    Stream<DynamicTest> erneuerung() throws Exception {
        return faelle("grenze_erneuerung", f -> {
            JsonNode in = f.path("input");
            JsonNode erwartet = f.path("expected");
            Instant jetzt = zeit(in.path("jetzt"));
            Instant ende = zeit(in.path("ends_at"));
            boolean faellig = GrenzeRegel.erneuernFaellig(zeit(in.path("zuletzt_gesendet")), ende, jetzt);
            assertThat(faellig).isEqualTo(erwartet.path("faellig").asBoolean());
            if (faellig) {
                assertThat(GrenzeRegel.ttlSekunden(ende, jetzt)).isEqualTo(erwartet.path("ttl_s").asInt());
            }
        });
    }

    @TestFactory
    Stream<DynamicTest> sperre() throws Exception {
        return faelle("grenze_sperre", f -> {
            JsonNode n = f.path("input").path("n_bits");
            GrenzeRegel.Sperre ist = n.isNull() ? GrenzeRegel.sperre(null, null, null)
                    : GrenzeRegel.sperre(n.path("wert").isNull() ? null : n.path("wert").asLong(),
                            n.path("alter_s").isNull() ? null : n.path("alter_s").asLong(),
                            n.path("qualitaet").isNull() ? null : n.path("qualitaet").asText());
            assertThat(ist.gesperrt()).isEqualTo(f.path("expected").path("gesperrt").asBoolean());
            JsonNode grund = f.path("expected").path("grund");
            assertThat(ist.grund()).isEqualTo(grund.isNull() ? null : grund.asText());
        });
    }

    @Test
    void dieDauerIstGenauEineWahl() {
        assertThat(GrenzeRegel.ende(new GrenzeRegel.Dauer(60, null, false), JETZT))
                .isEqualTo(JETZT.plus(Duration.ofHours(1)));
        assertThat(GrenzeRegel.ende(new GrenzeRegel.Dauer(null, JETZT.plusSeconds(7200), false), JETZT))
                .isEqualTo(JETZT.plusSeconds(7200));
        assertThat(GrenzeRegel.ende(new GrenzeRegel.Dauer(null, null, true), JETZT)).as("bis ich sie aufhebe").isNull();
        for (GrenzeRegel.Dauer d : new GrenzeRegel.Dauer[] {null, new GrenzeRegel.Dauer(null, null, false),
                new GrenzeRegel.Dauer(60, null, true), new GrenzeRegel.Dauer(14, null, false),
                new GrenzeRegel.Dauer(24 * 60 + 1, null, false),
                new GrenzeRegel.Dauer(null, JETZT.minusSeconds(60), false)}) {
            assertThatThrownBy(() -> GrenzeRegel.ende(d, JETZT)).as(String.valueOf(d))
                    .isInstanceOf(Handeingriff.Abgelehnt.class);
        }
    }

    @Test
    void derWertBleibtImBandUndHundertProzentIstKeineGrenze() {
        BigDecimal unten = new BigDecimal("40.0");
        BigDecimal voll = new BigDecimal("100.0");
        assertThat(GrenzeRegel.wert(new BigDecimal("62.46"), unten, voll, false)).isEqualByComparingTo("62.5");
        assertThat(GrenzeRegel.wert(new BigDecimal("40"), unten, voll, false)).isEqualByComparingTo("40");
        assertThat(GrenzeRegel.wert(new BigDecimal("100"), unten, voll, false)).as("100 % = ohne Grenze").isNull();
        assertThat(GrenzeRegel.wert(new BigDecimal("99.96"), unten, voll, false)).as("gerundet 100 %").isNull();
        assertThat(GrenzeRegel.wert(BigDecimal.ZERO, unten, voll, true)).as("Aus").isEqualByComparingTo("0");
        for (String kw : new String[] {"39.9", "-1", "0"}) {
            assertThatThrownBy(() -> GrenzeRegel.wert(new BigDecimal(kw), unten, voll, false)).as(kw)
                    .isInstanceOf(Handeingriff.Abgelehnt.class);
        }
        assertThatThrownBy(() -> GrenzeRegel.wert(null, unten, voll, true)).isInstanceOf(Handeingriff.Abgelehnt.class);
    }

    @Test
    void dieBoxHaeltHoechstensVierStundenUndNieUeberDasEnde() {
        assertThat(GrenzeRegel.boxHaeltBis(null, null)).as("nie gesendet").isNull();
        assertThat(GrenzeRegel.boxHaeltBis(JETZT, null)).isEqualTo(JETZT.plus(Duration.ofHours(4)));
        assertThat(GrenzeRegel.boxHaeltBis(JETZT, JETZT.plusSeconds(900))).isEqualTo(JETZT.plusSeconds(900));
    }
}
