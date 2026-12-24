package com.voltpilot.api.biogasbefund;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Jungster;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.GeraetRepository.Teil;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Biogas-Lage fürs Portal (VOE-293 Teil biogas-portal): Werte mit Alter, unbekannt ist keine Null, ein zu altes Bild
 * gilt als veraltet, der Gasspeicher zählt nur mit gültigem Bit 4, Namen und Motorgrenze werden geprüft eingetragen.
 */
class BiogasLageDienstTest {

    private static final Instant JETZT = Instant.parse("2026-12-23T12:00:00Z");
    private static final UUID MANDANT = UUID.fromString("00000000-0000-0000-0000-0000000000aa");
    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-0000000000bb");
    private static final UUID GERAET = UUID.fromString("00000000-0000-0000-0000-0000000000cc");
    private static final UUID ENTITAET = UUID.fromString("00000000-0000-0000-0000-0000000000dd");

    private final AnlagensteuerungRepository steuerungen = mock(AnlagensteuerungRepository.class);
    private final BiogasBefundRepository repo = mock(BiogasBefundRepository.class);
    private final BiogasLageDienst dienst = new BiogasLageDienst(steuerungen, repo, new ObjectMapper(),
            Clock.fixed(JETZT, ZoneOffset.UTC));
    private final Steuerung steuerung = new Steuerung(GERAET, SITE, "S1", null, "Anlagensteuerung", null, null, null,
            ENTITAET, UUID.randomUUID(), null, null, null);
    private final List<Jungster> proben = new ArrayList<>();

    @BeforeEach
    void vorbereiten() {
        TenantContext.set(MANDANT);
        when(steuerungen.steuerungen(SITE)).thenReturn(List.of(steuerung));
        when(steuerungen.steuerung(GERAET)).thenReturn(Optional.of(steuerung));
        when(steuerungen.einheiten(GERAET)).thenReturn(List.of());
        when(steuerungen.juengste(eq(MANDANT), eq(ENTITAET), any())).thenAnswer(a -> {
            List<String> keys = a.getArgument(2);
            return proben.stream().filter(p -> keys.contains(p.pointKey())).toList();
        });
        when(repo.ueblich(any(), any(), any(), any(), anyInt())).thenReturn(Map.of());
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
    }

    private void probe(String key, double wert, long vorSekunden) {
        proben.add(new Jungster(key, JETZT.minusSeconds(vorSekunden), BigDecimal.valueOf(wert), "good"));
    }

    @Test
    void ohneBiogasBildIstDieLageNichtVorhanden_keinMotorsatzUndKeineNull() {
        BiogasLageDienst.Lage l = dienst.lage(SITE);
        assertThat(l.vorhanden()).isFalse();
        assertThat(l.stand()).isEqualTo("keine_daten");
        assertThat(l.motoren()).isEmpty();
        assertThat(l.gas()).isNull();
    }

    @Test
    void anlageOhneSteuerungIstNichtVorhanden() {
        when(steuerungen.steuerungen(SITE)).thenReturn(List.of());
        assertThat(dienst.lage(SITE).vorhanden()).isFalse();
    }

    @Test
    void werteKommenMitAlter_dasUnbekannteBleibtNull_derAltersgrenzeWegenSindSieVeraltet() {
        probe("biogas.b[1].art", 1, 30);
        probe("biogas.b[1].temperatur", 41.8, 30);
        probe("biogas.m[1].einheit", 1, 30);
        probe("biogas.m[1].kuehlwasser", 98, 30);
        probe("biogas.gas.methan", 52, 540);
        probe("biogas.gas.schwefelwasserstoff", 120, 30);

        BiogasLageDienst.Lage l = dienst.lage(SITE);

        assertThat(l.vorhanden()).isTrue();
        assertThat(l.stand()).isEqualTo("aktuell");
        assertThat(l.behaelter()).singleElement().satisfies(b -> {
            assertThat(b.nr()).isEqualTo(1);
            assertThat(b.temperatur().wert()).isEqualTo(41.8);
            assertThat(b.temperatur().aktuell()).isTrue();
            assertThat(b.fuellstand().wert()).as("keine Probe ist unbekannt, nie 0").isNull();
        });
        assertThat(l.motoren()).singleElement().satisfies(m -> {
            assertThat(m.kuehlwasser().wert()).isEqualTo(98.0);
            assertThat(m.abgas().wert()).isNull();
            assertThat(m.fehler()).isEmpty();
        });
        assertThat(l.gas().methan().wert()).isEqualTo(52.0);
        assertThat(l.gas().methan().aktuell()).as("die Gasanalyse ist neun Minuten alt").isFalse();
        assertThat(l.gas().schwefelwasserstoff().aktuell()).isTrue();
    }

    @Test
    void einBildAelterAlsDieFrischeIstVeraltetUndBehaeltSeinenWert() {
        probe("biogas.m[1].einheit", 1, 900);
        probe("biogas.m[1].oeldruck", 0, 900);

        BiogasLageDienst.Lage l = dienst.lage(SITE);

        assertThat(l.stand()).isEqualTo("veraltet");
        assertThat(l.motoren().get(0).oeldruck().wert()).as("0 bar ist ein Messwert, nicht unbekannt").isEqualTo(0.0);
        assertThat(l.motoren().get(0).oeldruck().aktuell()).isFalse();
    }

