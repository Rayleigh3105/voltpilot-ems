package com.voltpilot.api.biogas;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.biogas.BiogasBild.Anfrage;
import com.voltpilot.api.biogas.BiogasBild.Feld;
import com.voltpilot.api.biogas.BiogasBild.Lesung;
import com.voltpilot.api.biogas.BiogasBild.Segment;
import com.voltpilot.api.biogas.BiogasBild.Wert;
import com.voltpilot.api.biogas.BiogasBild.Zahlen;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/**
 * Rein, ohne Docker: der Java-Zwilling liest jeden Fall von {@code docs/contracts/v2/biogas-bild-vectors.json}
 * wie der Go-Leser (VOE-293, Teil biogas-bild).
 */
class BiogasBildVektorenTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static JsonNode v;

    @BeforeAll
    static void lade() throws Exception {
        v = MAPPER.readTree(Files.readString(Path.of("..", "..", "docs", "contracts", "v2", "biogas-bild-vectors.json")));
    }

    private static int[] woerter(JsonNode a) {
        int[] out = new int[a.size()];
        for (int i = 0; i < out.length; i++) out[i] = a.get(i).asInt();
        return out;
    }

    private static List<Anfrage> anfragen(JsonNode a) {
        List<Anfrage> out = new ArrayList<>();
        for (JsonNode x : a) out.add(new Anfrage(x.get(0).asInt(), x.get(1).asInt()));
        return out;
    }

    @Test
    void leseregelnUndFeldtabelleGlebenDemVertrag() {
        assertThat(v.path("registerbild").path("basis").asInt()).isEqualTo(BiogasBild.BASIS);
        JsonNode l = v.path("lesen");
        assertThat(l.path("max_woerter_je_anfrage").asInt()).isEqualTo(BiogasBild.MAX_WOERTER_JE_ANFRAGE);
        assertThat(l.path("max_texte_je_anfrage").asInt()).isEqualTo(BiogasBild.MAX_TEXTE_JE_ANFRAGE);
        assertThat(l.path("stehtab_lesungen").asInt()).isEqualTo(BiogasBild.STEHT_AB_LESUNGEN);
        assertThat(l.path("ueberlauf_schritt_max").asInt()).isEqualTo(BiogasBild.UEBERLAUF_SCHRITT_MAX);
        assertThat(l.path("frische_grenze_s").asLong()).isEqualTo(BiogasBild.FRISCHE_GRENZE_S);
        JsonNode felder = v.path("felder");
        assertThat(BiogasBild.FELDER).hasSize(felder.size());
        for (int i = 0; i < felder.size(); i++) {
            JsonNode d = felder.get(i);
            Feld f = BiogasBild.FELDER.get(i);
            String wo = d.path("punkt").asText();
            assertThat(f.abschnitt()).as(wo).isEqualTo(d.path("abschnitt").asText());
            assertThat(f.name()).as(wo).isEqualTo(d.path("feld").asText());
            assertThat(f.versatz()).as(wo).isEqualTo(d.path("versatz").asInt());
            assertThat(f.typ().name()).as(wo).isEqualTo(d.path("typ").asText());
            assertThat(f.art()).as(wo).isEqualTo(d.path("art").asText());
            assertThat(f.skala()).as(wo).isEqualTo(d.path("skala").asDouble());
            assertThat(f.kadenzS()).as(wo).isEqualTo(d.path("kadenz_s").asInt());
            assertThat(f.decktDurch()).as(wo).isEqualTo(d.path("deckt_durch").isNull() ? null : d.path("deckt_durch").asText());
            assertThat(f.einheit()).as(wo).isEqualTo(d.path("einheit").isNull() ? null : d.path("einheit").asText());
            assertThat(f.punkt(f.abschnitt().equals("gas") ? 1 : 0).replace("[0]", "[*]")).as(wo)
                    .isEqualTo(d.path("punkt").asText());
        }
    }

    @Test
    void leseFaelle() {
        for (JsonNode fall : v.path("faelle")) {
            String name = fall.path("name").asText();
            List<Segment> segs = new ArrayList<>();
            for (JsonNode s : fall.path("input").path("segmente")) {
                segs.add(new Segment(s.path("ab").asInt(), woerter(s.path("woerter"))));
            }
            JsonNode e = fall.path("expected");
            Lesung l = BiogasBild.lies(segs);
            assertThat(l.lesbar()).as(name).isEqualTo(e.path("ergebnis").asText().equals("lesbar"));
            assertThat(l.grund()).as(name).isEqualTo(e.path("grund").isNull() ? null : e.path("grund").asText());
            if (e.has("kopf")) {
                JsonNode k = e.path("kopf");
                assertThat(l.kopf()).as(name).isNotNull();
                assertThat(l.kopf().versionHaupt()).as(name).isEqualTo(k.path("version_haupt").asInt());
                assertThat(l.kopf().versionNeben()).as(name).isEqualTo(k.path("version_neben").asInt());
                assertThat(l.kopf().zahlen()).as(name).isEqualTo(new Zahlen(k.path("n_behaelter").asInt(),
                        k.path("n_antriebe").asInt(), k.path("n_motoren").asInt()));
                assertThat(l.kopf().herzschlag()).as(name).isEqualTo(k.path("herzschlag").asInt());
            }
            if (!l.lesbar()) continue;
            JsonNode werte = e.path("werte");
            assertThat(l.werte()).as(name + " Anzahl Werte").hasSize(werte.size());
            for (Wert w : l.werte()) {
                JsonNode soll = werte.path(w.punkt());
                assertThat(soll.isMissingNode()).as(name + " " + w.punkt() + " erwartet").isFalse();
                assertThat(w.roh()).as(name + " " + w.punkt()).isEqualTo(soll.isNull() ? null : soll.asLong());
                JsonNode grund = e.path("gruende").path(w.punkt());
                assertThat(w.grund()).as(name + " Grund " + w.punkt()).isEqualTo(grund.isMissingNode() ? null : grund.asText());
                JsonNode bits = e.path("bits").path(w.punkt());
                if (!bits.isMissingNode()) {
                    bits.fields().forEachRemaining(b -> assertThat(w.flags().get(b.getKey()))
                            .as(name + " " + w.punkt() + "." + b.getKey())
                            .isEqualTo(b.getValue().isNull() ? null : b.getValue().asBoolean()));
                }
            }
        }
    }

    @Test
    void plaeneUndBudget() {
        for (JsonNode p : v.path("plaene")) {
            Zahlen z = new Zahlen(p.path("n_behaelter").asInt(), p.path("n_antriebe").asInt(), p.path("n_motoren").asInt());
            assertThat(BiogasBild.planeAnfragen(z)).as(z.toString()).isEqualTo(anfragen(p.path("anfragen")));
            assertThat(BiogasBild.werteJeMinute(z)).as(z.toString())
                    .isCloseTo(p.path("werte_je_minute").asDouble(), org.assertj.core.data.Offset.offset(1e-9));
            assertThat(BiogasBild.werteJeMinute(z)).isLessThan(v.path("lesen").path("werte_je_minute_grenze").asInt());
        }
    }

    @Test
    void namen() {
        for (JsonNode n : v.path("namen").path("faelle")) {
            String name = n.path("name").asText();
            Zahlen z = new Zahlen(n.path("nb").asInt(), n.path("na").asInt(), n.path("nm").asInt());
            assertThat(BiogasBild.namenAnfragen(z)).as(name).isEqualTo(anfragen(n.path("anfragen")));
            for (int i = 0; i < n.path("woerter").size(); i++) {
                JsonNode soll = n.path("erwartet").get(i);
                assertThat(BiogasBild.liesText(woerter(n.path("woerter").get(i)))).as(name + " Text " + i)
                        .isEqualTo(soll.isNull() ? null : soll.asText());
            }
            JsonNode t32 = n.path("text_32_zeichen");
            if (!t32.isMissingNode()) {
                assertThat(BiogasBild.liesText(woerter(t32.path("woerter")))).isEqualTo(t32.path("erwartet").asText());
            }
        }
    }

    @Test
    void herzschlagFolgen() {
        for (JsonNode folge : v.path("folgen")) {
            Integer vorher = null;
            int steht = 0;
            for (JsonNode l : folge.path("lesungen")) {
                String wo = folge.path("name").asText();
                if (!l.path("herzschlag").isNull()) {
                    int jetzt = l.path("herzschlag").asInt();
                    String urteil = BiogasBild.herzschlagUrteil(vorher, jetzt);
                    steht = urteil.equals("steht") ? steht + 1 : 0;
                    vorher = jetzt;
                    assertThat(urteil).as(wo).isEqualTo(l.path("urteil").asText());
                }
                assertThat(steht).as(wo).isEqualTo(l.path("steht").asInt());
                assertThat(steht + 1 >= BiogasBild.STEHT_AB_LESUNGEN).as(wo).isEqualTo(l.path("stale").asBoolean());
            }
        }
    }

    @Test
    void frischeDesBilds() {
        for (JsonNode f : v.path("frische")) {
            Long alter = f.path("alter_s").isNull() ? null : f.path("alter_s").asLong();
            assertThat(BiogasBild.istAktuell(alter)).as("Alter " + alter)
                    .isEqualTo(f.path("urteil").asText().equals("aktuell"));
        }
    }
}
