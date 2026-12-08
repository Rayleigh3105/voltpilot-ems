package com.voltpilot.api.web;

import com.voltpilot.api.fernneustart.FernNeustartAbgelehnt;
import com.voltpilot.api.fernneustart.FernNeustartDienst;
import com.voltpilot.api.fernneustart.FernNeustartRepository.Auftrag;
import com.voltpilot.api.uems.ProtokollAkteur;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Fern-Neustart einer Box ({@code docs/contracts/v2/mqtt-fern-neustart.md} §5): {@code /api/v1/admin/geraete/{ref}/
 * fern-neustart}, NUR für Plattform-Admins - der Admin-Baum lässt außer ihnen nur den Release-Publisher durch
 * ({@code SecurityConfig}), und diese Klasse schneidet auf {@code platform-admin} zu. Kunde, Mandanten-Admin,
 * Unterstützer, Release-Publisher und Tunnel-Dienst bekommen 403.
 *
 * <p>Die Anfrage trägt nur das Wort einer Stufe und die Bestätigung; kein Feld wird je zu einem Befehl.
 */
@RestController
@RequestMapping("/api/v1/admin/geraete/{ref}/fern-neustart")
@PreAuthorize("hasRole('platform-admin')")
public class AdminFernNeustartController {

    /** Eine Stufe: geht sie, sonst der erste Grund. */
    public record StufeDto(String stufe, boolean moeglich, String code, String text, Instant wiederAb) {
    }

    /** Ein Auftrag = ein Protokolleintrag, mit Lesezustand. */
    public record AuftragDto(UUID id, String stufe, String zustand, String grund, String akteurName,
            Instant ausgeloestAm, Instant angenommenAm, Instant beendetAm, Instant laeuftSeit) {
    }

    public record StandDto(String edgeRef, String boxName, boolean unterstuetzt, Instant herzschlagAm,
            List<StufeDto> stufen, List<AuftragDto> verlauf, Instant stand) {
    }

    /** Die Stufe und die Referenz der Box, die der Bestätigungsdialog genannt hat. */
    public record AusloesenRequest(String stufe, String bestaetigtFuer) {
    }

    private final FernNeustartDienst dienst;

    public AdminFernNeustartController(FernNeustartDienst dienst) {
        this.dienst = dienst;
    }

    @GetMapping
    public ResponseEntity<StandDto> stand(@PathVariable String ref) {
        FernNeustartDienst.Stand s = dienst.stand(ref);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new StandDto(s.externalRef(),
                s.boxName(), s.unterstuetzt(), s.herzschlagAm(),
                s.stufen().stream().map(x -> new StufeDto(x.stufe(), x.moeglich(), x.code(), x.satz(), x.wiederAb()))
                        .toList(),
                s.verlauf().stream().map(a -> dto(a.auftrag(), a.lesezustand())).toList(), s.jetzt()));
    }

    /** 202 mit dem Auftrag; 400/404/409/429/503 mit festem Code. */
    @PostMapping
    public ResponseEntity<AuftragDto> ausloesen(@PathVariable String ref, @RequestBody AusloesenRequest anfrage,
            Authentication auth) {
        ProtokollAkteur wer = ProtokollAkteur.aus(auth)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
        FernNeustartDienst.AuftragStand a = dienst.ausloesen(ref, anfrage == null ? null : anfrage.stufe(),
                anfrage == null ? null : anfrage.bestaetigtFuer(), wer);
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(dto(a.auftrag(), a.lesezustand()));
    }

    @ExceptionHandler(FernNeustartAbgelehnt.class)
    public ResponseEntity<Map<String, Object>> abgelehnt(FernNeustartAbgelehnt e) {
        ResponseEntity.BodyBuilder b = ResponseEntity.status(e.status());
        if (e.wiederAb() != null) {
            long s = Math.max(1, Duration.between(Instant.now(), e.wiederAb()).toSeconds());
            b.header(HttpHeaders.RETRY_AFTER, Long.toString(s));
        }
        return b.body(e.koerper());
    }

    private static AuftragDto dto(Auftrag a, String lesezustand) {
        return new AuftragDto(a.id(), a.stufe(), lesezustand, a.grund(), a.akteurName(), a.ausgeloestAm(),
                a.angenommenAm(), a.beendetAm(), a.laeuftSeit());
    }
}
