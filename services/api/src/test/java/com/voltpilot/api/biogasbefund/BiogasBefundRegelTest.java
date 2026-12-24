package com.voltpilot.api.biogasbefund;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die Regeln des Biogas-Befund-Dienstes gegen die Vektoren des Vertrags {@code docs/contracts/biogas-befund-vectors.json}
 * (Auftrag: Motor steht nach 5 Minuten ohne Halt, Gasspeicher voll und fast leer, Sammelstörung; nie bewerten bei
 * unbekannten Werten; VOE-293 Teil bhkw-befunde). Die erwarteten Werte stehen im Vektor, von Hand gerechnet - nie aus der Regel.
 */
class BiogasBefundRegelTest {

    private static final JsonNode VEKTOREN = lesen();

    private static JsonNode lesen() {
        try {
            return new ObjectMapper().readTree(Path.of("../../docs/contracts/biogas-befund-vectors.json").toFile());
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Double zahl(JsonNode n, String feld) {
        return n.path(feld).isNull() ? null : n.path(feld).asDouble();
    }

    private static Integer ganz(JsonNode n, String feld) {
        return n.path(feld).isNull() ? null : n.path(feld).asInt();
    }

    private static Long lang(JsonNode n, String feld) {
        return n.path(feld).isNull() ? null : n.path(feld).asLong();
    }

    private static <T> List<T> reihe(JsonNode a, java.util.function.Function<JsonNode, T> f) {
        List<T> out = new ArrayList<>();
        a.forEach(v -> out.add(v.isNull() ? null : f.apply(v)));
        return out;
    }

    private static String code(BiogasBefundRegel.Grund g) {
        return g == null ? null : g.code();
    }

    private static String text(JsonNode n, String feld) {
        return n.path(feld).isNull() ? null : n.path(feld).asText();
    }

    @Test
    void jederMotorVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("motor").size()).isGreaterThanOrEqualTo(30);
        for (JsonNode f : VEKTOREN.path("motor")) {
            String name = f.path("name").asText();
            BiogasBefundRegel.Motor m = new BiogasBefundRegel.Motor(ganz(f, "zustand"), lang(f, "t_bits"),
                    lang(f, "a_bits"), ganz(f, "quelle_p"), zahl(f, "grenze_w"), zahl(f, "installiert_kw"),
                    zahl(f, "soll_w"), zahl(f, "fuellstand"),
                    f.path("zustand_minuten").isNull() ? null : reihe(f.path("zustand_minuten"), JsonNode::asInt));
            BiogasBefundRegel.MotorUrteil u = BiogasBefundRegel.motorSteht(f.path("lage_aktuell").asBoolean(), m);
            JsonNode e = f.path("erwartet");
            assertThat(code(u.grund())).as(name).isEqualTo(text(e, "grund"));
            assertThat(u.laeuft()).as(name).isEqualTo(e.path("laeuft").asBoolean());
            assertThat(u.steht()).as(name).isEqualTo(e.path("steht").asBoolean());
            assertThat(u.gasDa()).as(name).isEqualTo(e.path("gas_da").asBoolean());
            if (e.path("soll_kw").isNull()) {
                assertThat(u.sollKw()).as(name).isNull();
            } else {
                assertThat(u.sollKw()).as(name).isCloseTo(e.path("soll_kw").asDouble(), within(0.001));
            }
        }
    }

