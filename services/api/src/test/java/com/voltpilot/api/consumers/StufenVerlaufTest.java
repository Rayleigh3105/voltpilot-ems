package com.voltpilot.api.consumers;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.repo.ConsumerRuntimeStatusRepository.Row;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Die Ableitung der Zeilen des Stufen-Verlaufs aus ALTEM und NEUEM Herzschlag (Heizstab-Verlaufsseite, Teil 1): nur
 * Wechsel, Lücken der Box als eigene Zeile, Unbekannt nie "aus", Mitternacht Berlin schließt den Abschnitt.
 * Rein, ohne Docker; die Datenbank-Reise steht in {@link StufenVerlaufDbTest}.
 */
class StufenVerlaufTest {

    private static final UUID STAB = UUID.fromString("11111111-0000-0000-0000-000000000001");
    private static final List<Integer> KANAELE = List.of(0, 1, 2);
    private static final Instant T0 = Instant.parse("2026-12-22T11:00:00Z");

    /** Ein Herzschlag-Eintrag des Stabs: bestätigte Ausgänge (null = keine Rücklesung), Zustand, Grund, Reglercode. */
    private static Row row(List<Integer> an, String state, String reason, String regler, String kwh, Instant at) {
        HeizstabStufe.Stufe stufe = new HeizstabStufe.Stufe(an == null ? 0 : an.size(), null,
                an == null ? null : an.size(), null, an == null ? List.of() : an, null, null);
        return new Row(STAB, state, reason, null, null, 100, 1, stufe, kwh == null ? null : new BigDecimal(kwh),
                regler == null ? null : "{\"stufe\":1,\"code\":\"" + regler + "\"}", null, at);
    }

    private static List<StufenVerlauf.Zeile> ab(Row vorher, Row jetzt, Instant at) {
        return StufenVerlauf.ableiten(vorher, jetzt, () -> KANAELE, at);
    }

    @Test
    void einUnveraenderterHerzschlagSchreibtNichts() {
        Row vorher = row(List.of(0), "running_optimized", null, "ueberschuss", "0.500", T0);
        Row jetzt = row(List.of(0), "running_optimized", null, "ueberschuss", "0.510", T0.plusSeconds(15));
        assertThat(ab(vorher, jetzt, T0.plusSeconds(15))).isEmpty();
    }

    @Test
    void derErsteHerzschlagSchreibtDenAusgangsstand() {
        List<StufenVerlauf.Zeile> z = ab(null, row(List.of(1, 2), "running_optimized", null, "ueberschuss", "0.000", T0), T0);
        assertThat(z).hasSize(1);
        assertThat(z.get(0).kind()).isEqualTo("wechsel");
        assertThat(z.get(0).phasen()).containsExactly(2, 3); // Kanal 1 und 2 sind L2 und L3
        assertThat(z.get(0).quelle()).isEqualTo("sonne");
    }

    @Test
    void einWechselDerPhasenSchreibtEineZeileMitDemGrundDesReglers() {
        Row vorher = row(List.of(0, 1), "running_optimized", null, "ueberschuss", "1.000", T0);
        Row jetzt = row(List.of(0), "running_optimized", null, "kein_ueberschuss", "1.020", T0.plusSeconds(15));
        List<StufenVerlauf.Zeile> z = ab(vorher, jetzt, T0.plusSeconds(15));
        assertThat(z).hasSize(1);
        assertThat(z.get(0).phasen()).containsExactly(1);
        assertThat(z.get(0).reglerCode()).isEqualTo("kein_ueberschuss");
        assertThat(z.get(0).energieTagKwh()).isEqualByComparingTo("1.020");
    }

    @Test
    void einWechselDerQuelleBeiGleichenPhasenIstEinWechsel() {
        Row vorher = row(List.of(0, 1, 2), "running_optimized", null, "ueberschuss", "1.000", T0);
        Row jetzt = row(List.of(0, 1, 2), "running_manual", null, null, "1.010", T0.plusSeconds(15));
        List<StufenVerlauf.Zeile> z = ab(vorher, jetzt, T0.plusSeconds(15));
        assertThat(z).hasSize(1);
        assertThat(z.get(0).quelle()).isEqualTo("hand");
    }

    @Test
    void derPlanGrundWirdAlsPlanGelesen() {
        Row jetzt = row(List.of(0, 1, 2), "running_optimized", "optimizer_selected_low_cost", null, "0.000", T0);
        assertThat(ab(null, jetzt, T0).get(0).quelle()).isEqualTo("plan");
    }

    @Test
    void eineAusSektionOhneBegruendendenGrundBehauptetKeineQuelle() {
        // Aus: die Quelle ist kein Merkmal des Stillstands - sie darf einen Wechsel weder machen noch tragen.
        Row vorher = row(List.of(), "waiting", "guard_min_off", null, "1.000", T0);
        Row jetzt = row(List.of(), "waiting", null, "kein_ueberschuss", "1.000", T0.plusSeconds(15));
        assertThat(ab(vorher, jetzt, T0.plusSeconds(15))).isEmpty();
    }

    @Test
    void ohneRuecklesungSindDiePhasenUnbekanntNieAus() {
        Row jetzt = row(null, "running_optimized", null, "ueberschuss", "0.000", T0);
        List<StufenVerlauf.Zeile> z = ab(row(List.of(0), "running_optimized", null, "ueberschuss", "0.0", T0.minusSeconds(15)),
                jetzt, T0);
        assertThat(z).hasSize(1);
        assertThat(z.get(0).phasen()).isNull();
        assertThat(z.get(0).quelle()).isNull();
    }

