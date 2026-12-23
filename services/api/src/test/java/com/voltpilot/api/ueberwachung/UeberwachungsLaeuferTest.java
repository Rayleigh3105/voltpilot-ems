package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.voltpilot.api.tenant.TenantContext;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Teil 1 "Meldungen verlässlich", Punkt 2 (Auftrag): der Überwachungslauf prüft Kundenbereiche parallel in einem
 * begrenzten Pool statt nacheinander auf einem Thread. Geprüft wird das Verhalten des Läufers selbst: gleichzeitig
 * laufende Kundenbereiche, die Obergrenze, die richtige Kundenbereichs-Kennung je Thread und dass ein
 * gescheiterter Kundenbereich die anderen nicht aufhält.
 */
class UeberwachungsLaeuferTest {

    private final JdbcTemplate adminJdbc = mock(JdbcTemplate.class);
    private final UeberwachungsService dienst = mock(UeberwachungsService.class);
    private final ErinnerungsService erinnerung = mock(ErinnerungsService.class);
    private final VertretungsService vertretung = mock(VertretungsService.class);
    private final TagesZusammenfassungService zusammenfassung = mock(TagesZusammenfassungService.class);
    private final UeberwachungsLaeufer laeufer =
            new UeberwachungsLaeufer(adminJdbc, dienst, erinnerung, zusammenfassung);

    UeberwachungsLaeuferTest() {
        laeufer.setVertretung(vertretung);
    }

    @AfterEach
    void aufraeumen() {
        laeufer.beenden();
    }

    private List<UUID> kundenbereiche(int n) {
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            ids.add(UUID.randomUUID());
        }
        when(adminJdbc.queryForList(any(String.class), eq(UUID.class))).thenReturn(ids);
        return ids;
    }

    @Test
    void kundenbereicheLaufenGleichzeitigUndNieMehrAlsDieGrenze() throws Exception {
        laeufer.setParallel(3);
        kundenbereiche(6);
        CountDownLatch dreiZugleich = new CountDownLatch(3);
        AtomicInteger jetztDrin = new AtomicInteger();
        AtomicInteger hoechstens = new AtomicInteger();
        when(dienst.lauf(any())).thenAnswer(a -> {
            int drin = jetztDrin.incrementAndGet();
            hoechstens.accumulateAndGet(drin, Math::max);
            dreiZugleich.countDown();
            // Auf einem Thread käme der zweite Kundenbereich nie in die Methode, solange der erste wartet.
            assertThat(dreiZugleich.await(10, TimeUnit.SECONDS)).as("drei Kundenbereiche gleichzeitig").isTrue();
            Thread.sleep(50);
            jetztDrin.decrementAndGet();
            return new UeberwachungsService.Lauf(1, 0, 0);
        });

        UeberwachungsService.Lauf l = laeufer.lauf(Instant.now());

        assertThat(hoechstens.get()).isEqualTo(3);
        assertThat(l.gesaet()).as("alle sechs Kundenbereiche gezählt").isEqualTo(6);
    }

    @Test
    void jederThreadArbeitetUnterDerKennungSeinesKundenbereichs() {
        laeufer.setParallel(3);
        List<UUID> ids = kundenbereiche(5);
        Map<UUID, UUID> gesehen = new ConcurrentHashMap<>();
        when(dienst.lauf(any())).thenAnswer(a -> {
            UUID drin = TenantContext.get();
            gesehen.put(drin, drin);
            Thread.sleep(20);
            assertThat(TenantContext.get()).as("kein Wechsel mitten im Kundenbereich").isEqualTo(drin);
            return new UeberwachungsService.Lauf(0, 0, 0);
        });

        laeufer.lauf(Instant.now());

        assertThat(gesehen.keySet()).containsExactlyInAnyOrderElementsOf(ids);
        assertThat(TenantContext.get()).as("der aufrufende Thread bleibt unberührt").isNull();
    }

    @Test
    void einGescheiterterKundenbereichHaeltDieAnderenNichtAuf() {
        laeufer.setParallel(2);
        List<UUID> ids = kundenbereiche(4);
        UUID kaputt = ids.get(1);
        when(dienst.lauf(any())).thenAnswer(a -> {
            if (kaputt.equals(TenantContext.get())) {
                throw new IllegalStateException("Datenbank weg");
            }
            return new UeberwachungsService.Lauf(0, 1, 0);
        });

        UeberwachungsService.Lauf l = laeufer.lauf(Instant.now());

        assertThat(l.ausgeloest()).as("drei von vier gezählt").isEqualTo(3);
        verify(vertretung, org.mockito.Mockito.times(3)).lauf(any());
    }
}
