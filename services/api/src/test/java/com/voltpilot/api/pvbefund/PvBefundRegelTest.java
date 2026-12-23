package com.voltpilot.api.pvbefund;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die Regeln des PV-Befund-Dienstes gegen die Vektoren des Vertrags {@code docs/contracts/pv-befund-vectors.json}
 * (Auftrag: „Regeln mit Vertragsvektoren testen"; Teil pv-befunde, VOE-280). Die erwarteten Werte stehen im Vektor,
 * von Hand aus den Eingaben gerechnet - nie aus der Regel.
 */
class PvBefundRegelTest {

    private static final JsonNode VEKTOREN = lesen();

    private static JsonNode lesen() {
        try {
            return new ObjectMapper().readTree(Path.of("../../docs/contracts/pv-befund-vectors.json").toFile());
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static List<Double> reihe(JsonNode a) {
        List<Double> out = new ArrayList<>();
        a.forEach(v -> out.add(v.isNull() ? null : v.asDouble()));
        return out;
    }

    private static Double zahl(JsonNode n, String feld) {
        return n.path(feld).isNull() ? null : n.path(feld).asDouble();
    }

    @Test
    void jederVektorLiefertNichtsErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("liefert_nichts").size()).isGreaterThanOrEqualTo(10);
        for (JsonNode f : VEKTOREN.path("liefert_nichts")) {
            List<PvBefundRegel.Nachbar> nachbarn = new ArrayList<>();
            f.path("nachbarn").forEach(n -> nachbarn.add(new PvBefundRegel.Nachbar(n.get(0).asDouble(), reihe(n.get(1)))));
            PvBefundRegel.Urteil u = PvBefundRegel.liefertNichts(new PvBefundRegel.Eingabe(f.path("kwp").asDouble(),
                    reihe(f.path("eigene")), nachbarn, f.path("lage_aktuell").asBoolean(),
                    f.path("sonnenhoehe_grad").asDouble(), zahl(f, "strahlung_w_m2"), zahl(f, "min_temperatur_c"),
                    f.path("abgeregelt").asBoolean()));
            JsonNode e = f.path("erwartet");
            String name = f.path("name").asText();
            assertThat(u.grund() == null ? null : u.grund().code()).as(name).isEqualTo(
                    e.path("grund").isNull() ? null : e.path("grund").asText());
            assertThat(u.liefertNichts()).as(name).isEqualTo(e.path("liefert_nichts").asBoolean());
            assertThat(u.seitBucket()).as(name).isEqualTo(e.path("seit_fenster").asInt());
            if (e.path("erwartet_kw").isNull()) {
                assertThat(u.erwartetKw()).as(name).isNull();
                assertThat(u.verlustKwh()).as(name).isNull();
            } else {
                assertThat(u.erwartetKw()).as(name).isCloseTo(e.path("erwartet_kw").asDouble(), within(0.001));
                assertThat(u.verlustKwh()).as(name).isCloseTo(e.path("verlust_kwh").asDouble(), within(0.001));
            }
        }
    }

    /** Absicht (Folgeauftrag zur falschen Entwarnung): ein offener Befund endet nur auf einen Beleg, nie nach Zeit. */
    @Test
    void jederVektorLiefertWiederErgibtDenBelegDesVertrags() {
        assertThat(VEKTOREN.path("liefert_wieder").size()).isGreaterThanOrEqualTo(6);
        for (JsonNode f : VEKTOREN.path("liefert_wieder")) {
            assertThat(PvBefundRegel.liefertWieder(f.path("kwp").asDouble(), reihe(f.path("eigene"))))
                    .as(f.path("name").asText()).isEqualTo(f.path("liefert_wieder").asBoolean());
        }
    }

    @Test
    void jederVektorUnterErwartungErgibtBefundUndVerlustDesVertrags() {
        for (JsonNode f : VEKTOREN.path("unter_erwartung")) {
            String name = f.path("name").asText();
            assertThat(PvBefundRegel.istUnterErwartung(f.path("zustand").asText())).as(name)
                    .isEqualTo(f.path("befund").asBoolean());
            Double verlust = PvBefundRegel.verlustUnterErwartung(f.path("zustand").asText(),
                    zahl(f, "erwartet_kwh"), zahl(f, "gemessen_kwh"));
            if (f.path("verlust_kwh").isNull()) {
                assertThat(verlust).as(name).isNull();
            } else {
                assertThat(verlust).as(name).isCloseTo(f.path("verlust_kwh").asDouble(), within(0.001));
            }
        }
    }

    @Test
    void jedeArtNenntUrsachen() {
        assertThat(PvBefundRegel.ursachen(PvBefundRegel.ART_LIEFERT_NICHTS)).isNotEmpty();
        assertThat(PvBefundRegel.ursachen(PvBefundRegel.ART_UNTER_ERWARTUNG)).isNotEmpty();
    }
}
