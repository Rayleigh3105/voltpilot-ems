package com.voltpilot.api.chargers;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.consumers.ConsumerRepository;
import com.voltpilot.api.ocpp.OcppControlValidator;
import com.voltpilot.api.ocpp.OcppWiring;
import com.voltpilot.api.repo.DeviceChargerStatusRepository.ChargePointRow;
import com.voltpilot.api.verbraucher.SteuerartProjektion;
import com.voltpilot.api.repo.DeviceChargerStatusRepository;
import com.voltpilot.api.uems.AnlageGrenzen;
import com.voltpilot.api.uems.AnlageStandortRepository;
import com.voltpilot.api.uems.LadeparkJeBox;
import com.voltpilot.api.uems.LadeparkJeBox.Verteilung;
import com.voltpilot.api.uems.NetzanschlussRepository;
import com.voltpilot.api.uems.StandortRepository;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.fahrzeuge.SiteVehicleRepository;
import com.voltpilot.api.web.dto.ChargingConfigDto;
import com.voltpilot.api.web.dto.FahrzeugDto.VehicleProfileDto;
import java.math.BigDecimal;
import java.time.Clock;
import com.voltpilot.api.geraetesuche.KlopftAn;
import com.voltpilot.api.geraetesuche.KlopftAnSpeicher;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Lastmanagement-Konfiguration einer Anlage: die Anschlussgrenze und welche
 * Säulen Vorrang haben (Lastmanagement Stufe 3, PR 12).
 *
 * <p><b>Es entsteht kein zweiter Verteiler.</b> Gespeichert wird nur, was der
 * Kunde WÜNSCHT; gerechnet und durchgesetzt wird auf der Box - die
 * Anschlussgrenze ist eine physische Grenze, ihr Wächter darf nicht am WAN
 * hängen (Konzept E1). Der Weg ist der etablierte: Zeile → retained Dokument →
 * die Box übernimmt es in ihre Einstellungen (PATCH: was das Portal nicht
 * nennt, behält sie).
 *
 * <p><b>Was das Portal NICHT besitzt</b>, und zwar bewusst: Sicherheitsabstand,
 * Mindestleistung und die höchste bekannte Gebäudelast bleiben Einstellungen
 * der Box (die Mockups nennen sie „Von VoltPilot eingerichtet"). Der
 * Aktivieren-Dialog fragt genau die EINE Zahl ab, die dem Kunden gehört und
 * ohne die gar nichts geht.
 *
 * <p>Der Push ist BEST-EFFORT (das {@code EntityRegistryService}-Muster): eine
 * gespeicherte Grenze wird nie wegen eines Broker-Ausfalls abgelehnt. Der
 * ehrliche Ort dafür ist die Antwort - sie sagt, ob das Dokument hinausging.
 */
@Service
public class ChargingConfigService {

    private static final Logger log = LoggerFactory.getLogger(ChargingConfigService.class);

    /**
     * Die Obergrenze der Plausibilität. Sie ist absichtlich weit (ein
     * DC-Ladepark hängt an einem Mittelspannungs-Anschluss) und fängt nur den
     * Tippfehler ab, der aus 277 kW 277000 macht.
     */
    private static final double MAX_GRID_LIMIT_KW = 100_000;

    /**
     * Das Vokabular des Kontrakts. Es steht hier ein zweites Mal, weil eine
     * Ablehnung den ERLAUBTEN Satz nennen muss - „ungültig" ist auf einer
     * Kundenfläche keine Antwort.
     */
    private static final Set<String> POLICIES = Set.of("nur_sonne", "sonne_zuerst", "schnell");

    private static final Set<String> STORAGE = Set.of("speicher_vor_auto", "auto_vor_speicher");

    /**
     * Das Zeichen-Vokabular einer ChargePointId, wie der Kontrakt es führt (und
     * die Box an ihrem eigenen Formular prüft). Es ist zugleich das eines
     * MQTT-Topic-Segments.
     */
    private static final Pattern CHARGE_POINT_ID = Pattern.compile("[A-Za-z0-9._-]{1,64}");

    /** Die Deckel des Kontrakts - hier ein zweites Mal, damit die Ablehnung sie NENNT. */
    private static final int MAX_CHARGE_POINTS = 64;

    private static final double MAX_RATED_KW = 1000;

    private static final int MAX_CONNECTORS = 32;

    private static final ObjectMapper JSON = new ObjectMapper();

    /** Derselbe Prüfer wie am Technik-Panel ({@code SiteOcppControlController}). */
    private static final OcppControlValidator OCPP_CONTROL = new OcppControlValidator();

    private final Geltungsbereich geltungsbereich;
    private final ChargingConfigRepository configs;
    private final DeviceChargerStatusRepository chargers;
    private final ObjectProvider<ChargingConfigPublisher> publisher;
    /** UEMS AP-15 IP-3: der Leseweg des Grenzblatts; ohne (Einzeltests) reist der Rahmen unverändert. */
    private volatile AnlageGrenzen grenzen;
    /** AP-15 IP-3 Folgepaket: der zuletzt zugestellte Bezugswert; ohne (Einzeltests) wird nichts verglichen. */
    private volatile LadeparkNetzgrenzeRepository zugestellt;
    /** Audit W-02: die Steuerprofile, in die die Nennleistung des Anbindens reist; ohne (Einzeltests) nichts. */
    private volatile ConsumerRepository consumers;
    /** vp-ladepunkte-doppelt: räumt die Komponente einer zurückgenommenen Säule ab; ohne (Einzeltests) nichts. */
    private volatile LadepunktKomponenteAbbau komponentenAbbau;
    /** UEMS AP-15 IP-16: die Boxen einer Anlage mit scharfer oder angehaltener Gemeinsamer Steuerung. */
    private volatile LadeparkJeBox verbund;
    /** Die Uhr, an der „heute am Standort“ hängt — nur Tests stellen sie ({@link #uhrStellen}). */
    private volatile Clock uhr = Clock.systemUTC();
    private final NetzanschlussRepository netzanschluesse;
    private final AnlageStandortRepository anlageStandorte;
    private final StandortRepository standorte;
    /**
     * Die Fahrzeug-Profile (P7). Als {@link ObjectProvider}, damit ein
     * Deployment ohne diese Bohne (ein Test-Kontext etwa) hier nichts anderes
     * tut als vorher - nie ein Pflicht-Glied fuer ein additives Feature.
     */
    private final ObjectProvider<SiteVehicleRepository> vehicles;

    public ChargingConfigService(Geltungsbereich geltungsbereich, ChargingConfigRepository configs,
            DeviceChargerStatusRepository chargers,
            ObjectProvider<ChargingConfigPublisher> publisher,
            ObjectProvider<SiteVehicleRepository> vehicles,
            NetzanschlussRepository netzanschluesse,
            AnlageStandortRepository anlageStandorte,
            StandortRepository standorte) {
        this.geltungsbereich = geltungsbereich;
        this.configs = configs;
        this.chargers = chargers;
        this.publisher = publisher;
        this.vehicles = vehicles;
        this.netzanschluesse = netzanschluesse;
        this.anlageStandorte = anlageStandorte;
        this.standorte = standorte;
    }

    /** Die gepflegte Konfiguration (leer = noch nichts gepflegt). */
    public ChargingConfigDto read(UUID siteId) {
        requireSite(siteId);
        return mitHinweis(siteId, configs.forSite(siteId), null);
    }

    /**
     * Speichert die Konfiguration und schickt sie an jedes Gerät der Anlage.
     *
     * <p>PATCH-Semantik: ein abwesendes Feld BEHÄLT den gespeicherten Wert -
     * ein Dialog, der nur den Vorrang stellt, darf die Anschlussgrenze nicht
     * löschen.
     */
    @Transactional
    public ChargingConfigDto save(UUID siteId, Double gridLimitKw, List<String> priorities,
            String surplusPolicy, String storagePriority, String actor) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        if (gridLimitKw != null) {
            if (gridLimitKw.isNaN() || !(gridLimitKw > 0) || gridLimitKw > MAX_GRID_LIMIT_KW) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Die Anschlussgrenze muss eine Leistung größer 0 kW sein.");
            }
            configs.saveGridLimit(tenantId, siteId, gridLimitKw, actor);
        }
        // ⚠ Ein unbekanntes Wort wird BENANNT abgelehnt, nie still auf eine
        // Vorgabe gedreht: hier entscheidet ein Kunde über seine eigene Anlage,
        // und ein stiller Rückfall ließe ihn glauben, er hätte etwas gesetzt,
        // was er nicht gesetzt hat.
        if (surplusPolicy != null && !POLICIES.contains(surplusPolicy)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Unbekannte Überschuss-Priorität. Möglich sind „Nur Sonnenstrom\", "
                            + "„Sonne zuerst\" und „Schnell laden\".");
        }
        if (storagePriority != null && !STORAGE.contains(storagePriority)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Unbekannte Speicher-Priorität. Möglich sind „Speicher vor Auto\" und "
                            + "„Auto vor Speicher\".");
        }
        if (surplusPolicy != null || storagePriority != null) {
            configs.saveSourceChoice(tenantId, siteId, surplusPolicy, storagePriority, actor);
        }
        List<String> cleaned = priorities == null ? null : clean(siteId, priorities);
        if (cleaned != null) {
            configs.replacePriorities(tenantId, siteId, cleaned);
        }
        ChargingConfigDto saved = configs.forSite(siteId);
        push(tenantId, siteId, saved);
        return saved;
    }

    /**
     * Der Kunden-Schritt: Anschlussgrenze (AP-01 IP-13) und Phasenschutz, je Feld optional. Anders als der ältere,
     * allgemeine Konfigurationsweg prüft er die Grenze gegen den Netzanschluss und das verbleibende Ladebudget,
     * bevor derselbe gespeicherte Wunsch zur Box reist. Alles wird geprüft, bevor etwas gespeichert wird.
     *
     * <p>Ohne ein Feld des Phasenschutzes bleibt die Anschlussgrenze Pflicht.
     */
    @Transactional
    public ChargingConfigDto saveCustomerFrame(UUID siteId, Double gridLimitKw,
            Double vereinbartKwDialog, Boolean phaseProtection, Double mainFuseA, String actor) {
        requireSite(siteId);
        boolean phasenschutz = phaseProtection != null || mainFuseA != null;
        boolean grenzeSetzen = gridLimitKw != null || !phasenschutz;
        ChargingConfigDto vorhanden = configs.forSite(siteId);
        Boolean an = null;
        Integer sicherung = null;
        if (phasenschutz) {
            sicherung = vorhanden.mainFuseA();
            if (mainFuseA != null) {
                sicherung = Hauptsicherung.groesse(mainFuseA);
                if (sicherung == null) {
                    throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, Hauptsicherung.keineGroesse());
                }
            }
            an = phaseProtection != null ? phaseProtection : vorhanden.phaseProtection();
            if (an && sicherung == null) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                        "Tragen Sie die Hauptsicherung je Phase in A ein, um jede Phase zu schützen.");
            }
        }
        if (grenzeSetzen) {
            pruefeKundenGrenze(siteId, gridLimitKw, vereinbartKwDialog, vorhanden);
        }

        UUID tenantId = TenantContext.get();
        if (grenzeSetzen) {
            configs.saveGridLimit(tenantId, siteId, gridLimitKw, actor);
        }
        if (phasenschutz) {
            configs.savePhaseProtection(tenantId, siteId, an, sicherung, actor);
        }
        ChargingConfigDto saved = configs.forSite(siteId);
        push(tenantId, siteId, saved);
        return mitHinweis(siteId, saved, vereinbartKwDialog);
    }

    private void pruefeKundenGrenze(UUID siteId, Double gridLimitKw, Double vereinbartKwDialog,
            ChargingConfigDto vorhanden) {
        pruefeNetzgrenze(gridLimitKw);

        NetzanschlussRepository.Bindung bindung = bindungHeute(siteId);
        BigDecimal vereinbart;
        String herkunft;
        if (bindung == null) {
            if (vereinbartKwDialog == null || vereinbartKwDialog.isNaN()
                    || !(vereinbartKwDialog > 0) || vereinbartKwDialog > MAX_GRID_LIMIT_KW) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                        "An diese Anlage ist heute kein Netzanschluss gebunden. Tragen Sie die vereinbarte Leistung im Dialog ein.");
            }
            vereinbart = BigDecimal.valueOf(vereinbartKwDialog);
            herkunft = "Ihrer Eingabe";
        } else {
            vereinbart = vereinbartAm(bindung);
            herkunft = "Netzanschluss " + bindung.netzanschlussKennzeichen();
            if (vereinbart == null) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                        "Beim Netzanschluss " + bindung.netzanschlussKennzeichen()
                                + " ist keine vereinbarte Leistung hinterlegt.");
            }
        }

        BigDecimal grenze = BigDecimal.valueOf(gridLimitKw);
        if (grenze.compareTo(vereinbart) > 0) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    kw(grenze) + " kW liegen über " + kw(vereinbart)
                            + " kW vereinbarter Leistung (" + herkunft + ") — bitte prüfen.");
        }

        var rahmen = vorhanden.frame();
        Double grundlast = rahmen == null ? null : rahmen.maxHouseLoadKw();
        Double reserve = rahmen == null ? null : rahmen.houseReserveKw();
        if (grundlast == null || reserve == null) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Für die Plausibilitätsprüfung fehlen die Hauslast der letzten 7 Tage oder die Hausreserve. VoltPilot richtet diese Werte ein.");
        }
        BigDecimal budget = grenze.subtract(BigDecimal.valueOf(grundlast))
                .subtract(BigDecimal.valueOf(reserve));
        if (budget.signum() <= 0) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Hauslast der letzten 7 Tage (" + kw(BigDecimal.valueOf(grundlast))
                            + " kW) und die Hausreserve (" + kw(BigDecimal.valueOf(reserve))
                            + " kW) lassen innerhalb von " + kw(grenze)
                            + " kW kein Ladebudget übrig.");
        }
    }

    private NetzanschlussRepository.Bindung bindungHeute(UUID siteId) {
        LocalDate heute = heuteAmStandort(siteId);
        return netzanschluesse.bindungenDerAnlage(siteId).stream()
                .filter(b -> b.laeuftAm(heute)).findFirst().orElse(null);
    }

    private BigDecimal vereinbartAm(NetzanschlussRepository.Bindung bindung) {
        var anschluss = netzanschluesse.finde(bindung.netzanschlussId()).orElse(null);
        return anschluss == null ? null : anschluss.vereinbartKw();
    }

    /** Wie bei der Anschlussgrenze: ein gebundener Netzanschluss ersetzt immer die Eingabe aus dem Dialog. */
    private ChargingConfigDto mitHinweis(UUID siteId, ChargingConfigDto config, Double vereinbartKwDialog) {
        if (config.mainFuseA() == null) {
            return config;
        }
        NetzanschlussRepository.Bindung bindung = bindungHeute(siteId);
        BigDecimal vereinbart = bindung != null ? vereinbartAm(bindung)
                : vereinbartKwDialog == null || !Double.isFinite(vereinbartKwDialog) ? null
                        : BigDecimal.valueOf(vereinbartKwDialog);
        return config.mitSicherungsHinweis(Hauptsicherung.hinweis(config.mainFuseA(), vereinbart));
    }

    private void pruefeNetzgrenze(Double gridLimitKw) {
        if (gridLimitKw == null || gridLimitKw.isNaN() || !(gridLimitKw > 0)
                || gridLimitKw > MAX_GRID_LIMIT_KW) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Die Anschlussgrenze muss eine Leistung größer 0 kW sein.");
        }
    }

    /** Tagesbindungen gelten in der Zeitzone des zugeordneten Standorts, nie nach Server-Mitternacht. */
    private LocalDate heuteAmStandort(UUID siteId) {
        Instant jetzt = uhr.instant();
        for (AnlageStandortRepository.Zuordnung z : anlageStandorte.fuerAnlage(siteId)) {
            if (z.aufgehoben()) {
                continue;
            }
            var standort = standorte.finde(z.standortId()).orElse(null);
            if (standort == null) {
                continue;
            }
            LocalDate tag = LocalDate.ofInstant(jetzt, ZoneId.of(standort.zeitzone()));
            if (!tag.isBefore(z.gueltigAb()) && (z.gueltigBis() == null || !tag.isAfter(z.gueltigBis()))) {
                return tag;
            }
        }
        return LocalDate.ofInstant(jetzt, ZoneOffset.UTC);
    }

    private static String kw(BigDecimal wert) {
        return wert.stripTrailingZeros().toPlainString().replace('.', ',');
    }

    /**
     * Der Schreibweg der RANGLISTE (P6) - Vorrang, Speicher-Frage und die zwei
     * P6-Zahlen in EINEM Vorgang, mit GENAU EINEM Push.
     *
     * <p>Er ist bewusst von {@link #save} getrennt: dort pflegt ein KUNDE
     * einzelne Felder seiner Anlage (die Anschlussgrenze, die Quellen-Wahl),
     * hier schreibt die Rangliste eine zusammenhaengende Reihenfolge zurueck.
     * Ein gemeinsamer Aufruf braeuchte fuer jedes Feld ein zweites Signal
     * „nicht anfassen" und waere an beiden Enden schwerer zu lesen.
     *
     * <p><b>⚠ PATCH-Semantik wie ueberall auf diesem Pfad:</b> {@code null}
     * heisst „dazu sagt die Rangliste nichts". Bei {@code chargePointRanks}
     * heisst eine LEERE Karte dagegen „keine Saeule hat mehr eine Position",
     * und dann darf auch {@code storageRank} auf {@code null} fallen - dort IST
     * die Abwesenheit die Aussage „es gibt kein Oben und Unten".
     */
    @Transactional
    public void saveRangliste(UUID siteId, List<String> priorities, String storagePriority,
            Map<String, Integer> chargePointRanks, Integer storageRank, String actor) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        if (storagePriority != null) {
            if (!STORAGE.contains(storagePriority)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Unbekannte Speicher-Priorität.");
            }
            configs.saveSourceChoice(tenantId, siteId, null, storagePriority, actor);
        }
        if (priorities != null) {
            configs.replacePriorities(tenantId, siteId, clean(siteId, priorities));
        }
        if (chargePointRanks != null) {
            configs.replaceChargePointRanks(tenantId, siteId, chargePointRanks);
            configs.saveStorageRank(tenantId, siteId, storageRank, actor);
        }
        push(tenantId, siteId, configs.forSite(siteId));
    }

    /**
     * Schickt die AKTUELL gespeicherte Konfiguration erneut hinaus - der Weg,
     * den ein Nachbar-Feature nimmt, das im selben Dokument mitreist (P7: die
     * Fahrzeug-Profile). Es gibt bewusst nur EINEN Kanal zur Box, also auch nur
     * einen Weg, ihn zu benutzen.
     */
    public void pushFor(UUID tenantId, UUID siteId) {
        push(tenantId, siteId, configs.forSite(siteId));
    }

    /** Setter statt Konstruktor: bestehende Aufrufer und Tests bauen den Dienst unverändert. */
    @Autowired(required = false)
    void grenzenLesen(AnlageGrenzen grenzen) {
        this.grenzen = grenzen;
    }

    /** Audit W-02: wie {@link #grenzenLesen} - ein Setter, damit Einzeltests den Dienst unverändert bauen. */
    @Autowired(required = false)
    void profileLesen(ConsumerRepository consumers) {
        this.consumers = consumers;
    }

    /** vp-ladepunkte-doppelt: wie {@link #grenzenLesen} - ein Setter, damit Einzeltests den Dienst unverändert bauen. */
    @Autowired(required = false)
    void komponentenAbbauen(LadepunktKomponenteAbbau komponentenAbbau) {
        this.komponentenAbbau = komponentenAbbau;
    }

    /**
     * Die Anschlussgrenze, mit der das Ladepark-Dokument reist (UEMS AP-15 IP-3, Kasten W1): der ENGERE Wert aus
     * Rahmen ({@code site_charging_config.grid_limit_kw}) und Bezugsgrenze des heute gebundenen Netzanschlusses,
     * entschieden von {@code GrenzeAufloesung}. Ohne Bindung oder Fassung dasselbe {@code Double} — Byte für Byte.
     */
    @Autowired(required = false)
    void zugestelltLesen(LadeparkNetzgrenzeRepository zugestellt) {
        this.zugestellt = zugestellt;
    }

    /** Setter statt Konstruktor (IP-16): ohne die Bohne reist das eine Dokument von heute. */
    @Autowired(required = false)
    void verbundLesen(LadeparkJeBox verbund) {
        this.verbund = verbund;
    }

    private Optional<Verteilung> verteilung(UUID siteId) {
        LadeparkJeBox v = verbund;
        return v == null ? Optional.empty() : v.derAnlage(siteId);
    }

    /** Nur für Tests: der Tageswechsel am Standort. */
    void uhrStellen(Clock uhr) {
        this.uhr = uhr;
    }

    /**
     * Der Grenzblatt-Anstoß (UEMS AP-15 IP-3, Folgepaket): stellt das Ladepark-Dokument neu zu, wenn der HEUTE
     * wirksame Bezug ({@link #netzgrenze}) ein anderer ist als der zuletzt zugestellte — nach einer Fassung, die am
     * Tageswechsel beginnt oder endet, einer neuen, geänderten oder beendeten Bindung, einer aufgehobenen Fassung.
     * Ohne Rahmen nie (kein neues Dokument); ohne Zeile gilt der Rahmen als zugestellt (Stand vor dem Grenzblatt),
     * darum bekommt eine Anlage ohne Bindung/Fassung nie eine Zustellung. Idempotent: ein zweiter Aufruf ist still.
     *
     * @return ob das Dokument hinausging
     */
    public boolean netzgrenzeNachziehen(UUID tenantId, UUID siteId) {
        LadeparkNetzgrenzeRepository z = zugestellt;
        if (z == null || !z.hatRahmen(siteId)) {
            return false;
        }
        Double rahmen = configs.forSite(siteId).gridLimitKw();
        Double zuletzt = z.zuletzt(siteId).map(LadeparkNetzgrenzeRepository.Zugestellt::kw).orElse(rahmen);
        if (Objects.equals(netzgrenze(siteId, rahmen), zuletzt)) {
            return false;
        }
        return republishForSite(tenantId, siteId);
    }

    Double netzgrenze(UUID siteId, Double rahmen) {
        AnlageGrenzen g = grenzen;
        return g == null ? rahmen : g.bezugKw(siteId, heuteAmStandort(siteId), rahmen);
    }

    void push(UUID tenantId, UUID siteId, ChargingConfigDto config) {
        pushResult(tenantId, siteId, config);
    }

    /** Repeated delivery after a box succession must retain a failed transport as pending. */
    public boolean republishForSite(UUID tenantId, UUID siteId) {
        return pushResult(tenantId, siteId, configs.forSite(siteId));
    }

    /**
     * Nach dem Anfang oder Ende eines Moduls (VOE-156): dasselbe retained Dokument noch einmal, der Publisher setzt die
     * Regeln zurück. Eine Anlage ohne Ladepark-Box hat nichts, was gelten könnte; eine, für die das Portal nie etwas zum
     * Laden gespeichert hat, bekommt kein Dokument - dessen leere Listen nähmen der Box ihren lokal gepflegten Vorrang.
     */
    public boolean regelnNeuSenden(UUID tenantId, UUID siteId) {
        boolean keineBox = verteilung(siteId).isEmpty()
                && zielBoxen(configs.deviceIds(siteId), configs.deviceIdsWithChargePoints(siteId)).isEmpty();
        return publisher.getIfAvailable() == null || keineBox || !hatEinrichtung(siteId)
                || republishForSite(tenantId, siteId);
    }

    private boolean hatEinrichtung(UUID siteId) {
        ChargingConfigDto c = configs.forSite(siteId);
        List<VehicleProfileDto> fahrzeuge = vehicleProfiles(siteId);
        return c.updatedAt() != null || !c.priorityChargePointIds().isEmpty() || !c.chargePoints().isEmpty()
                || !c.removedChargePointIds().isEmpty() || !c.wallboxes().isEmpty() || (fahrzeuge != null && !fahrzeuge.isEmpty());
    }

    private boolean pushResult(UUID tenantId, UUID siteId, ChargingConfigDto config) {
        Optional<Verteilung> jeBox = verteilung(siteId);
        if (jeBox.isPresent()) {
            return pushJeBox(tenantId, siteId, config, jeBox.get(), jeBox(siteId, jeBox.get(), null), null);
        }
        return push(tenantId, siteId, config,
                zielBoxen(configs.deviceIds(siteId), configs.deviceIdsWithChargePoints(siteId)));
    }

    private boolean push(UUID tenantId, UUID siteId, ChargingConfigDto config,
            List<UUID> deviceIds) {
        ChargingConfigPublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            log.debug("no charging-config publisher configured - nothing pushed for site {}",
                    siteId);
            return false;
        }
        if (deviceIds.isEmpty()) {
            log.warn("charging config for site {} not pushed: no unambiguous station box",
                    siteId);
            return false;
        }
        Instant now = Instant.now();
        // ⚠ Die FAHRZEUG-PROFILE (P7) werden hier GELESEN, nicht durchgereicht:
        // sie leben in ihrer eigenen Tabelle, weil eine Ladekarte ein anderer
        // Gegenstand ist als eine Anschlussgrenze - aber sie reisen im SELBEN
        // retained Dokument, weil die Box nur eines hat. Die Liste ist die
        // GANZE Aussage und geht deshalb auch LEER hinaus: nur so kommt eine
        // Rücknahme bei einer Box an, die gerade offline war.
        List<VehicleProfileDto> vehicles = vehicleProfiles(siteId);
        String control = configs.ocppControl(siteId);
        Double netzgrenze = netzgrenze(siteId, config.gridLimitKw());
        boolean delivered = true;
        for (UUID deviceId : deviceIds) {
            if (control != null) {
                delivered &= pub.publish(tenantId, siteId, deviceId, netzgrenze, config.mainFuseFuerDieBox(),
                        config.priorityChargePointIds(), config.surplusPolicy(), config.storagePriority(), config.chargePoints(), config.removedChargePointIds(),
                        config.frame(), config.storageRank(), config.wallboxes(), vehicles, control, now);
                continue;
            }
            delivered &= pub.publish(tenantId, siteId, deviceId, netzgrenze, config.mainFuseFuerDieBox(),
                    config.priorityChargePointIds(), config.surplusPolicy(),
                    config.storagePriority(), config.chargePoints(),
                    config.removedChargePointIds(), config.frame(), config.storageRank(),
                    config.wallboxes(), vehicles, now);
        }
        if (delivered) {
            merken(tenantId, siteId, netzgrenze);
        }
        return delivered;
    }

    /**
     * Wer in einer Anlage mit Gemeinsamer Steuerung ein Ladepark-Dokument bekommt, und welche Ladepunkte je Box
     * reisen (IP-16). Die führende Box bekommt es immer (der Empfänger von heute); eine mitsteuernde nur, wenn sie
     * Ladepunkte gemeldet hat, eine Wallbox trägt oder gerade das Ziel des Anbindens ist.
     */
    private record JeBox(List<UUID> empfaenger, Map<UUID, Set<String>> saeulen, Set<String> gemeldet,
            Map<UUID, Set<UUID>> wallboxen, Set<UUID> zugeordnet) {}

    private JeBox jeBox(UUID siteId, Verteilung v, Map.Entry<UUID, String> angebunden) {
        Map<UUID, Set<String>> gemeldetJe = configs.chargePointsPerDevice(siteId);
        Map<UUID, Set<UUID>> wallboxenJe = configs.wallboxesPerDevice(siteId);
        Map<UUID, Set<String>> saeulen = new HashMap<>();
        Map<UUID, Set<UUID>> wallboxen = new HashMap<>();
        Set<String> gemeldet = new HashSet<>();
        Set<UUID> zugeordnet = new HashSet<>();
        List<UUID> empfaenger = new ArrayList<>();
        for (UUID box : v.boxen()) {
            Set<String> eigene = new HashSet<>(gemeldetJe.getOrDefault(box, Set.of()));
            gemeldet.addAll(eigene);
            if (angebunden != null && angebunden.getKey().equals(box)) {
                eigene.add(angebunden.getValue());
            }
            Set<UUID> w = wallboxenJe.getOrDefault(box, Set.of());
            zugeordnet.addAll(w);
            saeulen.put(box, eigene);
            wallboxen.put(box, w);
            if (box.equals(v.fuehrende()) || !eigene.isEmpty() || !w.isEmpty()) {
                empfaenger.add(box);
            }
        }
        if (angebunden != null) {
            gemeldet.add(angebunden.getValue());
        }
        return new JeBox(List.copyOf(empfaenger), saeulen, gemeldet, wallboxen, zugeordnet);
    }

    /**
     * Das Ladepark-Dokument JE BOX (UEMS AP-15 IP-16, P6/W6/E4 = A): je Empfänger sein Ausschnitt der Rangliste in
     * unveränderter Reihenfolge ({@link LadeparkAusschnitt}) und die Netzgrenze der Anlage wie heute — für JEDE Box.
     * Der Anteil reist nur im Anteils-Dokument (Y1); die Box rechnet min(heute, Anteil) (IP-19), die Netzgrenze kann
     * dort nur verengen. {@code nur} = nur an diese Boxen (Anbinden). Gemerkt wird die Netzgrenze nur, wenn JEDER
     * Empfänger sie bekommen hat: „je Anlage zugestellt“ heißt „an alle ihre Boxen zugestellt“, sonst stellt der
     * Anstoß beim nächsten Mal allen noch einmal zu (dasselbe retained Dokument, also unschädlich).
     */
    private boolean pushJeBox(UUID tenantId, UUID siteId, ChargingConfigDto config, Verteilung v, JeBox plan,
            Set<UUID> nur) {
        ChargingConfigPublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            log.debug("no charging-config publisher configured - nothing pushed for site {}", siteId);
            return false;
        }
        Instant now = Instant.now();
        List<VehicleProfileDto> vehicles = vehicleProfiles(siteId);
        String control = configs.ocppControl(siteId);
        Double netzgrenze = netzgrenze(siteId, config.gridLimitKw());
        boolean delivered = true;
        boolean alle = true;
        for (UUID deviceId : plan.empfaenger()) {
            if (nur != null && !nur.contains(deviceId)) {
                alle = false;
                continue;
            }
            boolean fuehrt = deviceId.equals(v.fuehrende());
            Set<String> eigene = plan.saeulen().get(deviceId);
            List<String> vorrang = LadeparkAusschnitt.vorrang(config.priorityChargePointIds(), fuehrt, eigene,
                    plan.gemeldet());
            List<ChargingConfigDto.AllowedChargePointDto> saeulen = LadeparkAusschnitt.saeulen(config.chargePoints(),
                    fuehrt, eigene, plan.gemeldet());
            List<ChargingConfigDto.WallboxDto> wallboxen = LadeparkAusschnitt.wallboxen(config.wallboxes(), fuehrt,
                    plan.wallboxen().get(deviceId), plan.zugeordnet());
            delivered &= control != null
                    ? pub.publish(tenantId, siteId, deviceId, netzgrenze, config.mainFuseFuerDieBox(), vorrang, config.surplusPolicy(),
                            config.storagePriority(), saeulen, config.removedChargePointIds(), config.frame(),
                            config.storageRank(), wallboxen, vehicles, control, now)
                    : pub.publish(tenantId, siteId, deviceId, netzgrenze, config.mainFuseFuerDieBox(), vorrang, config.surplusPolicy(),
                            config.storagePriority(), saeulen, config.removedChargePointIds(), config.frame(),
                            config.storageRank(), wallboxen, vehicles, now);
        }
        if (delivered && alle) {
            merken(tenantId, siteId, netzgrenze);
        }
        return delivered;
    }

    /**
     * Merkt den zugestellten Bezug für den Anstoß ({@link #netzgrenzeNachziehen}). Nur im eigenen Kundenbereich (RLS);
     * ein Fehler hier nimmt die Zustellung nie zurück — schlimmstenfalls stellt der Anstoß einmal zu viel zu.
     */
    private void merken(UUID tenantId, UUID siteId, Double netzgrenze) {
        LadeparkNetzgrenzeRepository z = zugestellt;
        if (z == null || !Objects.equals(TenantContext.get(), tenantId)) {
            return;
        }
        try {
            z.zugestellt(tenantId, siteId, netzgrenze);
        } catch (RuntimeException e) {
            log.warn("zugestellte Netzgrenze der Anlage {} nicht gemerkt: {}", siteId, e.getMessage());
        }
    }

    /**
     * Genau eine Box fuehrt den Ladepark. Solange noch keine Station gemeldet
     * ist, bleibt ausschliesslich die bestehende Ein-Box-Anlage auf ihrem
     * bisherigen Empfaenger; bei mehreren Boxen wird nie geraten.
     */
    static List<UUID> zielBoxen(List<UUID> aktiveBoxen, List<UUID> boxenMitLadepunkten) {
        if (boxenMitLadepunkten.size() == 1) {
            return List.of(boxenMitLadepunkten.get(0));
        }
        if (boxenMitLadepunkten.isEmpty() && aktiveBoxen.size() == 1) {
            return List.of(aktiveBoxen.get(0));
        }
        return List.of();
    }

    private UUID zielBoxFuerAnbinden(UUID siteId, UUID gewaehlt) {
        List<UUID> aktive = configs.deviceIds(siteId);
        List<UUID> belegt = configs.deviceIdsWithChargePoints(siteId);
        Optional<Verteilung> jeBox = verteilung(siteId);
        if (jeBox.isPresent()) {
            return zielBoxJeBox(gewaehlt, aktive, belegt, jeBox.get());
        }
        if (belegt.size() > 1) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Ladepunkte dieser Anlage sind bereits auf mehrere Boxen verteilt. "
                            + "VoltPilot sendet keine weitere Ladepark-Konfiguration, bis die "
                            + "Zuständigkeit geklärt ist.");
        }
        UUID vorhanden = belegt.isEmpty() ? null : belegt.get(0);
        UUID ziel = gewaehlt != null ? gewaehlt
                : vorhanden != null ? vorhanden
                : aktive.size() == 1 ? aktive.get(0) : null;
        if (ziel == null) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Wählen Sie die Box, mit der sich die Ladesäule verbinden soll.");
        }
        if (!aktive.contains(ziel)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die gewählte Box gehört nicht zu dieser Anlage oder ist nicht mehr eingebaut.");
        }
        if (vorhanden != null && !vorhanden.equals(ziel)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Ladepunkte dieser Anlage sind bereits an eine andere Box angebunden. "
                            + "Eine zweite Box für Ladepunkte ist erst mit der gemeinsamen "
                            + "Steuerung verfügbar.");
        }
        return ziel;
    }

    /**
     * Die Ziel-Box des Anbindens in einer Anlage mit Gemeinsamer Steuerung (IP-16). Scharf ({@code anteile_aktiv})
     * fällt die 422 „zweite Box für Ladepunkte“: jede steuernde Box darf Ladepunkte tragen. Angehalten bleiben die
     * Anteile in Kraft und die Ladepunkte an einer zweiten Box werden weiter bedient, eine NEUE zweite Box wird aber
     * wie seit AP-06 abgelehnt — angehalten heißt „zurück zum AP-06-Betrieb“ (Konzept §3.9, §5.5). Eine Box, die nur
     * liest oder nicht mitmacht, bekommt kein Ladepark-Dokument, also auch keine Ladepunkte.
     */
    private static UUID zielBoxJeBox(UUID gewaehlt, List<UUID> aktive, List<UUID> belegt, Verteilung v) {
        UUID ziel = gewaehlt != null ? gewaehlt : belegt.size() == 1 ? belegt.get(0) : null;
        if (ziel == null) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Wählen Sie die Box, mit der sich die Ladesäule verbinden soll.");
        }
        if (!aktive.contains(ziel)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die gewählte Box gehört nicht zu dieser Anlage oder ist nicht mehr eingebaut.");
        }
        if (!v.boxen().contains(ziel)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Diese Box liest in der Gemeinsamen Steuerung nur. Verbinden Sie die Ladesäule mit einer Box, "
                            + "die die Anlage führt oder mitsteuert.");
        }
        if (!v.scharf() && !belegt.isEmpty() && !belegt.contains(ziel)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Die Gemeinsame Steuerung dieser Anlage ist angehalten. Eine weitere Box für Ladepunkte "
                            + "ist erst wieder möglich, wenn sie aktiv ist.");
        }
        return ziel;
    }

    /**
     * Die Fahrzeug-Profile dieser Anlage in Draht-Form (P7).
     *
     * <p>⚠ Sie ist NIE {@code null}: das Portal besitzt die Menge allein, also
     * ist „keine Profile" eine Aussage und muss die Box erreichen. Nur ein
     * Deployment ohne die P7-Bohne (ein älterer Stand) sagt gar nichts.
     */
    private List<VehicleProfileDto> vehicleProfiles(UUID siteId) {
        SiteVehicleRepository repo = vehicles.getIfAvailable();
        if (repo == null) {
            return null;
        }
        List<VehicleProfileDto> out = new ArrayList<>();
        for (SiteVehicleRepository.Row r : repo.profilesForSite(siteId)) {
            out.add(new VehicleProfileDto(r.tagRef(), r.name(), r.source(),
                    r.minKw() == null ? null : r.minKw().doubleValue()));
        }
        return out;
    }

    /**
     * Trägt EINE Ladesäule in die Allowlist ein - der erste Schritt des
     * Anbinde-Assistenten.
     *
     * <p><b>⚠ Diese Route fügt nur HINZU.</b> Die Box übernimmt jeden Eintrag,
     * den sie noch nicht kennt, und überschreibt keinen bestehenden. Eine
     * Kennung zurückzunehmen ist eine eigene, AUSDRÜCKLICHE Handlung
     * ({@link #remove}) - ein Weglassen ist kein Löschen.
     *
     * <p><b>Die Allowlist bleibt die Allowlist</b>: eine unbekannte Kennung
     * wird von der Box weiterhin abgewiesen und protokolliert. Es wandert nur
     * ihr Pflege-Ort ins Portal, es entsteht kein Anlern-Fenster.
     *
     * <p>Ein erneutes Eintragen einer zurückgenommenen Kennung BELEBT sie
     * wieder - sie verschwindet aus der Grabstein-Liste und steht wieder in
     * {@code charge_points}.
     */
    /**
     * Das Anschluss-Vokabular des Kontrakts, hier ein zweites Mal festgenagelt
     * (die Box führt dieselben zwei Wörter): ein Wort, das wir nicht verstehen,
     * darf kein gespeicherter Zustand werden.
     */
    private static final java.util.Set<String> CONNECTIONS = java.util.Set.of("haus", "eigen");

    @Transactional
    public ChargingConfigDto admit(UUID siteId, String chargePointId, String label,
            Double ratedKw, Integer connectors, String source, Double minKw, String connection,
            UUID deviceId, OcppWiring.Spec wiring, String actor) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        UUID zielBox = zielBoxFuerAnbinden(siteId, deviceId);
        String id = chargePointId == null ? "" : chargePointId.trim();
        // ⚠ Das Zeichen-Vokabular ist das des KONTRAKTS (und damit das der Box):
        // eine Kennung, die kein MQTT-Topic-Segment sein kann, erreichte die
        // Säule nie - und die Ablehnung nennt den erlaubten Satz, weil
        // „ungültig" auf einer Kundenfläche keine Antwort ist.
        if (!CHARGE_POINT_ID.matcher(id).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Die Ladepunkt-Kennung darf nur Buchstaben, Ziffern, Punkt, Bindestrich "
                            + "und Unterstrich enthalten (höchstens 64 Zeichen) - tragen Sie sie "
                            + "zeichengleich so ein, wie sie in der Säule steht.");
        }
        if (ratedKw != null && (ratedKw.isNaN() || ratedKw < 0 || ratedKw > MAX_RATED_KW)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Die Nennleistung je Stecker muss zwischen 0 und " + (long) MAX_RATED_KW
                            + " kW liegen.");
        }
        if (connectors != null && (connectors < 0 || connectors > MAX_CONNECTORS)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Eine Säule hat höchstens " + MAX_CONNECTORS + " Stecker.");
        }
        // ⚠ Der Deckel ist eine ABLEHNUNG, nie eine stille Kappung: der Kontrakt
        // trägt höchstens so viele Zeilen, und was hier still wegfiele, käme bei
        // der Box nie an, während das Portal es anzeigte.
        List<ChargingConfigDto.AllowedChargePointDto> existing = configs.allowlist(siteId);
        boolean known = existing.stream().anyMatch(c -> c.chargePointId().equals(id));
        if (!known && existing.size() >= MAX_CHARGE_POINTS) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Diese Anlage führt bereits " + MAX_CHARGE_POINTS + " Ladesäulen - mehr "
                            + "trägt das Konfigurations-Dokument nicht.");
        }
        // ⚠ Ein Wort ausserhalb des Vokabulars ist eine BENANNTE Ablehnung, nie
        // ein stiller Rückfall auf "haus": "haus" heisst "ihre Leistung wird in
        // der Bilanz der Box zurückaddiert", und ist die Wahrheit "eigen",
        // fiele das Budget zu gross aus - der Hausanschluss könnte um genau
        // ihre Leistung überschritten werden. null bleibt zulässig ("dazu wird
        // nichts gesagt", die PATCH-Semantik des Dokuments).
        String conn = connection == null || connection.isBlank() ? null : connection.trim();
        if (conn != null && !CONNECTIONS.contains(conn)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Unbekannter Anschluss \"" + conn + "\" - erlaubt sind \"haus\" (hinter dem "
                            + "Hausanschluss) und \"eigen\" (eigener Netzanschluss).");
        }
        String src = pruefeQuelle(source);
        pruefeMindestleistung(minKw);
        String name = label == null || label.isBlank() ? null : label.trim();
        configs.admitChargePoint(tenantId, siteId, id, name, ratedKw, connectors, src, minKw, conn,
                actor);
        ocppFreigabeBeimAnbinden(tenantId, siteId, actor);
        if (wiring != null) {
            // Die Antwort auf die Frage des Assistenten; ohne sie bleibt die Säule unverdrahtet, und die Box
            // benennt das fehlende Stück (commission_code verdrahtung_fehlt).
            verdrahtungSetzen(tenantId, siteId, id, connectors == null || connectors < 1 ? 1 : connectors,
                    ratedKw, wiring, actor);
        }
        nennleistungInsProfil(siteId, ratedKw);
        ChargingConfigDto saved = configs.forSite(siteId);
        // Vor der ersten Meldung gibt es noch keinen device_charge_point-Beleg.
        // Genau dieser explizite Assistenten-Schritt darf deshalb an die
        // gewaehlte Box zustellen; alle spaeteren Pushes lesen den physischen
        // Beleg und raten bei mehreren Boxen nie.
        Optional<Verteilung> jeBox = verteilung(siteId);
        if (jeBox.isPresent()) {
            // IP-16: nur das Dokument der gewählten Box reist, und die neue Säule steht in IHREM Ausschnitt.
            pushJeBox(tenantId, siteId, saved, jeBox.get(), jeBox(siteId, jeBox.get(), Map.entry(zielBox, id)),
                    Set.of(zielBox));
        } else {
            push(tenantId, siteId, saved, List.of(zielBox));
        }
        return saved;
    }

    /**
     * Die Nennleistung des Anbindens geht auch ins Steuerprofil (Audit W-02): hat die Säule
     * schon eine Komponente mit einem Profil OHNE Nennleistung, bekommt es sie sofort - nicht
     * erst beim nächsten Herzschlag ({@link ChargerComponentComposer} zieht dasselbe nach).
     * Ein Profil, das später entsteht, nimmt sie aus dem Ladesäulen-Dokument
     * ({@code ConsumerService.ensureProfile}). Eine gepflegte Nennleistung bleibt stehen.
     */
    private void nennleistungInsProfil(UUID siteId, Double ratedKw) {
        ConsumerRepository c = consumers;
        if (c == null || ratedKw == null || !(ratedKw > 0)) {
            return;
        }
        int n = c.ladepunktNennleistungNachziehen(siteId, null);
        if (n > 0) {
            log.info("Nennleistung für {} Ladepunkt-Profil(e) der Anlage {} beim Anbinden übernommen",
                    n, siteId);
        }
    }

    /**
     * Die OCPP-Freigabe beim Anbinden (Audit W-01): Wer eine Säule anbindet, will, dass
     * VoltPilot sie regelt. Die Box schreibt Ladegrenzen aber nur mit der Freigabe
     * {@code ocpp_control.enabled} oder ihrem eigenen {@code VP_CONSUMER_CONTROL_ENABLED}
     * (Vorgabe false) - und die Freigabe entstand bisher nur im Technik-Panel. Ohne sie lädt
     * das Auto immer sofort mit voller Leistung, während das Portal „Nur Sonne" zeigt.
     *
     * <p>Sie entsteht hier nur, solange niemand entschieden hat: ohne Dokument ein freies
     * (Karten frei, keine Verdrahtung, keine Grenzen - genau das Verhalten ohne Dokument)
     * mit {@code enabled=true}; ein Dokument ohne {@code enabled} bekommt es mit der nächsten
     * Revision. Ein ausdrückliches {@code enabled} - auch das {@code false} des
     * Technik-Panels - bleibt stehen. Idempotent: das zweite Anbinden ändert nichts.
     * Zugestellt wird mit dem Ladepark-Dokument des Anbindens ({@link #push}).
     *
     * <p>⚠ Nie werfend: das Anbinden selbst zählt; scheitert die Freigabe (eine
     * gleichzeitige Änderung im Technik-Panel), bleibt sie dort zu setzen.
     */
    private void ocppFreigabeBeimAnbinden(UUID tenantId, UUID siteId, String actor) {
        try {
            String raw = configs.ocppControl(siteId);
            ObjectNode next;
            if (raw == null) {
                next = JSON.createObjectNode();
                next.put("revision", 0);
                next.putObject("authorization").put("mode", "free").putArray("allowed_tags");
                next.putArray("electrical");
                next.putArray("phase_limits_a");
                next.putArray("limits");
            } else {
                JsonNode current = JSON.readTree(raw);
                if (current.hasNonNull("enabled")) {
                    return;
                }
                next = (ObjectNode) current.deepCopy();
            }
            long expected = next.path("revision").asLong(0);
            next.put("revision", expected + 1);
            next.put("enabled", true);
            OCPP_CONTROL.validate(next);
            if (!configs.saveOcppControl(tenantId, siteId, next.toString(), expected, actor)) {
                log.warn("OCPP-Freigabe der Anlage {} beim Anbinden nicht gesetzt: gleichzeitig geändert",
                        siteId);
                return;
            }
            log.info("OCPP-Freigabe der Anlage {} beim Anbinden gesetzt (Revision {})", siteId,
                    expected + 1);
        } catch (JsonProcessingException | IllegalArgumentException | ClassCastException e) {
            log.warn("OCPP-Freigabe der Anlage {} beim Anbinden nicht gesetzt: {}", siteId,
                    e.getMessage());
        }
    }

    /**
     * Nimmt EINE Ladesäule aus der Allowlist (Captain-Order 24.08.2026:
     * „Ebenso will ich die möglichkeit haben eingebene kennungen zu löschen").
     *
     * <p><b>⚠ Die Rücknahme ist ein GRABSTEIN, kein Löschen.</b> Das retained
     * Dokument wird als Ganzes ersetzt, also würde eine Kennung nur wegzulassen
     * von einer Box, die gerade offline war, nie gesehen ({@code charge_points}
     * fügt nur hinzu). Sie wird deshalb dauerhaft geführt und in JEDEM folgenden
     * Dokument genannt, bis sie wieder eingetragen wird.
     *
     * <p><b>Die Folge am Gerät</b>, und sie steht wörtlich so im
     * Rückfrage-Dialog beider Flächen: die Säule wird getrennt und ein
     * Wiederverbinden abgewiesen. Ihr zuletzt hinterlegtes Sicherheitsprofil
     * behält sie - es liegt IN der Säule -, ein laufender Ladevorgang endet
     * dadurch also nicht, er fällt auf dieses Profil zurück.
     *
     * <p><b>⚠ Die GEMELDETE ZEILE ist nicht dieselbe Frage wie die Allowlist</b>
     * (vp-ladesaeule-entfernen): Aufbau und Ladesäulen-Seite lesen das ECHO der
     * Box ({@code DeviceChargerStatusRepository}), nicht {@code chargePoints}.
     * Eine schon zurückgenommene Kennung (zweiter Klick auf denselben Grabstein)
     * und eine, die die Box nur gemeldet hat, ohne je eingetragen gewesen zu
     * sein, führen deshalb BEIDE keinen aktiven Allowlist-Eintrag mehr - aber
     * ihre Zeile kann trotzdem noch stehen, als Geist, der nie verschwindet
     * (die Box meldet eine abgewiesene Wiederverbindung gar nicht erst, also
     * räumt kein künftiger Herzschlag sie weg). Diese Rücknahme ist deshalb
     * idempotent UND räumt die Zeile mit auf: ein 404 bleibt ausschließlich der
     * Kennung vorbehalten, die WEDER je zugelassen war NOCH je eine Zeile hatte
     * - nie ein stiller Erfolg über etwas, das es nirgends gab.
     */
    @Transactional
    public ChargingConfigDto remove(UUID siteId, String chargePointId, String actor) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        String id = chargePointId == null ? "" : chargePointId.trim();
        boolean warZugelassen = configs.removeChargePoint(siteId, id, actor);
        List<UUID> komponenten = chargers.entityIdsOf(siteId, id);
        Optional<String[]> wallbox = chargers.identityOf(siteId, id);
        boolean hatteZeile = chargers.deleteChargePoint(siteId, id);
        if (!warZugelassen && !hatteZeile) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "Diese Anlage führt keine eingetragene Ladepunkt-Kennung \"" + id + "\".");
        }
        verdrahtungMitnehmen(tenantId, siteId, id, wallbox, actor);
        komponentenAbbauen(siteId, id, komponenten);
        ChargingConfigDto saved = configs.forSite(siteId);
        push(tenantId, siteId, saved);
        return saved;
    }

    /**
     * „Ja, übernehmen“ (VOE-261): die Kennung {@code neu}, die an einer Box der Anlage anklopft, ist die
     * vorhandene Wallbox {@code alt} unter anderem Namen. Die Wallbox behält Komponente (Name, Verlauf,
     * Steuerprofil), Verdrahtung und Einstellungen; die Kennung {@code alt} wird zurückgenommen, {@code neu}
     * zugelassen. Beim ersten Melden bindet der Zuhörer {@code neu} an die Komponente der alten - es entsteht
     * keine neue Gerätekennung.
     *
     * <p>⚠ Nur eine Kennung, die JETZT anklopft: sonst könnte jeder Aufruf eine beliebige Kennung zulassen, und
     * die Allowlist bliebe nicht die Allowlist. Mandant und Anlage kommen aus dem Anmeldekontext, nie aus dem Rumpf.
     */
    @Transactional
    public ChargingConfigDto kennungUebernehmen(UUID siteId, String vorhandene, String klopfende, String actor) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        String alt = vorhandene == null ? "" : vorhandene.trim();
        String neu = klopfende == null ? "" : klopfende.trim();
        if (!CHARGE_POINT_ID.matcher(neu).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Die Ladepunkt-Kennung darf nur Buchstaben, Ziffern, Punkt, Bindestrich und Unterstrich "
                            + "enthalten (höchstens 64 Zeichen).");
        }
        if (alt.equals(neu)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Die anklopfende Kennung ist schon die der Wallbox.");
        }
        List<ChargingConfigDto.AllowedChargePointDto> eingetragen = configs.allowlist(siteId);
        ChargingConfigDto.AllowedChargePointDto vorhanden = eingetragen.stream()
                .filter(c -> c.chargePointId().equals(alt)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "Diese Anlage führt keine eingetragene Wallbox \"" + alt + "\"."));
        if (eingetragen.stream().anyMatch(c -> c.chargePointId().equals(neu))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Die Kennung \"" + neu + "\" ist schon eine eingetragene Wallbox dieser Anlage.");
        }
        UUID klopftAnBox = boxMitAnklopfenderKennung(siteId, tenantId, neu);
        if (klopftAnBox == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Die Kennung \"" + neu + "\" klopft gerade an keiner Box dieser Anlage an. Wenn die Wallbox "
                            + "sich neu meldet, erscheint sie wieder - dann übernehmen Sie sie.");
        }
        // Dieselben Regeln wie beim Anbinden (eine Box für Ladepunkte, Verbund, Schreibrecht der Box).
        UUID zielBox = zielBoxFuerAnbinden(siteId, klopftAnBox);
        // Nach einem Boxtausch hat die alte Kennung je Box eine Komponente: die der installierten Box, die Laden zeigt.
        UUID komponente = chargers.entityIdAmInstalliertenBox(siteId, alt)
                .orElseGet(() -> chargers.entityIdsOf(siteId, alt).stream().findFirst().orElse(null));
        // Jede installierte Box, die die alte Kennung meldete, muss ihre Rücknahme hören, sonst meldet sie sie weiter.
        Set<UUID> empfaenger = new java.util.LinkedHashSet<>(List.of(zielBox));
        List<UUID> installiert = configs.deviceIds(siteId);
        chargers.deviceIdsOf(siteId, alt).stream().filter(installiert::contains).forEach(empfaenger::add);
        configs.admitChargePoint(tenantId, siteId, neu, vorhanden.label(), vorhanden.ratedKw(),
                vorhanden.connectors(), vorhanden.source(), vorhanden.minKw(), vorhanden.connection(), actor);
        configs.kennungUebernehmen(siteId, alt, neu, komponente);
        verdrahtungUmziehen(tenantId, siteId, alt, neu, actor);
        configs.removeChargePoint(siteId, alt, actor);
        chargers.deleteChargePoint(siteId, alt);
        ChargingConfigDto saved = configs.forSite(siteId);
        Optional<Verteilung> jeBox = verteilung(siteId);
        if (jeBox.isPresent()) {
            pushJeBox(tenantId, siteId, saved, jeBox.get(), jeBox(siteId, jeBox.get(), Map.entry(zielBox, neu)),
                    empfaenger);
        } else {
            push(tenantId, siteId, saved, List.copyOf(empfaenger));
        }
        log.info("Wallbox {} der Anlage {} heißt jetzt {} (Komponente {})", alt, siteId, neu, komponente);
        return saved;
    }

    private UUID boxMitAnklopfenderKennung(UUID siteId, UUID tenantId, String kennung) {
        KlopftAnSpeicher speicher = klopftAn;
        if (speicher == null) {
            return null;
        }
        Instant jetzt = uhr.instant();
        for (UUID box : configs.deviceIds(siteId)) {
            List<KlopftAn.Eintrag> liste = speicher.lesen(tenantId, box, List.of(), jetzt);
            if (liste != null && liste.stream().anyMatch(e -> e.chargePointId().equals(kennung))) {
                return box;
            }
        }
        return null;
    }

    /** Verdrahtung und Begrenzungen wechseln mit der Wallbox auf die neue Kennung; sonst bliebe sie unverdrahtet. */
    private void verdrahtungUmziehen(UUID tenantId, UUID siteId, String alt, String neu, String actor) {
        java.util.concurrent.atomic.AtomicBoolean zuVerschieben = new java.util.concurrent.atomic.AtomicBoolean();
        boolean gespeichert = ocppControlAendern(tenantId, siteId, actor, doc -> {
            List<ObjectNode> elektrik = new ArrayList<>();
            for (JsonNode e : doc.path("electrical")) {
                if (alt.equals(e.path("charge_point_id").asText())) {
                    elektrik.add(((ObjectNode) e.deepCopy()).put("charge_point_id", neu));
                }
            }
            List<ObjectNode> grenzen = new ArrayList<>();
            for (JsonNode l : doc.path("limits")) {
                if (alt.equals(l.path("charge_point_id").asText())) {
                    grenzen.add(((ObjectNode) l.deepCopy()).put("charge_point_id", neu));
                }
            }
            if (elektrik.isEmpty() && grenzen.isEmpty()) {
                return false;
            }
            zuVerschieben.set(true);
            OcppWiring.strip(doc, alt);
            if (!elektrik.isEmpty() && !OcppWiring.hasWiring(doc, neu)) {
                OcppWiring.put(doc, neu, elektrik);
            }
            grenzen.forEach(g -> doc.withArray("limits").add(g));
            return true;
        });
        // Scheiterte das Speichern, bliebe die Wallbox ohne Verdrahtung: dann gilt die ganze Übernahme nicht.
        if (zuVerschieben.get() && !gespeichert) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Die OCPP-Einstellungen wurden gleichzeitig geändert - bitte noch einmal übernehmen.");
        }
    }

    /** Per Setter, damit Einzeltests den Dienst unverändert bauen. */
    @Autowired(required = false)
    void klopftAnLesen(KlopftAnSpeicher klopftAn) {
        this.klopftAn = klopftAn;
    }

    private volatile KlopftAnSpeicher klopftAn;

    /**
     * Die Verdrahtung gehört zur WALLBOX, nicht zur Kennung (Audit VOE-258 S1): mit der Säule geht ihre
     * Verdrahtung aus dem Steuerdokument - sonst bliebe sie für immer an einer Kennung, die es nicht mehr gibt,
     * und sie sperrte die nächste Revision. Kannte die Box Hersteller und Seriennummer der Säule,
     * merkt sich der Grabstein die Verdrahtung für genau diese Wallbox ({@link #verdrahtungUebernehmen}).
     *
     * <p>Das Dokument reist mit dem Push der Rücknahme.
     */
    private void verdrahtungMitnehmen(UUID tenantId, UUID siteId, String id, Optional<String[]> wallbox,
            String actor) {
        java.util.concurrent.atomic.AtomicReference<ObjectNode> memory = new java.util.concurrent.atomic.AtomicReference<>();
        boolean geaendert = ocppControlAendern(tenantId, siteId, actor, doc -> {
            ObjectNode m = OcppWiring.remove(doc, id);
            memory.set(m);
            return m != null;
        });
        if (geaendert && memory.get() != null && wallbox.isPresent()) {
            configs.merkeVerdrahtung(siteId, id, wallbox.get()[0], wallbox.get()[1], memory.get().toString());
        }
    }

    /**
     * Ändert das Steuerdokument der Anlage mit Revisionsprüfung (einmal wiederholt, wenn gleichzeitig jemand
     * schrieb). Existiert keins, gibt es nichts zu ändern - {@code change} bekommt dann das leere Dokument und
     * schreibt nur, wenn es etwas ergänzt.
     *
     * @return ob gespeichert wurde
     */
    private boolean ocppControlAendern(UUID tenantId, UUID siteId, String actor,
            java.util.function.Predicate<ObjectNode> change) {
        for (int versuch = 0; versuch < 2; versuch++) {
            try {
                String raw = configs.ocppControl(siteId);
                ObjectNode doc = raw == null ? OcppWiring.emptyDocument() : (ObjectNode) JSON.readTree(raw);
                long expected = doc.path("revision").asLong(0);
                boolean geaendert = change.test(doc);
                // Zeilen entfernter Säulen bleiben nie liegen (auch nicht aus der Zeit vor dieser Regel): sie
                // würden sonst jede nächste Revision für Säulen sperren, die es nicht mehr gibt.
                for (String entfernt : configs.removedChargePointIds(siteId)) {
                    geaendert |= OcppWiring.strip(doc, entfernt);
                }
                if (!geaendert) {
                    return false;
                }
                doc.put("revision", expected + 1);
                OCPP_CONTROL.validate(doc);
                if (configs.saveOcppControl(tenantId, siteId, doc.toString(), expected, actor)) {
                    return true;
                }
            } catch (JsonProcessingException | IllegalArgumentException | ClassCastException e) {
                log.warn("OCPP-Verdrahtung der Anlage {} nicht geändert: {}", siteId, e.getMessage());
                return false;
            }
        }
        log.warn("OCPP-Verdrahtung der Anlage {} nicht geändert: gleichzeitig geändert", siteId);
        return false;
    }

    /**
     * Dieselbe Wallbox unter neuer Kennung (gleicher Hersteller, gleiche Seriennummer) bekommt die Verdrahtung
     * zurück, die ihre alte Kennung hatte - der Kunde beantwortet die Frage nicht ein zweites Mal. Aufgerufen mit
     * jedem Herzschlag; die Antwort auf „gibt es etwas zu übernehmen" kostet eine indizierte Abfrage.
     *
     * <p>⚠ Nur für eine eingetragene Kennung ohne eigene Verdrahtung, und nur bei beiden Angaben (Hersteller UND
     * Seriennummer) und genau diesen Worten: eine andere Seriennummer bekommt nichts. Ein Merker gilt einmal.
     * Nie werfend - der Herzschlag zählt mehr als die Übernahme.
     */
    public void verdrahtungUebernehmen(UUID tenantId, UUID siteId, List<ChargePointRow> gemeldet) {
        try {
            List<ChargingConfigRepository.VerdrahtungsMerker> merker = configs.verdrahtungsMerker(siteId);
            if (merker.isEmpty()) {
                return;
            }
            Set<String> eingetragen = new HashSet<>();
            for (var c : configs.allowlist(siteId)) {
                eingetragen.add(c.chargePointId());
            }
            boolean uebernommen = false;
            for (ChargePointRow row : gemeldet) {
                if (!eingetragen.contains(row.chargePointId()) || blank(row.vendor()) || blank(row.serial())) {
                    continue;
                }
                for (var m : merker) {
                    if (!row.vendor().equals(m.vendor()) || !row.serial().equals(m.serial())) {
                        continue;
                    }
                    ObjectNode gemerkt = (ObjectNode) JSON.readTree(m.wiring());
                    List<ObjectNode> zeilen = new ArrayList<>();
                    for (JsonNode e : gemerkt.path("electrical")) {
                        ObjectNode copy = (ObjectNode) e.deepCopy();
                        copy.put("charge_point_id", row.chargePointId());
                        zeilen.add(copy);
                    }
                    java.util.concurrent.atomic.AtomicBoolean schonDa = new java.util.concurrent.atomic.AtomicBoolean();
                    boolean gespeichert = ocppControlAendern(tenantId, siteId, "wiring-uebernahme", doc -> {
                        if (OcppWiring.hasWiring(doc, row.chargePointId())) {
                            schonDa.set(true);
                            return false;
                        }
                        OcppWiring.put(doc, row.chargePointId(), zeilen);
                        return true;
                    });
                    // Ein Merker ist verbraucht, sobald seine Wallbox Verdrahtung hat - übernommen oder schon eigene.
                    // Scheiterte das Speichern (gleichzeitige Änderung, ungültiges Dokument), bleibt er für den
                    // nächsten Herzschlag stehen.
                    if (!gespeichert && !schonDa.get()) {
                        break;
                    }
                    configs.verdrahtungsMerkerVerbraucht(siteId, m.chargePointId());
                    if (gespeichert) {
                        log.info("Verdrahtung der Wallbox {} (zuvor {}) an Anlage {} übernommen", row.chargePointId(),
                                m.chargePointId(), siteId);
                        uebernommen = true;
                    }
                    break;
                }
            }
            if (uebernommen) {
                pushFor(tenantId, siteId);
            }
        } catch (RuntimeException | JsonProcessingException e) {
            log.warn("Verdrahtung der Anlage {} nicht übernommen: {}", siteId, e.toString());
        }
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    /**
     * Trägt die Verdrahtung einer eingetragenen Säule ein: die Antwort des Kunden auf die EINE Frage des
     * Anbinde-Assistenten (Phasen, Spannung, Höchststrom - alles vorbelegt aus der Nennleistung). Ohne Angaben
     * gilt der Vorschlag: dreiphasig, 230 V, so viel Strom, wie die Nennleistung hergibt.
     *
     * <p>Die Nennleistung bleibt die Decke: ein Höchststrom darüber ist eine benannte Ablehnung.
     */
    @Transactional
    public ChargingConfigDto setWiring(UUID siteId, String chargePointId, OcppWiring.Spec spec, String actor) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        String id = chargePointId == null ? "" : chargePointId.trim();
        var eintrag = configs.allowlist(siteId).stream().filter(c -> c.chargePointId().equals(id)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "Diese Anlage führt keine eingetragene Ladepunkt-Kennung \"" + id + "\"."));
        verdrahtungSetzen(tenantId, siteId, id, eintrag.connectors() == null ? 1 : eintrag.connectors(),
                eintrag.ratedKw(), spec, actor);
        ChargingConfigDto saved = configs.forSite(siteId);
        pushFor(tenantId, siteId);
        return saved;
    }

    private void verdrahtungSetzen(UUID tenantId, UUID siteId, String id, int connectors, Double ratedKw,
            OcppWiring.Spec spec, String actor) {
        List<ObjectNode> zeilen;
        try {
            zeilen = OcppWiring.entries(id, connectors, ratedKw, spec);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
        boolean ok = ocppControlAendern(tenantId, siteId, actor, doc -> {
            OcppWiring.put(doc, id, zeilen);
            return true;
        });
        if (!ok) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Die OCPP-Einstellungen wurden zwischenzeitlich geändert. Bitte neu laden.");
        }
    }

    /**
     * Die Komponenten der zurückgenommenen Säule gehen mit ihrer Zeile (vp-ladepunkte-doppelt): sonst
     * stünde unter Steuerung › Laden ein Ladepunkt, den der Aufbau nicht mehr zeigt, und ein erneutes
     * Eintragen legte daneben einen zweiten an.
     *
     * <p>Nur eine Komponente, die danach KEINE gemeldete Säule mehr trägt; jede in ihrem eigenen
     * Sicherungspunkt ({@link LadepunktKomponenteAbbau}). Was dort abgelehnt wird (Beleg eines
     * Berichtsstands, Zählerbaum), bleibt gespeichert - die Rücknahme der Kennung gilt trotzdem.
     */
    private void komponentenAbbauen(UUID siteId, String chargePointId, List<UUID> komponenten) {
        LadepunktKomponenteAbbau abbau = komponentenAbbau;
        if (abbau == null) {
            return;
        }
        for (UUID entityId : komponenten) {
            if (chargers.isBound(entityId)) {
                continue;
            }
            try {
                if (abbau.entferne(siteId, entityId)) {
                    log.info("Komponente {} der zurückgenommenen Säule {} an Anlage {} entfernt",
                            entityId, chargePointId, siteId);
                }
            } catch (RuntimeException e) {
                log.info("Komponente {} der zurückgenommenen Säule {} an Anlage {} bleibt gespeichert: {}",
                        entityId, chargePointId, siteId, e.toString());
            }
        }
    }

    /**
     * Die Vorrang-Liste, gesäubert: Leerzeichen weg, Duplikate weg,
     * Reihenfolge stabil. Eine unbekannte ChargePointId wird ABGELEHNT statt
     * still gespeichert - sie wäre ein Vorrang für eine Säule, die es nicht
     * gibt, und niemand fände den Tippfehler je wieder.
     */
    private List<String> clean(UUID siteId, List<String> raw) {
        Set<String> known = new LinkedHashSet<>();
        for (var c : chargers.forSite(siteId).chargers()) {
            known.add(c.chargePointId());
        }
        List<String> out = new ArrayList<>();
        for (String id : raw) {
            String v = id == null ? "" : id.trim();
            if (v.isEmpty() || out.contains(v)) {
                continue;
            }
            if (!known.contains(v)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Diese Anlage kennt keine Ladesäule \"" + v + "\". Vorrang lässt sich "
                                + "nur für eine Säule vergeben, die sich schon gemeldet hat.");
            }
            out.add(v);
        }
        return out;
    }

    /**
     * Setzt die STEUERART einer eingetragenen Säule (P5, Steuerart je
     * Ladepunkt).
     *
     * <p><b>⚠ Sie ändert KEINE Grenze.</b> Die Quelle sagt, WOHER der Ladestrom
     * dieser Säule kommen soll; die physische Bahn (Anschlussgrenze,
     * Sicherheitsabstand, §14a) bindet sie unverändert - die zwei komponieren
     * most-restrictive-wins, und keine kann die andere aufweichen.
     *
     * <p><b>⚠ Der ANLAGEN-STANDARD bleibt daneben stehen</b>
     * ({@code surplus_policy}): eine Säule OHNE eigene Wahl folgt ihm weiter.
     * Beides zu verschmelzen hiesse, eine Wahl für alle zu treffen.
     *
     * <p>Eine Kennung, die diese Anlage nicht (mehr) führt, ist ein 404 - das
     * Eintragen ist eine eigene, bewusste Handlung ({@link #admit}), keine
     * Nebenwirkung des Steuerart-Dialogs.
     */
    @Transactional
    public ChargingConfigDto setChargePointSource(UUID siteId, String chargePointId, String source,
            Double minKw) {
        return setChargePointSource(siteId, chargePointId, source, minKw, null);
    }

    /**
     * Wie {@link #setChargePointSource(UUID, String, String, Double)}, mit
     * „Sonne + Speicher" ({@code storageRelease}). Das Flag reist MIT der Quelle:
     * eine neue Quelle ohne Angabe setzt es zurueck - sonst lebte eine alte
     * Speicherfreigabe still unter einer Wahl weiter, die sie nie hatte. Neben
     * einer anderen Bahn als {@code nur_sonne} ist es nie wahr.
     */
    @Transactional
    public ChargingConfigDto setChargePointSource(UUID siteId, String chargePointId, String source,
            Double minKw, Boolean storageRelease) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        String id = chargePointId == null ? "" : chargePointId.trim();
        String src = pruefeQuelle(source);
        pruefeMindestleistung(minKw);
        if (src == null && minKw == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Es wurde weder eine Quelle noch eine Mindestleistung angegeben.");
        }
        Boolean release = storageRelease;
        if (src != null) {
            release = Boolean.TRUE.equals(release)
                    && SteuerartProjektion.POLICY_NUR_SONNE.equals(src);
        }
        if (!configs.saveChargePointSource(siteId, id, src, minKw, release)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "Diese Anlage führt keine eingetragene Ladepunkt-Kennung \"" + id + "\".");
        }
        ChargingConfigDto saved = configs.forSite(siteId);
        push(tenantId, siteId, saved);
        return saved;
    }

    /**
     * Setzt die Reserve von „Sonne + Speicher" (06.10.2026) - der KUNDE
     * entscheidet, wie vorsichtig die Untergrenze seines Speichers ist.
     *
     * <p>{@code null} heisst „keine eigene Angabe" und die Vorgabe des
     * Optimierers gilt ({@link ChargingConfigDto#STORAGE_RELEASE_RESERVE_STANDARD_KWH}).
     * Die Zahl reist NICHT zur Box: der Optimierer rechnet mit ihr die
     * Untergrenze, die der Fahrplan mitbringt - deshalb kein Push.
     */
    @Transactional
    public ChargingConfigDto setStorageReleaseReserve(UUID siteId, Double reserveKwh, String actor) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        if (reserveKwh != null && (reserveKwh.isNaN() || reserveKwh.isInfinite()
                || reserveKwh < 0 || reserveKwh > MAX_STORAGE_RELEASE_RESERVE_KWH)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Die Reserve muss zwischen 0 und " + (int) MAX_STORAGE_RELEASE_RESERVE_KWH
                    + " kWh liegen.");
        }
        configs.saveStorageReleaseReserve(tenantId, siteId, reserveKwh, actor);
        return configs.forSite(siteId);
    }

    /** Hoechste Reserve - dieselbe Grenze wie storage_release.MAX_RESERVE_KWH und der CHECK. */
    static final double MAX_STORAGE_RELEASE_RESERVE_KWH = 100.0;

    /**
     * Setzt den Ladepark-RAHMEN (P5/E10).
     *
     * <p><b>⚠ Der Rahmen ist ADMIN-Ware, und das ist eine Entscheidung mit
     * Begründung</b> (Konzept E10): Sicherheitsabstand, Mindestleistung und die
     * höchste bekannte Gebäudelast sind Auslegungs-Zahlen des Anschlusses, die
     * VoltPilot beim Einrichten misst - der Kunde LIEST sie (bis P5 konnte er
     * das nicht einmal), geschrieben werden sie von uns. Die EINE Zahl, die ihm
     * gehört, bleibt die Anschlussgrenze ({@link #save}).
     *
     * <p>Die Plausibilität prüft am Ende die BOX ({@code lastmgmt.Settings.Apply}) -
     * sie kennt ihre Säulen, ihre Stecker und ihre gemessene Gebäudelast. Hier
     * stehen nur die Grenzen, die einen Tippfehler abfangen.
     */
    @Transactional
    public ChargingConfigDto saveFrame(UUID siteId, ChargingConfigDto.LadeparkRahmenDto frame,
            String actor) {
        requireSite(siteId);
        UUID tenantId = TenantContext.get();
        if (frame == null || frame.leer()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Es wurde kein einziger Rahmen-Wert angegeben.");
        }
        pruefeSpanne("Die Hausreserve", frame.houseReserveKw(), 0, MAX_GRID_LIMIT_KW);
        pruefeSpanne("Der Sicherheitsabstand", frame.marginPct(), 0, 50);
        pruefeSpanne("Die Mindestleistung", frame.minPowerKw(), 0, MAX_RATED_KW);
        pruefeSpanne("Die höchste Gebäudelast", frame.maxHouseLoadKw(), 0, MAX_GRID_LIMIT_KW);
        if (frame.rotationMinutes() != null
                && (frame.rotationMinutes() < 1 || frame.rotationMinutes() > 240)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Der Wechsel-Takt muss zwischen 1 und 240 Minuten liegen.");
        }
        configs.saveFrame(tenantId, siteId, frame, actor);
        ChargingConfigDto saved = configs.forSite(siteId);
        push(tenantId, siteId, saved);
        return saved;
    }

    /**
     * Das Quellen-Wort einer SÄULE. null bleibt null („dazu sagt das Portal
     * nichts"), ein unbekanntes Wort ist eine BENANNTE Ablehnung - nie ein
     * stiller Rückfall auf „schnell": das wäre eine Netzstrom-Freigabe, die der
     * Kunde nie erteilt hat.
     */
    private String pruefeQuelle(String source) {
        if (source == null || source.isBlank()) {
            return null;
        }
        String v = source.trim();
        if (!POLICIES.contains(v)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Unbekannte Quelle \"" + v + "\". Möglich sind „Nur Sonnenstrom\", "
                            + "„Sonne zuerst\" und „Schnell laden\".");
        }
        return v;
    }

    private void pruefeMindestleistung(Double minKw) {
        pruefeSpanne("Die Mindestleistung", minKw, 0, MAX_RATED_KW);
    }

    private void pruefeSpanne(String was, Double v, double min, double max) {
        if (v == null) {
            return;
        }
        if (v.isNaN() || v < min || v > max) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    was + " muss zwischen " + (long) min + " und " + (long) max + " liegen.");
        }
    }

    private void requireSite(UUID siteId) {
        geltungsbereich.requireSite(siteId);
    }
}
