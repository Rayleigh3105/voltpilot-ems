package com.voltpilot.api.netzentgelt;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.repo.PreisfassungRepository;
import com.voltpilot.api.web.PreisGueltigAb;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Netzentgelt nach Uhrzeit (§ 14a EnWG, Modul 3) je Anlage. Der Netzbetreiber ist der, den die Anlage schon trägt
 * ({@code /netzbetreiber}). Die Wahl ist Teil der Preisfassung: sie gilt ab einem Tag, die Zeit davor bleibt.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}/netzentgelt-modul3")
public class Modul3Controller {

    static final String QUELLE =
            "Par14a-Database (the78mole), CC BY 4.0, https://github.com/the78mole/Par14a-Database";
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    /** {@code gueltigAb}: Tag, {@code "beginn"} oder fehlt (heute). */
    public record Wahl(Boolean gewaehlt, Modul3Eigen eigen, String gueltigAb) {}

    private final Modul3Repository repo;
    private final Geltungsbereich geltungsbereich;
    private final PreisfassungRepository preisfassungen;
    private final ObjectMapper json;
    private final Clock clock;

    @Autowired
    public Modul3Controller(Modul3Repository repo, Geltungsbereich geltungsbereich,
            PreisfassungRepository preisfassungen, ObjectMapper json) {
        this(repo, geltungsbereich, preisfassungen, json, Clock.system(BERLIN));
    }

    Modul3Controller(Modul3Repository repo, Geltungsbereich geltungsbereich, PreisfassungRepository preisfassungen,
            ObjectMapper json, Clock clock) {
        this.repo = repo;
        this.geltungsbereich = geltungsbereich;
        this.preisfassungen = preisfassungen;
        this.json = json;
        this.clock = clock;
    }

    @GetMapping
    public Modul3Dto lesen(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        return dto(siteId);
    }

    @PutMapping
    @Recht(value = "anlage.verwalten", ziel = RechtZiel.ANLAGE)
    @Transactional
    public Modul3Dto setzen(@PathVariable UUID siteId, @RequestBody Wahl wahl) {
        geltungsbereich.requireSite(siteId);
        if (wahl.gewaehlt() == null) {
            throw abgelehnt(HttpStatus.BAD_REQUEST, "Bitte angeben, ob das Netzentgelt nach Uhrzeit gilt.");
        }
        boolean gewaehlt = wahl.gewaehlt();
        Modul3Repository.Anlage anlage = anlage(siteId);
        String eigen = null;
        if (gewaehlt) {
            if (anlage.leistungsmessung()) {
                throw abgelehnt(HttpStatus.UNPROCESSABLE_CONTENT,
                        "Mit Leistungsmessung gibt es das Netzentgelt nach Uhrzeit (Modul 3) nicht.");
            }
            if (wahl.eigen() != null) {
                String fehler = wahl.eigen().fehler();
                if (fehler != null) {
                    throw abgelehnt(HttpStatus.BAD_REQUEST, fehler);
                }
                eigen = schreiben(wahl.eigen());
            } else if (anlage.netzbetreiberId() == null
                    || repo.quartale(anlage.netzbetreiberId(), heute().getYear() + 1).isEmpty()) {
                throw abgelehnt(HttpStatus.UNPROCESSABLE_CONTENT, anlage.netzbetreiberId() == null
                        ? "Bitte wählen Sie zuerst den Netzbetreiber oder tragen Sie die Preise vom Preisblatt ein."
                        : "Für Ihren Netzbetreiber liegen keine Preise vor. Bitte tragen Sie sie vom Preisblatt ein.");
            }
        }
        String ab = PreisGueltigAb.pruefen(wahl.gueltigAb());
        boolean vonBeginn = PreisfassungRepository.BEGINN.equals(ab);
        LocalDate tag = ab == null ? heute() : vonBeginn ? null : LocalDate.parse(ab);
        repo.abTag(siteId, tag, gewaehlt, anlage.netzbetreiberId(), eigen);
        // Ein Tag nach heute lässt die Anlage stehen; PreisfassungZustellungLaeufer zieht sie am Tag nach.
        if (tag == null || !tag.isAfter(heute())) {
            preisfassungen.abSetzen(ab);
            repo.heute(siteId, gewaehlt, eigen);
        }
        return dto(siteId);
    }

    private Modul3Dto dto(UUID siteId) {
        Modul3Repository.Anlage anlage = anlage(siteId);
        int jahr = heute().getYear();
        List<Modul3Repository.Quartal> quartale = anlage.netzbetreiberId() == null
                ? List.of() : repo.quartale(anlage.netzbetreiberId(), jahr);
        Integer ersatzJahr = quartale.isEmpty() || quartale.get(0).jahr() == jahr ? null : quartale.get(0).jahr();
        return new Modul3Dto(anlage.gewaehlt(), lesen(anlage.eigen()), anlage.netzbetreiberId(),
                anlage.netzbetreiber(), !anlage.leistungsmessung(), quartale, ersatzJahr,
                quartale.stream().anyMatch(q -> "vorlaeufig".equals(q.status())), QUELLE, repo.geplant(siteId));
    }

    private Modul3Repository.Anlage anlage(UUID siteId) {
        return repo.anlage(siteId)
                .orElseThrow(() -> abgelehnt(HttpStatus.NOT_FOUND, "Diese Anlage gibt es nicht."));
    }

    private LocalDate heute() {
        return LocalDate.now(clock.withZone(BERLIN));
    }

    private String schreiben(Modul3Eigen eigen) {
        try {
            return json.writeValueAsString(eigen);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private Modul3Eigen lesen(String eigen) {
        if (eigen == null) {
            return null;
        }
        try {
            return json.readValue(eigen, Modul3Eigen.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("netzentgelt_modul3_eigen ist nicht lesbar", e);
        }
    }

    private static ResponseStatusException abgelehnt(HttpStatus status, String grund) {
        return new ResponseStatusException(status, grund);
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, Object>> onStatusException(ResponseStatusException e) {
        return ResponseEntity.status(e.getStatusCode())
                .body(Map.of("message", e.getReason() == null ? "Fehler" : e.getReason()));
    }
}