    @Test
    void jederVollVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("voll").size()).isGreaterThanOrEqualTo(12);
        for (JsonNode f : VEKTOREN.path("voll")) {
            String name = f.path("name").asText();
            BiogasBefundRegel.VollUrteil u = BiogasBefundRegel.gasspeicherVoll(f.path("lage_aktuell").asBoolean(),
                    new BiogasBefundRegel.Speicher(zahl(f, "fuellstand"), zahl(f, "vor_trend"),
                            f.path("offen").asBoolean(), f.path("motor_steht").asBoolean()));
            JsonNode e = f.path("erwartet");
            assertThat(code(u.grund())).as(name).isEqualTo(text(e, "grund"));
            assertThat(u.voll()).as(name).isEqualTo(e.path("voll").asBoolean());
            assertThat(u.vollInMin()).as(name).isEqualTo(ganz(e, "voll_in_min"));
            assertThat(u.motorSteht()).as(name).isEqualTo(e.path("motor_steht").asBoolean());
        }
    }

    @Test
    void jederFastLeerVektorErgibtDasUrteilDesVertrags() {
        for (JsonNode f : VEKTOREN.path("fast_leer")) {
            String name = f.path("name").asText();
            BiogasBefundRegel.LeerUrteil u = BiogasBefundRegel.gasspeicherFastLeer(f.path("lage_aktuell").asBoolean(),
                    reihe(f.path("minuten"), JsonNode::asDouble), f.path("offen").asBoolean());
            assertThat(code(u.grund())).as(name).isEqualTo(text(f.path("erwartet"), "grund"));
            assertThat(u.fastLeer()).as(name).isEqualTo(f.path("erwartet").path("fast_leer").asBoolean());
        }
    }

    @Test
    void jederSammelstoerungVektorErgibtDasUrteilDesVertrags() {
        for (JsonNode f : VEKTOREN.path("sammelstoerung")) {
            String name = f.path("name").asText();
            BiogasBefundRegel.SammelUrteil u = BiogasBefundRegel.sammelstoerung(f.path("lage_aktuell").asBoolean(),
                    reihe(f.path("a_bits"), JsonNode::asLong));
            assertThat(code(u.grund())).as(name).isEqualTo(text(f.path("erwartet"), "grund"));
            assertThat(u.sammelstoerung()).as(name).isEqualTo(f.path("erwartet").path("sammelstoerung").asBoolean());
        }
    }

    @Test
    void jederDruckVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("druck").size()).isGreaterThanOrEqualTo(8);
        for (JsonNode f : VEKTOREN.path("druck")) {
            String name = f.path("name").asText();
            BiogasBefundRegel.DruckUrteil u = BiogasBefundRegel.druck(f.path("lage_aktuell").asBoolean(), lang(f, "gas_bits"));
            JsonNode e = f.path("erwartet");
            assertThat(code(u.grund())).as(name).isEqualTo(text(e, "grund"));
            assertThat(u.ueberdruck()).as(name).isEqualTo(e.path("ueberdruck").asBoolean());
            assertThat(u.unterdruck()).as(name).isEqualTo(e.path("unterdruck").asBoolean());
        }
    }

    @Test
    void jederFackelVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("fackel").size()).isGreaterThanOrEqualTo(10);
        for (JsonNode f : VEKTOREN.path("fackel")) {
            String name = f.path("name").asText();
            BiogasBefundRegel.FackelUrteil u = BiogasBefundRegel.fackel(f.path("lage_aktuell").asBoolean(),
                    reihe(f.path("minuten"), JsonNode::asDouble), f.path("offen").asBoolean());
            assertThat(code(u.grund())).as(name).isEqualTo(text(f.path("erwartet"), "grund"));
            assertThat(u.brennt()).as(name).isEqualTo(f.path("erwartet").path("brennt").asBoolean());
        }
    }

    private static java.util.List<String> gruende(JsonNode n) {
        java.util.List<String> l = new java.util.ArrayList<>();
        n.forEach(x -> l.add(x.asText()));
        return l;
    }

    @Test
    void jederGasqualitaetVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("gasqualitaet").size()).isGreaterThanOrEqualTo(25);
        for (JsonNode f : VEKTOREN.path("gasqualitaet")) {
            String name = f.path("name").asText();
            BiogasBefundRegel.Analyse a = new BiogasBefundRegel.Analyse(zahl(f, "alter_s"), zahl(f, "methan"),
                    zahl(f, "sauerstoff"), zahl(f, "h2s"), zahl(f, "h2s_grenze_ppm"),
                    reihe(f.path("methan_reihe"), JsonNode::asDouble), reihe(f.path("sauerstoff_reihe"), JsonNode::asDouble),
                    reihe(f.path("h2s_reihe"), JsonNode::asDouble), gruende(f.path("offen_gruende")));
            BiogasBefundRegel.GasUrteil u = BiogasBefundRegel.gasqualitaet(f.path("lage_aktuell").asBoolean(), a);
            JsonNode e = f.path("erwartet");
            assertThat(code(u.grund())).as(name).isEqualTo(text(e, "grund"));
            assertThat(u.schlecht()).as(name).isEqualTo(e.path("schlecht").asBoolean());
            assertThat(u.h2s()).as(name).isEqualTo(e.path("h2s").asBoolean());
            assertThat(u.methan()).as(name).isEqualTo(e.path("methan").asBoolean());
            assertThat(u.sauerstoff()).as(name).isEqualTo(e.path("sauerstoff").asBoolean());
        }
    }

    /** Eine Reihe als Läufe {@code [[wert, anzahl], ...]}; {@code null} heißt: kein Wert in diesen Minuten. */
    private static List<Double> lauf(JsonNode a) {
        List<Double> out = new ArrayList<>();
        for (JsonNode paar : a) {
            for (int i = 0; i < paar.get(1).asInt(); i++) {
                out.add(paar.get(0).isNull() ? null : paar.get(0).asDouble());
            }
        }
        return out;
    }

    @Test
    void jederBehaelterTemperaturVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("behaelter_temperatur").size()).isGreaterThanOrEqualTo(15);
        for (JsonNode f : VEKTOREN.path("behaelter_temperatur")) {
            String name = f.path("name").asText();
            JsonNode b = f.path("bereich");
            BiogasBehaelterRegel.Bereich bereich = b.isNull() ? null
                    : new BiogasBehaelterRegel.Bereich(b.get(0).asDouble(), b.get(1).asDouble());
            BiogasBehaelterRegel.TemperaturUrteil u = BiogasBehaelterRegel.temperatur(f.path("lage_aktuell").asBoolean(),
                    lauf(f.path("reihe")), bereich, f.path("offen_warm").asBoolean(), f.path("offen_kalt").asBoolean());
            JsonNode e = f.path("erwartet");
            assertThat(code(u.grund())).as(name).isEqualTo(text(e, "grund"));
            assertThat(u.warm()).as(name).isEqualTo(e.path("warm").asBoolean());
            assertThat(u.kalt()).as(name).isEqualTo(e.path("kalt").asBoolean());
        }
    }

    @Test
    void jederAntriebStoerungVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("antrieb_stoerung").size()).isGreaterThanOrEqualTo(10);
        for (JsonNode f : VEKTOREN.path("antrieb_stoerung")) {
            String name = f.path("name").asText();
            BiogasBehaelterRegel.StoerungUrteil u = BiogasBehaelterRegel.stoerung(f.path("lage_aktuell").asBoolean(),
                    reihe(f.path("minuten"), JsonNode::asInt), f.path("offen").asBoolean());
            assertThat(code(u.grund())).as(name).isEqualTo(text(f.path("erwartet"), "grund"));
            assertThat(u.gestoert()).as(name).isEqualTo(f.path("erwartet").path("gestoert").asBoolean());
        }
    }

    @Test
    void jederAntriebStehtLangVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("antrieb_steht_lang").size()).isGreaterThanOrEqualTo(12);
        for (JsonNode f : VEKTOREN.path("antrieb_steht_lang")) {
            String name = f.path("name").asText();
            BiogasBehaelterRegel.Stillstand s = new BiogasBehaelterRegel.Stillstand(ganz(f, "zustand"),
                    ganz(f, "aktuell_min"), ganz(f, "laengste_min"), f.path("abgeschlossen").asInt(),
                    f.path("gelernt").asBoolean());
            BiogasBehaelterRegel.StillstandUrteil u = BiogasBehaelterRegel.stehtLang(f.path("lage_aktuell").asBoolean(), s);
            assertThat(code(u.grund())).as(name).isEqualTo(text(f.path("erwartet"), "grund"));
            assertThat(u.stehtLang()).as(name).isEqualTo(f.path("erwartet").path("steht_lang").asBoolean());
        }
    }

    @Test
    void jederBehaelterVollVektorErgibtDasUrteilDesVertrags() {
        assertThat(VEKTOREN.path("behaelter_voll").size()).isGreaterThanOrEqualTo(15);
        for (JsonNode f : VEKTOREN.path("behaelter_voll")) {
            String name = f.path("name").asText();
            BiogasBehaelterRegel.VollUrteil u = BiogasBehaelterRegel.fastVoll(f.path("lage_aktuell").asBoolean(),
                    new BiogasBehaelterRegel.Fuellung(zahl(f, "fuellstand"), zahl(f, "anstieg_pro_tag"),
                            f.path("offen").asBoolean()));
            JsonNode e = f.path("erwartet");
            assertThat(code(u.grund())).as(name).isEqualTo(text(e, "grund"));
            assertThat(u.fastVoll()).as(name).isEqualTo(e.path("fast_voll").asBoolean());
            assertThat(u.vollInTagen()).as(name).isEqualTo(ganz(e, "voll_in_tage"));
        }
    }

    @Test
    void verlustIstSollMalDauerUndUnbekanntOhneSoll() {
        for (JsonNode f : VEKTOREN.path("verlust")) {
            Double v = BiogasBefundRegel.verlustKwh(zahl(f, "soll_kw"), f.path("minuten").asLong());
            if (f.path("verlust_kwh").isNull()) {
                assertThat(v).as(f.path("name").asText()).isNull();
            } else {
                assertThat(v).as(f.path("name").asText()).isCloseTo(f.path("verlust_kwh").asDouble(), within(0.001));
            }
        }
    }
}
