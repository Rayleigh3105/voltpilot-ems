package com.voltpilot.api.biogasbefund;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Jungster;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.zugriff.Recht;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die zwei Routen der Biogas-Lage (VOE-293 Teil biogas-portal) über echtes HTTP: Antwortform mit {@code null} für
 * Unbekanntes, 404 für eine fremde Anlage und ein fremdes Gerät, 400 für eine Grenze außerhalb von 1 bis 100000 ppm. Das
 * Recht {@code geraet.einrichten} prüft der Rechte-Zaun (Matrix: {@code RechtMatrixApiTest}); hier steht nur, dass die
 * Route es verlangt.
 */
class BiogasLageApiTest {

    private static final Instant JETZT = Instant.parse("2026-12-23T12:00:00Z");
    private static final UUID MANDANT = UUID.fromString("00000000-0000-0000-0000-0000000000aa");
    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-0000000000bb");
    private static final UUID GERAET = UUID.fromString("00000000-0000-0000-0000-0000000000cc");
    private static final UUID ENTITAET = UUID.fromString("00000000-0000-0000-0000-0000000000dd");

    private final AnlagensteuerungRepository steuerungen = mock(AnlagensteuerungRepository.class);
    private final BiogasBefundRepository repo = mock(BiogasBefundRepository.class);
    private final Geltungsbereich geltungsbereich = mock(Geltungsbereich.class);
    private MockMvc http;

    @BeforeEach
    void vorbereiten() {
        TenantContext.set(MANDANT);
        Steuerung s = new Steuerung(GERAET, SITE, "S1", null, "Anlagensteuerung", null, null, null, ENTITAET,
                UUID.randomUUID(), null, null, null);
        when(steuerungen.steuerungen(SITE)).thenReturn(List.of(s));
        when(steuerungen.steuerung(GERAET)).thenReturn(Optional.of(s));
        when(steuerungen.einheiten(GERAET)).thenReturn(List.of());
        when(steuerungen.juengste(any(), any(), any())).thenReturn(List.of(
                new Jungster("biogas.m[1].einheit", JETZT.minusSeconds(30), BigDecimal.ONE, "good"),
                new Jungster("biogas.m[1].kuehlwasser", JETZT.minusSeconds(30), BigDecimal.valueOf(98), "good")));
        var dienst = new BiogasLageDienst(steuerungen, repo, new ObjectMapper(), Clock.fixed(JETZT, ZoneOffset.UTC));
        http = MockMvcBuilders.standaloneSetup(new BiogasLageController(dienst, geltungsbereich))
                .setMessageConverters(new MappingJackson2HttpMessageConverter()).build();
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
    }

    @Test
    void lageKommtMitWertenUndNullStattNullFuerUnbekanntes() throws Exception {
        http.perform(get("/api/v1/sites/" + SITE + "/biogas"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.vorhanden").value(true))
                .andExpect(jsonPath("$.motoren[0].kuehlwasser.wert").value(98.0))
                .andExpect(jsonPath("$.motoren[0].kuehlwasser.aktuell").value(true))
                .andExpect(jsonPath("$.motoren[0].abgas.wert").value((Object) null))
                .andExpect(jsonPath("$.motoren[0].oeldruck.aktuell").value(false));
    }

    @Test
    void tageskurveEinesBehaeltersKommtInViertelstundenSeitBerlinerMitternacht() throws Exception {
        // 12:00 UTC = 13:00 Berlin (Winterzeit): der Tag beginnt um 23:00 UTC des Vortags (Sekunden seit 1970, der Wandler dieses Tests schreibt keine ISO-Zeit).
        when(steuerungen.verlauf(any(), any(), any(), any(), any(), org.mockito.ArgumentMatchers.eq(15),
                org.mockito.ArgumentMatchers.eq(false))).thenReturn(List.of(
                new AnlagensteuerungRepository.Eimer("biogas.b[1].temperatur", Instant.parse("2026-12-23T11:45:00Z"),
                        BigDecimal.valueOf(41.8), BigDecimal.valueOf(41.7), BigDecimal.valueOf(41.9),
                        BigDecimal.valueOf(41.9), 15),
                new AnlagensteuerungRepository.Eimer("biogas.b[1].fuellstand", Instant.parse("2026-12-23T11:45:00Z"),
                        BigDecimal.valueOf(82), BigDecimal.valueOf(82), BigDecimal.valueOf(82), BigDecimal.valueOf(82), 15)));

        http.perform(get("/api/v1/sites/{s}/biogas/behaelter/1/heute", SITE))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nr").value(1))
                .andExpect(jsonPath("$.von").value(1797980400.0))
                .andExpect(jsonPath("$.temperatur[0].wert").value(41.8))
                .andExpect(jsonPath("$.fuellstand[0].wert").value(82.0));
    }

    @Test
    void tageskurveEinesBehaelterAusserhalbDesBildsIst404_undEineFremdeAnlageAuch() throws Exception {
        http.perform(get("/api/v1/sites/{s}/biogas/behaelter/9/heute", SITE)).andExpect(status().isNotFound());
        doThrow(new ResponseStatusException(HttpStatus.NOT_FOUND)).when(geltungsbereich).requireSite(SITE);
        http.perform(get("/api/v1/sites/{s}/biogas/behaelter/1/heute", SITE)).andExpect(status().isNotFound());
    }

    @Test
    void eineFremdeAnlageIst404_undDieLageWirdNichtGelesen() throws Exception {
        doThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden."))
                .when(geltungsbereich).requireSite(SITE);
        http.perform(get("/api/v1/sites/" + SITE + "/biogas")).andExpect(status().isNotFound());
        verify(steuerungen, never()).steuerungen(any());
    }

    @Test
    void einFremdesGeraetIst404BeimEinrichten() throws Exception {
        UUID fremd = UUID.randomUUID();
        when(steuerungen.steuerung(fremd)).thenReturn(Optional.empty());
        http.perform(put("/api/v1/geraete/" + fremd + "/anlagensteuerung/biogas").contentType(MediaType.APPLICATION_JSON)
                .content("{\"h2sGrenzePpm\":200,\"namen\":{}}")).andExpect(status().isNotFound());
        verify(repo, never()).biogasEinrichten(any(), any(), any());
    }

    @Test
    void eineGrenzeAusserhalbVonEinsBisHunderttausendPpmIst400UndSchreibtNichts() throws Exception {
        for (String grenze : List.of("0", "100001", "-5")) {
            http.perform(put("/api/v1/geraete/" + GERAET + "/anlagensteuerung/biogas").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"h2sGrenzePpm\":" + grenze + ",\"namen\":{}}")).andExpect(status().isBadRequest());
        }
        verify(repo, never()).biogasEinrichten(any(), any(), any());
    }

    @Test
    void eineNummerAusserhalbDesBildsIst400() throws Exception {
        http.perform(put("/api/v1/geraete/" + GERAET + "/anlagensteuerung/biogas").contentType(MediaType.APPLICATION_JSON)
                .content("{\"h2sGrenzePpm\":200,\"namen\":{\"b\":{\"9\":\"zu viel\"}}}")).andExpect(status().isBadRequest());
    }

    @Test
    void dasEinrichtenVerlangtDasRechtGeraetEinrichtenAmGeraet() throws Exception {
        Recht recht = BiogasLageController.class.getMethod("einrichten", UUID.class, BiogasLageDienst.Einrichten.class)
                .getAnnotation(Recht.class);
        assertThat(recht.value()).containsExactly("geraet.einrichten");
        assertThat(recht.ziel().name()).isEqualTo("GERAET");
    }
}
