package com.voltpilot.api.web;

import com.voltpilot.api.anlagencheck.AnlagenCheckDto.QuoteDto;
import com.voltpilot.api.anlagencheck.AnlagenCheckService;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Erwartungsquote je Anlage für die Übersicht, wenn die Person nach der schlechtesten Quote sortiert
 * (VOE-280 Teil grossanlage-vergleich). Mandantenbezogen: RLS plus {@code siteVisible} je Anlage; eine fremde Anlage
 * fehlt in der Antwort. Nur lesend.
 */
@RestController
@RequestMapping("/api/v1/anlagen-check")
public class AnlagenCheckQuotenController {

    private final AnlagenCheckService service;

    public AnlagenCheckQuotenController(AnlagenCheckService service) {
        this.service = service;
    }

    public record QuotenDto(List<QuoteDto> quoten) {}

    @GetMapping("/quoten")
    public QuotenDto quoten(@RequestParam List<UUID> siteIds) {
        if (siteIds.size() > AnlagenCheckService.QUOTEN_MAX_ANLAGEN) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "höchstens " + AnlagenCheckService.QUOTEN_MAX_ANLAGEN + " Anlagen je Abruf");
        }
        return new QuotenDto(service.erwartungsquoten(siteIds));
    }
}
