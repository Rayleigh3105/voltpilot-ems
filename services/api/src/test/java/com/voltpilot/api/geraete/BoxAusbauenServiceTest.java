package com.voltpilot.api.geraete;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.voltpilot.api.chargers.ChargingConfigPublisher;
import com.voltpilot.api.control.ControlCertificationService;
import com.voltpilot.api.entities.EntityAutoComposer;
import com.voltpilot.api.entities.EntityRegistryPublisher;
import com.voltpilot.api.enrollment.EnrollmentService;
import com.voltpilot.api.ota.RolloutService;
import com.voltpilot.api.provisioning.ProvisioningPublisher;
import com.voltpilot.api.repo.AssetRepository;
import com.voltpilot.api.repo.CommandLogRepository;
import com.voltpilot.api.repo.DeviceOverrideRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.uems.GemeinsameSteuerungAusscheiden;
import com.voltpilot.api.web.dto.DeviceDto;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * vp-anlage-s6 Review-Punkt 1 (zwei Runden): die fünf rein externen Aufrufe von
 * {@link BoxAusbauenService#ausbauen} (Broker, Registry, Enrollment-ACL, OTA-MQTT,
 * Steuerungs-Zertifizierung, Ladepunkt-Konfiguration) sind nicht rückholbar - sie dürfen nie feuern,
 * solange die Transaktion noch rückrollen kann, und müssen feuern, sobald sie wirklich committet ist.
 * Die OTA-Zuweisungszeile ({@code RolloutService#dropTargetRowOnUnclaim}) ist dagegen ein
 * Datenbank-Schreibvorgang und bleibt bewusst VOR dem Commit (zweite Review-Runde: eine
 * Datenbank-Operation in einem {@code afterCommit()}-Callback liefe auf einer Verbindung, die Spring
 * zu diesem Zeitpunkt schon als abgeschlossen markiert hat, und würde beim Zurückgeben an den Pool
 * verworfen, ohne je zu committen) - sie feuert deshalb in JEDEM der drei Fälle unten, auch beim
 * Rollback. Kein Spring-Kontext nötig: {@code TransactionSynchronizationManager} ist statisch,
 * derselbe Mechanismus wie bei einer echten {@code @Transactional}-Methode.
 */
class BoxAusbauenServiceTest {

    private final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
    private final AssetRepository assets = Mockito.mock(AssetRepository.class);
    private final EntityAutoComposer autoCompose = Mockito.mock(EntityAutoComposer.class);
    private final ControlCertificationService controlCertification = Mockito.mock(ControlCertificationService.class);
    private final DeviceOverrideRepository deviceOverrides = Mockito.mock(DeviceOverrideRepository.class);
    private final CommandLogRepository commandLog = Mockito.mock(CommandLogRepository.class);
    private final ProvisioningPublisher provisioning = Mockito.mock(ProvisioningPublisher.class);
    private final EntityRegistryPublisher entityRegistry = Mockito.mock(EntityRegistryPublisher.class);
    private final EnrollmentService enrollment = Mockito.mock(EnrollmentService.class);
    private final RolloutService rollouts = Mockito.mock(RolloutService.class);
    private final ChargingConfigPublisher chargingConfig = Mockito.mock(ChargingConfigPublisher.class);

    private final BoxAusbauenService service = new BoxAusbauenService(devices, assets, autoCompose,
            controlCertification, deviceOverrides, commandLog,
            verfuegbar(enrollment), verfuegbar(provisioning), verfuegbar(entityRegistry),
            verfuegbar(rollouts), verfuegbar(chargingConfig), verfuegbar(null));

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> verfuegbar(T wert) {
        ObjectProvider<T> p = Mockito.mock(ObjectProvider.class);
        when(p.getIfAvailable()).thenReturn(wert);
        doAnswer(inv -> {
            if (wert != null) inv.getArgument(0, java.util.function.Consumer.class).accept(wert);
            return null;
        }).when(p).ifAvailable(any());
        return p;
    }

    private final UUID deviceId = UUID.randomUUID();
    private final UUID siteId = UUID.randomUUID();
    private final DeviceDto device = new DeviceDto(deviceId, siteId, "edge-abcdefg", "edge", null,
            "claimed", null, null, null, null, null, null, null);

    @AfterEach
    void aufraeumen() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    /**
     * Rollback (die Transaktion committet nie): die DB-Seite - inklusive der OTA-Zuweisungszeile -
     * lief, aber keiner der fünf rein externen Aufrufe darf je gefeuert haben, und der MQTT-Teil der
     * OTA-Aufräumung (publishTargetClearedOnUnclaim) auch nicht - ein Fehlschlag NACH dem Ausbau in
     * derselben Transaktion (z. B. {@code SiteController#deleteSite} löscht danach die Anlage) nimmt
     * sie sonst nie zurück.
     */
    @Test
    void beiRollbackFeuertKeinExternerAufrufAberDieOtaZeileLief() {
        when(devices.ausbauen(deviceId)).thenReturn(true);

        TransactionSynchronizationManager.initSynchronization();
        try {
            service.ausbauen(device, UUID.randomUUID(), null);
        } finally {
            // Rollback: die Synchronisationen werden verworfen, OHNE afterCommit() aufzurufen - exakt das,
            // was Spring bei einem Rollback tut.
            TransactionSynchronizationManager.clearSynchronization();
        }

        Mockito.verify(rollouts).dropTargetRowOnUnclaim(deviceId);
        Mockito.verify(rollouts, never()).publishTargetClearedOnUnclaim(any(), any(), any());
        Mockito.verify(rollouts, never()).onDeviceUnclaimed(any(), any(), any());
        verifyNoInteractions(provisioning, entityRegistry, enrollment, controlCertification, chargingConfig);
    }

    /**
     * Commit: die OTA-Zeile ist schon vor dem Commit weg (DB-Seite); die fünf externen Aufrufe plus
     * der MQTT-Teil der OTA-Aufräumung feuern erst danach - nichts geht verloren, nur später.
     */
    @Test
    void beiCommitFeuertDieOtaZeileVorherUndDerRestDanach() {
        when(devices.ausbauen(deviceId)).thenReturn(true);
        UUID tenantId = UUID.randomUUID();

        TransactionSynchronizationManager.initSynchronization();
        try {
            service.ausbauen(device, tenantId, null);
            // Die DB-Seite lief schon, bevor afterCommit() überhaupt feuert.
            Mockito.verify(rollouts).dropTargetRowOnUnclaim(deviceId);
            Mockito.verify(rollouts, never()).publishTargetClearedOnUnclaim(any(), any(), any());
            verifyNoInteractions(provisioning, entityRegistry, enrollment, controlCertification, chargingConfig);
            TransactionSynchronizationManager.getSynchronizations().forEach(s -> s.afterCommit());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }

        Mockito.verify(provisioning).clearRetained(device.externalRef(), tenantId, siteId, deviceId);
        Mockito.verify(entityRegistry).clearRegistry(tenantId, siteId, deviceId);
        Mockito.verify(enrollment).onDeviceUnclaimed(deviceId);
        Mockito.verify(rollouts).publishTargetClearedOnUnclaim(tenantId, siteId, deviceId);
        Mockito.verify(rollouts, never()).onDeviceUnclaimed(any(), any(), any());
        Mockito.verify(controlCertification).onDeviceUnclaimed(tenantId, siteId, deviceId);
        Mockito.verify(chargingConfig).clear(tenantId, siteId, deviceId);
    }

    /** Ohne aktive Transaktion (der Admin-Einstieg läuft ohne `@Transactional`): wie bisher - sofort. */
    @Test
    void ohneAktiveTransaktionFeuernDieAufrufeSofort() {
        when(devices.ausbauen(deviceId)).thenReturn(true);
        assertThat(TransactionSynchronizationManager.isSynchronizationActive()).isFalse();

        service.ausbauen(device, UUID.randomUUID(), null);

        Mockito.verify(provisioning).clearRetained(any(), any(), any(), any());
        Mockito.verify(rollouts).dropTargetRowOnUnclaim(deviceId);
        Mockito.verify(rollouts).publishTargetClearedOnUnclaim(any(), any(), any());
        Mockito.verify(controlCertification).onDeviceUnclaimed(any(), any(), any());
    }
}
