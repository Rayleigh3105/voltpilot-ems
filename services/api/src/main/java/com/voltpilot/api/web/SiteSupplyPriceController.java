package com.voltpilot.api.web;

import org.springframework.transaction.annotation.Transactional;
import com.voltpilot.api.repo.PreisfassungRepository;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.repo.SiteSupplyPriceRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.SupplyPriceDto;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * The structured supply-price sheet ({@code site_supply_price}) maintenance
 * surface of one Anlage (report vp-nacht-bezug-e7 §3.1, Stufe 2): the operator
 * enters their Preisblatt components (Netzentgelt-Arbeitspreis, Stromsteuer,
 * Konzessionsabgabe, Umlagen, Vertriebsaufschlag), the USt rate and the
 * Preisblatt-Stand, so the optimizer prices grid import as
 * {@code (spot + Σ Komponenten) × (1+USt)} instead of bare spot.
 *
 * <p>Tenant-scoped like every {@code /api/v1/sites/**} route
 * ({@link SiteProfileController} / {@link SiteFlowController} pattern): NO
 * {@code @PreAuthorize} - authentication + Postgres RLS are the fence, so a
 * foreign site is 404 (never 403), and a Portal-Admin reaches any tenant's
 * sheet through the {@code X-Tenant-Id} switcher on the SAME RLS-scoped path.
 *
 * <p>PATCH SEMANTICS (consistent with the site-update {@code COALESCE}
 * pattern): a field ABSENT from the request body keeps its stored value; a
 * field PRESENT with an explicit value is written - and an explicit
 * {@code null} CLEARS the component to "unknown" (which suppresses the
 * composition again once the last component is cleared). {@code ustPct} is
 * {@code NOT NULL}; a present {@code null} there is ignored (kept/defaulted),
 * never a constraint violation.
 *
 * <p>This endpoint only makes a maintained sheet possible - the optimizer's
 * behaviour changes when a component is actually saved (Stufe-1 semantics: a
 * maintained row activates the composition), never on its own.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}/supply-price")
public class SiteSupplyPriceController {

    /** JSON field -> DB column (the writable allowlist). */
    private static final Map<String, String> NUMERIC_FIELDS = Map.of(
            "netzentgeltArbeitspreisCt", "netzentgelt_arbeitspreis_ct",
            "stromsteuerCt", "stromsteuer_ct",
            "konzessionsabgabeCt", "konzessionsabgabe_ct",
            "umlagenCt", "umlagen_ct",
            "vertriebsaufschlagCt", "vertriebsaufschlag_ct");

    /** NUMERIC(6,3) upper bound for the component columns. */
    private static final BigDecimal COMPONENT_MAX = new BigDecimal("999.999");

    /** vp-anlage-s4: „heute“ für die Frage, ob ein {@code gueltigAb} künftig liegt. */
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    private final SiteSupplyPriceRepository supplyPrices;
    private final PreisfassungRepository preisfassungen;
    private final Geltungsbereich geltungsbereich;

    public SiteSupplyPriceController(SiteSupplyPriceRepository supplyPrices,
            PreisfassungRepository preisfassungen, Geltungsbereich geltungsbereich) {
        this.supplyPrices = supplyPrices;
        this.preisfassungen = preisfassungen;
        this.geltungsbereich = geltungsbereich;
    }

    @GetMapping
    public SupplyPriceDto get(@PathVariable UUID siteId) {
        requireSite(siteId);
        return supplyPrices.find(siteId);
    }

    /**
     * Writes the present fields; a changed sheet applies from {@code gueltigAb}
     * ({@link PreisGueltigAb}: an ISO day, {@code "beginn"}, absent = today) -
     * the database records the Preisfassung in the same transaction
     * (vp-tarif-ab-tag), the energy before that day keeps its old sheet.
     *
     * <p>vp-anlage-s4: a day AFTER today leaves {@code site_supply_price}
     * (today's effective sheet) untouched and records the requested fields,
     * merged onto the current sheet, as a future Preisfassung instead
     * ({@link PreisfassungRepository#voraus}); {@code PreisfassungZustellungLaeufer}
     * writes them into {@code site_supply_price} once the day arrives.
     */
    @PutMapping
    @Recht(value = "anlage.verwalten", ziel = RechtZiel.ANLAGE)
    @Transactional
    public SupplyPriceDto put(@PathVariable UUID siteId,
            @RequestBody(required = false) Map<String, Object> body) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Kein Mandant im Token.");
        }
        String gueltigAb = PreisGueltigAb.pruefen(body == null ? null : body.get("gueltigAb"));
        LocalDate ab = parseTagOderNull(gueltigAb);
        Map<String, Object> present = new LinkedHashMap<>();
        if (body != null) {
            for (Map.Entry<String, String> field : NUMERIC_FIELDS.entrySet()) {
                if (body.containsKey(field.getKey())) {
                    present.put(field.getValue(),
                            componentValue(field.getKey(), body.get(field.getKey())));
                }
            }
            if (body.containsKey("ustPct")) {
                Object raw = body.get("ustPct");
                if (raw != null) { // present-null on a NOT NULL column: keep/default
                    present.put("ust_pct", ustValue(raw));
                }
            }
            if (body.containsKey("komponentenStand")) {
                present.put("komponenten_stand", dateValue(body.get("komponentenStand")));
            }
        }
        if (ab != null && ab.isAfter(LocalDate.now(BERLIN))) {
            if (present.isEmpty()) {
                return supplyPrices.find(siteId); // nothing requested to change
            }
            SupplyPriceDto vorher = supplyPrices.find(siteId);
            BigDecimal netz = feld(present, "netzentgelt_arbeitspreis_ct", vorher.netzentgeltArbeitspreisCt());
            BigDecimal strom = feld(present, "stromsteuer_ct", vorher.stromsteuerCt());
            BigDecimal konz = feld(present, "konzessionsabgabe_ct", vorher.konzessionsabgabeCt());
            BigDecimal uml = feld(present, "umlagen_ct", vorher.umlagenCt());
            BigDecimal vert = feld(present, "vertriebsaufschlag_ct", vorher.vertriebsaufschlagCt());
            BigDecimal ust = present.containsKey("ust_pct") ? (BigDecimal) present.get("ust_pct")
                    : vorher.present() ? vorher.ustPct() : new BigDecimal("19.0");
            LocalDate komponentenStand = present.containsKey("komponenten_stand")
                    ? (LocalDate) present.get("komponenten_stand") : vorher.komponentenStand();
            // Nichts geändert (z. B. ein erneutes Speichern derselben Werte): keine Fassung aufzeichnen -
            // derselbe Vorbehalt wie der heutige Weg (der Trigger überspringt eine unveränderte Zeile).
            boolean geaendert = !vorher.present()
                    || !gleich(netz, vorher.netzentgeltArbeitspreisCt()) || !gleich(strom, vorher.stromsteuerCt())
                    || !gleich(konz, vorher.konzessionsabgabeCt()) || !gleich(uml, vorher.umlagenCt())
                    || !gleich(vert, vorher.vertriebsaufschlagCt()) || !gleich(ust, vorher.ustPct())
                    || !java.util.Objects.equals(komponentenStand, vorher.komponentenStand());
            if (geaendert) {
                preisfassungen.voraus(siteId, "preisblatt", ab, null, null, true,
                        netz, strom, konz, uml, vert, ust, komponentenStand, null, null);
            }
            return vorher; // site_supply_price bleibt unverändert, bis der Tag kommt
        }
        preisfassungen.abSetzen(gueltigAb);
        return supplyPrices.upsert(siteId, tenantId, present);
    }

    /** {@code gueltigAb} ist {@code null}, ein ISO-Tag oder {@code "beginn"} - letzteres ist nie künftig. */
    private static LocalDate parseTagOderNull(String gueltigAb) {
        if (gueltigAb == null || PreisfassungRepository.BEGINN.equals(gueltigAb)) {
            return null;
        }
        return LocalDate.parse(gueltigAb);
    }

    /** Der künftige Wert eines Preisblatt-Felds: das Gesendete, sonst der heutige Stand. */
    private static BigDecimal feld(Map<String, Object> present, String key, BigDecimal vorher) {
        return present.containsKey(key) ? (BigDecimal) present.get(key) : vorher;
    }

    /** Wertgleich wie der Datenbank-Trigger (NUMERIC-Vergleich), nicht {@code BigDecimal.equals} (Skala). */
    private static boolean gleich(BigDecimal a, BigDecimal b) {
        if (a == null || b == null) {
            return a == b;
        }
        return a.compareTo(b) == 0;
    }

    /** RLS makes a foreign site invisible; that is a 404, not a 403. */
    private void requireSite(UUID siteId) {
        geltungsbereich.requireSite(siteId);
    }

    /** A component value: null clears it; otherwise a non-negative ct/kWh amount. */
    static BigDecimal componentValue(String field, Object raw) {
        if (raw == null) {
            return null;
        }
        BigDecimal v = number(raw, field);
        if (v.signum() < 0 || v.compareTo(COMPONENT_MAX) > 0) {
            throw badRequest("Bitte geben Sie " + field
                    + " als Betrag in ct/kWh zwischen 0 und 999,999 an.");
        }
        return v;
    }

    static BigDecimal ustValue(Object raw) {
        BigDecimal v = number(raw, "ustPct");
        if (v.signum() < 0 || v.compareTo(new BigDecimal("100")) > 0) {
            throw badRequest("Der USt-Satz muss zwischen 0 und 100 % liegen.");
        }
        return v;
    }

    static LocalDate dateValue(Object raw) {
        if (raw == null) {
            return null;
        }
        try {
            return LocalDate.parse(raw.toString());
        } catch (DateTimeParseException e) {
            throw badRequest("Der Preisblatt-Stand muss ein Datum (JJJJ-MM-TT) sein.");
        }
    }

    private static BigDecimal number(Object raw, String field) {
        if (raw instanceof Number n) {
            return new BigDecimal(n.toString());
        }
        try {
            return new BigDecimal(raw.toString().trim().replace(',', '.'));
        } catch (NumberFormatException e) {
            throw badRequest("Bitte geben Sie " + field + " als Zahl an.");
        }
    }

    private static ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    /** German reasons reach the portal as {"message": ...} (MastrController pattern). */
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, Object>> onStatusException(ResponseStatusException e) {
        return ResponseEntity.status(e.getStatusCode())
                .body(Map.of("message", e.getReason() == null ? "Fehler" : e.getReason()));
    }
}
