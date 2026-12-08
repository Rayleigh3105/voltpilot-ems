package com.voltpilot.api.ausstattung;

import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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
 * „Was gehört zu Ihrer Anlage?“ - die Ausstattung einer Anlage lesen und angeben (Konzept
 * vp-portal-anlagenarten-konzept P2, Vertrag {@code docs/contracts/anlage-ausstattung-v1.md} §7).
 *
 * <p>{@code GET} liefert die wirksame Ausstattung mit Quelle, die gespeicherte Angabe, was die vorhandenen Daten
 * belegen, und die Fähigkeiten. Ohne Angabe wird sie beim Lesen abgeleitet (AK-8 A) - nichts wird dabei
 * geschrieben. {@code PUT} setzt die Angabe ({@code {"arten": [...]}}) oder nimmt sie zurück ({@code {"arten": null}}).
 *
 * <p>Mandantenbegrenzt wie jede {@code /api/v1/sites/**}-Route ({@code SiteEinspeiseverguetungController}-Muster):
 * Anmeldung, Standort-Zaun und RLS; eine fremde Anlage ist 404, nie 403. Ändern hängt am bestehenden Recht für die
 * Stammdaten der Anlage ({@code anlage.verwalten}); es gibt keine neue Rechtekennung. Der Voll-PUT der Anlage schreibt
 * die Spalten nie.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}/ausstattung")
public class SiteAusstattungController {

    private final AusstattungRepository repo;
    private final Geltungsbereich geltungsbereich;

    public SiteAusstattungController(AusstattungRepository repo, Geltungsbereich geltungsbereich) {
        this.repo = repo;
        this.geltungsbereich = geltungsbereich;
    }

    /** Lesen: jede Person, die die Anlage sieht (Zaun und RLS), ohne eigenes Recht - wie die übrigen Leserouten. */
    @GetMapping
    public AusstattungDto get(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        return stand(siteId);
    }

    /**
     * Body {@code {"arten": ["bhkw"]}} setzt die Angabe (geprüft und normalisiert nach Vertrag §2),
     * {@code {"arten": null}} nimmt sie zurück - die Anlage bekommt ihre Ausstattung dann wieder abgeleitet. Ein
     * fehlendes Feld ist 400, nie ein stilles Zurücknehmen. Recht {@code anlage.verwalten} an der Anlage.
     */
    @PutMapping
    @Recht(value = "anlage.verwalten", ziel = RechtZiel.ANLAGE)
    @Transactional
    public AusstattungDto put(@PathVariable UUID siteId, @RequestBody(required = false) Map<String, Object> body) {
        geltungsbereich.requireSite(siteId);
        if (body == null || !body.containsKey("arten")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Bitte geben Sie arten an - eine Liste von Arten, oder null, um die Angabe zurückzunehmen.");
        }
        List<String> arten = null;
        Object roh = body.get("arten");
        if (roh != null) {
            if (!(roh instanceof Collection<?> liste)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Bitte geben Sie arten als Liste an, z. B. [\"solar\", \"batteriespeicher\"].");
            }
            List<String> eingabe = new ArrayList<>();
            for (Object o : liste) {
                eingabe.add(o instanceof String s ? s : null);
            }
            AusstattungRegel.Pruefung pruefung = AusstattungRegel.pruefe(eingabe);
            if (!pruefung.gueltig()) {
                throw new UngueltigeAngabe(pruefung.grund());
            }
            arten = pruefung.normal();
        }
        if (!repo.setzen(siteId, arten)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden.");
        }
        return stand(siteId);
    }

    private AusstattungDto stand(UUID siteId) {
        AusstattungRepository.Angabe angabe = repo.angabe(siteId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden."));
        return AusstattungDto.aus(angabe, repo.bestand(siteId));
    }

    /** Eine Angabe, die die Prüfung des Vertrags (§2) ablehnt; {@code grund} ist ihr Wort. */
    static final class UngueltigeAngabe extends RuntimeException {
        final String grund;

        UngueltigeAngabe(String grund) {
            super(grund);
            this.grund = grund;
        }
    }

    @ExceptionHandler(UngueltigeAngabe.class)
    public ResponseEntity<Map<String, Object>> ungueltig(UngueltigeAngabe e) {
        String satz = switch (e.grund) {
            case AusstattungRegel.GRUND_LEER -> "Bitte wählen Sie mindestens eine Art - oder „Nur Verbrauch“.";
            case AusstattungRegel.GRUND_NICHT_ALLEIN ->
                    "„Nur Verbrauch“ steht allein. Wählen Sie es ab, wenn zur Anlage noch etwas gehört.";
            default -> "Diese Art gibt es nicht. Möglich sind: " + String.join(", ", AusstattungRegel.IDS) + ".";
        };
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("message", satz);
        body.put("grund", e.grund);
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(body);
    }

    /** Deutsche Gründe erreichen das Portal als {@code {"message": ...}} (Muster SiteEinspeiseverguetungController). */
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, Object>> onStatusException(ResponseStatusException e) {
        return ResponseEntity.status(e.getStatusCode())
                .body(Map.of("message", e.getReason() == null ? "Fehler" : e.getReason()));
    }
}
