package com.voltpilot.api.web;

import com.voltpilot.api.repo.PreisfassungRepository;
import com.voltpilot.api.web.dto.SichtbareListe;
import com.voltpilot.api.zugriff.TeilansichtDienst;

import com.voltpilot.api.erzeuger.AnlagensteuerungLesung;
import com.voltpilot.api.forecast.ForecastModelService;
import com.voltpilot.api.forecast.ForecastModels;
import com.voltpilot.api.geraete.BoxAusbauenService;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.history.HistoryService;
import com.voltpilot.api.history.Zeitraum;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.optimizer.SchedulePricingService;
import com.voltpilot.api.preis.PreisZuleitung;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.repo.DeviceSourceStatusRepository;
import com.voltpilot.api.repo.ForecastQualityRepository;
import com.voltpilot.api.repo.ForecastRepository;
import com.voltpilot.api.repo.ForecastRueckblickRepository;
import com.voltpilot.api.repo.ForecastWeeklyRepository;
import com.voltpilot.api.repo.PriceRepository;
import com.voltpilot.api.repo.CockpitLayoutRepository;
import com.voltpilot.api.repo.ControlStatusRepository;
import com.voltpilot.api.repo.CurtailmentStatusRepository;
import com.voltpilot.api.repo.ScheduleRepository;
import com.voltpilot.api.repo.SeriesRepository;
import com.voltpilot.api.repo.SiteRepository;
import com.voltpilot.api.repo.TelemetryRepository;
import com.voltpilot.api.repo.WeatherRepository;
import com.voltpilot.api.tenant.AnfrageZeitgrenze;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.AnlageStandortService;
import com.voltpilot.api.uems.BelegeImWeg;
import com.voltpilot.api.uems.BerichtsBelege;
import com.voltpilot.api.uems.DatenquelleRepository;
import com.voltpilot.api.uems.MessreihenBelege;
import com.voltpilot.api.uems.NetzanschlussService;
import com.voltpilot.api.uems.OrtAbgelehnt;
import com.voltpilot.api.uems.ProtokollAkteur;
import com.voltpilot.api.uems.StandortLesemodellService;
import com.voltpilot.api.uems.StandortRepository;
import com.voltpilot.api.uems.ZustaendigkeitRepository;
import com.voltpilot.api.web.dto.CreateSiteRequest;
import com.voltpilot.api.web.dto.DeviceDto;
import com.voltpilot.api.web.dto.ForecastDto;
import com.voltpilot.api.web.dto.RueckblickDto;
import com.voltpilot.api.web.dto.ForecastQualityDto;
import com.voltpilot.api.web.dto.ForecastSeriesDto;
import com.voltpilot.api.web.dto.ForecastValueDto;
import com.voltpilot.api.web.dto.WeeklyOutlookDto;
import com.voltpilot.api.web.dto.YesterdayExpectedDto;
import com.voltpilot.api.web.dto.HistoryDto;
import com.voltpilot.api.web.dto.PriceHistoryDto;
import com.voltpilot.api.web.dto.PricePointDto;
import com.voltpilot.api.web.dto.PriceSeriesDto;
import com.voltpilot.api.web.dto.ControlStatusDto;
import com.voltpilot.api.web.dto.CurtailmentStatusDto;
import com.voltpilot.api.web.dto.LageDto;
import com.voltpilot.api.web.dto.SchedulePlanDto;
import com.voltpilot.api.web.dto.SiteDeletionPreviewDto;
import com.voltpilot.api.web.dto.SiteDetailDto;
import com.voltpilot.api.web.dto.SiteDto;
import com.voltpilot.api.web.dto.SiteSourceDto;
import com.voltpilot.api.web.dto.TelemetryPointDto;
import com.voltpilot.api.web.dto.UpdateSiteRequest;
import com.voltpilot.api.web.dto.WeatherForecastDto;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import jakarta.validation.Valid;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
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
import org.springframework.web.server.ResponseStatusException;

/**
 * Sites and their telemetry for the caller's tenant. Results are transparently
 * scoped by Postgres Row-Level-Security via the {@code tenant_id} JWT claim, so
 * one tenant can never read another's sites or telemetry.
 *
 * <p>AP-03 IP-12: Der Umschlag nennt die sichtbaren Einträge und mit
 * {@code teilansicht} den Umfang derselben Antwort. Der Standort-Zaun bleibt erhalten.
 */
@RestController
@RequestMapping("/api/v1/sites")
public class SiteController {

    private final TeilansichtDienst teilansicht;

    private static final int MAX_POINTS = 5000;
    /** Die Route der Anfrage-Kennung beim Anlegen (Tabelle {@code anfrage_kennung}). */
    static final String ROUTE_ANLEGEN = "POST /api/v1/sites";
    private static final int MAX_PRICE_POINTS = 1000;
    /** S4's weekly outlook always uses the Tagestyp profile - never the site's
     * own active-model choice (unregistered, N4: {@code load.py}'s
     * {@code ProfileLoadForecaster.model_id}). */
    private static final String WEEKLY_LOAD_MODEL = "load-profile";
    /** Der Rückblick vergleicht nur den Vortagslauf (S3, Bericht Abschnitt 9). */
    private static final int RUECKBLICK_LEAD_DAYS = 1;
    /** Bis zu sieben Tage im Blatt "Rückblick" (E5 = A). */
    private static final int RUECKBLICK_TAGE = 7;
    /** vp-anlage-s4: „heute“ für die Frage, ob ein {@code tarifGueltigAb} künftig liegt. */
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    private final SiteRepository sites;
    private final Geltungsbereich geltungsbereich;
    private final DeviceRepository devices;
    private final SeriesRepository series;
    private final TelemetryRepository telemetry;
    private final PriceRepository prices;
    private final WeatherRepository weather;
    private final ForecastRepository forecastRepo;
    private final ForecastWeeklyRepository forecastWeekly;
    private final ForecastRueckblickRepository forecastRueckblick;
    private final ScheduleRepository schedules;
    private final HistoryService history;
    private final ForecastQualityRepository forecastQuality;
    private final ControlStatusRepository controlStatus;
    private final CurtailmentStatusRepository curtailmentStatus;
    private final DeviceSourceStatusRepository sourceStatus;
    private final SchedulePricingService schedulePricing;
    private final ForecastModelService forecastModels;
    private final CockpitLayoutRepository cockpitLayouts;
    private final StandortLesemodellService standortLesemodell;
    private final AnlageStandortService anlageStandort;
    private final MessreihenBelege belege;
    private final NetzanschlussService netzanschluesse;
    private final BerichtsBelege berichtsBelege;
    private final AnfrageKennungen anfrageKennungen;
    private final PreisZuleitung preisZuleitung;
    private final PreisfassungRepository preisfassungen;
    private final BoxAusbauenService boxAusbauen;
    private final ZustaendigkeitRepository zustaendigkeiten;
    private final DatenquelleRepository datenquellen;

