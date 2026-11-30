package com.voltpilot.api.geraete;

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
import com.voltpilot.api.uems.ProtokollAkteur;
import com.voltpilot.api.web.dto.DeviceDto;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

/**
 * "Gerät entfernen" / Box ausbauen (UEMS AP-07 E8, AP-06 E7; Captain 13.09.2026: beim Abmelden und
 * beim Tausch geht kein Datenbestand verloren) - EINE Umsetzung, zwei Einstiege (vp-admin-box-
 * ausbauen): der Kunde selbst ({@code DeviceController#unclaim}, DELETE /api/v1/devices/{id}) und,
 * neu, der Plattform-Admin ohne Mandantensprung ({@code BoxAusbauenAdminService}, POST
 * /api/v1/admin/geraete/{ref}/ausbauen). Diese Klasse war vorher der Rumpf von
 * {@code DeviceController#unclaim}; ihr Verhalten ist unverändert - nur der Aufrufer entscheidet
 * jetzt, WEM die Box gehört (Kunde über den Request-Tenant, Admin über den Befund der Referenz).
 *
 * <p>Rein mechanisch: der Aufrufer muss den {@link com.voltpilot.api.tenant.TenantContext} schon
 * GESETZT haben (RLS-gezäunte App-Rolle) und {@code device} unter dieser RLS gefunden haben - diese
 * Klasse prüft keinen Mandanten selbst. Der 409-Wächter "liest noch Datenquellen oder hat geplante
 * Zuständigkeiten" ({@code DeviceRepository#ausbauen}, {@link com.voltpilot.api.uems.BoxKonflikt
 * box_hat_zustaendigkeiten}) gilt für beide Einstiege gleich.
 */
@Service
public class BoxAusbauenService {

    private static final Logger log = LoggerFactory.getLogger(BoxAusbauenService.class);

    private final DeviceRepository devices;
    private final AssetRepository assets;
    private final EntityAutoComposer autoCompose;
    private final ControlCertificationService controlCertification;
    private final DeviceOverrideRepository deviceOverrides;
    private final CommandLogRepository commandLog;
    private final ObjectProvider<EnrollmentService> enrollment;
    private final ObjectProvider<ProvisioningPublisher> provisioning;
    private final ObjectProvider<EntityRegistryPublisher> entityRegistry;
    private final ObjectProvider<RolloutService> rollouts;
    private final ObjectProvider<ChargingConfigPublisher> chargingConfig;
    private final ObjectProvider<GemeinsameSteuerungAusscheiden> verbundAusscheiden;

    public BoxAusbauenService(DeviceRepository devices, AssetRepository assets, EntityAutoComposer autoCompose,
            ControlCertificationService controlCertification, DeviceOverrideRepository deviceOverrides,
            CommandLogRepository commandLog, ObjectProvider<EnrollmentService> enrollment,
            ObjectProvider<ProvisioningPublisher> provisioning, ObjectProvider<EntityRegistryPublisher> entityRegistry,
            ObjectProvider<RolloutService> rollouts, ObjectProvider<ChargingConfigPublisher> chargingConfig,
            ObjectProvider<GemeinsameSteuerungAusscheiden> verbundAusscheiden) {
        this.devices = devices;
        this.assets = assets;
        this.autoCompose = autoCompose;
        this.controlCertification = controlCertification;
        this.deviceOverrides = deviceOverrides;
        this.commandLog = commandLog;
        this.enrollment = enrollment;
        this.provisioning = provisioning;
        this.entityRegistry = entityRegistry;
        this.rollouts = rollouts;
        this.chargingConfig = chargingConfig;
        this.verbundAusscheiden = verbundAusscheiden;
    }