    @Test
    void einFuenfMinutenFeldIstNachVierMinutenNochAktuell_dieMinutenfelderNachVierMinutenNicht() {
        probe("biogas.m[1].einheit", 1, 30);
        probe("biogas.m[1].betriebsstunden", 61240, 240);
        probe("biogas.m[1].kuehlwasser", 98, 240);

        BiogasLageDienst.Lage l = dienst.lage(SITE);

        assertThat(l.motoren().get(0).betriebsstunden().aktuell()).as("300-s-Feld: zwei Takte sind 600 s").isTrue();
        assertThat(l.motoren().get(0).kuehlwasser().aktuell()).as("Minutenfeld: 180 s gelten").isFalse();
    }

    @Test
    void derGasspeicherZaehltNurMitGueltigemBit4() {
        probe("biogas.gas.methan", 52, 30);
        probe("erzeuger.a.speicher_fuellstand", 90, 30);
        probe("erzeuger.a.a_gueltig", 0b01111, 30);
        assertThat(dienst.lage(SITE).gas().gasspeicher().wert()).isNull();

        proben.removeIf(p -> p.pointKey().equals("erzeuger.a.a_gueltig"));
        probe("erzeuger.a.a_gueltig", 0b10000, 30);
        assertThat(dienst.lage(SITE).gas().gasspeicher().wert()).isEqualTo(90.0);
    }

    @Test
    void motorFehlerCodesSindNurDieVonNullVerschiedenen() {
        probe("biogas.m[1].einheit", 1, 30);
        probe("biogas.m[1].fehler1", 0, 30);
        probe("biogas.m[1].fehler2", 3017, 30);
        probe("biogas.m[1].fehler3", 0, 30);

        assertThat(dienst.lage(SITE).motoren().get(0).fehler()).containsExactly(3017);
    }

    @Test
    void namenUndMotorgrenzeKommenMitInDieLage() {
        probe("biogas.b[1].art", 1, 30);
        when(repo.biogasNamen(GERAET)).thenReturn("{\"b\":{\"1\":\"Fermenter\"}}");
        when(repo.h2sGrenzePpm(GERAET)).thenReturn(200);

        BiogasLageDienst.Lage l = dienst.lage(SITE);

        assertThat(l.behaelter().get(0).name()).isEqualTo("Fermenter");
        assertThat(l.h2sGrenzePpm()).isEqualTo(200);
    }

    @Test
    void einrichtenSchreibtGeprueftNamenUndGrenze_leerLoescht() {
        dienst.einrichten(GERAET, new BiogasLageDienst.Einrichten(200,
                Map.of("b", Map.of("1", "  Fermenter ", "2", ""), "m", Map.of("1", "BHKW Nord"))));

        org.mockito.ArgumentCaptor<String> namen = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(repo).biogasEinrichten(eq(GERAET), eq(200), namen.capture());
        assertThat(namen.getValue()).contains("\"Fermenter\"", "\"BHKW Nord\"").doesNotContain("\"2\"");
    }

    @Test
    void einrichtenLehntUnsinnMitAndererStatusZeileAb() {
        for (Integer grenze : new Integer[] {0, -5, 100001}) {
            assertThatThrownBy(() -> dienst.einrichten(GERAET, new BiogasLageDienst.Einrichten(grenze, Map.of())))
                    .as("Grenze " + grenze).isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
        for (Map<String, Map<String, String>> schlecht : List.of(
                Map.of("b", Map.of("9", "zu viele")),
                Map.of("a", Map.of("17", "zu viele")),
                Map.of("m", Map.of("5", "zu viele")),
                Map.of("b", Map.of("x", "keine Zahl")),
                Map.of("z", Map.of("1", "kein Abschnitt")),
                Map.of("b", Map.of("1", "x".repeat(61))))) {
            assertThatThrownBy(() -> dienst.einrichten(GERAET, new BiogasLageDienst.Einrichten(null, schlecht)))
                    .as(schlecht.toString()).isInstanceOf(ResponseStatusException.class)
                    .extracting(e -> ((ResponseStatusException) e).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
    }

    @Test
    void einrichtenOhneSteuerungIst404() {
        when(steuerungen.steuerung(GERAET)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> dienst.einrichten(GERAET, new BiogasLageDienst.Einrichten(null, Map.of())))
                .extracting(e -> ((ResponseStatusException) e).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void derUeblicheBereichWirdNurAlleFuenfMinutenNeuBerechnet_nichtBeiJedemAbrufDerOffenenSeiten() {
        Instant[] jetzt = {JETZT};
        Clock uhr = new Clock() {
            @Override public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
            @Override public Clock withZone(java.time.ZoneId zone) { return this; }
            @Override public Instant instant() { return jetzt[0]; }
        };
        BiogasLageDienst d = new BiogasLageDienst(steuerungen, repo, new ObjectMapper(), uhr);
        probe("biogas.b[1].art", 1, 30);
        probe("biogas.b[1].temperatur", 41.8, 30);

        d.lage(SITE);
        jetzt[0] = JETZT.plusSeconds(10);
        d.lage(SITE);
        jetzt[0] = JETZT.plusSeconds(299);
        d.lage(SITE);
        verify(repo, times(1)).ueblich(any(), any(), any(), any(), anyInt());

        jetzt[0] = JETZT.plusSeconds(300);
        d.lage(SITE);
        verify(repo, times(2)).ueblich(any(), any(), any(), any(), anyInt());
    }
}
