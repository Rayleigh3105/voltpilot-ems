package com.voltpilot.api.werkstatt;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.fernwartung.Ipv4Netz;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die reinen Regeln der Werkstatt: die geschlossene Liste der Prüfungen gegen
 * ihren Vektor und das LAN-Netz nach Entscheid 6a.
 */
class WerkstattRegelnTest {

    private static final List<Ipv4Netz> WARTUNG = List.of(Ipv4Netz.parse("10.10.16.0/20"),
            Ipv4Netz.parse("10.10.32.0/24"));

    /** Der Vektor, den auch das Portal liest; eine eigene Liste hier wäre eine zweite Wahrheit. */
    @Test
    void diePruefungenSindDieDesVektors() throws Exception {
        JsonNode v = new ObjectMapper().readTree(Files.readString(
                Path.of("..", "..", "docs", "contracts", "werkstatt-pruefungen.json")));
        List<String> ids = new ArrayList<>();
        v.path("pruefungen").forEach(p -> ids.add(p.path("id").asText()));
        assertThat(ids).isNotEmpty().isEqualTo(WerkstattPruefungen.ALLE);
    }

    /** Die Liste des PFC200 steht im selben Vektor unter {@code geraete.pfc200}. */
    @Test
    void diePruefungenDesPfc200SindDieDesVektors() throws Exception {
        JsonNode v = new ObjectMapper().readTree(Files.readString(
                Path.of("..", "..", "docs", "contracts", "werkstatt-pruefungen.json")));
        List<String> ids = new ArrayList<>();
        v.path("geraete").path("pfc200").path("pruefungen").forEach(p -> ids.add(p.path("id").asText()));
        assertThat(ids).isNotEmpty().isEqualTo(WerkstattPruefungen.PFC200);
        assertThat(WerkstattPruefungen.fuer(WerkstattRegel.PFC200)).isEqualTo(WerkstattPruefungen.PFC200);
        assertThat(WerkstattPruefungen.fuer(WerkstattRegel.MANGO)).isEqualTo(WerkstattPruefungen.ALLE);
        // Keine Prüfung für SPS oder Firmware, kein Einrichtungs-WLAN.
        assertThat(WerkstattPruefungen.PFC200).noneMatch(p -> p.contains("sps") || p.contains("koppel")
                || p.contains("firmware") || p.contains("wlan"));
        assertThat(WerkstattPruefungen.fehlend(WerkstattRegel.PFC200, List.of("zugaenge", "neustart")))
                .containsExactly("notfall_schluessel", "tunnel_status", "anmeldeprobe", "host_schluessel",
                        "fenster_zu", "netze", "dienste_zu", "update_bereit", "grundprogramm", "codesys_benutzer",
                        "direktvermarktung_bereit");
        assertThat(WerkstattPruefungen.unbekannt(WerkstattRegel.PFC200, List.of("zugaenge", "root_passwort",
                "lan_netz"))).containsExactly("lan_netz", "root_passwort");
    }

    @Test
    void fehlendUndUnbekanntInDerReihenfolgeDerRegel() {
        assertThat(WerkstattPruefungen.fehlend(List.of("neustart", "root_passwort")))
                .containsExactly("notfall_schluessel", "tunnel_status", "anmeldeprobe", "host_schluessel",
                        "fenster_zu", "lan_netz", "weboberflaeche_aus", "update_bereit", "einrichtung_wlan_bereit",
                        "direktvermarktung_bereit");
        assertThat(WerkstattPruefungen.fehlend(WerkstattPruefungen.ALLE)).isEmpty();
        assertThat(WerkstattPruefungen.unbekannt(List.of("neustart", "zz", "aa", "zz"))).containsExactly("aa", "zz");
    }