    public SiteController(
            SiteRepository sites,
            DeviceRepository devices,
            SeriesRepository series,
            TelemetryRepository telemetry,
            PriceRepository prices,
            WeatherRepository weather,
            ForecastRepository forecastRepo,
            ForecastWeeklyRepository forecastWeekly,
            ForecastRueckblickRepository forecastRueckblick,
            ScheduleRepository schedules,
            HistoryService history,
            ForecastQualityRepository forecastQuality,
            ControlStatusRepository controlStatus,
            CurtailmentStatusRepository curtailmentStatus,
            DeviceSourceStatusRepository sourceStatus,
            SchedulePricingService schedulePricing,
            ForecastModelService forecastModels,
            CockpitLayoutRepository cockpitLayouts,
            StandortLesemodellService standortLesemodell,
            AnlageStandortService anlageStandort,
            MessreihenBelege belege,
            NetzanschlussService netzanschluesse,
            BerichtsBelege berichtsBelege,
            Geltungsbereich geltungsbereich, TeilansichtDienst teilansicht,
            AnfrageKennungen anfrageKennungen,
            PreisZuleitung preisZuleitung,
            PreisfassungRepository preisfassungen,
            BoxAusbauenService boxAusbauen,
            ZustaendigkeitRepository zustaendigkeiten,
            DatenquelleRepository datenquellen) {
        this.boxAusbauen = boxAusbauen;
        this.zustaendigkeiten = zustaendigkeiten;
        this.datenquellen = datenquellen;
        this.sites = sites;
        this.preisfassungen = preisfassungen;
        this.anfrageKennungen = anfrageKennungen;
        this.preisZuleitung = preisZuleitung;
        this.teilansicht = teilansicht;
        this.geltungsbereich = geltungsbereich;
        this.devices = devices;
        this.series = series;
        this.telemetry = telemetry;
        this.prices = prices;
        this.weather = weather;
        this.forecastRepo = forecastRepo;
        this.forecastWeekly = forecastWeekly;
        this.forecastRueckblick = forecastRueckblick;
        this.schedules = schedules;
        this.history = history;
        this.forecastQuality = forecastQuality;
        this.controlStatus = controlStatus;
        this.curtailmentStatus = curtailmentStatus;
        this.sourceStatus = sourceStatus;
        this.schedulePricing = schedulePricing;
        this.forecastModels = forecastModels;
        this.cockpitLayouts = cockpitLayouts;
        this.standortLesemodell = standortLesemodell;
        this.anlageStandort = anlageStandort;
        this.belege = belege;
        this.netzanschluesse = netzanschluesse;
        this.berichtsBelege = berichtsBelege;
    }

    @GetMapping
    public SichtbareListe<SiteDto> listSites() {
        return new SichtbareListe<>(sites.findAll(), teilansicht.jetzt());
    }

    /**
     * One site: exactly the {@link SiteDto} fields of the list and of
     * {@code PUT}, plus - additively - its {@code standort} today (UEMS AP-02
     * IP-3; {@code null} while it is not assigned to a Standort). RLS makes a
     * foreign site a 404.
     */
    @GetMapping("/{siteId}")
    public SiteDetailDto getSite(@PathVariable UUID siteId) {
        SiteDto site = sites.findById(siteId);
        if (site == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Site not found");
        }
        return new SiteDetailDto(site, standortLesemodell.bezugDerAnlage(siteId));
    }

