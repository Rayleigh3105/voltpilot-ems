package com.voltpilot.api.web;

import com.voltpilot.api.modul.ModulLesen;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.exc.UnrecognizedPropertyException;
import com.voltpilot.api.uems.BezugsdatenRegeln;
import com.voltpilot.api.uems.BezugsgroesseAbgelehnt;
import com.voltpilot.api.uems.BezugsgroesseRegeln;
import com.voltpilot.api.uems.BezugsgroesseRegeln.Ablehnung;
import com.voltpilot.api.uems.BezugsgroesseService;
import com.voltpilot.api.uems.BezugswertService;
import com.voltpilot.api.uems.ProtokollAkteur;
import com.voltpilot.api.web.dto.BezugsgroesseDto;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtPruefung;
import com.voltpilot.api.zugriff.RechtZiel;
import java.net.URI;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Bezugsgrößen des Kundenbereichs (UEMS AP-09 IP-5, Vertrag
 * {@code docs/contracts/v2/bezugsdaten.md} — Block {@code verwalten}): anlegen, lesen, ändern,
 * archivieren, löschen, und die Werte mit ihren Fassungen und der Herkunft je Fassung. Die Arbeit
 * macht {@link BezugsgroesseService}, die Regeln M1–M6 {@link BezugsgroesseRegeln}.
 *
 * <p><b>Rechte:</b> es gilt {@code authenticated()} (SecurityConfig) plus die
 * Mandanten-RLS — eine fremde Bezugsgröße ist 404 {@code nicht_gefunden}, nie 403; der
 * Plattform-Admin wählt den Kundenbereich über {@code X-Tenant-Id}. Jede Route nennt im Kommentar
 * ihre Kennung aus {@code docs/contracts/v2/rechte-matrix.json} (AP-09 §4.11, W8)
 * ({@code RechteKennungenDerRoutenTest} hält sie an die Matrix); seit AP-03 IP-6 setzt {@code @Recht} sie vor dem
 * Handler durch
 * (403 {@code recht_fehlt}, außerhalb des Geltungsbereichs 404).
 *
 * <p><b>Die Anfrage wird streng gelesen:</b> ein Feld, das es an der Route nicht gibt (auch
 * camelCase), ein Feld, das kein Text ist, und eine {@code geltung_id}, die keine ID ist, sind 400
 * {@code anfrage_ungueltig} mit {@code feld} — nie still verworfen. Jede Ablehnung spricht Code,
 * Status und Kundensatz aus dem geschlossenen Satz {@link Ablehnung}.
 */
@ModulLesen("messstellen-berichte")
@RestController
@RequestMapping("/api/v1/bezugsgroessen")
public class BezugsgroesseController {

    private final BezugsgroesseService bezugsgroessen;
    private final BezugswertService bezugswerte;
    private final ObjectMapper streng;
    private final RechtPruefung rechte;

    public BezugsgroesseController(BezugsgroesseService bezugsgroessen, BezugswertService bezugswerte, ObjectMapper json,
            RechtPruefung rechte) {
        this.rechte = rechte;
        this.bezugsgroessen = bezugsgroessen;
        this.bezugswerte = bezugswerte;
        this.streng = json.copy().enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    }

    /** Recht: {@code messwerte.ansehen} (AP-09 §4.11 „Bezugsgrößen und Werte … ansehen“). Archivierte eingeschlossen. */
    @GetMapping
    @ModulLesen(value = "messstellen-berichte", verlauf = true)
    public BezugsgroesseDto.Liste alle() {
        return bezugsgroessen.alle();
    }

    /** Recht: {@code messwerte.ansehen}. */
    @GetMapping("/{id}")
    @ModulLesen(value = "messstellen-berichte", verlauf = true)
    public BezugsgroesseDto.Bezugsgroesse eine(@PathVariable UUID id) {
        return bezugsgroessen.eine(id);
    }

