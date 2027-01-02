package com.voltpilot.api.web;

import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.modul.ModulZiel;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.modul.ZielArt;
import com.voltpilot.api.chargers.ChargingConfigService;
import com.voltpilot.api.ocpp.OcppWiring;
import com.voltpilot.api.web.dto.ChargingConfigDto;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import com.voltpilot.api.zugriff.RechtPruefung;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Lastmanagement-Konfiguration einer Anlage: die Anschlussgrenze, die der
 * Aktivieren-Dialog der Steuerungs-Karte abfragt, und die Vorrang-Wahl je Säule
 * (Lastmanagement Stufe 3, PR 12).
 *
 * <p>Mandantenbezogen wie jede {@code /api/v1/sites/**}-Route: KEIN
 * {@code @PreAuthorize}, Authentifizierung + RLS sind der Zaun, eine fremde
 * Anlage ist 404, Admins über den {@code X-Tenant-Id}-Umschalter.
 *
 * <p><b>Es ist eine WUNSCH-Route, kein Steuerpfad.</b> Was hier gespeichert
 * wird, reist als retained Dokument zur Box; GERECHNET und DURCHGESETZT wird
 * dort (Konzept E1). Der Kunde besitzt genau die zwei Größen, die ihm gehören:
 * seinen Anschluss und die Frage, welches Fahrzeug zuerst laden soll -
 * Sicherheitsabstand, Mindestleistung und die höchste Gebäudelast bleiben „von
 * VoltPilot eingerichtet" auf der Box.
 *
 * <p><b>PATCH-Semantik:</b> ein abwesendes Feld behält den gespeicherten Wert.
 * Ein Dialog, der nur den Vorrang stellt, darf die Anschlussgrenze nicht
 * löschen.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}")
public class SiteChargingConfigController {

    /** Der Rumpf: beide Felder OPTIONAL (PATCH-Semantik). */
    public record SaveChargingConfigRequest(Double gridLimitKw,
            @Size(max = 64) List<@Size(max = 64) String> priorityChargePointIds,
            /*
             * Stufe 4: die QUELLEN-Wahl. Beide optional wie alles hier - ein
             * abwesendes Feld behält den gespeicherten Wert, und ein Dialog,
             * der nur die Priorität stellt, darf die Grenze nicht löschen.
             */
            @Size(max = 32) String surplusPolicy, @Size(max = 32) String storagePriority) {}

    /**
     * Der Kunden-Schritt „Grenze" und der Phasenschutz, jedes Feld optional (ohne Phasenschutz-Feld bleibt die
     * Grenze Pflicht); die vereinbarte Leistung gilt nur ohne gebundenen Netzanschluss. Die Sicherung ist
     * {@code Double}, weil Jackson 35,5 in eine ganze Zahl still auf 35 kürzte.
     */
    public record SaveChargingFrameRequest(Double gridLimitKw, Double vereinbartKw, Boolean phaseProtection,
            Double mainFuseA) {}

    /**
     * Der Rumpf des Anbinde-Assistenten: nur die Kennung ist Pflicht, alles
     * Weitere ist das, was der Betreiber zufällig schon weiß.
     */
    public record AdmitChargePointRequest(@NotBlank @Size(max = 64) String chargePointId,
            @Size(max = 120) String label, Double ratedKw, Integer connectors,
            /*
             * connection = WO die Saeule haengt (Cockpit Phase 1 / C1):
             * "haus" (hinter dem Hausanschluss, die Vorgabe des Dialogs) oder
             * "eigen" (eigener Netzanschluss/Zaehler). null = dazu wird nichts
             * gesagt; ein unbekanntes Wort ist eine BENANNTE Ablehnung, nie ein
             * stiller Rueckfall - siehe ChargingConfigService.admit.
             */
            @Size(max = 16) String connection,
            /*
             * source/minKw = die STEUERART dieser Saeule (P5). Beide optional:
             * null heisst „fuer sie aeussert sich das Portal nicht" und es gilt
             * der ANLAGEN-STANDARD (surplusPolicy oben).
             */
            @Size(max = 32) String source, Double minKw,
            /* Die Box, deren echte LAN-Adresse der Assistent zeigt. */
            UUID deviceId,
            /*
             * Die Antwort auf die EINE Frage des Assistenten (Audit VOE-258 S1): wie die Säule am Netz hängt.
             * null = nicht gefragt/nicht beantwortet; die Säule bleibt dann unverdrahtet und die Box benennt es.
             * Ein leeres Objekt {} nimmt den Vorschlag aus der Nennleistung (dreiphasig, 230 V).
             */
            @Valid WiringRequest wiring) {}

    /** Phasen (1-3 aus {1,2,3}), Spannung (V) und Höchststrom (A) - jedes Feld leer = der Vorschlag. */
    public record WiringRequest(@Size(max = 3) List<Integer> phases, Double voltageV, Double maxCurrentA) {
        OcppWiring.Spec spec() {
            return new OcppWiring.Spec(phases, voltageV, maxCurrentA);
        }
    }

    /**
     * Der Rumpf der Steuerart je Säule (P5): beide Felder optional, aber nicht
     * beide zugleich leer - eine Anfrage, die nichts sagt, ist keine.
     */
    public record SaveChargePointSourceRequest(@Size(max = 32) String source, Double minKw) {}

    private final ChargingConfigService service;
    private final RechtPruefung recht;

    public SiteChargingConfigController(ChargingConfigService service, RechtPruefung recht) {
        this.recht = recht;
        this.service = service;
    }

    @GetMapping("/charging-config")
    public ChargingConfigDto read(@PathVariable UUID siteId) {
        return service.read(siteId);
    }

    private ModulSperre modulSperre;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setModulSperre(ModulSperre modulSperre) {
        this.modulSperre = modulSperre;
    }

    /**
     * Zwei Rechte in EINEM Rumpf (AP-03 IP-7): die Anschlussgrenze ist Rahmen ({@code grenze.eintragen} —
     * Kundenadministrator, Unterstützer ab „Einrichten"), Reihenfolge und Quellen-Wahl sind Betrieb
     * ({@code betriebsweise.aendern} — auch Bedienberechtigt). Der Interceptor prüft vor, ob eines davon irgendwo
     * gilt; hier wird jedes Feld, das der Rumpf wirklich trägt, an der Anlage geprüft.
     */
    @PutMapping("/charging-config")
    @Recht(value = {"grenze.eintragen", "betriebsweise.aendern"}, ziel = RechtZiel.DIENST)
    @ModulZiel(ZielArt.WALLBOX)
    public ChargingConfigDto save(@PathVariable UUID siteId,
            @Valid @RequestBody SaveChargingConfigRequest req,
            @AuthenticationPrincipal Jwt caller) {
        if (req.gridLimitKw() != null) {
            recht.pruefen("grenze.eintragen", RechtZiel.ANLAGE, siteId, null);
        }
        if (req.priorityChargePointIds() != null || req.surplusPolicy() != null || req.storagePriority() != null) {
            recht.pruefen("betriebsweise.aendern", RechtZiel.ANLAGE, siteId, null);
            // Das Tor lässt die Route schon mit dem freien Recht durch (Anschlussgrenze).
            if (modulSperre != null) {
                modulSperre.pruefeSteuern(TenantContext.get(), ZielArt.WALLBOX);
            }
        }
        return service.save(siteId, req.gridLimitKw(), req.priorityChargePointIds(),
                req.surplusPolicy(), req.storagePriority(),
                caller == null ? "unbekannt" : caller.getSubject());
    }

    /**
     * Recht {@code grenze.eintragen}: setzt die Anschlussgrenze erst nach der Plausibilitätsprüfung
     * gegen den heute gebundenen Netzanschluss und das verbleibende Ladebudget, und den Phasenschutz.
     */
    @PutMapping("/charging-frame")
    @Recht(value = "grenze.eintragen", ziel = RechtZiel.ANLAGE)
    public ChargingConfigDto saveCustomerFrame(@PathVariable UUID siteId,
            @Valid @RequestBody SaveChargingFrameRequest req,
            @AuthenticationPrincipal Jwt caller) {
        return service.saveCustomerFrame(siteId, req.gridLimitKw(), req.vereinbartKw(), req.phaseProtection(),
                req.mainFuseA(),
                caller == null ? "unbekannt" : caller.getSubject());
    }

    /**
     * Trägt EINE Ladesäule in die Allowlist ein (Anbinde-Assistent, Schritt 1).
     *
     * <p><b>Es ist ein POST, kein PUT</b>, und das ist die Aussage: die Liste
     * fügt nur hinzu. Ein PUT lüde dazu ein, sie als Ganzes zu setzen - und
     * damit einen Eintrag durch WEGLASSEN zu entfernen. Eine Kennung
     * zurückzunehmen ist eine eigene, ausdrückliche Handlung (DELETE unten).
     */
    @PostMapping("/charging-config/charge-points")
    @Recht(value = "ladepunkt.anbinden", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.WALLBOX)
    public ChargingConfigDto admit(@PathVariable UUID siteId,
            @Valid @RequestBody AdmitChargePointRequest req,
            @AuthenticationPrincipal Jwt caller) {
        return service.admit(siteId, req.chargePointId(), req.label(), req.ratedKw(),
                req.connectors(), req.source(), req.minKw(), req.connection(),
                req.deviceId(), req.wiring() == null ? null : req.wiring().spec(),
                caller == null ? "unbekannt" : caller.getSubject());
    }

    /** Der Rumpf von „Ja, übernehmen“: die Kennung, die anklopft und diese Wallbox ist. */
    public record TakeOverRequest(@NotBlank @Size(max = 64) String knockingId) {}

    /**
     * „Ja, übernehmen“: verknüpft eine anklopfende Kennung mit einer vorhandenen Wallbox. Die Wallbox behält
     * Komponente, Verlauf, Verdrahtung und Einstellungen; ihre alte Kennung wird zurückgenommen.
     */
    @PostMapping("/charging-config/charge-points/{chargePointId}/take-over")
    @Recht(value = "ladepunkt.anbinden", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.WALLBOX)
    public ChargingConfigDto takeOver(@PathVariable UUID siteId, @PathVariable String chargePointId,
            @Valid @RequestBody TakeOverRequest req, @AuthenticationPrincipal Jwt caller) {
        return service.kennungUebernehmen(siteId, chargePointId, req.knockingId(),
                caller == null ? "unbekannt" : caller.getSubject());
    }

    /**
     * Trägt die Verdrahtung einer eingetragenen Säule ein oder ändert sie - das Ziel des Links aus der
     * Fehlermeldung {@code verdrahtung_fehlt}. Ein Leerer Rumpf nimmt den Vorschlag aus der Nennleistung.
     */
    @PutMapping("/charging-config/charge-points/{chargePointId}/wiring")
    @Recht(value = "ladepunkt.anbinden", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.WALLBOX)
    public ChargingConfigDto setWiring(@PathVariable UUID siteId, @PathVariable String chargePointId,
            @Valid @RequestBody WiringRequest req, @AuthenticationPrincipal Jwt caller) {
        return service.setWiring(siteId, chargePointId, req.spec(),
                caller == null ? "unbekannt" : caller.getSubject());
    }

    /**
     * Setzt die STEUERART einer eingetragenen Säule (P5, Steuerart je
     * Ladepunkt).
     *
     * <p>Sie gehört dem KUNDEN - es ist seine Anlage und seine Frage, woher der
     * Ladestrom kommen soll -, also steht sie hier und nicht hinter
     * {@code /admin/**}. Sie ändert keine Grenze: die physische Bahn bindet
     * unverändert, und die zwei komponieren most-restrictive-wins.
     */
    @PutMapping("/charging-config/charge-points/{chargePointId}/source")
    @Recht(value = "betriebsweise.aendern", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.WALLBOX)
    public ChargingConfigDto setChargePointSource(@PathVariable UUID siteId,
            @PathVariable String chargePointId,
            @Valid @RequestBody SaveChargePointSourceRequest req) {
        return service.setChargePointSource(siteId, chargePointId, req.source(), req.minKw());
    }

    /**
     * Setzt die Reserve von „Sonne + Speicher" (06.10.2026). {@code reserveKwh
     * == null} nimmt die eigene Angabe zurueck - dann gilt die Vorgabe.
     *
     * <p>Recht {@code betriebsweise.aendern} wie Quellen-Wahl und Speicher-Vorrang im Rumpf von
     * {@code PUT /charging-config} (Nachzug main → uems 07.10.2026): die Reserve ist Betrieb, kein Rahmen.
     */
    @PutMapping("/charging-config/storage-release")
    @Recht(value = "betriebsweise.aendern", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.WALLBOX)
    public ChargingConfigDto setStorageReleaseReserve(@PathVariable UUID siteId,
            @RequestBody StorageReleaseReserveRequest req, @AuthenticationPrincipal Jwt caller) {
        return service.setStorageReleaseReserve(siteId, req == null ? null : req.reserveKwh(),
                caller == null ? "unbekannt" : caller.getSubject());
    }

    /** Der Koerper von {@code PUT /charging-config/storage-release}. */
    public record StorageReleaseReserveRequest(Double reserveKwh) {}

    /**
     * Nimmt EINE Ladepunkt-Kennung zurück (Captain-Order 24.08.2026).
     *
     * <p><b>Es ist ein DELETE auf GENAU EINE Kennung</b>, nie ein Setzen der
     * ganzen Liste: eine Rücknahme hat Folgen für eine laufende Anlage (die
     * Säule wird getrennt und ein Wiederverbinden abgewiesen), und die soll
     * niemand als Nebenwirkung eines Speicherns auslösen können.
     *
     * <p>Idempotent und räumt auch eine liegen gebliebene gemeldete Zeile mit auf
     * ({@code ChargingConfigService.remove} nennt die Fälle); ein 404 bleibt der
     * Kennung vorbehalten, die diese Anlage nirgends führt - nie ein stiller
     * Erfolg über etwas, das es nicht gab.
     */
    @DeleteMapping("/charging-config/charge-points/{chargePointId}")
    @Recht(value = "ladepunkt.anbinden", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public ChargingConfigDto remove(@PathVariable UUID siteId,
            @PathVariable String chargePointId, @AuthenticationPrincipal Jwt caller) {
        return service.remove(siteId, chargePointId,
                caller == null ? "unbekannt" : caller.getSubject());
    }

    /** Jede Ablehnung erreicht die Oberfläche als deutscher {@code {message}}-Körper. */
    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Object> handle(ResponseStatusException e) {
        HttpStatus status = HttpStatus.valueOf(e.getStatusCode().value());
        String message = e.getReason() == null ? status.getReasonPhrase() : e.getReason();
        return ResponseEntity.status(status).body(java.util.Map.of("message", message));
    }
}