    /**
     * Create a site for the CALLER's own tenant (self-service onboarding, "Variante
     * C"). The tenant is taken from the request's {@link TenantContext} (the JWT
     * {@code tenant_id} claim) - never from the request body - and RLS' WITH CHECK
     * guarantees the row lands in that tenant, so a customer can only ever create a
     * site for themselves. This unblocks the device-claim flow: a fresh customer
     * makes a site here, then claims devices into it.
 *
     * <p>Additively (Bestandsübernahme der Standorte, AP-02 IP-9) the new site
     * gets its Standort in the SAME transaction: the given {@code standortId}; none when
     * there is none (unchanged); with several the choice is required (422
     * {@code standort_waehlen}) - judged BEFORE the site is written. A customer account
     * must choose already with ONE Standort (Anlage-Flow a1, F16: never silently at the
     * Standort of another Anlage); the platform and service accounts keep the old default
     * of the one Standort as a transition. The response
     * stays the plain {@link SiteDto}; {@code GET /sites/{id}} shows the Standort.
     */
    // Recht: `anlage.verwalten` (die Anlage anlegen); die Zuordnung dazu `anlage.zuordnen`.
    @PostMapping
    @Recht(value = "anlage.verwalten", ziel = RechtZiel.UNTERNEHMEN)
    @Transactional
    public ResponseEntity<?> createSite(@Valid @RequestBody CreateSiteRequest request,
            Authentication auth,
            @org.springframework.web.bind.annotation.RequestHeader(value = AnfrageKennungen.KOPF,
                    required = false) String anfrageKopf) {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "No tenant in token");
        }
        // B3 (Anlage-Flow a1): dieselbe Anfrage-Kennung legt nie ein zweites Mal an - die Antwort
        // der ersten kommt zurück (gesperrt bis zum Ende dieser Transaktion, gemerkt 24 h).
        String kennung = AnfrageKennungen.kennung(anfrageKopf);
        String fingerabdruck = kennung == null ? null : anfrageKennungen.fingerabdruck(request);
        if (kennung != null) {
            anfrageKennungen.sperren(ROUTE_ANLEGEN, kennung);
            Optional<AnfrageKennungen.Gemerkt> gemerkt = anfrageKennungen.gemerkt(ROUTE_ANLEGEN, kennung,
                    fingerabdruck);
            if (gemerkt.isPresent()) {
                return AnfrageKennungen.antwort(gemerkt.get());
            }
        }
        Optional<StandortRepository.Standort> standort = anlageStandort.zielBeimAnlegen(request.standortId(),
                Kundenkonto.ist(auth));
        ProtokollAkteur wer = standort.isPresent() ? OrtAnfrage.akteur(auth) : null;
        // Anlage-Flow a1: die Anlage übernimmt Lage und Gebotszone ihres Standorts, solange sie keine
        // eigenen nennt - die Adresse wird einmal erfasst, nicht je Anlage noch einmal.
        java.math.BigDecimal breite = request.latitude();
        java.math.BigDecimal laenge = request.longitude();
        if (breite == null && laenge == null && standort.isPresent()) {
            breite = standort.get().lageBreitengrad();
            laenge = standort.get().lageLaengengrad();
        }
        String zone = request.biddingZone() == null || request.biddingZone().isBlank()
                ? standort.map(s -> gebotszone(s.land())).orElse(request.biddingZoneOrDefault())
                : request.biddingZoneOrDefault();
        SiteDto created = sites.create(tenantId, request.name().trim(),
                zone, breite, laenge,
                request.plantKindOrDefault(), request.anzulegenderWertCtKwh(),
                request.tarifArtOrDefault(), request.tarifParamOrNull(), request.netzladenErlaubt(),
                request.maxFeedInKw());
        standort.ifPresent(s -> anlageStandort.beimAnlegen(created.id(), s, wer));
        if (kennung != null) {
            anfrageKennungen.merken(ROUTE_ANLEGEN, kennung, fingerabdruck, HttpStatus.CREATED, created);
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    /** Die Gebotszone aus dem Land des Standorts (wie {@code zoneForCountry} im Portal). */
    static String gebotszone(String land) {
        return com.voltpilot.api.uems.OrtFelder.gebotszoneFuerLand(land);
    }

    /**
     * The Standort choice of {@code POST} answers in the form of the Ortsstruktur
     * ({@code {code, message, …Fakten}}, {@link OrtAbgelehntHandler}) - only for
     * this one exception; every other error of this controller keeps its form.
     */
    @ExceptionHandler(OrtAbgelehnt.class)
    public ResponseEntity<Map<String, Object>> standortAbgelehnt(OrtAbgelehnt e) {
        return OrtAbgelehntHandler.antwort(e);
    }

    /**
     * Update a site's editable fields (name/bidding zone/coordinates) -
     * validation mirrors create. RLS makes a foreign site invisible (404) and
     * pins the row to its tenant, so neither a customer nor an admin using the
     * tenant switcher can ever move a site across tenants.
     *
     * <p>A changed tariff applies from {@code tarifGueltigAb} (vp-tarif-ab-tag,
     * {@link PreisGueltigAb}; absent = today): the database records it as a
     * Preisfassung in the same transaction, and the energy before that day
     * keeps its old price. An unchanged tariff records nothing.
     *
     * <p>vp-anlage-s4: a day AFTER today is now accepted, but {@code site}
     * (today's effective tariff - what the optimizer and box read) must NOT
     * jump to the new value early. So a future {@code tarifGueltigAb} keeps
     * {@code site.tarif_art}/{@code tarif_param_ct_kwh} at their CURRENT value
     * in this write and records the requested new value as a future
     * Preisfassung instead ({@link PreisfassungRepository#voraus});
     * {@code PreisfassungZustellungLaeufer} copies it into {@code site} once
     * its day arrives.
     */
    @PutMapping("/{siteId}")
    @Recht(value = "anlage.verwalten", ziel = RechtZiel.ANLAGE)
    @Transactional
    public SiteDto updateSite(@PathVariable UUID siteId,
            @Valid @RequestBody UpdateSiteRequest request) {
        String gueltigAb = PreisGueltigAb.pruefen(request.tarifGueltigAb());
        LocalDate heute = LocalDate.now(BERLIN);
        LocalDate ab = parseTagOderNull(gueltigAb);
        String tarifArt = request.tarifArtOrDefault();
        java.math.BigDecimal tarifParam = request.tarifParamOrNull();
        if (ab != null && ab.isAfter(heute)) {
            SiteDto vorher = sites.findById(siteId);
            if (vorher == null) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Site not found");
            }
            if (!java.util.Objects.equals(tarifArt, vorher.tarifArt())
                    || !gleicherBetrag(tarifParam, vorher.tarifParamCtKwh())) {
                preisfassungen.voraus(siteId, "tarif", ab, tarifArt, tarifParam,
                        null, null, null, null, null, null, null, null, null, null);
            }
            // site behält den heutigen Tarif - der künftige Tag wirkt erst, wenn der Läufer ihn zustellt.
            tarifArt = vorher.tarifArt();
            tarifParam = vorher.tarifParamCtKwh();
        } else {
            preisfassungen.abSetzen(gueltigAb);
        }
        SiteDto updated = sites.update(siteId, request.name().trim(),
                request.biddingZoneOrDefault(), request.latitude(), request.longitude(),
                request.plantKindOrDefault(), request.anzulegenderWertCtKwh(),
                tarifArt, tarifParam, request.netzladenErlaubt(),
                request.maxFeedInKw());
        if (updated == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Site not found");
        }
        return updated;
    }

    /** {@code gueltigAb} ist {@code null}, ein ISO-Tag oder {@code "beginn"} - letzteres ist nie künftig. */
    private static LocalDate parseTagOderNull(String gueltigAb) {
        if (gueltigAb == null || PreisfassungRepository.BEGINN.equals(gueltigAb)) {
            return null;
        }
        return LocalDate.parse(gueltigAb);
    }

    /** Body einer Inbetriebnahme-Angabe: ein Monat ("2020-11") oder {@code null} zum Löschen. */
    public record InbetriebnahmeRequest(String inbetriebnahme) {}

    /**
     * „Inbetriebnahme" (vp-anlage-konzept-n1 D1, Scheibe S3): der vom Kunden angegebene Monat,
     * wenn das primäre PV-Asset kein Inbetriebnahmedatum aus der MaStR-Verknüpfung trägt (das
     * geht immer vor, siehe {@link com.voltpilot.api.repo.EinspeiseverguetungRepository}). Eine
     * eigene, schmale Route wie {@code /anwendungs-preset}
     * ({@link com.voltpilot.api.web.SiteProfileController}) - das Blatt "Einspeisung", das sie
     * sendet, lädt nie die übrigen Stammdaten, ein voll-repräsentativer PUT wäre ein
     * Überschreib-Risiko. {@code null}/fehlend löscht die Angabe.
     */
    @PutMapping("/{siteId}/inbetriebnahme")
    @Recht(value = "anlage.verwalten", ziel = RechtZiel.ANLAGE)
    public SiteDto setInbetriebnahme(@PathVariable UUID siteId,
            @RequestBody(required = false) InbetriebnahmeRequest request) {
        LocalDate inbetriebnahme = parseMonatOderNull(request == null ? null : request.inbetriebnahme());
        if (!sites.inbetriebnahmeSetzen(siteId, inbetriebnahme)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Site not found");
        }
        return sites.findById(siteId);
    }

    /**
     * {@code null}/leer = löschen; "YYYY-MM" wird zum 1. des Monats (der Tag ist dann unbekannt,
     * nicht "der Erste"); ein voller Tag ("YYYY-MM-DD") bleibt WORTGLEICH der angegebene Tag.
     *
     * <p>Review 1 zu PR #2067, Punkt 2: zwei EEG-Stichtage liegen mitten im Monat (EEG 2023 ab
     * 30.07.2022, {@link com.voltpilot.api.optimizer.EegRates#SOLARSPITZENGESETZ_CUTOFF} am
     * 25.02.2025) - für Juli 2022 und Februar 2025 reicht der Monat nicht, das Portal fragt dort
     * zusätzlich den Tag (bzw. eine Ja/Nein-Frage) und schickt einen vollen Tag. Frühere Fassung
     * schnitt AUCH einen vollen Tag auf den 1. zurecht ({@code withDayOfMonth(1)}) - das hätte
     * eine Inbetriebnahme am oder nach dem Stichtag falsch in die Zeit davor gerechnet.
     */
    static LocalDate parseMonatOderNull(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return raw.trim().length() == 7
                    ? java.time.YearMonth.parse(raw.trim()).atDay(1)
                    : LocalDate.parse(raw.trim());
        } catch (java.time.format.DateTimeParseException e) {
            throw new UngueltigeInbetriebnahme();
        }
    }

    /**
     * Eine eigene, schmale Ablehnung statt {@link ResponseStatusException}: dieser riesige
     * Controller lässt jeden anderen Fehler bewusst in Spring Boots Standardform (siehe
     * {@link #standortAbgelehnt} - „jeder andere Fehler behält seine Form"), aber die neue Route
     * {@code /inbetriebnahme} soll wie 56 schmalere Controller einen deutschen Grund als
     * {@code {"message": …}} liefern.
     */
    static final class UngueltigeInbetriebnahme extends RuntimeException {}

    @ExceptionHandler(UngueltigeInbetriebnahme.class)
    public ResponseEntity<Map<String, Object>> ungueltigeInbetriebnahme(UngueltigeInbetriebnahme e) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(Map.of("message", "Bitte geben Sie die Inbetriebnahme als Monat an, z. B. 2020-11."));
    }

    /** Wertgleich wie der Datenbank-Trigger (NUMERIC-Vergleich), nicht {@code BigDecimal.equals} (Skala). */
    private static boolean gleicherBetrag(java.math.BigDecimal a, java.math.BigDecimal b) {
        if (a == null || b == null) {
            return a == b;
        }
        return a.compareTo(b) == 0;
    }

    /**
     * What deleting this site would remove - feeds the portal's confirm dialog
     * so the consequences (device count, recorded data ranges) are explicit
     * before the customer confirms.
     */
    @GetMapping("/{siteId}/deletion-preview")
    public SiteDeletionPreviewDto deletionPreview(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        return series.previewForSite(siteId, devices.countForSite(siteId));
    }

    /**
     * Delete a site. vp-anlage-konzept-n1 E6 (Scheibe S6): no more "remove the box first" dead end -
     * any box still claimed to this site is deregistered (ausgebaut) in the SAME transaction, the way
     * the customer's own {@code DELETE /api/v1/devices/{id}} would, minus its own 409 guard: a box's
     * open {@code data_source_assignment} rows are closed first. GUARDED still: refused (409) while
     * the site has any {@code data_source} row (archived or not) - {@code data_source_site_fk} is
     * {@code ON DELETE RESTRICT} because a data source is archived, never deleted (UEMS AP-06 §3), so
     * a device still feeding one has to go through its OWN remove-device flow first; only an idle,
     * nothing-reading box is a dead end this endpoint can resolve by itself. The site's other assets
     * cascade by FK; its series data (telemetry/rollups/forecast/schedule/weather/quality rows) is
     * removed in the same transaction. All through the RLS-scoped datasource: a foreign site is a 404
     * and the cascade can never touch another tenant's rows.
     *
     * <p>Its Standort assignment is NOT deleted (AP-02 W5, the Grabstein): it ends
     * today and stays as an ended interval with a "geloescht" log entry, in the
     * same transaction (V20260911290000 let the row outlive the site).
     */
    /**
     * Das Entfernen einer Anlage mit Belegen: 409 mit der Liste der Messstellen und der freigegebenen
     * Berichtsstände, die sie zitieren - nichts geschrieben.
     */
    @ExceptionHandler(BelegeImWeg.class)
    public ResponseEntity<java.util.Map<String, Object>> belegeImWeg(BelegeImWeg e) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(e.koerper());
    }

    @DeleteMapping("/{siteId}")
    @Recht(value = "anlage.verwalten", ziel = RechtZiel.ANLAGE)
    @Transactional
    public ResponseEntity<Void> deleteSite(@PathVariable UUID siteId, Authentication auth) {
        // vp-db-zeitgrenze: das Löschen der Serien-Daten unten räumt die GANZE Telemetrie-/
        // Rollup-Historie der Anlage ohne Datumsgrenze ab (SeriesRepository#deleteForSite) - bei
        // einer lange laufenden
        // Anlage kann das realistisch an die 30-s-Anfrage-Zeitgrenze kommen. Eine Anlagenlöschung ist
        // ohnehin durch das 409-„noch eine Datenquelle vorhanden"-Gate selten und bewusst endgültig; ausgenommen
        // statt asynchron gemacht, weil kein Teilerfolg sinnvoll wäre (die Anlage soll danach restlos
        // weg sein, nicht „noch in Arbeit").
        AnfrageZeitgrenze.ausnahme();
        geltungsbereich.requireSite(siteId);
        // vp-anlage-konzept-n1 E6: die Box allein blockiert nicht mehr (sie wird unten mit
        // abgemeldet) - aber eine Datenquelle (archiviert oder nicht) hält `data_source_site_fk`
        // (ON DELETE RESTRICT, UEMS AP-06 §3: Quellen werden archiviert, nie gelöscht) dauerhaft an
        // den Standort gebunden. Noch eine zählende Quelle heißt: noch ein Gerät, das Daten liefert -
        // erst über dessen eigenen Entfernen-Weg lösen, bevor die Anlage verschwinden kann.
        int datenquellenCount = datenquellen.fuerAnlage(siteId).size();
        if (datenquellenCount > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Der Standort hat noch " + datenquellenCount + " Gerät(e), die Daten liefern. "
                            + "Bitte entfernen Sie diese Geräte zuerst.");
        }
        // UEMS AP-07 E8: Messwerte, die je an eine Messstelle gebunden waren, sind Belege -
        // abgelehnt MIT der Liste, bevor irgendetwas geschrieben wird. AP-12 E13 S2: dieselbe Antwort
        // nennt die freigegebenen Berichtsstände, die diese Messstellen zitieren (ein Stand zitiert nur
        // Messstellen - ohne Messstellen-Beleg gibt es hier keinen Berichts-Beleg). ERST dieser Check,
        // dann die Box: ihr Ausbau stößt best-effort Aufrufe an (Broker, Registry, Enrollment), die ein
        // Rollback der DB-Transaktion nicht zurücknimmt.
        List<MessreihenBelege.Beleg> imWeg = belege.derAnlage(siteId);
        if (!imWeg.isEmpty()) {
            throw new BelegeImWeg(BelegeImWeg.Gegenstand.ANLAGE, imWeg, berichtsBelege.derMessstellen(imWeg));
        }
        // vp-anlage-konzept-n1 E6: „Anlage löschen" meldet jede noch zugeordnete Box mit ab - kein
        // Umweg mehr über „Entfernen Sie die Box zuerst im Aufbau". Erst ihre offenen Zuständigkeiten
        // schließen (die lesenden Komponenten verschwinden gleich mit der Anlage), dann ausbauen.
        List<DeviceDto> boxen = devices.findClaimedForSite(siteId);
        if (!boxen.isEmpty()) {
            UUID tenantId = TenantContext.get();
            ProtokollAkteur akteur = ProtokollAkteur.aus(auth).orElse(null);
            Instant jetzt = Instant.now().truncatedTo(ChronoUnit.MINUTES);
            for (var zeitraum : zustaendigkeiten.alle()) {
                boolean liestDieseAnlage = boxen.stream().anyMatch(b -> b.id().equals(zeitraum.deviceId()));
                boolean nochOffen = zeitraum.effectiveTo() == null || zeitraum.effectiveTo().isAfter(jetzt);
                if (liestDieseAnlage && nochOffen) {
                    zustaendigkeiten.beenden(zeitraum.id(), jetzt);
                }
            }
            for (DeviceDto box : boxen) {
                boxAusbauen.ausbauen(box, tenantId, akteur);
            }
        }
        series.deleteForSite(siteId);
        // Das Cockpit-Layout haengt bewusst OHNE Fremdschluessel an der Anlage
        // (die Spalte scope_id zeigt je nach scope_kind auf zwei verschiedene
        // Tabellen), also raeumt es niemand von selbst ab - dieselbe Hygiene
        // wie die Serien-Zeilen darueber.
        cockpitLayouts.deleteForScope(CockpitLayoutRepository.SCOPE_SITE, siteId);
        anlageStandort.beimLoeschen(siteId, () -> OrtAnfrage.akteur(auth));
        // UEMS AP-10 IP-6: die Bindung an den Netzanschluss endet heute und bleibt stehen — sonst hielte
        // die gelöschte Anlage ihren Anschluss für immer belegt.
        netzanschluesse.beimLoeschen(siteId, () -> OrtAnfrage.akteur(auth));
        if (!sites.delete(siteId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Site not found");
        }
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{siteId}/telemetry")
    public List<TelemetryPointDto> telemetry(
            @PathVariable UUID siteId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to) {
        // RLS makes an out-of-tenant site invisible; treat that as 404.
        geltungsbereich.requireSite(siteId);
        Instant effectiveTo = to != null ? to : Instant.now();
        Instant effectiveFrom = from != null ? from : effectiveTo.minus(24, ChronoUnit.HOURS);
        return telemetry.findForSite(siteId, effectiveFrom, effectiveTo, MAX_POINTS);
    }

    /**
     * Day-ahead spot prices for a site's bidding zone (15-min slots). Prices are
     * market-wide per zone, but the endpoint is site-scoped so the portal reads
     * "the price for this site": we resolve the site (RLS => 404 if not the
     * caller's) and return its zone's series. Defaults span roughly today+tomorrow.
     */
    @GetMapping("/{siteId}/prices")
    public PriceSeriesDto prices(
            @PathVariable UUID siteId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to) {
        SiteDto site = sites.findById(siteId);
        if (site == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Site not found");
        }
        Instant now = Instant.now();
        Instant effectiveFrom = from != null ? from : now.minus(24, ChronoUnit.HOURS);
        Instant effectiveTo = to != null ? to : now.plus(48, ChronoUnit.HOURS);
        String zone = site.biddingZone();
        List<PricePointDto> points = prices.findForZone(zone, effectiveFrom, effectiveTo, MAX_PRICE_POINTS);
        String resolution = prices.latestResolution(zone);
        // Dieselbe Ableitung wie der Veröffentlichungs-Takt (PreisZuleitung):
        // das Portal entsperrt den Preis-Baustein genau dort, wo die Box den
        // Preis wirklich gespeist bekommt - nie eine zweite Regel.
        PreisZuleitung.Stand stand = preisZuleitung.stand(siteId, zone, site.tarifArt());
        return new PriceSeriesDto(zone, resolution, prices.currencyFor(zone), points,
                new PriceSeriesDto.BoxFeedDto(stand.aktiv(), stand.grund()));
    }

    /**
     * Day-ahead prices aggregated over one historical range (Tag/Woche/Monat/
     * Jahr), mirroring the Historie period pattern: {@code at} picks the period
     * containing that date, boundaries are Europe/Berlin. The day range on today
     * extends into tomorrow so the forward-looking day-ahead curve stays visible;
     * past days show that single day. Aggregation runs in SQL (time_bucket:
     * 15-min for the day, hourly for the week, daily for month/year) so a year is
     * ~365 rows, not ~35k slots. Prices are market-wide per zone; the endpoint is
     * site-scoped (RLS => 404 for a foreign site) and reads the site's zone.
     */
    @GetMapping("/{siteId}/price-history")
    public PriceHistoryDto priceHistory(
            @PathVariable UUID siteId,
            @RequestParam(defaultValue = "day") String range,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate at) {
        HistoryRange parsed = HistoryRange.parse(range);
        if (parsed == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "range must be one of day|week|month|year");
        }
        SiteDto site = sites.findById(siteId);
        if (site == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Site not found");
        }
        LocalDate today = LocalDate.now(HistoryRange.ZONE);
        LocalDate effectiveAt = at != null ? at : today;
        HistoryRange.Window window = parsed.window(effectiveAt);
        Instant from = window.from();
        Instant to = window.to();
        // Day view on "today": extend into tomorrow so the published day-ahead
        // prices (the page's forward-looking core value) stay on the chart.
        if (parsed == HistoryRange.DAY && effectiveAt.equals(today)) {
            to = effectiveAt.plusDays(2).atStartOfDay(HistoryRange.ZONE).toInstant();
        }
        String bucketInterval = switch (parsed) {
            case DAY -> "15 minutes";
            case WEEK -> "1 hour";
            case MONTH, YEAR -> "1 day";
        };
        String bucketLabel = switch (parsed) {
            case DAY -> "PT15M";
            case WEEK -> "PT1H";
            case MONTH, YEAR -> "P1D";
        };
        String zone = site.biddingZone();
        return new PriceHistoryDto(
                zone,
                prices.currencyFor(zone),
                bucketLabel,
                from,
                to,
                prices.aggregate(zone, from, to, bucketInterval, parsed.dailyBuckets()),
                prices.summarize(zone, from, to));
    }

    /**
     * Latest weather forecast for a site (hourly, coming days). The
     * {@code weather_forecast} table is RLS-scoped by tenant, and the site lookup
     * itself is RLS-gated, so a foreign site is a 404 (never another tenant's data).
     */
    @GetMapping("/{siteId}/weather")
    public WeatherForecastDto weather(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        WeatherForecastDto forecast = weather.latestForSite(siteId);
        // No run stored yet: return an empty (but well-formed) forecast, not 404.
        return forecast != null ? forecast : new WeatherForecastDto(null, List.of());
    }

    /**
     * S1 ("der Lesepunkt", report vp-prognosen-konzept section 9): the site's
     * PV/load forecast of its ACTIVE model (same precedence
     * {@link #forecastQuality(UUID, int)} resolves) - makes the forecast
     * available to a site that only measures, independent of whether it has
     * a Fahrplan. {@code forecast} itself carries no RLS and cannot get one
     * (see {@link ForecastRepository}); {@code geltungsbereich.requireSite}
     * is the fence here, exactly like every other site-scoped route - a
     * foreign site is a 404.
     *
     * <p>{@code yesterdayExpected} is the evening run (17:45 ± 15 min Europe/
     * Berlin) of the PREVIOUS day, restricted to yesterday's own slots - what
     * VoltPilot expected for yesterday, read back today. {@code weekly} is
     * the S4 hourly outlook from {@code forecast_weekly} ("übermorgen"
     * onward): ALWAYS the physical PV model and the Tagestyp load profile,
     * never the site's own active-model choice - an outlook product, not
     * shadow-mode forecasting.
     */
    @GetMapping("/{siteId}/forecast")
    public ForecastDto forecast(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        Map<String, String> active = forecastModels.activeModels(siteId);
        String pvModel = active.get(ForecastModels.KIND_PV);
        String loadModel = active.get(ForecastModels.KIND_LOAD);

        ForecastSeriesDto pv = forecastRepo.latest(siteId, ForecastModels.KIND_PV, pvModel);
        ForecastSeriesDto load = forecastRepo.latest(siteId, ForecastModels.KIND_LOAD, loadModel);

        LocalDate today = LocalDate.now(HistoryRange.ZONE);
        LocalDate yesterday = today.minusDays(1);
        Instant eveningTarget = yesterday.atTime(17, 45).atZone(HistoryRange.ZONE).toInstant();
        Duration eveningTolerance = Duration.ofMinutes(15);
        Instant yesterdayStart = yesterday.atStartOfDay(HistoryRange.ZONE).toInstant();
        Instant yesterdayEnd = today.atStartOfDay(HistoryRange.ZONE).toInstant();
        ForecastSeriesDto pvYesterday = forecastRepo.evening(
                siteId, ForecastModels.KIND_PV, pvModel,
                eveningTarget, eveningTolerance, yesterdayStart, yesterdayEnd);
        ForecastSeriesDto loadYesterday = forecastRepo.evening(
                siteId, ForecastModels.KIND_LOAD, loadModel,
                eveningTarget, eveningTolerance, yesterdayStart, yesterdayEnd);

        ForecastSeriesDto pvWeekly = forecastWeekly.latest(
                siteId, ForecastModels.KIND_PV, ForecastModels.PV_PHYSICAL);
        ForecastSeriesDto loadWeekly = forecastWeekly.latest(
                siteId, ForecastModels.KIND_LOAD, WEEKLY_LOAD_MODEL);

        return new ForecastDto(
                pvModel, loadModel,
                pv.runAt(), pv.points(),
                load.runAt(), load.points(),
                new YesterdayExpectedDto(
                        pvYesterday.runAt(), pvYesterday.points(),
                        loadYesterday.runAt(), loadYesterday.points()),
                new WeeklyOutlookDto(
                        pvWeekly.runAt(), pvWeekly.points(),
                        loadWeekly.runAt(), loadWeekly.points()));
    }

    /**
     * Das Blatt "Rückblick" (S3, Bericht Abschnitt 9, E5 = A): je Art (Sonne,
     * Verbrauch) die letzten {@value #RUECKBLICK_TAGE} Tage des AKTIVEN
     * Modells - "am Vortag erwartet" neben "gemessen" -, dazu der
     * Rückblick-Satz (0,8-Quantil der Tagesabweichung über
     * {@value RueckblickDto#FENSTER_TAGE} Tage). Derselbe Vortagsvergleich
     * ({@code lead_days = 1}), den auch die Automatik aus S5 liest. Unter
     * {@value RueckblickDto.KindRueckblickDto#MIN_TAGE} bewerteten Tagen
     * bleibt {@code abweichungKwh} {@code null} - "Fehlend ist keine Null".
     */
    @GetMapping("/{siteId}/forecast-rueckblick")
    public RueckblickDto forecastRueckblick(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        Map<String, String> active = forecastModels.activeModels(siteId);
        LocalDate since = LocalDate.now(HistoryRange.ZONE).minusDays(RueckblickDto.FENSTER_TAGE);
        return new RueckblickDto(List.of(
                rueckblickVonArt(siteId, ForecastModels.KIND_PV, active.get(ForecastModels.KIND_PV), since),
                rueckblickVonArt(siteId, ForecastModels.KIND_LOAD, active.get(ForecastModels.KIND_LOAD), since)));
    }

    private RueckblickDto.KindRueckblickDto rueckblickVonArt(
            UUID siteId, String kind, String model, LocalDate since) {
        List<ForecastRueckblickRepository.RueckblickTag> tage =
                forecastRueckblick.tage(siteId, kind, model, RUECKBLICK_LEAD_DAYS, RUECKBLICK_TAGE);
        int bewertet = forecastRueckblick.bewertetTage(siteId, kind, model, RUECKBLICK_LEAD_DAYS, since);
        Double abweichung = bewertet >= RueckblickDto.KindRueckblickDto.MIN_TAGE
                ? forecastRueckblick.quantil80Kwh(siteId, kind, model, RUECKBLICK_LEAD_DAYS, since)
                : null;
        return new RueckblickDto.KindRueckblickDto(
                kind, model,
                tage.stream()
                        .map(t -> new RueckblickDto.TagDto(t.day(), t.erwartetKwh(), t.gemessenKwh()))
                        .toList(),
                abweichung, bewertet);
    }

    /**
     * Current optimizer plan for a site: the latest run from the {@code schedule}
     * hypertable (written by services/optimization), including per-slot battery
     * power / SoC / projected costs and the headline savings vs. the no-battery
     * baseline. RLS-scoped by tenant like telemetry/weather; a foreign site is a
     * 404, no plan yet is an empty (but well-formed) plan.
     */
    /**
     * A site's history for one period ("Historie"): bucketed pv/load/grid/SoC
     * series with per-bucket import cost, period totals (grid cost, battery
     * savings, Autarkiegrad, Eigenverbrauchsquote - formulas on
     * {@code HistoryTotalsDto}), and for {@code range=day} the Tagesprotokoll
     * plus the persisted plan for the plan-vs-actual overlay. Period
     * boundaries are Europe/Berlin; {@code at} picks the period containing
     * that date (default today). RLS-scoped like telemetry - a foreign site
     * is a 404.
     */
    @GetMapping("/{siteId}/history")
    public HistoryDto history(
            @PathVariable UUID siteId,
            @RequestParam(defaultValue = "day") String range,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate at,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        // Paket R1 (Abrechnung prüfen): ein freier Zeitraum in ganzen Tagen statt einer der vier Perioden.
        if (from != null || to != null) {
            String fehler = Zeitraum.pruefe(from, to, LocalDate.now(HistoryRange.ZONE));
            if (fehler != null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, fehler);
            }
            SiteDto site = sites.findById(siteId);
            if (site == null) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Site not found");
            }
            return history.zeitraum(siteId, site.biddingZone(), new Zeitraum(from, to));
        }
        HistoryRange parsed = HistoryRange.parse(range);
        if (parsed == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "range must be one of day|week|month|year");
        }
        SiteDto site = sites.findById(siteId);
        if (site == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Site not found");
        }
        LocalDate effectiveAt = at != null ? at : LocalDate.now(HistoryRange.ZONE);
        return history.history(siteId, site.biddingZone(), parsed, effectiveAt);
    }

    /**
     * "Prognosequalität" for a site: which forecast model is live per kind -
     * resolved SERVER-side for THIS site with the same precedence the optimizer
     * uses (site choice &gt; platform default &gt; env, migration
     * V20260826000000) -, every model's lifecycle incl. challengers still
     * collecting training data, the daily error/skill series computed by the
     * evaluation job, and the daily plan-vs-actual economics. All from
     * RLS-scoped tables - a foreign site is a 404; a fresh site yields empty
     * (but well-formed) lists.
     */
    @GetMapping("/{siteId}/forecast-quality")
    public ForecastQualityDto forecastQuality(
            @PathVariable UUID siteId,
            @RequestParam(defaultValue = "30") int days) {
        geltungsbereich.requireSite(siteId);
        int window = Math.min(Math.max(days, 1), 90);
        LocalDate since = LocalDate.now(HistoryRange.ZONE).minusDays(window);
        Map<String, String> effective = forecastModels.activeModels(siteId);
        String activeLoadModel = effective.get(ForecastModels.KIND_LOAD);
        String activePvModel = effective.get(ForecastModels.KIND_PV);
        Set<String> active = Set.of(activeLoadModel, activePvModel);
        return new ForecastQualityDto(
                activeLoadModel,
                activePvModel,
                forecastQuality.modelStates(siteId, active),
                forecastQuality.accuracySeries(siteId, since),
                forecastQuality.planAccuracySeries(siteId, since));
    }

    /**
     * The site's Fahrplan in one of two readings ({@link ScheduleMode}):
     * {@code mode=latest} (default, unchanged) is the newest run - what the
     * device executes right now; {@code mode=day} is the Tages-Splice "wie der
     * Tag geplant war" that lets the Film des Tages tick off the elapsed
     * morning phases. Both are RLS-scoped (foreign site 404) and both run
     * through the SAME price recomposition, so a past phase explains itself
     * with the price the optimizer decided with.
     *
     * <p>{@code mode=day&date=YYYY-MM-DD} names the day of the Tagesschalter
     * "Gestern · Heute · Morgen" (E2 = A): yesterday or tomorrow come as the
     * splice of exactly that day; today stays the open-ended reading above
     * (it carries the plan's tomorrow for the film). Any other date - or a
     * date without {@code mode=day} - is a 400, never a silent "today".
     */
    @GetMapping("/{siteId}/schedule")
    public SchedulePlanDto schedule(
            @PathVariable UUID siteId,
            @RequestParam(defaultValue = "latest") String mode,
            @RequestParam(required = false) String date) {
        ScheduleMode parsed = ScheduleMode.parse(mode);
        if (parsed == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "mode must be one of latest|day");
        }
        Instant now = Instant.now();
        LocalDate today = LocalDate.ofInstant(now, HistoryRange.ZONE);
        LocalDate day = null;
        if (date != null) {
            if (parsed != ScheduleMode.DAY) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "date is only valid with mode=day");
            }
            day = ScheduleMode.day(date, today);
            if (day == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "date must be yesterday, today or tomorrow (YYYY-MM-DD, Europe/Berlin)");
            }
        }
        geltungsbereich.requireSite(siteId);
        SchedulePlanDto plan;
        if (parsed != ScheduleMode.DAY) {
            plan = schedules.latestForSite(siteId);
        } else if (day == null || day.equals(today)) {
            plan = schedules.dayAsPlanned(siteId, ScheduleMode.dayStart(now));
        } else {
            plan = schedules.dayAsPlanned(siteId, ScheduleMode.dayStart(day),
                    ScheduleMode.dayStart(day.plusDays(1)));
        }
        // P0 Textwahrheit: the persisted price is bare SPOT - fill in the price
        // the optimizer actually decided with, so the portal's why-sentence can
        // name it instead of contradicting itself (report vp-netzbezug-nacht-s3
        // §6). Pure pass-through of the existing SlotEconomics recomposition.
        return plan != null ? schedulePricing.priced(siteId, plan) : SchedulePlanDto.empty();
    }

    /**
     * The latest inverter-control confirmation for this site (report §5.4): what
     * the schedule commanded vs. what the inverter read back, for the portal's
     * calm "Steuerung" strip. 204 (no body) when no device has reported a
     * control readback yet; foreign site -> 404 (RLS).
     */
    @GetMapping("/{siteId}/control-status")
    public ResponseEntity<ControlStatusDto> controlStatus(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        return controlStatus.latestForSite(siteId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    /**
     * The latest FEED-IN CURTAILMENT truth this site's device(s) reported: does
     * the plant actually throttle its PV in an "Abregeln" slot, or is the plan
     * a plan because the curtailment actor is not released yet?
 *
     * <p>Deliberately its OWN read next to {@code control-status} rather than
     * extra fields there - the two heartbeat blocks arrive independently and
     * each carries its own freshness (see {@link CurtailmentStatusDto}).
     * 204 (no body) while no device has reported the block - the portal then
     * keeps its plan wording, which is exactly the honest fallback.
     * Foreign site -&gt; 404 (RLS).
     */
    @GetMapping("/{siteId}/curtailment-status")
    public ResponseEntity<CurtailmentStatusDto> curtailmentStatus(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        return curtailmentStatus.latestForSite(siteId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    /**
     * The site's measurement points as the edge reports them (primary inverter
     * + configured sources, each with its own latest reading and freshness).
     * The portal turns this into the calm PV breakdown under the live PV figure
     * ("39,0 kW = Deye 8,3 + Fronius 21,3 + …"), so a multi-inverter site's
     * composite number is explainable without opening the device's own page.
 *
     * <p>Empty list while no device has reported the block (an older edge, or a
     * device that has not yet sent a heartbeat) - the portal then simply keeps
     * the single PV number.
     */
    @GetMapping("/{siteId}/sources")
    public List<SiteSourceDto> siteSources(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        List<SiteSourceDto> quellen = sourceStatus.forSite(siteId);
        return steuerungen == null ? quellen : steuerungen.inQuellen(siteId, quellen, Instant.now());
    }

    /**
     * Die eine Lage der Anlage ({@code docs/agents/root/lage-der-anlage.md}) - dieselbe wie in der Übersicht, für
     * jede Seite der Anlage. Sie kommt aus dem Speicher: das Portal fragt im Takt der Live-Werte.
     *
     * <p>204 = keine Aussage (noch keine Werte, oder der Takt der Lage steht).
     */
    @GetMapping("/{siteId}/lage")
    public ResponseEntity<LageDto> lage(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        LageDto l = lage == null ? null : lage.fuer(siteId);
        return l == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(l);
    }

    private LageDienst lage;

    @Autowired(required = false)
    void setLage(LageDienst lage) {
        this.lage = lage;
    }

    private AnlagensteuerungLesung steuerungen;

    /** UEMS EZ-22: die Quelle einer Anlagensteuerung meldet sich mit der Lesung der Steuerung. */
    @Autowired(required = false)
    void setAnlagensteuerungLesung(AnlagensteuerungLesung steuerungen) {
        this.steuerungen = steuerungen;
    }
}
