package com.voltpilot.api.mastr;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Keyless public MaStR web-search JSON backend - the DEFAULT source, so dev
 * and a fresh deployment work without any registry credentials (mirrors the
 * energy-charts-over-ENTSO-E default in services/market-data). Exact-match
 * lookup by unit number via the Kendo-grid filter syntax; verified live on
 * real records (feasibility scout voltpilot-mastr-scout-m1).
 *
 * <p>Two hard guards, because the backend SILENTLY IGNORES misspelled filter
 * columns (a typo returns the full 6-million-unit result set): the response
 * must carry {@code Total == 1} and the returned {@code MaStRNummer} must echo
 * the requested one. Storage units live in the same table (Energieträger
 * "Speicher") and resolve by their SEE number the same way. Unlike the SOAP
 * API this backend has no charging-power field and no PV<->storage cross-link;
 * the mapping leaves those {@code null} and the service layer falls back to a
 * symmetric charging assumption.
 */
public class MastrJsonClient implements PlantRegistryClient {

    private static final Logger log = LoggerFactory.getLogger(MastrJsonClient.class);

    /** WCF JSON epoch-millis date: {@code /Date(1782864000000)/}. */
    private static final Pattern WCF_DATE = Pattern.compile("/Date\\((-?\\d+)\\)/");

    private final MastrHttp http;
    private final URI baseEndpoint;
    private final ObjectMapper mapper = new ObjectMapper();

    public MastrJsonClient(MastrHttp http, URI baseEndpoint) {
        this.http = http;
        this.baseEndpoint = baseEndpoint;
    }

    /**
     * S2 (Lokations-Suche): a real Lokation never carries more units than
     * this - the guard against the scout m1 trap, where a misspelled filter
     * column is silently ignored and the backend echoes the FULL
     * multi-million-row table instead of an error.
     */
    static final int MAX_UNITS_PER_LOCATION = 50;

    @Override
    public String sourceId() {
        return "mastr-json";
    }

    /**
     * All units sharing one Lokation (Abschnitt 5.3): the key for "one number
     * is enough" - the customer types one SEE number, this finds the rest at
     * the same Netzanschlusspunkt. Two guards, same shape as {@link
     * #fetchUnit}: {@code Total} must stay small (else the filter column is
     * probably wrong and silently matching everything) and EVERY returned row
     * must itself carry the requested Lokation (not just the query echoing
     * it back).
     */
    @Override
    public List<MastrUnit> fetchUnitsAtLocation(String locationNumber) throws RegistryLookupException {
        MastrHttp.Response res;
        try {
            res = http.get(locationLookupUri(locationNumber));
        } catch (IOException e) {
            log.warn("mastr.json.unreachable.location", e);
            throw unavailable(e);
        }
        if (res.status() != 200) {
            log.warn("mastr.json.error status={}", res.status());
            throw unavailable(null);
        }
        JsonNode root;
        try {
            root = mapper.readTree(res.body());
        } catch (IOException e) {
            log.warn("mastr.json.unparseable", e);
            throw unavailable(e);
        }
        int total = root.path("Total").asInt(-1);
        if (total == 0) {
            return List.of();
        }
        if (total < 0 || total > MAX_UNITS_PER_LOCATION) {
            log.warn("mastr.json.location_filter_suspicious total={} lokation={}", total, locationNumber);
            throw unavailable(null);
        }
        List<MastrUnit> units = new ArrayList<>();
        for (JsonNode u : root.path("Data")) {
            String echo = text(u, "LokationMastrNr");
            if (!locationNumber.equals(echo)) {
                log.warn("mastr.json.location_mismatch expected={} echo={}", locationNumber, echo);
                throw unavailable(null);
            }
            String unitNumber = text(u, "MaStRNummer");
            if (unitNumber != null) {
                units.add(map(unitNumber, u));
            }
        }
        return List.copyOf(units);
    }

    URI locationLookupUri(String locationNumber) {
        String filter = URLEncoder.encode(
                "MaStR-Nr. der Lokation~eq~'" + locationNumber + "'", StandardCharsets.UTF_8);
        return URI.create(baseEndpoint
                + "?sort=InbetriebnahmeDatum-asc&page=1&pageSize=" + MAX_UNITS_PER_LOCATION
                + "&filter=" + filter);
    }

