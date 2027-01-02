package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.biogasbefund.BiogasBefundDienst;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.uems.GeraetRepository;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository.Befund;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenService;
import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Die Biogas-Meldungen (VOE-293 Teil bhkw-befunde): die Sätze der Befunde, die Probewoche (7 Tage nur an die Person,
 * die die Anlage eingerichtet hat, gezählt ab der Aussaat, am achten Tag die Rollen ab Werk).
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
                List.of(motor("motor_steht", 55.0, 133.3333)), JETZT);
        assertThat(satz).isEqualTo("BHKW 1 steht seit dem 23.12., 11:40 Uhr, obwohl Gas da ist (Gasspeicher 55 %). "
                + "Bisher fehlen etwa 133 kWh Strom.");
    }

    // Befund der Prüfung zu VOE-598: ein Bestandszustand kann Tage alt sein, der Satz nennt dann seinen Tag.
    @Test
    void beginnVorTagen_nenntDenTagUndNachDemJahreswechselDasJahr() {
        var befunde = List.of(motor("motor_steht", null, null));
        assertThat(leser.satz(BiogasBefundWerteLeser.FELD_MOTOR_STEHT, befunde, Instant.parse("2026-12-26T08:00:00Z")))
                .startsWith("BHKW 1 steht seit dem 23.12., 11:40 Uhr");
        assertThat(leser.satz(BiogasBefundWerteLeser.FELD_MOTOR_STEHT, befunde, Instant.parse("2027-01-02T08:00:00Z")))
                .startsWith("BHKW 1 steht seit dem 23.12.2026, 11:40 Uhr");
    }

    private static GeraeteMeldungenService.Zeile zeile(String lage, String titel, Integer einheit) {
        return new GeraeteMeldungenService.Zeile(UUID.randomUUID(), "easygen", "fehler1", "Fehler 1", 12, titel, null,
                null, lage, null, "tabelle", Instant.parse("2026-12-23T10:40:00Z"), null, 1, einheit);
    }

    private static GeraetRepository.Teil motorTeil() {
        return new GeraetRepository.Teil(UUID.randomUUID(), UUID.randomUUID(), "einheit", null, null, null, null, null, null,
                1, BiogasBefundDienst.EINHEIT_MOTOR, null, null, null);
    }

    private BiogasBefundWerteLeser mitMotorMeldung(GeraeteMeldungenService.Zeile... zeilen) {
        UUID komponente = UUID.randomUUID();
        UUID box = UUID.randomUUID();
        GeraeteMeldungenRepository komp = mock(GeraeteMeldungenRepository.class);
        GeraeteMeldungenService dienst = mock(GeraeteMeldungenService.class);
        // Eine zweite Steuerung an der Anlage meldet an ihrem Motor mit derselben TE-Nummer eine fremde Störung.
        UUID fremdeKomponente = UUID.randomUUID();
        UUID fremdeBox = UUID.randomUUID();
        when(komp.komponenten(SITE, java.util.Set.of(GeraeteMeldungenRepository.MOTOR_FAMILIE)))
                .thenReturn(List.of(new GeraeteMeldungenRepository.Komponente(fremdeKomponente, fremdeBox, true),
                        new GeraeteMeldungenRepository.Komponente(komponente, box, true)));
        when(dienst.lesenAktuell(fremdeBox, fremdeKomponente, JETZT)).thenReturn(new GeraeteMeldungenService.Antwort("ok",
                JETZT, List.of(zeile("stoerung", "Fremder Fehler", 1)), List.of()));
        when(dienst.lesenAktuell(box, komponente, JETZT)).thenReturn(
                new GeraeteMeldungenService.Antwort("ok", JETZT, List.of(zeilen), List.of()));
        AnlagensteuerungRepository steuerungen = mock(AnlagensteuerungRepository.class);
        UUID geraet = UUID.randomUUID();
        when(steuerungen.steuerungen(SITE)).thenReturn(List.of(new AnlagensteuerungRepository.Steuerung(geraet, SITE, "S1",
                null, "Anlagensteuerung", null, null, null, komponente, UUID.randomUUID(), null, null, null)));
        when(steuerungen.einheiten(geraet)).thenReturn(List.of(motorTeil()));
        BiogasBefundWerteLeser l = new BiogasBefundWerteLeser(repo);
        l.setMotorMeldungen(komp, dienst, steuerungen);
        return l;
    }

    @Test
    void motorSteht_nenntDieUrsacheDerMotorsteuerung_ausDerAnliegendenStoerungDesselbenMotors() {
        String satz = mitMotorMeldung(zeile("stoerung", "Kühlwasser zu heiß", 1), zeile("stoerung", "Öldruck", 2))
                .satz(BiogasBefundWerteLeser.FELD_MOTOR_STEHT, List.of(motor("motor_steht", 55.0, 133.3333)), JETZT);
        assertThat(satz).as("die Störung der anderen Steuerung mit derselben TE-Nummer wird nicht genannt")
                .isEqualTo("BHKW 1 steht seit dem 23.12., 11:40 Uhr, obwohl Gas da ist (Gasspeicher 55 %). "
                + "Der Motor meldet „Kühlwasser zu heiß“. Bisher fehlen etwa 133 kWh Strom.");
    }

    @Test
    void motorSteht_ohneAnliegendeStoerungDesMotorsRaetVoltPilotKeineUrsache() {
        String satz = mitMotorMeldung(zeile("hinweis", "Wartung fällig", 1), zeile("stoerung", "Öldruck", 2))
                .satz(BiogasBefundWerteLeser.FELD_MOTOR_STEHT, List.of(motor("motor_steht", 55.0, 133.3333)), JETZT);
        assertThat(satz).isEqualTo("BHKW 1 steht seit dem 23.12., 11:40 Uhr, obwohl Gas da ist (Gasspeicher 55 %). "
                + "Bisher fehlen etwa 133 kWh Strom.");
    }

    @Test
    void ohneGasspeicherSignalSagtDerSatzMotorStehtOhneErkanntenGrund_undRechnetNichtMitNull() {
        String satz = leser.satz(BiogasBefundWerteLeser.FELD_MOTOR_STEHT_OHNE_GRUND,
                List.of(motor("motor_steht_ohne_grund", null, null)), JETZT);
        assertThat(satz).isEqualTo(
                "BHKW 1 steht seit dem 23.12., 11:40 Uhr ohne erkannten Grund. VoltPilot liegt kein Gasspeicher-Signal vor.");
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
                BiogasBefundWerteLeser.FELD_GASSPEICHER_FAST_LEER, BiogasBefundWerteLeser.FELD_SAMMELSTOERUNG,
                BiogasBefundWerteLeser.FELD_UEBERDRUCK, BiogasBefundWerteLeser.FELD_UNTERDRUCK,
                BiogasBefundWerteLeser.FELD_FACKEL, BiogasBefundWerteLeser.FELD_GASQUALITAET);
        for (String feld : felder) {
            Befund b = new Befund(UUID.randomUUID(), SITE, "gasspeicher_voll", null, "Anlage",
                    Instant.parse("2026-12-23T10:40:00Z"), JETZT, null, 93.0, 40, true, null);
            String satz = leser.satz(feld, List.of(b), JETZT).toLowerCase();
            assertThat(satz).as(feld).doesNotContain("sicher", "schütz", "schutz", "garant", "verhind", "abschalt", "sil",
                    "plt", "gaswarn", "pflicht");
        }
    }

    @Test
    void jederBiogasTextSagtDassDieSicherheitseinrichtungenSelbstHandelnUndSagtSonstNichtsZuSchutzOderPflicht()
            throws IOException {
        JsonNode katalog = JSON.readTree(java.nio.file.Files.readString(
                java.nio.file.Path.of("src/main/resources/wertekatalog/katalog.json")));
        int geprueft = 0;
        for (JsonNode e : katalog.path("eintraege")) {
            if (!"biogas_befund".equals(e.path("leser").path("art").asText())) {
                continue;
            }
            geprueft++;
            String alle = e.path("meldung").toString();
            String wertart = e.path("wertart").asText();
            assertThat(e.path("meldung").path("was_tun").asText()).as(wertart)
                    .contains("Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst");
            assertThat(alle.toLowerCase()).as(wertart).doesNotContain("plt", "sil ", "gaswarn", "pflicht", "garant",
                    "schutzeinrichtung", "alarmierung");
        }
        assertThat(geprueft).as("Biogas-Meldungsarten im Katalog").isEqualTo(15);
    }

    @Test
    void probewocheBeginntMitDerAussaatUndSchicktSiebenTageNurAnDiePerson() throws IOException {
        // Die Steuerung wurde schon vor Wochen eingerichtet; die Woche zählt trotzdem ab der Aussaat (JETZT).
        when(repo.einrichtung(SITE)).thenReturn(new BiogasBefundRepository.Einrichtung("kunde-sub-1"));
        JsonNode liste = JSON.readTree(leser.probewoche(SITE, JETZT));

        assertThat(empfaenger(liste, JETZT)).containsExactly("person:kunde-sub-1");
        // Ende genau 7 Tage nach der Aussaat: 2026-12-30T12:00Z.
        assertThat(empfaenger(liste, Instant.parse("2026-12-30T11:59:59Z"))).containsExactly("person:kunde-sub-1");
        assertThat(empfaenger(liste, Instant.parse("2026-12-30T12:00:00Z"))).containsExactly(
                "rolle:kundenadministrator", "rolle:energiemanager", "rolle:bearbeiter", "rolle:bedienberechtigt");
    }

    @Test
    void ohneEinrichtendeGiltKeineProbewocheUndDieRollenAbWerkBekommenDieMeldung() {
        when(repo.einrichtung(SITE)).thenReturn(null);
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
}