    @Test
    void schweigtDieBoxLaenger60SekundenStehtDieLueckeVorDemNeuenStand() {
        Row vorher = row(List.of(0), "running_optimized", null, "ueberschuss", "2.000", T0);
        Row jetzt = row(List.of(0), "running_optimized", null, "ueberschuss", "2.100", T0.plusSeconds(61));
        List<StufenVerlauf.Zeile> z = ab(vorher, jetzt, T0.plusSeconds(61));
        assertThat(z).extracting(StufenVerlauf.Zeile::kind).containsExactly("luecke", "wechsel");
        assertThat(z.get(0).gapFrom()).isEqualTo(T0);
        assertThat(z.get(0).occurredAt()).isEqualTo(T0.plusSeconds(61));
        assertThat(z.get(0).energieVorherKwh()).isEqualByComparingTo("2.000");
    }

    @Test
    void genau60SekundenSindNochKeineLuecke() {
        Row vorher = row(List.of(0), "running_optimized", null, "ueberschuss", "2.000", T0);
        Row jetzt = row(List.of(0), "running_optimized", null, "ueberschuss", "2.100", T0.plusSeconds(60));
        assertThat(ab(vorher, jetzt, T0.plusSeconds(60))).isEmpty();
    }

    @Test
    void mitternachtBerlinMittenImAbschnittSchliesstDenTagMitSeinerEnergie() {
        // 23:59:50 und 00:00:05 Berlin am 22./23.12.2026 (CET = UTC+1)
        Instant vorherAt = Instant.parse("2026-12-22T22:59:50Z");
        Instant jetztAt = Instant.parse("2026-12-22T23:00:05Z");
        Row vorher = row(List.of(0), "running_optimized", null, "ueberschuss", "7.250", vorherAt);
        Row jetzt = row(List.of(0), "running_optimized", null, "ueberschuss", "7.260", jetztAt);
        List<StufenVerlauf.Zeile> z = ab(vorher, jetzt, jetztAt);
        assertThat(z).hasSize(1);
        assertThat(z.get(0).kind()).isEqualTo("tag");
        assertThat(z.get(0).occurredAt()).isEqualTo(Instant.parse("2026-12-22T23:00:00Z"));
        assertThat(z.get(0).energieVorherKwh()).isEqualByComparingTo("7.250");
        assertThat(z.get(0).energieTagKwh()).as("der Zähler der Box läuft über die Berliner Mitternacht weiter")
                .isEqualByComparingTo("7.250");
    }

    @Test
    void faelltDerZaehlerDerBoxSchreibtDasEineEigeneZeileMitStandDavorUndDanach() {
        Row vorher = row(List.of(0), "running_optimized", null, "ueberschuss", "4.000", T0);
        Row jetzt = row(List.of(0), "running_optimized", null, "ueberschuss", "0.010", T0.plusSeconds(15));
        List<StufenVerlauf.Zeile> z = ab(vorher, jetzt, T0.plusSeconds(15));
        assertThat(z).hasSize(1);
        assertThat(z.get(0).kind()).isEqualTo("zaehler");
        assertThat(z.get(0).energieVorherKwh()).isEqualByComparingTo("4.000");
        assertThat(z.get(0).energieTagKwh()).isEqualByComparingTo("0.010");
        assertThat(z.get(0).phasen()).containsExactly(1);
    }

    @Test
    void faelltDerZaehlerUndWechseltDerStandKommtErstDerSprungMitDemAltenStandDannDerWechsel() {
        Row vorher = row(List.of(0), "running_optimized", null, "ueberschuss", "4.000", T0);
        Row jetzt = row(List.of(0, 1), "running_optimized", null, "ueberschuss", "0.010", T0.plusSeconds(15));
        List<StufenVerlauf.Zeile> z = ab(vorher, jetzt, T0.plusSeconds(15));
        assertThat(z).extracting(StufenVerlauf.Zeile::kind).containsExactly("zaehler", "wechsel");
        assertThat(z.get(0).phasen()).as("der Sprung gehört noch dem alten Stand").containsExactly(1);
        assertThat(z.get(1).phasen()).containsExactly(1, 2);
    }

    @Test
    void einStabOhneStufeSchreibtNichts() {
        Row ohne = new Row(STAB, "waiting", null, null, null, null, null);
        assertThat(ab(null, ohne, T0)).isEmpty();
    }

    private static Row ohneStufe(Instant at) {
        return new Row(STAB, "running_optimized", null, null, null, 100, 1, null, null, null, null, at);
    }

    @Test
    void einHerzschlagOhneStufeNachBestaetigtemStandSchreibtUnbekanntNieDenAltenStand() {
        Row vorher = row(List.of(0), "running_optimized", null, "ueberschuss", "0.500", T0);
        List<StufenVerlauf.Zeile> z = ab(vorher, ohneStufe(T0.plusSeconds(15)), T0.plusSeconds(15));
        assertThat(z).hasSize(1);
        assertThat(z.get(0).kind()).isEqualTo("wechsel");
        assertThat(z.get(0).phasen()).isNull();
        assertThat(ab(ohneStufe(T0), ohneStufe(T0.plusSeconds(15)), T0.plusSeconds(15))).isEmpty();
    }

    @Test
    void einStabDerImHerzschlagFehltIstUnbekanntUndEineLueckeStehtDavor() {
        Row vorher = row(List.of(0), "running_optimized", null, "ueberschuss", "0.500", T0);
        List<StufenVerlauf.Zeile> z = ab(vorher, null, T0.plusSeconds(300));
        assertThat(z).extracting(StufenVerlauf.Zeile::kind).containsExactly("luecke", "wechsel");
        assertThat(z.get(1).phasen()).isNull();
        assertThat(ab(null, null, T0)).isEmpty();
    }
}