    @Override
    public MastrUnit fetchUnit(String unitNumber) throws RegistryLookupException {
        MastrHttp.Response res;
        try {
            res = http.get(lookupUri(unitNumber));
        } catch (IOException e) {
            log.warn("mastr.json.unreachable", e);
            throw unavailable(e);
        }
        if (res.status() != 200) {
            log.warn("mastr.json.error status={}", res.status());
            throw unavailable(null);
        }
        JsonNode root;
        try {
            root = mapper.readTree(res.body());
        } catch (IOException e) {
            log.warn("mastr.json.unparseable", e);
            throw unavailable(e);
        }
        int total = root.path("Total").asInt(-1);
        if (total == 0) {
            throw new RegistryLookupException(RegistryLookupException.Reason.NOT_FOUND,
                    "Zu dieser MaStR-Nummer wurde keine Einheit im Register gefunden. "
                            + "Bitte prüfen Sie die Nummer in Ihrer Registrierungsbestätigung.");
        }
        JsonNode unit = root.path("Data").path(0);
        // Guard against the silently-ignored-filter failure mode: exactly one
        // result that echoes the requested number, or we trust nothing.
        if (total != 1 || !unitNumber.equals(unit.path("MaStRNummer").asText(null))) {
            log.warn("mastr.json.filter_mismatch total={} echo={}", total,
                    unit.path("MaStRNummer").asText(null));
            throw unavailable(null);
        }
        return map(unitNumber, unit);
    }

    URI lookupUri(String unitNumber) {
        String filter = URLEncoder.encode(
                "MaStR-Nr. der Einheit~eq~'" + unitNumber + "'", StandardCharsets.UTF_8);
        return URI.create(baseEndpoint
                + "?sort=InbetriebnahmeDatum-desc&page=1&pageSize=1&filter=" + filter);
    }

    /**
     * The Energieträger decides the kind (Konzept Anlagenarten P6): before, every unit that was not a storage
     * became SOLAR - a wind turbine or a biogas CHP showed up as a PV system with its kW as kWp. Only "Solare
     * Strahlungsenergie" is solar now; every other generating unit (and one without an Energieträger) is
     * {@link MastrUnit.Kind#ERZEUGER} and carries its Energieträger as the type label.
     */
    static MastrUnit.Kind kindAusEnergietraeger(String energietraeger) {
        if ("Speicher".equals(energietraeger)) {
            return MastrUnit.Kind.STORAGE;
        }
        return "Solare Strahlungsenergie".equals(energietraeger) ? MastrUnit.Kind.SOLAR : MastrUnit.Kind.ERZEUGER;
    }

    private MastrUnit map(String unitNumber, JsonNode u) {
        String energietraeger = text(u, "EnergietraegerName");
        MastrUnit.Kind kind = kindAusEnergietraeger(energietraeger);
        boolean storage = kind == MastrUnit.Kind.STORAGE;
        boolean solar = kind == MastrUnit.Kind.SOLAR;
        return new MastrUnit(
                unitNumber,
                kind,
                text(u, "EinheitName"),
                text(u, "BetriebsStatusName"),
                storage
                        ? firstNonNull(text(u, "StromspeichertechnologieBezeichnung"), "Batteriespeicher")
                        : solar ? text(u, "ArtDerSolaranlageBezeichnung") : energietraeger,
                decimal(u, "Bruttoleistung"),
                decimal(u, "Nettonennleistung"),
                solar ? intOrNull(u, "AnzahlSolarModule") : null,
                solar ? intOrNull(u, "HauptausrichtungSolarModule") : null,
                solar ? intOrNull(u, "HauptneigungswinkelSolarmodule") : null,
                wcfDate(text(u, "InbetriebnahmeDatum")),
                storage ? decimal(u, "NutzbareSpeicherkapazitaet") : null,
                null,
                storage ? intOrNull(u, "Batterietechnologie") : null,
                text(u, "Plz"),
                firstNonNull(text(u, "Ort"), text(u, "Gemeinde")),
                null,
                text(u, "LokationMastrNr"), text(u, "AnlagenbetreiberMaStRNummer"));
    }

    private static RegistryLookupException unavailable(Throwable cause) {
        return new RegistryLookupException(RegistryLookupException.Reason.UNAVAILABLE,
                "Das Marktstammdatenregister ist derzeit nicht erreichbar. "
                        + "Bitte versuchen Sie es später erneut.", cause);
    }

    private static String text(JsonNode node, String field) {
        JsonNode v = node.path(field);
        return v.isNull() || v.isMissingNode() ? null : v.asText();
    }

    private static BigDecimal decimal(JsonNode node, String field) {
        JsonNode v = node.path(field);
        return v.isNumber() ? v.decimalValue() : null;
    }

    private static Integer intOrNull(JsonNode node, String field) {
        JsonNode v = node.path(field);
        return v.isNumber() ? v.intValue() : null;
    }

    /** {@code /Date(epochMillis)/} -> UTC calendar date, else null. */
    static LocalDate wcfDate(String raw) {
        if (raw == null) {
            return null;
        }
        Matcher m = WCF_DATE.matcher(raw);
        if (!m.matches()) {
            return null;
        }
        return Instant.ofEpochMilli(Long.parseLong(m.group(1))).atOffset(ZoneOffset.UTC).toLocalDate();
    }

    private static String firstNonNull(String a, String b) {
        return a != null ? a : b;
    }
}
