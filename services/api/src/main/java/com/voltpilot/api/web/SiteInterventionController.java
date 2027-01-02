package com.voltpilot.api.web;

import com.voltpilot.api.modul.ModulZiel;
import com.voltpilot.api.modul.ZielArt;
import com.voltpilot.api.web.dto.ProtokollDto;
import com.voltpilot.api.interventions.DeviceOverrideService;
import com.voltpilot.api.interventions.DeviceOverrideService.Outcome;
import com.voltpilot.api.interventions.Handeingriff;
import com.voltpilot.api.repo.DeviceOverrideRepository;
import com.voltpilot.api.repo.ScheduleRepository;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import com.voltpilot.api.zugriff.ZugriffEtikett;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die HANDEINGRIFFE einer Anlage (Steuerung Stufe 4, Konzept
 * `vp-steuerung-konzept-b3` §3.2 + §3.7 B2/B5): „Speicher jetzt laden",
 * „Ladestand halten" und „Automatik pausieren" - plus der EINE Lesepfad, aus
 * dem die Jetzt-Zone ihre Zeilen und ihr Banner baut.
 *
 * <p>Mandantenbezogen wie jede {@code /api/v1/sites/**}-Route: KEIN
 * {@code @PreAuthorize}, Authentifizierung + RLS sind der Zaun, eine fremde
 * Anlage ist <b>404, nie 403</b>; ein Plattform-Admin erreicht sie über den
 * {@code X-Tenant-Id}-Umschalter.
 *
 * <p><b>Der Verbraucher-Eingriff wohnt weiter auf {@link SiteConsumerController}</b>
 * ({@code /consumers/{id}/override}) - er hat sein eigenes Vokabular
 * (start/stop) und seinen eigenen Lesepfad. Diese Routen sind der Nachbar für
 * das, was es dort nicht gibt: den Speicher und die ganze Anlage.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}")
public class SiteInterventionController {

    /** Was der Kunde gewählt hat. {@code kind} entscheidet, was passiert. */
    public record InterventionRequest(String kind, Integer durationMinutes, Instant endsAt,
            BigDecimal setpointKw, Integer socPct) {}

    /** Eine laufende Handlung, wie die Jetzt-Zone sie rendert. */
    /**
     * {@code urheber} im Akteur-Vokabular (AP-03 IP-7); {@code null} für einen Eingriff von vor V20260916010000.
     *
     * <p>{@code etikett} ist der Satz der Jetzt-Zone (AP-03 IP-9, E15): „gesetzt von Murat Demirci" — und, wenn
     * dessen Bedienrecht inzwischen endete, „… (Bedienrecht beendet am 14.11.2026 09:02)". Der Eingriff selbst
     * bleibt davon unberührt und wirkt bis zu seinem Ende; ein Entzug schaltet nie.
     */
    public record InterventionDto(String kind, UUID entityId, BigDecimal targetValueKw,
            Instant endsAt, String createdBy, Instant createdAt, ProtokollDto.Urheber urheber, String etikett,
            ZielStand ziel) {}

    /**
     * Ein laufendes Speicher-Ziel. {@code erreichbarSocPct}/{@code begrenztDurch} kommen aus dem Fahrplan; solange er
     * das Ziel noch nicht kennt, sind beide {@code null}. {@code ladezeitFolgt}: der Plan endet vor der Uhrzeit und
     * unter dem Ziel.
     */
    public record ZielStand(BigDecimal socPct, BigDecimal erreichbarSocPct, String begrenztDurch,
            boolean ladezeitFolgt) {}

    /** Alles, was gerade von Hand gesetzt ist. */
    public record InterventionsDto(boolean automationPaused, Instant pausedUntil,
            List<InterventionDto> interventions, Handeingriff.ZielBand zielBand) {}

    private final Geltungsbereich geltungsbereich;
    private final DeviceOverrideService service;
    private final ZugriffEtikett etiketten;
    private final ScheduleRepository fahrplaene;

    public SiteInterventionController(Geltungsbereich geltungsbereich, DeviceOverrideService service,
            ZugriffEtikett etiketten, ScheduleRepository fahrplaene) {
        this.fahrplaene = fahrplaene;
        this.geltungsbereich = geltungsbereich;
        this.service = service;
        this.etiketten = etiketten;
    }

    /** Der EINE Lesepfad der Jetzt-Zone: laufende Eingriffe + die Pause. */
    @GetMapping("/interventions")
    public InterventionsDto list(@PathVariable UUID siteId) {
        requireSite(siteId);
        List<InterventionDto> rows = new ArrayList<>();
        Instant pausedUntil = null;
        List<DeviceOverrideRepository.Row> aktiv = service.active(siteId);
        // Nur lesen, wenn überhaupt jemand als Urheber dasteht (E15): ein Eingriff ohne Subject bekommt
        // ohnehin kein Etikett, und dieser Lesepfad wird gepollt.
        ZugriffEtikett.Anlage anlage = aktiv.stream().anyMatch(r -> r.actorArt() != null)
                ? etiketten.anlage(siteId) : null;
        for (DeviceOverrideRepository.Row row : aktiv) {
            if (row.ausFunktion()) {
                // Die Ruhe bis zum Start (R0) ist kein Handeingriff: sie hat kein Ende und
                // gehört der Funktion, nicht der Jetzt-Zone - dieser Lesepfad bleibt
                // byte-gleich, bis die Steuerungsseite sie selbst zeigt (AP-01 IP-11).
                continue;
            }
            if (DeviceOverrideRepository.KIND_GRENZE.equals(row.kind())) {
                // Die Leistungsgrenze einer Anlagensteuerung hat ihren eigenen Lesepfad (LeistungsgrenzeController) mit
                // Sperre und Antwort der Steuerung. Hier stünde sie ohne Ende neben den Eingriffen am Speicher.
                continue;
            }
            if (row.isPause()) {
                pausedUntil = row.endsAt();
                continue;
            }
            boolean istZiel = Handeingriff.ZIEL.equals(row.kind());
            rows.add(new InterventionDto(row.kind(), row.entityId(), istZiel ? null : row.targetValue(),
                    row.endsAt(), row.createdBy(), row.createdAt(), row.actorArt() == null ? null
                            : new ProtokollDto.Urheber(row.actorName(), row.actorRolle(), row.actorArt()),
                    row.actorArt() == null ? null
                            : etiketten.etikett(anlage, row.createdBy(), row.actorName(), row.endsAt()),
                    istZiel ? zielStand(siteId, row) : null));
        }
        return new InterventionsDto(pausedUntil != null, pausedUntil, rows,
                service.zielAngebot(siteId).orElse(null));
    }

    private ZielStand zielStand(UUID siteId, DeviceOverrideRepository.Row row) {
        return fahrplaene.zielImPlan(siteId, row.endsAt(), row.createdAt(), row.targetValue())
                .map(plan -> new ZielStand(row.targetValue(), plan.erreichbarSocPct(), plan.grund(),
                        plan.ladezeitFolgt()))
                .orElseGet(() -> new ZielStand(row.targetValue(), null, null, false));
    }

    /**
     * „Speicher jetzt laden" / „Ladestand halten" (Captain-Entscheid S1 = A).
     * Dauer ist PFLICHT; ob dabei aus dem Netz geladen werden darf, entscheidet
     * die Box gegen ihre Registry-Guards - nicht diese Route.
     */
    @PostMapping("/battery-override")
    @Recht(value = "handeingriff.setzen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.SPEICHER)
    public Outcome startBattery(@PathVariable UUID siteId,
            @RequestBody InterventionRequest request, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return service.startBattery(siteId, anfrage(request), actor(jwt));
    }

    /** „Automatik fortsetzen" für den Speicher. */
    @DeleteMapping("/battery-override")
    @Recht(value = "handeingriff.setzen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public Outcome clearBattery(@PathVariable UUID siteId, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return service.clearBattery(siteId, actor(jwt));
    }

    /**
     * „Automatik pausieren": Fahrplan UND Regeln ruhen für die Dauer. Messen,
     * Guards, § 14a, die Abregelung und die Einspeise-Wache laufen weiter -
     * sie liegen unterhalb der Arbitrierung.
     */
    @PostMapping("/automation-pause")
    @Recht(value = "handeingriff.setzen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public Outcome pause(@PathVariable UUID siteId, @RequestBody InterventionRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return service.pause(siteId, anfrage(request), actor(jwt));
    }

    /** „Automatik fortsetzen" für die Anlage. */
    @DeleteMapping("/automation-pause")
    @Recht(value = "handeingriff.setzen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public Outcome resume(@PathVariable UUID siteId, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return service.resume(siteId, actor(jwt));
    }

    private static Handeingriff.Anfrage anfrage(InterventionRequest r) {
        return r == null ? new Handeingriff.Anfrage(null, null, null, null)
                : new Handeingriff.Anfrage(r.kind(), r.durationMinutes(), r.endsAt(),
                        r.setpointKw(), r.socPct());
    }

    private static String actor(Jwt jwt) {
        return jwt == null ? null : jwt.getSubject();
    }

    private void requireSite(UUID siteId) {
        geltungsbereich.requireSite(siteId);
    }

    /** Deutsche Gründe erreichen das Portal als {"message": …}. */
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, Object>> onStatusException(ResponseStatusException e) {
        return ResponseEntity.status(e.getStatusCode())
                .body(Map.of("message", e.getReason() == null ? "Fehler" : e.getReason()));
    }
}