    /**
     * Baut {@code device} aus - läuft in der Transaktion des Aufrufers, unter gesetztem
     * {@code TenantContext}. 404, wenn die Box inzwischen (RLS oder {@code ausgebaut_am}) verschwunden
     * ist; 409 {@code box_hat_zustaendigkeiten}, solange sie noch Datenquellen liest oder geplante
     * Zuständigkeiten hat ({@code DeviceRepository#ausbauen}) - nichts geändert. Die Datenbank-Seite
     * (inklusive der OTA-Zuweisungszeile, {@link RolloutService#dropTargetRowOnUnclaim}) bleibt
     * vollständig in dieser Transaktion; die fünf rein externen Aufrufe (Broker, Registry,
     * Enrollment-ACL, OTA-MQTT, Steuerungs-Zertifizierung, Ladepunkt-Konfiguration - keiner von
     * ihnen schreibt in die Datenbank) feuern erst NACH dem Commit (siehe {@link #nachCommit}) -
     * sie sind nicht rückholbar und dürfen nie laufen, wenn ein späterer Schritt derselben
     * Transaktion (z. B. {@code SiteController#deleteSite}) sie rückrollt. Eine Datenbank-Operation
     * gehört NIE in {@link #nachCommit}: zu diesem Zeitpunkt ist Spring mit dem Commit fertig, aber
     * die Verbindung noch gebunden (die Aufräumarbeit, die sie freigibt, läuft erst danach) - eine
     * dort neu angestoßene, unbeaufsichtigte Transaktion auf derselben Verbindung wird nie committet
     * und beim Zurückgeben an den Pool verworfen.
     */
    public void ausbauen(DeviceDto device, UUID tenantId, ProtokollAkteur akteur) {
        UUID deviceId = device.id();
        UUID siteId = device.siteId();
        GemeinsameSteuerungAusscheiden ausscheiden = verbundAusscheiden.getIfAvailable();
        if (ausscheiden != null) {
            ausscheiden.beimAusbau(deviceId, akteur);
        }
        if (!devices.ausbauen(deviceId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Device not found");
        }
        devices.ausDerTopologieLoesen(deviceId);
        // N2 (Konzept vp-plattform-admin-box-benutzer-konzept Abschnitt 5): dieselbe Selbst-Heilung
        // wie beim Verbinden (claim) - verliert eine Anlage mit zwei Boxen eine davon, bleibt sonst
        // der Speicher ohne Box ("Ihr Speicher ist keinem Gerät zugeordnet"), obwohl die verbleibende
        // Box ihn jetzt eindeutig steuern könnte. Best-effort und idempotent wie dort.
        if (assets.autoLinkBatteryDevice(siteId)) {
            log.info("Auto-linked remaining device of site {} to its battery asset after unclaiming {}",
                    siteId, deviceId);
        }
        autoCompose.ensureComposed(siteId);
        // Die offenen Perioden des Befehlsverlaufs enden mit der Box: kein Herzschlag schlösse sie
        // mehr, und „läuft" wäre für immer falsch. Beendet, nicht gelöscht (UEMS AP-07 IP-11).
        commandLog.beimAusbauBeenden(deviceId);
        // OTA Stufe 2, DB-Hälfte: die Update-Zuweisung stirbt mit dem Gerät. Dieser Teil bleibt VOR
        // dem Commit (zweite Review-Runde vp-anlage-s6): RolloutRepository schreibt über eine eigene,
        // BYPASSRLS-admin-JdbcTemplate - KEIN Spring-@Transactional. Liefe dieser Teil (wie der
        // MQTT-Teil) erst in nachCommit(), griffe er auf eine Verbindung zu, deren Transaktion
        // Spring zu diesem Zeitpunkt schon als abgeschlossen markiert hat (cleanupAfterCompletion()
        // läuft erst NACH afterCommit()) - eine dort neu geöffnete, nie committete Transaktion wird
        // von HikariCP beim Zurückgeben an den Pool stillschweigend zurückgerollt. Siehe
        // BoxAusbauenServiceTest (Rollback/Commit/ohne Transaktion) und die beiden echten
        // Integrationstests in UemsLoeschwegeApiTest (Anlage löschen) und
        // BoxAusbauenAdminApiTest/DeviceControllerApiTest-artige Prüfung (einzelnes Ausbauen), die
        // gegen die echte DB nachweisen, dass die Zeile wirklich weg ist und das Ereignis wirklich da
        // ist - keine Mocks.
        rollouts.ifAvailable(r -> r.dropTargetRowOnUnclaim(deviceId));
        // vp-anlage-s6 review: diese fünf Aufrufe (plus der MQTT-Teil der OTA-Zuweisung oben)
        // verlassen die Datenbank (Broker, Registry, Enrollment-ACL-Datei plus Broker-Reload,
        // Steuerungs-Zertifizierung, Ladepunkt-Konfiguration) und sind nicht rückholbar - KEINER von
        // ihnen schreibt selbst in die Datenbank (geprüft Methode für Methode). Bis vor dieser
        // Änderung liefen sie VOR dem Commit - ein Aufrufer, der NACH ausbauen() noch etwas in
        // derselben Transaktion tut (Konzept vp-anlage-konzept-n1 E6: SiteController#deleteSite baut
        // die Box aus und löscht danach die Anlage), hätte bei einem späteren Fehlschlag einen
        // zurückgerollten DB-Stand UND bereits verschickte externe Aufrufe gehabt. nachCommit()
        // (dasselbe Muster wie NetzanschlussService) schiebt sie hinter den tatsächlichen Commit:
        // schlägt irgendetwas danach in der Transaktion fehl, feuert keiner dieser Aufrufe. Das gilt
        // AUCH für die beiden bestehenden Einstiege (DeviceController#unclaim,
        // BoxAusbauenAdminService): deren Transaktion committet, BEVOR die Methode an ihren Aufrufer
        // zurückkehrt (Spring führt afterCommit() synchron innerhalb desselben Aufrufs aus) - die
        // beobachtbare Reihenfolge (alle externen Aufrufe sind erledigt, bevor die HTTP-Antwort
        // rausgeht) ändert sich für sie nicht; sicherer wird nur der bisher nicht abgedeckte Fall,
        // dass der Commit selbst fehlschlägt.
        nachCommit(() -> {
            provisioning.ifAvailable(p -> p.clearRetained(device.externalRef(), tenantId, siteId, deviceId));
            // v2 hygiene: the retained entity-registry slot ends with the box
            // (a re-claim mints a NEW device id, so the old subtree would otherwise
            // keep an orphaned retained push forever). Best-effort like the rest.
            entityRegistry.ifAvailable(p -> p.clearRegistry(tenantId, siteId, deviceId));
            // First-boot enrollment counterpart: drop the device's broker ACL grant
            // so an issued mTLS certificate loses topic access (best-effort; CRL
            // revocation stays the operator-run cryptographic backstop).
            enrollment.ifAvailable(e -> e.onDeviceUnclaimed(deviceId));
            // OTA Stufe 2, MQTT-Hälfte: nur noch der retained Slot - die Zeile ist oben, vor dem
            // Commit, schon weg.
            rollouts.ifAvailable(r -> r.publishTargetClearedOnUnclaim(tenantId, siteId, deviceId));
            // Und die Steuerungs-Freigabe: eine scharfgeschaltete Anlage, deren
            // Gerät niemandem mehr gehört, darf weder in der Liste stehen noch ein
            // retained Zertifizierungs-Dokument auf dem Broker liegen lassen -
            // dieselbe Hygiene wie eine Zeile darüber, best-effort.
            controlCertification.onDeviceUnclaimed(tenantId, siteId, deviceId);
            // Lastmanagement Stufe 3: dieselbe Hygiene für die Ladepunkt-Konfiguration.
            // Nur der retained Slot wird geleert, KEINE Zeile gelöscht.
            chargingConfig.ifAvailable(p -> p.clear(tenantId, siteId, deviceId));
        });
        // Steuerung Stufe 4: ein Handeingriff an einem Gerät, das niemandem mehr
        // gehört, ist keine Aussage mehr - und eine „Automatik pausieren"-Sperre
        // auf einer Anlage ohne Gerät hätte gar keine Wirkung mehr. Das ist eine
        // DB-Zeile auf dem @Primary-Pfad, also derselben Verbindung wie das Unclaim -
        // sie bleibt VOR dem Commit, zusammen mit den übrigen Schreibvorgängen oben.
        deviceOverrides.clearSite(siteId);
    }

    /** Läuft eine äußere Transaktion, feuert {@code r} erst NACH ihrem Commit - nie bei einem Rollback. */
    private static void nachCommit(Runnable r) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    r.run();
                }
            });
        } else {
            r.run();
        }
    }
}