    /**
     * Übergangsfrist für einrichtung_wlan_bereit (Entscheid des Kapitäns vom
     * 15.11.2026 zu PR #1885): nur wenn genau und nur sie fehlt, und nur vor
     * der Frist.
     */
    @Test
    void uebergangNurFuerEinrichtungWlanBereitUndNurVorDerFrist() {
        Instant frist = WerkstattPruefungen.EINRICHTUNG_WLAN_UEBERGANG_BIS;
        List<String> nurSie = List.of("einrichtung_wlan_bereit");
        assertThat(WerkstattPruefungen.uebergangGilt(nurSie, frist.minus(1, ChronoUnit.SECONDS))).isTrue();
        assertThat(WerkstattPruefungen.uebergangGilt(nurSie, frist)).isFalse();
        assertThat(WerkstattPruefungen.uebergangGilt(nurSie, frist.plus(1, ChronoUnit.SECONDS))).isFalse();
        Instant vorDerFrist = frist.minus(1, ChronoUnit.SECONDS);
        assertThat(WerkstattPruefungen.uebergangGilt(List.of("lan_netz"), vorDerFrist)).isFalse();
        assertThat(WerkstattPruefungen.uebergangGilt(List.of("einrichtung_wlan_bereit", "lan_netz"), vorDerFrist))
                .isFalse();
        assertThat(WerkstattPruefungen.uebergangGilt(List.of(), vorDerFrist)).isFalse();
    }

