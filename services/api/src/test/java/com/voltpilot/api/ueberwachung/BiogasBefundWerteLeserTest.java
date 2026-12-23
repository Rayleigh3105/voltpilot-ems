package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository.Befund;
import com.voltpilot.api.repo.DirektvermarktungRepository;
import com.voltpilot.api.repo.DirektvermarktungRepository.Stand;
import com.voltpilot.api.ueberwachung.WerteLeser.Bezug;
import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Die Biogas-Meldungen (VOE-293 Teil bhkw-befunde): die Sätze der Befunde, die Probewoche (7 Tage nur an die Person,
 * die die Anlage eingerichtet hat, am achten Tag die Rollen ab Werk) und „Motor steht" unterdrückt
 * {@code direktvermarktung.anlage_folgt_nicht}.
 */
class BiogasBefundWerteLeserTest {

    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-00000000000b");
    private static final Instant JETZT = Instant.parse("2026-12-23T12:00:00Z");
    private static final ObjectMapper JSON = new ObjectMapper();

    private final BiogasBefundRepository repo = mock(BiogasBefundRepository.class);
    private final BiogasBefundWerteLeser leser = new BiogasBefundWerteLeser(repo);

    private static Befund motor(String art, Double fuell, Double verlust) {
        return new Befund(UUID.randomUUID(), SITE, art, 1, "BHKW 1", Instant.parse("2026-12-23T10:40:00Z"),
                JETZT, 400.0, fuell, null, false, verlust);
    }

    @Test
    void motorSteht_nenntUhrzeitGasUndVerlustInKwh() {
        // 10:40 UTC = 11:40 Uhr in Berlin (Winterzeit); 400 kW x 20 min / 60 = 133,3 kWh -> "133".
        String satz = leser.satz(BiogasBefundWerteLeser.FELD_MOTOR_STEHT,
                List.of(motor("motor_steht", 55.0, 133.3333)));
        assertThat(satz).isEqualTo("BHKW 1 steht seit 11:40 Uhr, obwohl Gas da ist (Gasspeicher 55 %). "
                + "Bisher fehlen etwa 133 kWh Strom.");
    }

    @Test
    void ohneGasspeicherSignalSagtDerSatzMotorStehtOhneErkanntenGrund_undRechnetNichtMitNull() {
        String satz = leser.satz(BiogasBefundWerteLeser.FELD_MOTOR_STEHT_OHNE_GRUND,
                List.of(motor("motor_steht_ohne_grund", null, null)));
        assertThat(satz).isEqualTo(
                "BHKW 1 steht seit 11:40 Uhr ohne erkannten Grund. VoltPilot liegt kein Gasspeicher-Signal vor.");
    }

    @Test
    void dauerRundetAufHalbeStunden() {
        assertThat(BiogasBefundWerteLeser.dauer(40)).isEqualTo("40 Minuten");
        assertThat(BiogasBefundWerteLeser.dauer(150)).isEqualTo("2,5 Stunden");
        assertThat(BiogasBefundWerteLeser.dauer(60)).isEqualTo("1 Stunde");
    }

    @Test
    void keinSatzVersprichtEineSicherheitsfunktion() {
        List<String> felder = List.of(BiogasBefundWerteLeser.FELD_MOTOR_STEHT,
                BiogasBefundWerteLeser.FELD_MOTOR_STEHT_OHNE_GRUND, BiogasBefundWerteLeser.FELD_GASSPEICHER_VOLL,
                BiogasBefundWerteLeser.FELD_GASSPEICHER_VOLL_MOTOR_STEHT,
                BiogasBefundWerteLeser.FELD_GASSPEICHER_FAST_LEER, BiogasBefundWerteLeser.FELD_SAMMELSTOERUNG);
        for (String feld : felder) {
            Befund b = new Befund(UUID.randomUUID(), SITE, "gasspeicher_voll", null, "Anlage",
                    Instant.parse("2026-12-23T10:40:00Z"), JETZT, null, 93.0, 40, true, null);
            String satz = leser.satz(feld, List.of(b)).toLowerCase();
            assertThat(satz).as(feld).doesNotContain("sicher", "schütz", "schutz", "garant", "verhind", "abschalt");
        }
    }