    /**
     * Recht: {@code messwerte.ansehen} („Werte, Herkunft, Fassungen ansehen“). {@code von}/{@code bis}
     * sind Tage (der letzte einschließlich), beide dürfen fehlen; {@code fassungen} ist
     * {@code wirksam} (Vorgabe) oder {@code alle}.
     */
    @GetMapping("/{id}/werte")
    @ModulLesen(value = "messstellen-berichte", verlauf = true)
    public BezugsgroesseDto.Werte werte(@PathVariable UUID id,
            @RequestParam(required = false) String von,
            @RequestParam(required = false) String bis,
            @RequestParam(required = false) String fassungen) {
        String lesart = fassungen == null || fassungen.isBlank() ? BezugsgroesseRegeln.LESARTEN.get(0) : fassungen.strip();
        if (!BezugsgroesseRegeln.LESARTEN.contains(lesart)) {
            Map<String, Object> fakten = new LinkedHashMap<>();
            fakten.put("feld", "fassungen");
            fakten.put("erlaubt", BezugsgroesseRegeln.LESARTEN);
            throw new BezugsgroesseAbgelehnt(Ablehnung.WORT_UNBEKANNT, fakten);
        }
        return bezugsgroessen.werteImGeltungsbereich(id, tag("von", von), tag("bis", bis), lesart);
    }

    /**
     * Recht: {@code bezugsgroesse.eingeben} („Bezugsgröße eingeben / berichtigen (manuell)“). Ein Wert für eine
     * abgeschlossene Periode (Z4) — F1: Fassung 1 ohne Begründung und ohne Freigabe (201 {@code neu}); derselbe Betrag
     * noch einmal ist eine Wiederholung (200, nichts geschrieben); ein anderer ist 409 {@code konflikt_anderer_wert} —
     * der Weg ist die Berichtigung (F5). AP-09 IP-7.
     */
    @PostMapping("/{id}/werte")
    @Recht(value = "bezugsgroesse.eingeben", ziel = RechtZiel.BEZUGSGROESSE)
    public ResponseEntity<BezugsgroesseDto.Eingabe> eingeben(@PathVariable UUID id,
            @RequestBody(required = false) JsonNode body, Authentication auth) {
        BezugsgroesseDto.WertAnfrage a = streng(body, BezugsgroesseDto.WertAnfrage.class);
        return eingabeAntwort(bezugswerte.eingeben(id, pflicht("periode", a.periode()), pflicht("wert", a.wert()),
                akteur(auth)));
    }

    /**
     * Recht: {@code bezugsgroesse.eingeben}. Die Berichtigung eines gespeicherten Werts (F2–F4): Fassung n + 1 mit
     * Begründung (201 {@code berichtigung}); bei Vier-Augen an ein Vorschlag {@code BK-…} (201 {@code vorschlag}), den eine
     * zweite Person über {@code POST /api/v1/korrekturen/{kennung}/freigeben} freigibt; derselbe Betrag ist eine
     * Wiederholung (200). AP-09 IP-7.
     */
    @PostMapping("/{id}/werte/{periode}/berichtigung")
    @Recht(value = "bezugsgroesse.eingeben", ziel = RechtZiel.BEZUGSGROESSE)
    public ResponseEntity<BezugsgroesseDto.Eingabe> berichtigen(@PathVariable UUID id, @PathVariable String periode,
            @RequestBody(required = false) JsonNode body, Authentication auth) {
        BezugsgroesseDto.BerichtigungAnfrage a = streng(body, BezugsgroesseDto.BerichtigungAnfrage.class);
        return eingabeAntwort(bezugswerte.berichtigen(id, pflicht("periode", periode), pflicht("wert", a.wert()),
                a.begruendung(), akteur(auth)));
    }

    /**
     * Recht: {@code messwerte.ansehen}. Die Intervalle eines Stammdatums (E15, AP-09 IP-6); mit
     * {@code periode_art}, {@code von} und {@code bis} (Tage, der letzte einschließlich) zusätzlich der Wert je
     * Periode am Stichtag = dem letzten Tag der Periode (E17) mit den Übergängen als Kennzeichen (S3).
     */
    @GetMapping("/{id}/stammdatum")
    @ModulLesen(value = "messstellen-berichte", verlauf = true)
    public BezugsgroesseDto.Stammdatum stammdatum(@PathVariable UUID id,
            @RequestParam(name = "periode_art", required = false) String periodeArt,
            @RequestParam(required = false) String von,
            @RequestParam(required = false) String bis) {
        return bezugsgroessen.stammdatumImGeltungsbereich(id, leer(periodeArt), tag("von", von), tag("bis", bis));
    }