    /**
     * Übergangsfristen gemeinsam (Stufe 5 der Direktvermarktung, dasselbe
     * Muster): jede fehlende Prüfung muss eine Übergangs-Prüfung innerhalb
     * ihrer eigenen Frist sein - auch beide zusammen, aber nie eine Pflicht-
     * Prüfung und nie nach der Frist.
     */
    @Test
    void uebergangGiltFuerJedeUebergangsPruefungInIhrerFrist() {
        Instant dvFrist = WerkstattPruefungen.DIREKTVERMARKTUNG_UEBERGANG_BIS;
        Instant wlanFrist = WerkstattPruefungen.EINRICHTUNG_WLAN_UEBERGANG_BIS;
        Instant vorBeiden = Instant.parse("2026-11-26T12:00:00Z");
        assertThat(vorBeiden).isBefore(wlanFrist);
        List<String> dv = List.of("direktvermarktung_bereit");
        assertThat(WerkstattPruefungen.uebergangGiltFuer(dv, dvFrist.minus(1, ChronoUnit.SECONDS))).isTrue();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(dv, dvFrist)).isFalse();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(
                List.of("einrichtung_wlan_bereit", "direktvermarktung_bereit"), vorBeiden)).isTrue();
        // Nach der WLAN-Frist, vor der DV-Frist: nur die DV-Prüfung darf noch fehlen.
        Instant zwischen = wlanFrist.plus(1, ChronoUnit.SECONDS);
        assertThat(zwischen).isBefore(dvFrist);
        assertThat(WerkstattPruefungen.uebergangGiltFuer(dv, zwischen)).isTrue();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(
                List.of("einrichtung_wlan_bereit", "direktvermarktung_bereit"), zwischen)).isFalse();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(List.of("direktvermarktung_bereit", "lan_netz"),
                vorBeiden)).isFalse();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(List.of(), vorBeiden)).isFalse();
    }

    /**
     * Übergangsfrist für codesys_benutzer (PFC200, Entscheid des Kapitäns vom
     * 09.12.2026), dasselbe Muster wie oben, auch zusammen mit der laufenden
     * Direktvermarktungs-Frist.
     */
    @Test
    void uebergangGiltFuerCodesysBenutzerInSeinerFrist() {
        Instant cbFrist = WerkstattPruefungen.CODESYS_BENUTZER_UEBERGANG_BIS;
        Instant dvFrist = WerkstattPruefungen.DIREKTVERMARKTUNG_UEBERGANG_BIS;
        assertThat(dvFrist).isBefore(cbFrist);
        List<String> cb = List.of("codesys_benutzer");
        assertThat(WerkstattPruefungen.uebergangGiltFuer(cb, cbFrist.minus(1, ChronoUnit.SECONDS))).isTrue();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(cb, cbFrist)).isFalse();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(cb, cbFrist.plus(1, ChronoUnit.SECONDS))).isFalse();
        // Vor beiden Fristen dürfen direktvermarktung_bereit und codesys_benutzer zusammen fehlen.
        Instant vorBeiden = dvFrist.minus(1, ChronoUnit.SECONDS);
        assertThat(WerkstattPruefungen.uebergangGiltFuer(
                List.of("direktvermarktung_bereit", "codesys_benutzer"), vorBeiden)).isTrue();
        // Nach der DV-Frist, vor der codesys_benutzer-Frist: nur codesys_benutzer darf noch fehlen.
        Instant zwischen = dvFrist.plus(1, ChronoUnit.SECONDS);
        assertThat(zwischen).isBefore(cbFrist);
        assertThat(WerkstattPruefungen.uebergangGiltFuer(cb, zwischen)).isTrue();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(
                List.of("direktvermarktung_bereit", "codesys_benutzer"), zwischen)).isFalse();
        assertThat(WerkstattPruefungen.uebergangGiltFuer(List.of("codesys_benutzer", "zugaenge"),
                cbFrist.minus(1, ChronoUnit.SECONDS))).isFalse();
    }

    @Test
    void einUnueblichesPrivatesNetzGilt() {
        LanNetz lan = LanNetz.parse(" 10.213.0.1/24 ", WARTUNG);
        assertThat(lan.text()).isEqualTo("10.213.0.1/24");
        assertThat(lan.boxAdresse()).isEqualTo("10.213.0.1");
        assertThat(lan.netz()).hasToString("10.213.0.0/24");
        assertThat(LanNetz.parse(LanNetz.VORSCHLAG, WARTUNG).text()).isEqualTo(LanNetz.VORSCHLAG);
        assertThat(LanNetz.parse("172.20.7.1/24", WARTUNG).text()).isEqualTo("172.20.7.1/24");
        assertThat(LanNetz.parse("192.168.213.1/28", WARTUNG).text()).isEqualTo("192.168.213.1/28");
    }

    @Test
    void uebelicheHeimnetzeUndDieNetzeDesWartungsserversNicht() {
        assertThatThrownBy(() -> LanNetz.parse("192.168.1.1/24", WARTUNG))
                .hasMessageContaining("übliches Netz von Heimroutern");
        assertThatThrownBy(() -> LanNetz.parse("192.168.178.2/24", WARTUNG))
                .hasMessageContaining("192.168.178.0/24");
        assertThatThrownBy(() -> LanNetz.parse("192.168.0.1/16", WARTUNG))
                .hasMessageContaining("übliches Netz");
        assertThatThrownBy(() -> LanNetz.parse("10.10.17.1/24", WARTUNG))
                .hasMessageContaining("Wartungsservers");
        assertThatThrownBy(() -> LanNetz.parse("10.10.0.1/16", WARTUNG))
                .hasMessageContaining("Wartungsservers");
    }

    @Test
    void formLageUndHostAdresse() {
        assertThatThrownBy(() -> LanNetz.parse("10.213.0.1", WARTUNG)).hasMessageContaining("Präfix");
        assertThatThrownBy(() -> LanNetz.parse("", WARTUNG)).hasMessageContaining("keine Adresse");
        assertThatThrownBy(() -> LanNetz.parse(null, WARTUNG)).hasMessageContaining("keine Adresse");
        assertThatThrownBy(() -> LanNetz.parse("10.213.0.256/24", WARTUNG)).hasMessageContaining("keine Adresse");
        assertThatThrownBy(() -> LanNetz.parse("10.213.0.1/8", WARTUNG)).hasMessageContaining("/16 und /28");
        assertThatThrownBy(() -> LanNetz.parse("10.213.0.1/30", WARTUNG)).hasMessageContaining("/16 und /28");
        assertThatThrownBy(() -> LanNetz.parse("10.213.0.0/24", WARTUNG)).hasMessageContaining("Host-Adresse");
        assertThatThrownBy(() -> LanNetz.parse("10.213.0.255/24", WARTUNG)).hasMessageContaining("Host-Adresse");
        assertThatThrownBy(() -> LanNetz.parse("100.64.0.1/24", WARTUNG)).hasMessageContaining("kein privates");
        assertThatThrownBy(() -> LanNetz.parse("172.15.255.1/24", WARTUNG)).hasMessageContaining("kein privates");
    }
}