    @Test
    void probewocheSchicktSiebenTageNurAnDiePersonUndDanachAnDieRollen() throws IOException {
        when(repo.einrichtung(SITE)).thenReturn(
                new BiogasBefundRepository.Einrichtung("kunde-sub-1", Instant.parse("2026-12-20T09:00:00Z")));
        JsonNode liste = JSON.readTree(leser.probewoche(SITE, JETZT));

        List<String> amTagDrei = empfaenger(liste, JETZT);
        assertThat(amTagDrei).containsExactly("person:kunde-sub-1");

        // Ende genau 7 Tage nach der Einrichtung: 2026-12-27T09:00Z.
        List<String> vorEnde = empfaenger(liste, Instant.parse("2026-12-27T08:59:59Z"));
        assertThat(vorEnde).containsExactly("person:kunde-sub-1");
        List<String> amEnde = empfaenger(liste, Instant.parse("2026-12-27T09:00:00Z"));
        assertThat(amEnde).containsExactly("rolle:kundenadministrator", "rolle:energiemanager", "rolle:bearbeiter",
                "rolle:bedienberechtigt");
    }

    @Test
    void probewocheEntfaelltOhneEinrichtendeOderNachSiebenTagen() {
        when(repo.einrichtung(SITE)).thenReturn(null);
        assertThat(leser.probewoche(SITE, JETZT)).isNull();
        when(repo.einrichtung(SITE)).thenReturn(
                new BiogasBefundRepository.Einrichtung("kunde-sub-1", Instant.parse("2026-12-10T09:00:00Z")));
        assertThat(leser.probewoche(SITE, JETZT)).isNull();
    }

    private static List<String> empfaenger(JsonNode liste, Instant jetzt) {
        java.util.ArrayList<String> out = new java.util.ArrayList<>();
        for (JsonNode e : liste) {
            if (UeberwachungsService.gilt(e, jetzt)) {
                out.add(e.has("person") ? "person:" + e.get("person").asText() : "rolle:" + e.get("rolle").asText());
            }
        }
        return out;
    }

    @Test
    void motorStehtUnterdruecktAnlageFolgtNichtFuerDieseAnlage() {
        DirektvermarktungRepository dv = mock(DirektvermarktungRepository.class);
        when(dv.aktiverOhneEnde(SITE)).thenReturn(new DirektvermarktungRepository.Eintrag(
                UUID.randomUUID(), SITE, "luox", DirektvermarktungRepository.VERBUNDEN, null, null, null, null, null,
                null, null, 1, JETZT, JETZT));
        // Vorgabe 30 % von 10 kW = 3000 W; Einspeisung 3600 W liegt über 3000 + 500 W: folgt nicht.
        when(dv.stand(SITE)).thenReturn(new Stand(null, JETZT.minusSeconds(60), null, JETZT.minusSeconds(60), null,
                null, 30, null, 3600, null, null, 10000, JETZT));
        DirektvermarktungWerteLeser dvLeser = new DirektvermarktungWerteLeser(dv);
        WerteKatalog katalog = new WerteKatalog();
        WerteKatalog.Eintrag folgtNicht = katalog.eintrag("direktvermarktung.anlage_folgt_nicht");

        assertThat(dvLeser.lese(folgtNicht, Bezug.anlage(SITE), JETZT).zustandswort()).isEqualTo("folgt_nicht");

        when(repo.offene(any(), any())).thenReturn(List.of(motor("motor_steht", 55.0, null)));
        dvLeser.setBiogas(leser);
        assertThat(dvLeser.lese(folgtNicht, Bezug.anlage(SITE), JETZT).bekannt()).isFalse();

        // Ein anderer Befund (Gasspeicher voll) erklärt das Nichtfolgen nicht.
        when(repo.offene(any(), any())).thenReturn(List.of(motor("gasspeicher_voll", 93.0, null)));
        assertThat(dvLeser.lese(folgtNicht, Bezug.anlage(SITE), JETZT).zustandswort()).isEqualTo("folgt_nicht");
    }
}