    /**
     * Recht: {@code bezugsgroesse.eingeben} („Bezugsgröße eingeben / berichtigen (manuell)“). Ein Wert eines
     * Stammdatums ab einem Tag (E15/S4) — {@code {"wert": "180", "gueltig_ab": "2026-10-01"}}. Eine Bezugsfläche
     * wird hier nie geschrieben: sie steht in der Ortsstruktur (M4, E17).
     */
    @PutMapping("/{id}/stammdatum")
    @Recht(value = "bezugsgroesse.verwalten", ziel = RechtZiel.BEZUGSGROESSE)
    public BezugsgroesseDto.Stammdatum stammdatumEintragen(@PathVariable UUID id,
            @RequestBody(required = false) JsonNode body, Authentication auth) {
        BezugsgroesseDto.StammdatumAnfrage a = streng(body, BezugsgroesseDto.StammdatumAnfrage.class);
        if (a.wert() == null || a.wert().isBlank()) {
            throw BezugsgroesseAbgelehnt.anfrage("wert");
        }
        if (a.gueltigAb() == null || a.gueltigAb().isBlank()) {
            throw BezugsgroesseAbgelehnt.anfrage("gueltig_ab");
        }
        return bezugsgroessen.stammdatumEintragen(id, a.wert(), tag("gueltig_ab", a.gueltigAb()), akteur(auth));
    }

    /** Recht: {@code bezugsgroesse.verwalten} (AP-09 §4.11, W8). */
    @PostMapping
    @Recht(value = "bezugsgroesse.verwalten", ziel = RechtZiel.DIENST)
    public ResponseEntity<BezugsgroesseDto.Bezugsgroesse> anlegen(
            @RequestBody(required = false) JsonNode body, Authentication auth) {
        BezugsgroesseRegeln.Entwurf e = entwurf(body);
        geltungPruefen(e);
        BezugsgroesseDto.Bezugsgroesse neu = bezugsgroessen.anlegen(e, akteur(auth));
        return ResponseEntity.created(URI.create("/api/v1/bezugsgroessen/" + neu.id())).body(neu);
    }

    /** Recht: {@code bezugsgroesse.verwalten}. Die ganze Bezugsgröße; nach dem ersten Wert bleibt die Bedeutung fest (M1). */
    @PutMapping("/{id}")
    @Recht(value = "bezugsgroesse.verwalten", ziel = RechtZiel.BEZUGSGROESSE)
    public BezugsgroesseDto.Bezugsgroesse aendern(@PathVariable UUID id,
            @RequestBody(required = false) JsonNode body, Authentication auth) {
        BezugsgroesseRegeln.Entwurf e = entwurf(body);
        geltungPruefen(e);
        return bezugsgroessen.aendern(id, e, akteur(auth));
    }

    /** Recht: {@code bezugsgroesse.verwalten}. Die Werte bleiben lesbar (M6). */
    @PostMapping("/{id}/archivieren")
    @Recht(value = "bezugsgroesse.verwalten", ziel = RechtZiel.BEZUGSGROESSE)
    public BezugsgroesseDto.Bezugsgroesse archivieren(@PathVariable UUID id, Authentication auth) {
        return bezugsgroessen.archivieren(id, akteur(auth));
    }

    /** Recht: {@code bezugsgroesse.verwalten}. Nur ohne einen einzigen Wert (M6); das Kennzeichen bleibt belegt. */
    @DeleteMapping("/{id}")
    @Recht(value = "bezugsgroesse.verwalten", ziel = RechtZiel.BEZUGSGROESSE)
    public ResponseEntity<Void> loeschen(@PathVariable UUID id, Authentication auth) {
        bezugsgroessen.loeschen(id, akteur(auth));
        return ResponseEntity.noContent().build();
    }

    // ----------------------------------------------------------------------------- Gerüst

    /**
     * Das Recht an der Geltung aus dem Körper (UEMS AP-03 IP-6) — die Route prüft die bestehende Geltung, der Körper kann
     * eine neue nennen. Außerhalb antwortet wie eine unbekannte Geltung.
     */
    private void geltungPruefen(BezugsgroesseRegeln.Entwurf e) {
        UUID id = e.geltungId() == null || e.geltungId().isBlank() ? null : UUID.fromString(e.geltungId());
        rechte.pruefenGeltung("bezugsgroesse.verwalten", e.geltungArt(), id,
                () -> new BezugsgroesseAbgelehnt(Ablehnung.GELTUNG_UNBEKANNT, Map.of("feld", "geltung_id")));
    }

    private static ProtokollAkteur akteur(Authentication auth) {
        return ProtokollAkteur.aus(auth).orElseThrow(() ->
                new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Bitte melden Sie sich an."));
    }

    private static LocalDate tag(String feld, String text) {
        if (text == null || text.isBlank()) {
            return null;
        }
        try {
            return LocalDate.parse(text.strip());
        } catch (DateTimeParseException e) {
            throw BezugsgroesseAbgelehnt.anfrage(feld);
        }
    }

    /** Der strenge Mapper: ein JSON-Objekt, nur bekannte Felder, jedes Text oder {@code null}, die ID eine ID. */
    private BezugsgroesseRegeln.Entwurf entwurf(JsonNode body) {
        BezugsgroesseDto.Anfrage a = streng(body, BezugsgroesseDto.Anfrage.class);
        String geltungId = a.geltungId();
        if (geltungId != null && !geltungId.isBlank()) {
            try {
                geltungId = UUID.fromString(geltungId.strip()).toString();
            } catch (IllegalArgumentException e) {
                throw BezugsgroesseAbgelehnt.anfrage("geltung_id");
            }
        }
        return new BezugsgroesseRegeln.Entwurf(leer(a.kennzeichen()), a.name() == null ? null : a.name().strip(),
                leer(a.wertart()), leer(a.einheit()), leer(a.periodeArt()), leer(a.geltungArt()), geltungId, a.art());
    }

    /** Ein JSON-Objekt mit nur bekannten Feldern, jedes Text oder {@code null} — sonst 400 {@code anfrage_ungueltig} mit {@code feld}. */
    private <T> T streng(JsonNode body, Class<T> form) {
        if (body == null || !body.isObject()) {
            throw BezugsgroesseAbgelehnt.anfrage("");
        }
        T a;
        try {
            a = streng.treeToValue(body, form);
        } catch (UnrecognizedPropertyException e) {
            throw BezugsgroesseAbgelehnt.anfrage(e.getPropertyName());
        } catch (JsonMappingException e) {
            throw BezugsgroesseAbgelehnt.anfrage(e.getPath().isEmpty() ? "" : e.getPath().get(0).getFieldName());
        } catch (JsonProcessingException e) {
            throw BezugsgroesseAbgelehnt.anfrage("");
        }
        for (Iterator<Map.Entry<String, JsonNode>> it = body.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> f = it.next();
            if (!f.getValue().isTextual() && !f.getValue().isNull()) {
                throw BezugsgroesseAbgelehnt.anfrage(f.getKey());
            }
        }
        return a;
    }

    /** 201, wenn etwas geschrieben wurde (Fassung oder Vorschlag); 200 bei einer Wiederholung. */
    private static ResponseEntity<BezugsgroesseDto.Eingabe> eingabeAntwort(BezugsgroesseDto.Eingabe e) {
        return ResponseEntity.status(BezugsdatenRegeln.WIEDERHOLUNG.equals(e.urteil()) ? HttpStatus.OK : HttpStatus.CREATED)
                .body(e);
    }

    /** Ein Pflichtfeld als Text — fehlt es oder ist es leer, 400 {@code anfrage_ungueltig} mit {@code feld}. */
    private static String pflicht(String feld, String text) {
        if (text == null || text.isBlank()) {
            throw BezugsgroesseAbgelehnt.anfrage(feld);
        }
        return text.strip();
    }

    /** Ein leerer Text ist „nicht angegeben“ — nichts wird sonst umgewandelt (auch nicht die Groß-/Kleinschreibung). */
    private static String leer(String text) {
        return text == null || text.isBlank() ? null : text;
    }

    /** {@code {code, message, …Fakten}} — Code, Status und Satz aus dem geschlossenen Satz des Vertrags. */
    @ExceptionHandler(BezugsgroesseAbgelehnt.class)
    public ResponseEntity<Map<String, Object>> abgelehnt(BezugsgroesseAbgelehnt e) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", e.code());
        body.put("message", e.getMessage());
        body.putAll(e.fakten());
        return ResponseEntity.status(e.status()).body(body);
    }

    /** Eine ID im Pfad, die keine ist: dieselbe Antwort wie eine, die es nicht gibt. */
    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<Map<String, Object>> keineId(MethodArgumentTypeMismatchException e) {
        return abgelehnt(BezugsgroesseAbgelehnt.von(Ablehnung.NICHT_GEFUNDEN));
    }

    /** Kein lesbares JSON: dieselbe Form wie jede andere Ablehnung der Anfrage. */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, Object>> unlesbar(HttpMessageNotReadableException e) {
        return abgelehnt(BezugsgroesseAbgelehnt.anfrage(""));
    }
}
