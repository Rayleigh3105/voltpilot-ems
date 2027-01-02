package com.voltpilot.api.components;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.entities.EntityObservedRepository;
import com.voltpilot.api.entities.EntityRegistryRepository;
import com.voltpilot.api.entities.EntityRegistryRepository.EntityRow;
import com.voltpilot.api.entities.EntityRegistryService;
import com.voltpilot.api.entities.EntityTypeCatalog;
import com.voltpilot.api.geraetesuche.GeraetesucheHerkunft;
import com.voltpilot.api.probe.ProbeResult;
import com.voltpilot.api.repo.AssetRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.repo.MeasurementPointRepository;
import com.voltpilot.api.repo.RegisterWriteEventRepository;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.templates.BuiltinComponentTemplates;
import com.voltpilot.api.templates.ComponentTemplateRepository;
import com.voltpilot.api.templates.Geraeteprofil;
import com.voltpilot.api.templates.VorlagenFreigabe;
import com.voltpilot.api.templates.WallboxDatenblatt;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.ProtokollAkteur;
import com.voltpilot.api.uems.QuelleEinstellungService;
import com.voltpilot.api.web.dto.ComponentDefinitionDto;
import com.voltpilot.api.web.dto.ComponentMatchDto;
import com.voltpilot.api.web.dto.GeraetesucheBezug;
import com.voltpilot.api.web.dto.ComponentTemplateDto;
import com.voltpilot.api.web.dto.ComponentActivationStatusDto;
import com.voltpilot.api.web.dto.SaveComponentRequest;
import com.voltpilot.api.web.dto.SiteComponentsDto;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Der EINE Anlege-Weg, serverseitig (Einheitsmodell Stufe 1, Konzept
 * vp-komponenten-einheit-h2 Teil 4): eine Komponente entsteht aus einer VORLAGE
 * plus ihrer Verbindung, bekommt eine ROLLE, und wird versioniert gespeichert.
 *
 * <p>Die Regeln, die hier und nur hier leben - jede einzelne, weil ihr Fehlen
 * eine belegte Fehlerklasse wäre:
 *
 * <ul>
 *   <li><b>Nur auf einer portal-verwalteten Anlage.</b> Auf einer Bestandsanlage
 *       (box-verwaltet, Stufe 2) würde ein gespeichertes Soll NIE wirken - ein
 *       Speichern, das folgenlos bleibt, ist schlimmer als eine ehrliche
 *       Ablehnung, die sagt, wo es heute geht.</li>
 *   <li><b>Verbindungstest-PFLICHT.</b> Das Soll IST seit dieser Stufe der
 *       Lesepfad; ein Tippfehler in der IP macht die Anlage blind. Genau diese
 *       Klasse fängt ein Test ab, also gibt es kein Blind-Soll
 *       ({@link ComponentConnectionReceipts}).</li>
 *   <li><b>Höchstens EIN Netz-Zähler je Anlage.</b> Bis heute prüfte das nur das
 *       Frontend der Box ({@code static/sources.js}); ein zweiter Zähler ließe
 *       die Topologie das Netz doppelt zählen.</li>
 *   <li><b>Genau EIN Wechselrichter.</b> Er ist die {@code battery-hybrid}-Zeile
 *       der Anlage - die Auto-Komposition legt sie aus dem Speicher-Stammsatz
 *       an, sonst entsteht sie beim Speichern des Wechselrichters
 *       ({@link KomponierteWechselrichterZeile}); dieser Weg füllt ihre
 *       Anbindung. Ein zweiter wäre auf der Box nicht entscheidbar (der Applier
 *       lehnt ihn dort noch einmal ab).</li>
 *   <li><b>Marke/Modell/Familie/Kommunikationsart kommen aus der VORLAGE</b>,
 *       nie aus dem Rumpf. Ein Client kann damit keine widersprüchliche Anbindung
 *       speichern - dieselbe Garantie, die die Box mit ihrer Katalog-
 *       Normalisierung gibt.</li>
 * </ul>
 *
 * <p>Alles läuft über den RLS-Pfad: eine fremde Anlage ist 404, bevor irgendetwas
 * geschrieben wird, und ein Portal-Admin erreicht jede Anlage über den
 * {@code X-Tenant-Id}-Umschalter wie bei jeder Kunden-Route.
 */
@Service
public class ComponentService {

    /** Die Rollen, die der Assistent anbietet. */
    public static final String ROLE_INVERTER = "inverter";
    public static final String ROLE_ERZEUGER = "pv-generation";
    public static final String ROLE_NETZ = "grid-meter";
    public static final String ROLE_CONSUMER = "consumer";

    private static final Set<String> ROLES =
            Set.of(ROLE_INVERTER, ROLE_ERZEUGER, ROLE_NETZ, ROLE_CONSUMER);

    /** Die Entitätstypen, die zu den vier Rollen gehören. */
    private static final Map<String, String> ROLE_ENTITY_TYPE = Map.of(
            ROLE_INVERTER, "battery-hybrid",
            ROLE_ERZEUGER, "producer",
            ROLE_NETZ, "grid-meter",
            ROLE_CONSUMER, "generic-load");

    /** Der Gerätetyp der Vorlage für ein I/O-Modul (Katalog-Dimension der Box). */
    static final String DEVICE_TYPE_IO_MODULE = "io_module";
    /** Der Entitätstyp eines I/O-Moduls (entitytypes/catalog.json). */
    public static final String ENTITY_TYPE_IO_MODULE = "io-module";

    /**
     * Der Entitätstyp, den eine Komponente dieser Rolle aus DIESER Vorlage
     * bekommt. Ein I/O-Modul ist ein Gerät der Verbraucher-Seite, aber selbst
     * kein Verbraucher: es liest Zustände und wird nie gesteuert - seine
     * Ausgänge schalten eigene, an je einen Kanal gebundene Verbraucher. Als
     * {@code generic-load} angelegt, böte es die Steuerart an und bekäme
     * Befehle, die kein Treiber ausführen kann.
     */
    static String entityTypeFor(String role, ComponentTemplateDto template) {
        if (ROLE_CONSUMER.equals(role) && template != null
                && DEVICE_TYPE_IO_MODULE.equals(template.deviceType())) {
            return ENTITY_TYPE_IO_MODULE;
        }
        // Ein Zähler auf der Verbraucher-Seite ist ein UNTERZÄHLER (eine Unterverteilung, eine Halle):
        // er misst einen Teil des Hauses und wird nie geschaltet. Als generic-load („Steuerbare Last")
        // hieß er im Portal „Schaltbar per Regel" (Schramm „Zuhause", 07.11.2026; Konzept
        // vp-unterzaehler-anzeige C1).
        if (ROLE_CONSUMER.equals(role) && template != null
                && ComponentDefaults.DEVICE_TYPE_METER.equals(template.deviceType())) {
            return ComponentDefaults.TYPE_SUB_METER;
        }
        return ROLE_ENTITY_TYPE.get(role);
    }

    private static final String SOURCE_KIND_BUILTIN = "builtin";
    private static final String SOURCE_KIND_CERTIFIED = "certified";

    private final Geltungsbereich geltungsbereich;
    private final MeasurementPointRepository points;
    private final EntityRegistryRepository entityRepo;
    /** Nur zum LESEN, was die Box gerade meldet - die Übernahme-Regel braucht es. */
    private final EntityObservedRepository observed;
    private final EntityRegistryService entityRegistry;
    private final ComponentDefinitionRepository definitions;
    private final ComponentApplyRepository applyState;
    private final ComponentTemplateRepository templates;
    private final ComponentConnectionReceipts receipts;
    private final AssetRepository assets;
    private final ComponentActivationOutboxService activationOutbox;
    private final DeviceRepository deviceTopology;
    private final EntityTypeCatalog entityTypes;
    private final QuelleEinstellungService einstellungen;
    private final ZaehlerbaumService zaehlerbaum;
    private final KomponenteHaengtAnRepository haengtAnRepo;
    /**
     * Die Herkunft aus der Gerätesuche (Folgepaket vp-gs-folge-herkunft). Optional, damit die Tests, die diesen
     * Dienst von Hand bauen, unverändert bleiben; im Kontext ist sie immer da.
     */
    private GeraetesucheHerkunft geraetesuche;
    private final ObjectMapper mapper = new ObjectMapper();

    public ComponentService(Geltungsbereich geltungsbereich, MeasurementPointRepository points,
            EntityRegistryRepository entityRepo, EntityRegistryService entityRegistry,
            ComponentDefinitionRepository definitions, ComponentApplyRepository applyState,
            ComponentTemplateRepository templates, ComponentConnectionReceipts receipts,
            AssetRepository assets, EntityObservedRepository observed,
            ComponentActivationOutboxService activationOutbox, DeviceRepository deviceTopology,
            EntityTypeCatalog entityTypes, QuelleEinstellungService einstellungen,
            ZaehlerbaumService zaehlerbaum, KomponenteHaengtAnRepository haengtAnRepo) {
        this.geltungsbereich = geltungsbereich;
        this.points = points;
        this.entityRepo = entityRepo;
        this.observed = observed;
        this.entityRegistry = entityRegistry;
        this.definitions = definitions;
        this.applyState = applyState;
        this.templates = templates;
        this.receipts = receipts;
        this.assets = assets;
        this.activationOutbox = activationOutbox;
        this.deviceTopology = deviceTopology;
        this.entityTypes = entityTypes;
        this.einstellungen = einstellungen;
        this.zaehlerbaum = zaehlerbaum;
        this.haengtAnRepo = haengtAnRepo;
    }

    @Autowired(required = false)
    void setGeraetesucheHerkunft(GeraetesucheHerkunft geraetesuche) {
        this.geraetesuche = geraetesuche;
    }

    /** Heizstab V1, Paket 3: ein Heizstab als EIN Gerät über die Ausgänge eines Shelly. */
    private com.voltpilot.api.consumers.HeizstabGeraet heizstab;

    @Autowired(required = false)
    void setHeizstabGeraet(com.voltpilot.api.consumers.HeizstabGeraet heizstab) {
        this.heizstab = heizstab;
    }

    /** Die Kommunikation eines Deye am Modbus TCP seines Datenloggers (eigene Vorlage je Deye-Modell). */
    static final String DEYE_MODBUS_TCP = "deye_modbus_tcp";

    private com.voltpilot.api.entities.LeadDeviceService leadDevices;
    private com.voltpilot.api.uems.BoxFaehigkeiten faehigkeiten;

    @Autowired(required = false)
    void setBoxFaehigkeiten(com.voltpilot.api.entities.LeadDeviceService leadDevices,
            com.voltpilot.api.uems.BoxFaehigkeiten faehigkeiten) {
        this.leadDevices = leadDevices;
        this.faehigkeiten = faehigkeiten;
    }

    /**
     * Einen Deye über das Modbus TCP seines Datenloggers bekommt nur eine Box, die diesen Weg liest (Fähigkeit
     * {@code deye_modbus_tcp}, nur der Go-Kern): eine ältere Box fiele auf den Solarman-Weg zurück und lehnte die
     * Anlage ohne Logger-Seriennummer ab, die Docker-Box liest den Weg nicht.
     */
    private void requireBoxKannWeg(UUID siteId, ComponentTemplateDto template) {
        String faehigkeit = faehigkeitFuer(template.communication());
        if (faehigkeit == null) {
            return;
        }
        UUID box = leadDevices == null ? null : leadDevices.fuehrendeBox(siteId).box();
        requireBoxKannWeg(template.communication(), box,
                b -> faehigkeiten != null && faehigkeiten.kann(b, faehigkeit));
    }

    /** Die Regel ohne Datenbank: ohne führende Box oder ohne die Fähigkeit 409. */
    static void requireBoxKannWeg(String communication, UUID box, java.util.function.Predicate<UUID> kann) {
        if (faehigkeitFuer(communication) == null) {
            return;
        }
        if (box == null || !kann.test(box)) {
            if (Geraeteprofil.COMMUNICATION.equals(communication)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Die Box dieser Anlage liest dieses Gerät noch nicht. Bitte erst die Box aktualisieren.");
            }
            if (ComponentDefaults.SMA_EMETER.equals(communication)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Die Box dieser Anlage liest diesen Zähler noch nicht. Bitte erst die Box aktualisieren.");
            }
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Die Box dieser Anlage liest einen Deye über das Modbus TCP seines Datenloggers noch nicht "
                            + "(Fähigkeit deye_modbus_tcp fehlt). Bitte erst die Box aktualisieren - oder den Deye "
                            + "über Solarman V5 oder RS485 anbinden.");
        }
    }

    /** Das Wort, das die Box für diesen Anbindungsweg melden muss; {@code null} = jede Box liest ihn. */
    private static String faehigkeitFuer(String communication) {
        if (DEYE_MODBUS_TCP.equals(communication) || ComponentDefaults.SMA_EMETER.equals(communication)) {
            return communication;
        }
        return Geraeteprofil.COMMUNICATION.equals(communication) ? Geraeteprofil.FAEHIGKEIT : null;
    }

    /** Ob dieses Anlegen einen Heizstab über eine Ausgangsmenge meint - und das prüfen. */
    private boolean heizstabAnlegen(UUID siteId, String role, SaveComponentRequest req,
            ComponentTemplateDto template) {
        if (!com.voltpilot.api.consumers.HeizstabGeraet.gemeint(req.consumerType())) {
            if (req.consumerType() != null && !req.consumerType().isBlank()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unbekannte Verbraucherart.");
            }
            return false;
        }
        if (!ROLE_CONSUMER.equals(role)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Ein Heizstab ist ein Verbraucher.");
        }
        if (heizstab == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Ein Heizstab lässt sich derzeit nicht anlegen.");
        }
        heizstab.pruefe(siteId, null, template.communication(),
                req.connection() == null ? Map.of() : req.connection());
        return true;
    }

    /**
     * Der Satz, mit dem das Anlegen eines einzelnen Schaltausgangs abgelehnt wird.
     * Er nennt den Ausweg, nicht nur die Sperre.
     */
    static final String SCHALTER_OHNE_ROLLE = "Ein einzelner Schaltausgang lässt sich nicht als "
            + "eigenes Gerät anlegen: die VoltPilot-Box kann ihm keine Rolle in der Anlage zuordnen "
            + "und würde ihn nicht anwenden. Einen Heizstab legen Sie über „Geräte suchen“ an "
            + "(alle Ausgänge zusammen).";

    /**
     * Der Satz, mit dem das Anlegen einer Wallbox über ihre HTTP-Schnittstelle abgelehnt wird. Er nennt den
     * Weg, der funktioniert.
     */
    static final String WALLBOX_NUR_UEBER_OCPP = "Eine Wallbox lässt sich nicht über ihre HTTP-Schnittstelle "
            + "als Verbraucher anlegen: sie ist nur lesend, die VoltPilot-Box kann ihr keine Rolle in der Anlage "
            + "zuordnen und würde sie nicht anwenden. Binden Sie die Wallbox über OCPP an: Wählen Sie unter "
            + "„Gerät hinzufügen“ „Ladesäule mit OCPP 1.6“ und tragen Sie die dort angezeigte Adresse in der "
            + "Wallbox als OCPP-Server ein.";

    /**
     * Ein Schaltausgang (Vorlage {@code device_type: switch}, heute der Shelly) oder die HTTP-Schnittstelle einer
     * Wallbox ({@code device_type: wallbox}, heute go-e, nur lesend) als eigenes Verbraucher-Gerät entstünde als
     * reines Messgerät: {@code generic-load} ohne {@code actuate}, Rückfall {@code measure-only}
     * ({@link ComponentDefaults}). Einem solchen Gerät kann die Box keine Rolle zuordnen - sie liest es nicht und
     * meldet es als abgelehnt (am VoltPilotGATE hielten drei solche Ausgänge am 02.11.2026 sogar den ganzen Push
     * auf). Angelegt wird ein Schalter deshalb nur als Heizstab über seine Ausgänge, eine Wallbox über OCPP.
     * Bestehende Zeilen bleiben, wie sie sind; Bearbeiten ist nicht betroffen.
     */
    static void requireNoRolelessSwitch(String role, ComponentTemplateDto template,
            boolean heizstabGeraet) {
        if (heizstabGeraet || !ROLE_CONSUMER.equals(role)) {
            return;
        }
        if ("switch".equals(template.deviceType())) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, SCHALTER_OHNE_ROLLE);
        }
        if ("wallbox".equals(template.deviceType())
                && !WallboxDatenblatt.hatDatenblatt(template.templateRef())
                && !"goe_http_api".equals(template.communication())) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, WALLBOX_NUR_UEBER_OCPP);
        }
    }

    // ---- Lesen ------------------------------------------------------------

    /** Die Komponenten dieser Anlage samt Soll/Ist-Stand. */
    public SiteComponentsDto list(UUID siteId) {
        requireSite(siteId);
        String authority = ComponentAuthority.of(definitions.componentAuthority(siteId));
        String soll = entityRepo.registryRevision(siteId);
        ComponentApplyRepository.ApplyState ist = applyState.forSite(siteId);

        String applied = ist == null ? null : ist.appliedRevision();
        String held = ist == null ? null : ist.heldRevision();
        // L8: was die BOX ueber ihre eigene Autoritaet sagt. `null` heisst „sie
        // hat sich dazu nicht geaeussert" (eine aeltere Box meldet den Block gar
        // nicht) - nie ihr Gegenteil.
        String reportedAuthority = ist == null ? null : ist.authority();
        // L10: eine Anlage mit mehreren Geraeten und ohne hinterlegtes steuerndes
        // Geraet bekommt GAR KEINEN Push - die Frage „ist das angekommen?" hat
        // dort eine andere Antwort als „die Box hat sich noch nicht geaeussert".
        // Gefragt wird nur, wenn ein solcher Zustand ueberhaupt sichtbar waere -
        // und ein gemeldeter HALT (L1) beantwortet sie schon: die Box HAT diese
        // Fassung bekommen, es gibt also nachweislich einen Empfaenger. Ebenso
        // eine gemeldete RUECKGABE (L8): dann gibt es kein Soll/Ist mehr, das
        // ein fehlender Empfaenger erklaeren muesste.
        boolean gatewayAmbiguous = !ComponentService.settled(soll, applied)
                && !ComponentService.holds(soll, held)
                && !ComponentAuthority.BOX.equals(reportedAuthority)
                && entityRegistry.gatewayAmbiguous(siteId);
        Map<UUID, GeraetesucheHerkunft.Herkunft> herkunft = geraetesuche == null ? Map.of()
                : geraetesuche.herkunft(siteId);
        List<SiteComponentsDto.ComponentRowDto> rows = new ArrayList<>();
        Map<String, String> rejected = ist == null ? Map.of() : ist.rejected();
        Map<UUID, UUID> baum = zaehlerbaum.baum(siteId);
        for (EntityRow row : entityRepo.entitiesForSite(siteId)) {
            rows.add(toRow(row, soll, applied, held, reportedAuthority, gatewayAmbiguous,
                    herkunft.get(row.id()), rejected.get(row.id().toString()), baum.get(row.id())));
        }
        return new SiteComponentsDto(authority, soll, applied,
                ist == null ? null : ist.appliedAt(),
                ist == null ? null : ist.refusedRevision(),
                ist == null ? null : ist.refusedReason(),
                held, ist == null ? null : ist.heldReason(),
                definitions.componentsAdoptedAt(siteId), rows);
    }

    /** Die Fassungen EINER Komponente, neueste zuerst. */
    public List<ComponentDefinitionDto> versions(UUID siteId, UUID entityId) {
        requireSite(siteId);
        requireComponent(siteId, entityId);
        return definitions.versions(siteId, entityId).stream().map(this::masked).toList();
    }

    /** Semantische Marker (z. B. Familienwechsel), ohne alte Samples anzufassen. */
    public List<com.voltpilot.api.web.dto.ComponentChangeEventDto> events(UUID siteId,
            UUID entityId) {
        requireSite(siteId);
        requireComponent(siteId, entityId);
        return definitions.events(siteId, entityId);
    }

    public ComponentActivationStatusDto activationStatus(UUID siteId, UUID entityId) {
        requireSite(siteId); requireComponent(siteId, entityId);
        return activationOutbox.status(entityId).orElse(null);
    }

    /**
     * Baut für den Bearbeitungs-Test die echte neue Verbindung. Der Browser
     * kennt alte Secrets absichtlich nicht; deshalb ergänzt ausschließlich der
     * Server sie aus derselben RLS-geschützten Komponente.
     */
    public Map<String, Object> connectionForTest(UUID siteId, UUID entityId,
            ComponentTemplateDto template, Map<String, Object> incoming) {
        EntityRow existing = requireComponent(siteId, entityId);
        Set<String> keys = new java.util.LinkedHashSet<>(ComponentSecrets.keys(template));
        if (existing.templateRef() != null && existing.templateVersion() != null) {
            templates.findStoredExactByRef(BuiltinComponentTemplates.PUBLIC_KINDS,
                    existing.templateRef(), existing.templateVersion())
                    .ifPresent(t -> keys.addAll(ComponentSecrets.keys(t)));
        }
        return ComponentSecrets.merge(incoming, existing.connectionJson(), keys);
    }

    public ComponentTemplateDto templateForTest(UUID siteId, UUID entityId, String templateRef,
            Integer templateVersion) {
        requireSite(siteId);
        if (entityId == null) {
            return requireTemplate(templateRef, templateVersion);
        }
        return requireTemplate(requireComponent(siteId, entityId), templateRef, templateVersion);
    }

    // ---- Schreiben --------------------------------------------------------

    /**
     * Legt eine Komponente an. Beim Wechselrichter und beim Netz-Zähler wird die
     * SCHON EXISTIERENDE, von der Plattform komponierte Zeile befüllt statt eine
     * zweite anzulegen - die Topologie summiert je Rolle, zwei Zeilen wären
     * Doppelzählung.
     */
    @Transactional
    public SiteComponentsDto create(UUID siteId, SaveComponentRequest req, String subject) {
        deviceTopology.lockTopology(siteId);
        requireSite(siteId);
        requirePortalManaged(siteId);
        // Ein Bezug auf die Gerätesuche wird VOR allem anderen geprüft: ein fremder, unbekannter oder abgelaufener
        // Fund legt nichts an (Folgepaket vp-gs-folge-herkunft).
        GeraetesucheHerkunft.Fund fund = fundAusSuche(siteId, req);
        String role = requireRole(req.role());
        ComponentTemplateDto template = requireTemplate(req.templateRef(), req.templateVersion());
        requireBoxKannWeg(siteId, template);
        // Heizstab V1: VOR der Verbindungstest-Pflicht geprüft - die Ablehnung soll den echten
        // Grund nennen (Anschluss, belegter Ausgang, Box ohne Update), nicht das Folgeproblem.
        boolean heizstabGeraet = heizstabAnlegen(siteId, role, req, template);
        requireNoRolelessSwitch(role, template, heizstabGeraet);
        TestedConnection tested = requireTestedConnection(siteId, req, template);

        UUID tenantId = TenantContext.get();
        UUID entityId = resolveOrCreatePoint(siteId, tenantId, role, req, template);
        netzZaehlerKanaele(siteId, entityId, role, template);
        profilKanaele(siteId, entityId, template);
        int version = writeDefinition(siteId, tenantId, entityId, role, req, template, tested,
                subject, "Angelegt");
        if (heizstabGeraet) {
            heizstab.profil(tenantId, siteId, entityId, tested.fields());
        }
        zaehlerbaum.einhaengenBeiAnlegen(siteId, entityId, req.haengtAn(), subject);
        uebernommen(tenantId, siteId, fund, entityId);
        // L9: NACH dem Commit und mit Wiederholung, wie Bearbeiten und Rollback.
        // Ein Push INNERHALB der Transaktion hat zwei Fehlerformen, die beide
        // still sind: ein Broker-Ausfall genau hier wird nie wiederholt (erst
        // ein spaeterer, beliebiger Push heilt es), und ein Rollback NACH dem
        // erfolgreichen Publish liesse die Box mit einem Soll zurueck, das die
        // Datenbank nicht hat. Die Outbox loest beides an EINER Stelle.
        activationOutbox.enqueue(tenantId, siteId, entityId, version, "component_create");
        return list(siteId);
    }

    /**
     * Ändert die Anbindung einer bestehenden Komponente - eine NEUE Fassung, mit
     * der alten weiterhin abrufbar. Der Verbindungstest ist auch hier Pflicht:
     * eine Änderung kann eine laufende Anlage genauso blind machen wie eine
     * Erstanlage.
     */
    @Transactional
    public SiteComponentsDto update(UUID siteId, UUID entityId, SaveComponentRequest req,
            String subject) {
        deviceTopology.lockTopology(siteId);
        requireSite(siteId);
        requirePortalManaged(siteId);
        EntityRow existing = requireComponent(siteId, entityId);
        GeraetesucheHerkunft.Fund fund = fundAusSuche(siteId, req);
        if (req.expectedRevision() == null || req.expectedRevision() < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Zum Bearbeiten fehlt die gelesene Fassung. Bitte laden Sie das Gerät neu.");
        }
        if (existing.definitionVersion() != req.expectedRevision()) {
            throw stale(existing.definitionVersion());
        }
        String role = requireRole(req.role());
        requireCompatibleRoleChange(siteId, entityId, role, existing);
        ComponentTemplateDto template = requireTemplate(existing, req.templateRef(),
                req.templateVersion());
        requireBoxKannWeg(siteId, template);
        Set<String> secretKeys = new java.util.LinkedHashSet<>(ComponentSecrets.keys(template));
        if (existing.templateRef() != null && existing.templateVersion() != null) {
            templates.findStoredExactByRef(BuiltinComponentTemplates.PUBLIC_KINDS,
                    existing.templateRef(), existing.templateVersion())
                    .ifPresent(t -> secretKeys.addAll(ComponentSecrets.keys(t)));
        }
        Map<String, Object> merged = ComponentSecrets.merge(req.connection(),
                existing.connectionJson(), secretKeys);
        Map<String, Object> old = ComponentSecrets.parse(existing.connectionJson());
        boolean profilGeraet = Geraeteprofil.COMMUNICATION.equals(template.communication());
        if (profilGeraet && !merged.containsKey(VERGLEICH) && old.get(VERGLEICH) != null
                && java.util.Objects.equals(existing.templateRef(), template.templateRef())) {
            merged = new LinkedHashMap<>(merged);
            merged.put(VERGLEICH, old.get(VERGLEICH));
        }
        Map<String, Object> desired = new LinkedHashMap<>(merged);
        Integer interval = req.intervalS();
        if (interval == null && old.get("interval_s") instanceof Number n) {
            interval = n.intValue();
        }
        if (interval != null && interval > 0) desired.put("interval_s", interval);
        else desired.remove("interval_s");

        boolean heizstabGeraet = heizstab != null
                && com.voltpilot.api.consumers.HeizstabGeraet.TYP.equals(existing.entityType())
                && com.voltpilot.api.consumers.HeizstabAusgaenge.istMenge(desired);
        if (heizstabGeraet) {
            heizstab.pruefe(siteId, entityId, template.communication(), desired);
        }
        Map<String, Object> oldFingerprint = connectionFingerprint(old);
        Map<String, Object> newFingerprint = connectionFingerprint(desired);
        boolean clearReadingOverride = old.containsKey("reading_override")
                && req.acceptMissingChannel() == null
                && receipts.has(siteId, template.templateRef(), template.version(), newFingerprint)
                && receipts.overrideChannel(siteId, template.templateRef(), template.version(),
                        newFingerprint) == null;
        boolean connectionChanged = !java.util.Objects.equals(existing.templateRef(),
                template.templateRef())
                || !java.util.Objects.equals(existing.templateVersion(), template.version())
                || !oldFingerprint.equals(newFingerprint)
                || clearReadingOverride;
        String connJson;
        if (connectionChanged) {
            SaveComponentRequest effective = new SaveComponentRequest(template.templateRef(),
                    template.version(), req.label(), role, merged, req.capacityKwp(), interval,
                    req.note(),
                    req.acceptMissingChannel(), req.expectedRevision(), req.effectiveAt());
            TestedConnection tested = requireTestedConnection(siteId, effective, template);
            connJson = writeJson(driverConnection(tested, effective, subject));
        } else {
            // Namen/Rolle/Nennwert ändern: kein unnötiger Test, und auch die
            // servereigenen Belege der bisherigen Verbindung bleiben bytegleich.
            connJson = existing.connectionJson();
            // Die Antwort auf den Vergleich ändert nichts an der Verbindung und braucht keinen neuen Test.
            if (profilGeraet && merged.get(VERGLEICH) != null
                    && !merged.get(VERGLEICH).equals(old.get(VERGLEICH))) {
                Map<String, Object> geklaert = new LinkedHashMap<>(old);
                geklaert.put(VERGLEICH, requireVergleich(merged.get(VERGLEICH)));
                connJson = writeJson(geklaert);
            }
        }

        Instant effectiveAt = req.effectiveAt() == null ? Instant.now() : req.effectiveAt();
        Instant now = Instant.now();
        if (effectiveAt.isAfter(now.plusSeconds(60)) || effectiveAt.isBefore(now.minusSeconds(300))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Der Wirksamkeitszeitpunkt muss jetzt liegen; alte Messwerte werden nicht rückwirkend geändert.");
        }
        BigDecimal capacity = ROLE_ERZEUGER.equals(role) ? req.capacityKwp() : null;
        String dbRole = sameRole(role, existing) ? existing.role() : role;
        // UEMS AP-04 IP-11 (W5): ändert die Verbindung eine Einstellung (der Hebel „Auf ×10
        // stellen" setzt power_scale), steht danach auch eine Einstellungs-Fassung „angewendet,
        // gültig ab jetzt" da - VOR dem Schreiben, damit die Fassung 1 aus der bisherigen
        // Verbindung kommt. Sonst ändert sich hier nichts: der Wert gilt sofort, die Testpflicht
        // bleibt, wie sie ist. ⚠ Der Einstellungs-Weg läuft in einem EIGENEN Savepoint (NESTED):
        // scheitert er, ist nur er zurückgerollt - gefangen, gemeldet (Log + Zähler), und die
        // Komponente wird genau wie vorher geschrieben.
        try {
            einstellungen.verbindungGeaendert(entityId, template.communication(), existing.connectionJson(),
                    connJson, subject);
        } catch (RuntimeException e) {
            einstellungen.fehlgeschlagen(entityId, template.communication(), existing.connectionJson(),
                    connJson, e);
        }
        // Ein steuerbares Gerät bleibt beim Bearbeiten, was es ist: Typ, Schreibweg (control +
        // actuate) und Schutzgrenzen gehören zusammen und ändern sich nur, wenn die Bearbeitung sie
        // selbst neu bestimmt (Heizstab: aus der Ausgangsmenge; echter Typwechsel: Anlege-Vorgabe).
        String editType = entityTypeForEdit(role, template, existing);
        String editCapabilities = heizstabGeraet ? heizstab.capabilities(desired)
                : capabilitiesForEdit(editType, role, existing, template);
        boolean capabilitiesRetained = editCapabilities == null;
        boolean controlAfter = heizstabGeraet || (capabilitiesRetained && existing.control());
        String editGuards = heizstabGeraet ? heizstab.guards(desired)
                : capabilitiesRetained && existing.control() ? null
                        : ComponentDefaults.guards(mapper, role, req.capacityKwp());
        ComponentDefinitionRepository.Applied applied = definitions.applyEditDefinition(siteId,
                entityId, req.expectedRevision(), dbRole, editType,
                normalizeLabel(req.label()), capacity, template.brand(), template.model(),
                template.family(), template.communication(), connJson,
                SOURCE_KIND_CERTIFIED.equals(template.kind()) ? SOURCE_KIND_CERTIFIED
                        : SOURCE_KIND_BUILTIN,
                template.templateRef(), template.version(), controlAfter,
                // Heizstab V1: Fähigkeiten und Schutzgrenzen folgen der Ausgangsmenge (oberste Stufe
                // als Obergrenze von Sollwert, Grenze und Klemme). Der allgemeine Bearbeitungs-Default
                // („nur messen", Failsafe measure-only) würde dem Stab Schreibweg und Klemme nehmen.
                editCapabilities, editGuards);
        if (applied == null) {
            EntityRow current = entityRepo.entityForSite(siteId, entityId);
            if (current == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "Komponente nicht gefunden.");
            throw stale(current.definitionVersion());
        }
        profilKanaele(siteId, entityId, template);
        adjustPvCapacity(TenantContext.get(), siteId, existing, role, capacity);
        String note = req.note() == null || req.note().isBlank()
                ? (connectionChanged ? "Verbindung geändert" : "Gerät bearbeitet")
                : req.note().trim();
        definitions.recordStoredVersion(TenantContext.get(), siteId, entityId,
                applied.version(), subject, note);
        definitions.recordEvent(TenantContext.get(), siteId, entityId, applied.version(),
                "edited", effectiveAt, null, null, subject, note);
        if (!java.util.Objects.equals(existing.family(), template.family())) {
            definitions.recordEvent(TenantContext.get(), siteId, entityId, applied.version(),
                    "family_changed", effectiveAt, existing.family(), template.family(), subject,
                    "Gerätefamilie geändert; frühere Messwerte behalten ihre damalige Interpretation.");
        }
        if (fund != null && connectionChanged) {
            // DP-7 A: dieselbe Komponente, neue Adresse aus der Suche. Ohne Änderung der Verbindung gibt es nichts
            // zu protokollieren - der Bezug ist dann trotzdem geprüft.
            geraetesuche.protokollieren(TenantContext.get(), siteId, fund,
                    GeraetesucheHerkunft.ADRESSE_UEBERNOMMEN, entityId, akteur());
        }
        if (heizstabGeraet) {
            // Neue Leistungen oder Stufen: das Stufenprofil folgt (levels_kw, Nennleistung).
            heizstab.profil(TenantContext.get(), siteId, entityId, desired);
        }
        activationOutbox.enqueue(TenantContext.get(), siteId, entityId, applied.version(), "component_edit");
        return list(siteId);
    }

    /** Der geprüfte Bezug auf einen Fund der Gerätesuche, oder {@code null} ohne Bezug (der Weg wie bisher). */
    private GeraetesucheHerkunft.Fund fundAusSuche(UUID siteId, SaveComponentRequest req) {
        return fundAusSuche(siteId, req.geraetesuche());
    }

    /**
     * Derselbe Haken für die Selbstbau-Tür ({@code POST …/components/custom}, „Vielleicht · selbst beschreiben"):
     * ein Weg, eine Prüfung, eine 422.
     */
    GeraetesucheHerkunft.Fund fundAusSuche(UUID siteId, GeraetesucheBezug bezug) {
        if (bezug == null) {
            return null;
        }
        if (geraetesuche == null) {
            throw new IllegalStateException("Gerätesuche-Herkunft ist nicht verdrahtet");
        }
        return geraetesuche.pruefen(siteId, bezug);
    }

    /** Die Protokollzeile {@code uebernommen} einer angelegten Komponente; ohne Fund geschieht nichts. */
    void uebernommen(UUID tenantId, UUID siteId, GeraetesucheHerkunft.Fund fund, UUID entityId) {
        if (fund != null) {
            geraetesuche.protokollieren(tenantId, siteId, fund, GeraetesucheHerkunft.UEBERNOMMEN, entityId, akteur());
        }
    }

    /** Die Person der Anfrage im Protokoll-Vokabular - aus dem Token, nie aus dem Rumpf. */
    private static ProtokollAkteur akteur() {
        return ProtokollAkteur.aus(SecurityContextHolder.getContext().getAuthentication())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }

    /**
     * Setzt eine Komponente auf eine frühere Fassung zurück - der Ein-Klick-Weg
     * aus einem falschen Soll heraus (Risiko 2 des Konzepts).
     *
     * <p>Er SCHREIBT eine neue Fassung mit dem alten Inhalt statt eine zu
     * löschen: „was lief letzte Woche" bleibt beantwortbar, und der Weg zurück
     * ist derselbe Weg wie jede andere Änderung.
     *
     * <p>Ein Verbindungstest wird hier NICHT verlangt, und das ist Absicht: diese
     * Verbindung war schon einmal gespeichert und hat damals ihren Test bestanden.
     * Einen zweiten zu erzwingen hieße, den Rückweg aus einem Fehler genau dann zu
     * versperren, wenn das Gerät gerade nicht antwortet - also im Notfall.
     */
    @Transactional
    public SiteComponentsDto rollback(UUID siteId, UUID entityId, int version, int expectedRevision,
            String subject) {
        deviceTopology.lockTopology(siteId);
        requireSite(siteId);
        requirePortalManaged(siteId);
        EntityRow current = requireComponent(siteId, entityId);
        if (current.definitionVersion() != expectedRevision) {
            throw stale(current.definitionVersion());
        }
        ComponentDefinitionRepository.FullDefinition old = definitions.fullVersion(siteId, entityId, version);
        if (old == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "Diese Fassung gibt es nicht.");
        }
        if (!old.semanticSnapshotComplete()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Diese historische Fassung enthält keinen vollständigen Sicherheits-Snapshot und kann nicht automatisch zurückgesetzt werden.");
        }
        if (old.definition().slot() != null
                && !definitions.currentWagoSlotMatches(siteId, entityId, old.definition().slot())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Diese Fassung gehört zu einer anderen Karten-Zuordnung. Bitte prüfen Sie den Steckplatz.");
        }
        BigDecimal restoredCapacity = old.capacityKwp();
        ComponentDefinitionRepository.FullDefinition restored = old;
        ComponentDefinitionRepository.Applied applied = definitions.applyDefinitionFull(siteId, entityId,
                expectedRevision, restored);
        if (applied == null) {
            EntityRow latest = entityRepo.entityForSite(siteId, entityId);
            throw stale(latest == null ? expectedRevision : latest.definitionVersion());
        }
        adjustPvCapacity(TenantContext.get(), siteId, current, old.definition().role(), restoredCapacity);
        definitions.recordStoredVersion(TenantContext.get(), siteId, entityId,
                applied.version(), subject, "Zurück auf Fassung " + version);
        definitions.recordEvent(TenantContext.get(), siteId, entityId, applied.version(),
                "rolled_back", Instant.now(), null, String.valueOf(version), subject,
                "Zurück auf Fassung " + version);
        activationOutbox.enqueue(TenantContext.get(), siteId, entityId, applied.version(), "component_rollback");
        return list(siteId);
    }

    // ---- Regeln -----------------------------------------------------------

    private void requireSite(UUID siteId) {
        geltungsbereich.requireSite(siteId);
    }

    /**
     * Auf einer box-verwalteten Anlage wird hier NICHT geschrieben. Der Satz
     * nennt den Zustand, nicht nur die Ablehnung - und verspricht nichts über
     * einen Zeitpunkt.
     */
    private void requirePortalManaged(UUID siteId) {
        if (!ComponentAuthority.isPortalManaged(definitions.componentAuthority(siteId))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Die Geräte dieser Anlage werden derzeit direkt am Gerät verwaltet. "
                            + "Änderungen nehmen Sie dort vor.");
        }
    }

    private String requireRole(String raw) {
        String role = raw == null ? "" : raw.trim();
        if (!ROLES.contains(role)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Diese Art von Komponente wird nicht unterstützt.");
        }
        return role;
    }

    private ComponentTemplateDto requireTemplate(String ref) {
        return requireTemplate(ref, null);
    }

    private ComponentTemplateDto requireTemplate(String ref, Integer version) {
        ComponentTemplateDto template = ladeTemplate(ref, version);
        // Die Sperre gilt nach der NEUESTEN Fassung: eine ältere zu nennen hebt sie nicht auf.
        if (!VorlagenFreigabe.darfWaehlen(templates
                .findNewestByRef(BuiltinComponentTemplates.PUBLIC_KINDS, template.templateRef())
                .orElse(template))) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Dieses Modell ist noch nicht freigegeben.");
        }
        return template;
    }

    private ComponentTemplateDto ladeTemplate(String ref, Integer version) {
        String normalized = ref == null ? "" : ref.trim();
        return (version == null
                ? templates.findNewestByRef(BuiltinComponentTemplates.PUBLIC_KINDS, normalized)
                : templates.findExactByRef(BuiltinComponentTemplates.PUBLIC_KINDS, normalized,
                        version))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Dieses Gerät kennen wir nicht."));
    }

    private ComponentTemplateDto requireTemplate(EntityRow existing, String ref,
            Integer version) {
        String normalized = ref == null ? "" : ref.trim();
        boolean sameRef = java.util.Objects.equals(existing.templateRef(), normalized);
        Integer storedVersion = existing.templateVersion();
        if (sameRef && storedVersion != null
                && (version == null || java.util.Objects.equals(version, storedVersion))) {
            return templates.findStoredExactByRef(BuiltinComponentTemplates.PUBLIC_KINDS,
                            normalized, storedVersion)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST,
                            "Die gespeicherte Gerätevorlage ist nicht mehr verfügbar."));
        }
        // Ein schon eingerichtetes Gerät bleibt bearbeitbar, auch wenn sein Modell gesperrt ist.
        return sameRef ? ladeTemplate(normalized, version) : requireTemplate(normalized, version);
    }

    /**
     * Die geprüfte Verbindung: die Felder, die gespeichert werden, plus - wenn
     * der Test einen Kanal als fehlend ausgewiesen UND der Kunde ihn abgenickt
     * hat - dieser Kanal. {@code null} = ein vollständiger Test.
     */
    private record TestedConnection(Map<String, Object> fields, String missingChannel) {
    }

    /**
     * Die Verbindungstest-Pflicht. Ohne einen gültigen Beleg für GENAU diese
     * Anlage, Vorlage und Verbindung wird nichts gespeichert.
     *
     * <p><b>Der eine Ausnahmeweg, und warum er die Pflicht nicht aufweicht</b>
     * (Live-Fall Mühlfeldweg 2, 21.08.2026): ein Gerät kann ANTWORTEN und
     * trotzdem einen Kanal schuldig bleiben - eine Eigenbau-Batterie ohne
     * gekoppeltes BMS meldet dauerhaft SoC 0. Die Pflicht existiert gegen das
     * Blind-Soll, gegen den Tippfehler in der IP; genau das hat dieser Test
     * beantwortet. Es wird also nichts geglaubt, was nicht gemessen wurde -
     * gespeichert wird eine Anlage, von der wir WISSEN, dass sie erreichbar ist
     * und welcher Kanal ihr fehlt.
     *
     * <p>Zwei Dinge müssen dafür zusammenkommen, und beide entscheidet der
     * SERVER: der Beleg muss den Kanal als fehlend ausweisen (das kommt aus dem
     * Testergebnis der Box), und der Kunde muss GENAU DIESEN Kanal abgenickt
     * haben. Eine Zustimmung zu einem anderen Kanal gilt nicht, und eine
     * Zustimmung ohne Befund erst recht nicht.
     */
    private TestedConnection requireTestedConnection(UUID siteId, SaveComponentRequest req,
            ComponentTemplateDto template) {
        Map<String, Object> connection =
                req.connection() == null ? Map.of() : new LinkedHashMap<>(req.connection());
        if (connection.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Es fehlen die Verbindungsdaten des Geräts.");
        }
        // ⚠ Ein Client darf die Server-Stempel NIE selbst mitschicken: sie sind
        // der Beleg, nicht die Eingabe. Sie werden hier entfernt, bevor der
        // Fingerabdruck gebildet wird - sonst hinge die Pflicht an einem Feld,
        // das der Aufrufer frei erfindet.
        Object vergleich = connection.get(VERGLEICH);
        SERVER_OWNED_CONNECTION_KEYS.forEach(connection::remove);
        // ⚠ VOR dem Fingerabdruck geprüft, damit ein unsinniges Paar nicht erst
        // die Verbindungstest-Pflicht auslöst: die Ablehnung soll den echten
        // Grund nennen („Die Spannungen müssen zwischen …"), nicht das
        // Folgeproblem („Bitte prüfen Sie zuerst die Verbindung").
        requireUsableVoltageBounds(connection);
        // Ebenfalls VOR dem Beleg: ein Zahlenfeld als Text würde die Box später als GANZE
        // Geräte-Konfiguration ablehnen ("cannot unmarshal string ... unit_id").
        ComponentConnectionSchema.require(template, connection);
        if (!receipts.has(siteId, template.templateRef(), template.version(), connection)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Bitte prüfen Sie zuerst die Verbindung zu diesem Gerät - erst danach lässt "
                            + "sie sich speichern.");
        }
        String missing = receipts.overrideChannel(siteId, template.templateRef(),
                template.version(), connection);
        profilEinsetzen(template, connection, vergleich);
        if (missing == null) {
            return new TestedConnection(connection, null);
        }
        String accepted = req.acceptMissingChannel() == null ? "" : req.acceptMissingChannel().trim();
        if (!missing.equals(accepted)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Der Verbindungstest war unvollständig: " + channelLabel(missing)
                            + " fehlt. Bitte bestätigen Sie ausdrücklich, dass diese Komponente "
                            + "ohne diesen Wert betrieben werden soll.");
        }
        return new TestedConnection(connection, missing);
    }

    private static final String VERGLEICH = "vergleich";

    /**
     * Ergänzt die gespeicherte Verbindung eines Profil-Geräts um seine Kopie des Profils und die Antwort auf
     * „Stimmen die Werte mit der Anzeige am Gerät überein?“. Bei einer neuen Baureihe ist die Antwort Pflicht.
     */
    private static void profilEinsetzen(ComponentTemplateDto template, Map<String, Object> connection,
            Object vergleich) {
        if (!Geraeteprofil.COMMUNICATION.equals(template.communication())) {
            return;
        }
        if (vergleich != null) {
            connection.put(VERGLEICH, requireVergleich(vergleich));
        } else if (template.neu()) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
                    "Bitte beantworten Sie zuerst, ob die Werte mit der Anzeige am Gerät übereinstimmen.");
        }
        connection.put(PROFIL, ComponentSecrets.parse(template.profile()));
        // Die Box nennt daran in der Gerätesuche das Gerät, das sie schon liest.
        connection.put(VORLAGE, template.templateRef());
    }

    private static final String PROFIL = "profil";
    private static final String VORLAGE = "vorlage";

    private static String requireVergleich(Object vergleich) {
        if (Geraeteprofil.JA.equals(vergleich) || Geraeteprofil.NEIN.equals(vergleich)) {
            return (String) vergleich;
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Die Antwort ist „ja“ oder „nein“.");
    }

    /**
     * Der Auftrag des Verbindungstests: {@code connection} verliert die servereigenen Felder (so entsteht der
     * Beleg, wie ihn das Speichern prüft), die Box bekommt bei einem Profil-Gerät zusätzlich das Profil.
     */
    public Map<String, Object> verbindungFuerBox(UUID siteId, ComponentTemplateDto template,
            Map<String, Object> connection) {
        if (!Geraeteprofil.COMMUNICATION.equals(template.communication())) {
            return connection;
        }
        requireBoxKannWeg(siteId, template);
        connection.remove(VERGLEICH);
        connection.remove(PROFIL);
        connection.remove(VORLAGE);
        Map<String, Object> out = new LinkedHashMap<>(connection);
        out.put(PROFIL, ComponentSecrets.parse(template.profile()));
        return out;
    }

    /** Die eigenen Messwerte eines Profil-Geräts gehören zur Komponente, damit ihre Flächen sie kennen. */
    private void profilKanaele(UUID siteId, UUID entityId, ComponentTemplateDto template) {
        if (!Geraeteprofil.COMMUNICATION.equals(template.communication())) {
            return;
        }
        EntityRow row = entityRepo.entityForSite(siteId, entityId);
        if (row == null) {
            return;
        }
        String caps = ComponentDefaults.profilKanaele(mapper, row.capabilitiesJson(), template.channels(),
                template.profile());
        if (caps != null) {
            entityRepo.setCapabilities(entityId, caps);
        }
    }

    /**
     * Die Spannungs-Eckpunkte der Ladestand-SCHÄTZUNG, falls welche mitkommen.
     *
     * <p>Geprüft VOR dem Fingerabdruck der Verbindungstest-Pflicht, damit eine
     * Ablehnung den echten Grund nennt („Die Spannungen müssen zwischen …")
     * statt des Folgeproblems („Bitte prüfen Sie zuerst die Verbindung"). Die
     * Regel selbst steht in {@link SocFromVoltageBounds} - inklusive der
     * Begründung, warum sie DREIMAL lebt.
     */
    public void requireUsableVoltageBounds(Map<String, Object> connection) {
        String refusal = SocFromVoltageBounds.refusal(connection);
        if (refusal != null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, refusal);
        }
    }

    /**
     * Die Felder, die AUSSCHLIESSLICH der Server in die gespeicherte Verbindung
     * schreibt: das Decoder-Opt-in und sein Beleg, und die MAC, die das
     * Wiederfinden der Box gelernt hat ({@link WiederfindenUebernahme}). Sie reisen
     * zur Box mit, aber sie kommen nie aus einem Request-Körper.
     *
     * <p>Für die MAC heißt das auch: ändert ein Mensch die Verbindung, fällt sie
     * weg (der Neubau der Verbindung nimmt sie nicht mit), und die Box lernt sie
     * unter der neuen Adresse neu. Eine stehengebliebene MAC fände sonst das
     * ALTE Gerät wieder und drehte die Änderung über das Wiederfinden zurück.
     * Eine Änderung nur an Name oder Rolle lässt sie stehen (Fingerabdruck ohne sie).
     */
    private static final List<String> SERVER_OWNED_CONNECTION_KEYS =
            List.of("allow_missing_soc", "reading_override", "mac", "profil", "vergleich", "vorlage");

    /** Der Kanal in Kundensprache. Ein unbekannter Kanal wird NIE erfunden. */
    private static String channelLabel(String channel) {
        return ProbeResult.Finding.CHANNEL_SOC.equals(channel) ? "der Ladestand" : "ein Messwert";
    }

    private EntityRow requireComponent(UUID siteId, UUID entityId) {
        EntityRow row = entityRepo.entityForSite(siteId, entityId);
        if (row == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Komponente nicht gefunden.");
        }
        return row;
    }

    /**
     * Findet die Zeile, in die diese Komponente gehört - oder legt sie an.
     *
     * <p>Wechselrichter und Netz-Zähler sind PLATTFORM-KOMPONIERT: die
     * Auto-Komposition legt sie beim Geräte-Claim an (den Wechselrichter nur
     * mit Speicher-Stammsatz - fehlt er, entsteht die Zeile hier), dieser Weg
     * füllt ihre Anbindung. Erzeuger und Verbraucher entstehen hier neu.
     */
    private UUID resolveOrCreatePoint(UUID siteId, UUID tenantId, String role,
            SaveComponentRequest req, ComponentTemplateDto template) {
        if (heizstab != null && com.voltpilot.api.consumers.HeizstabGeraet.gemeint(req.consumerType())) {
            // Heizstab V1: ein NEUES Gerät vom Typ heating-rod über die Ausgangsmenge - nie die
            // Übernahme einer verwaisten Zeile (die gehörte zu einem einzelnen Ausgang).
            Map<String, Object> conn = req.connection() == null ? Map.of() : req.connection();
            // Steuerbar von Anfang an (control + actuate): ein Heizstab über eine Ausgangsmenge ist ein
            // geschaltetes Gerät, keine Messung mit späterer Freigabe (HeizstabGeraet#capabilities).
            UUID id = points.create(tenantId, siteId, role,
                    ComponentLabels.toWrite(null, req.label(), "Heizstab"),
                    template.brand(), template.model(), null, null, true);
            entityRepo.setEntityConfig(id, com.voltpilot.api.consumers.HeizstabGeraet.TYP,
                    heizstab.capabilities(conn), heizstab.guards(conn));
            return id;
        }
        String entityType = entityTypeFor(role, template);

        // Wechselrichter und Netz-Zähler sind PLATTFORM-KOMPONIERT: die
        // Auto-Komposition legt sie beim Geräte-Claim an, dieser Weg füllt ihre
        // Anbindung. Eine zweite Zeile wäre Doppelzählung (die Topologie
        // summiert je Rolle).
        //
        // ⚠ Die 0-1-Regel hängt an der ANBINDUNG, nicht an der Existenz der
        // Zeile: die komponierte Zeile ist noch KEIN eingerichtetes Gerät, ein
        // Zähler MIT Anbindung ist einer. Nur so lässt sich der erste Zähler
        // anlegen UND der zweite abweisen.
        if (ROLE_INVERTER.equals(role) || ROLE_NETZ.equals(role)) {
            UUID existing = entityRepo.firstEntityOfType(siteId, entityType);
            if (existing != null) {
                EntityRow row = entityRepo.entityForSite(siteId, existing);
                if (row != null && row.connectionJson() != null
                        && !row.connectionJson().isBlank()) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT,
                            ROLE_INVERTER.equals(role)
                                    ? "Diese Anlage hat bereits einen Wechselrichter. Bitte "
                                            + "bearbeiten Sie ihn statt einen zweiten anzulegen."
                                    : "Diese Anlage hat bereits einen Netz-Zähler. Es ist nur "
                                            + "einer möglich.");
                }
                return existing;
            }
            if (ROLE_INVERTER.equals(role)) {
                // Ohne Speicher-Stammsatz hat die Plattform noch keine Zeile
                // komponiert. Bis zum 02.11.2026 war das hier eine 409 („… tragen
                // Sie zuerst die Eckdaten Ihres Speichers ein") - NACH bestandenem
                // Test, zu einer Zeile, die der Kunde im Aufbau zu sehen glaubte.
                // Die Reihenfolge des Einrichtens ist keine Bedingung mehr: die
                // Zeile entsteht jetzt, der Speicher frischt sie später nach.
                return KomponierteWechselrichterZeile.komponieren(entityRepo, entityRegistry,
                        entityTypes, mapper, tenantId, siteId);
            }
        }
        if (ROLE_NETZ.equals(role) && points.countByRole(siteId, ROLE_NETZ) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Diese Anlage hat bereits einen Netz-Zähler. Es ist nur einer möglich.");
        }

        BigDecimal capacity = ROLE_ERZEUGER.equals(role) ? req.capacityKwp() : null;

        // ⚠ Erst die VERWAISTE Zeile desselben Geräts suchen, dann anlegen
        // (Alias-Kontinuität, Live-Fall Herzogau 20.08.2026). „Komponente
        // hinzufügen" legte bisher IMMER eine neue Zeile an - auch wenn genau
        // dieses Gerät daneben verwaist lag. Das Ergebnis war eine namenlose
        // Parallel-Komponente, während der Kundenname auf der alten Zeile
        // strandete. Die Regel entscheidet nur EINDEUTIGE Fälle.
        UUID takeover = findTakeover(siteId, role, template, req);
        if (takeover != null) {
            EntityRow row = entityRepo.entityForSite(siteId, takeover);
            // ⚠ Auf einer ÜBERNOMMENEN Zeile heißt ein leeres optionales Feld
            // „nichts ändern", nie „löschen" - dieselbe Regel wie beim Namen.
            // Sonst räumte ein Anlege-Formular ohne kWp-Angabe die gepflegte
            // Nennleistung und die MaStR-Referenz des Kunden ab.
            BigDecimal kwp = capacity != null || row == null ? capacity : row.capacityKwp();
            String mastr = row == null ? null : row.registryUnitId();
            if (ROLE_ERZEUGER.equals(role) && row != null) {
                // Nur die DIFFERENZ - die Zeile steckt mit ihrem alten Wert
                // schon in der Anlagen-Summe.
                BigDecimal delta = orZero(kwp).subtract(orZero(row.capacityKwp()));
                if (delta.signum() != 0) {
                    assets.addPvCapacity(tenantId, siteId, delta);
                }
            }
            // ⚠ Der Name folgt der EINEN Regel: getippt gewinnt, sonst bleibt
            // der Kundenname stehen - ein leer gelassenes Namensfeld darf ihn
            // nie durch den Modellnamen der Vorlage ersetzen.
            entityRepo.updateAdoptedPoint(takeover, role,
                    ComponentLabels.toWrite(row == null ? null : row.label(), req.label(),
                            template.modelLabel()),
                    kwp, mastr);
            if (row != null && (row.entityType() == null || row.entityType().isBlank())
                    && entityType != null) {
                entityRepo.setEntityConfig(takeover, entityType,
                        ComponentDefaults.capabilities(mapper, entityTypes, entityType, role),
                        ComponentDefaults.guards(mapper, role, req.capacityKwp()));
            }
            return takeover;
        }

        UUID id = points.create(tenantId, siteId, role,
                ComponentLabels.toWrite(null, req.label(), template.modelLabel()),
                template.brand(), template.model(), capacity, null);
        if (ROLE_ERZEUGER.equals(role)) {
            assets.addPvCapacity(tenantId, siteId, capacity);
        }
        if (entityType != null) {
            entityRepo.setEntityConfig(id, entityType,
                    ComponentDefaults.capabilities(mapper, entityTypes, entityType, role),
                    ComponentDefaults.guards(mapper, role, req.capacityKwp()));
        }
        return id;
    }

    /**
     * Der VORSCHLAG vor dem Klick: welche vorhandene Komponente dieses Gerät
     * übernehmen würde. Genau dieselbe Regel, die {@link #create} danach fährt -
     * die Fläche kann also nichts anderes ankündigen, als hinterher passiert.
     *
     * @return die Komponente, oder {@code null} wenn eine neue entstünde
     */
    public ComponentMatchDto match(UUID siteId, String rawRole, String templateRef,
            Map<String, Object> connection) {
        requireSite(siteId);
        String role = requireRole(rawRole);
        ComponentTemplateDto template = requireTemplate(templateRef);
        UUID hit = findTakeover(siteId, role, template,
                new SaveComponentRequest(templateRef, null, role, connection, null, null, null));
        if (hit == null) {
            return null;
        }
        EntityRow row = entityRepo.entityForSite(siteId, hit);
        if (row == null) {
            return null;
        }
        boolean orphaned = row.edgeSourceId() != null && !row.edgeSourceId().isBlank();
        return new ComponentMatchDto(row.id(), row.label(), row.role(), row.brand(), row.model(),
                orphaned);
    }

    /**
     * Die EINE verwaiste Komponente, in die dieses Gerät gehört - oder
     * {@code null}. Der Zaun ist bewusst eng: nur die Rollen, die dieser Weg
     * überhaupt neu anlegt (Wechselrichter und Netz-Zähler haben ihre
     * komponierte Zeile schon), und nur ein EINDEUTIGER Treffer.
     */
    private UUID findTakeover(UUID siteId, String role, ComponentTemplateDto template,
            SaveComponentRequest req) {
        if (!ROLE_ERZEUGER.equals(role) && !ROLE_CONSUMER.equals(role)) {
            return null;
        }
        List<ComponentTakeover.Existing> candidates = new java.util.ArrayList<>();
        for (EntityRow row : entityRepo.pointsForSite(siteId)) {
            candidates.add(new ComponentTakeover.Existing(row.id(), row.role(), row.brand(),
                    row.model(), row.communication(), row.connectionJson(), row.registryUnitId(),
                    row.edgeSourceId()));
        }
        return ComponentTakeover.match(candidates, reportedSourceIds(siteId),
                new ComponentTakeover.Incoming(role, template.brand(), template.model(),
                        template.communication(), writeJson(req.connection()), null),
                mapper);
    }

    /** Die Quellen-Kennungen, die die Box GERADE meldet. */
    private java.util.Set<String> reportedSourceIds(UUID siteId) {
        java.util.Set<String> out = new java.util.LinkedHashSet<>();
        for (EntityObservedRepository.ObservedRow row : observed.forSite(siteId)) {
            if ("local".equals(row.source()) && row.entityId() != null
                    && row.entityId().startsWith("local:")) {
                out.add(row.entityId().substring("local:".length()));
            }
        }
        return out;
    }

    private static BigDecimal orZero(BigDecimal v) {
        return v == null ? BigDecimal.ZERO : v;
    }

    /**
     * Schreibt die geltende Anbindung + ihre Fassung in die Historie und gibt
     * die geschriebene Fassungsnummer zurueck - der Schluessel, unter dem die
     * Aktivierungs-Outbox den Push dieser Aenderung fuehrt.
     */
    private int writeDefinition(UUID siteId, UUID tenantId, UUID entityId, String role,
            SaveComponentRequest req, ComponentTemplateDto template,
            TestedConnection tested, String subject, String defaultNote) {
        String connJson = writeJson(driverConnection(tested, req, subject));
        String sourceKind = SOURCE_KIND_CERTIFIED.equals(template.kind())
                ? SOURCE_KIND_CERTIFIED : SOURCE_KIND_BUILTIN;
        EntityRow stored = entityRepo.entityForSite(siteId, entityId);
        String label = ComponentLabels.toWrite(stored == null ? null : stored.label(), req.label(),
                template.modelLabel());
        ComponentDefinitionRepository.Applied applied = definitions.applyDefinition(siteId,
                entityId, label, template.brand(), template.model(), template.family(),
                template.communication(), connJson, sourceKind, template.templateRef(),
                template.version());
        if (applied == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Komponente nicht gefunden.");
        }
        String note = req.note() == null || req.note().isBlank() ? defaultNote : req.note().trim();
        definitions.recordStoredVersion(tenantId, siteId, entityId, applied.version(),
                subject, note);
        return applied.version();
    }

    /**
     * Baut den {@code connection}-Block, den der Registry-Push als
     * {@code driver.connection} an die Box weiterreicht. Die Rolle und die
     * Zusatzfakten (kWp, Lese-Abstand) reisen MIT - der Applier braucht sie, um
     * daraus einen Quellen-Eintrag zu bauen, und sie stehen bewusst nicht in
     * einem zweiten Kanal.
     */
    private Map<String, Object> driverConnection(TestedConnection tested,
            SaveComponentRequest req, String subject) {
        Map<String, Object> out = new LinkedHashMap<>(tested.fields());
        if (req.intervalS() != null && req.intervalS() > 0) {
            out.put("interval_s", req.intervalS());
        }
        if (tested.missingChannel() != null) {
            // Das Opt-in, das die Box wirklich BRAUCHT: ohne es verwirft ihr
            // Decoder jede Lesung dieser Anlage und die Komponente bliebe für
            // immer „wartet auf erste Daten".
            out.put("allow_missing_soc", true);
            // Und der BELEG daneben - wer, wann, was fehlte. Er wohnt in der
            // Definition (das `switch.freigabe`-Muster der Stufe 4), also trägt
            // die Fassungs-Historie ihn ohne Zutun mit: „womit wurde diese
            // Komponente angelegt" ist eine Frage an die Fassung.
            Map<String, Object> proof = new LinkedHashMap<>();
            proof.put("channel", tested.missingChannel());
            proof.put("accepted_at", Instant.now().toString());
            proof.put("accepted_by", subject == null ? "" : subject);
            proof.put("origin", origin());
            out.put("reading_override", proof);
        }
        return out;
    }

    /**
     * Die HERKUNFT des Klicks, ausschließlich aus den validierten Realm-Rollen
     * des Tokens - nie aus dem Rumpf (das {@code RegisterWriteService.Actor}
     * -Muster). Ein Kunde kann keine VoltPilot-Herkunft behaupten und umgekehrt.
     */
    private static String origin() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean admin = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_platform-admin".equals(a.getAuthority()));
        return admin ? RegisterWriteEventRepository.ORIGIN_VOLTPILOT
                : RegisterWriteEventRepository.ORIGIN_CUSTOMER;
    }

    /**
     * Ob die Rolle des Rumpfs DIESELBE Komponente meint wie die gespeicherte
     * Zeile.
     *
     * <p>⚠ Ein reiner Zeichenvergleich reicht nicht, und das war ein echter
     * Sackgassen-Defekt: der Assistent spricht die VIER Kunden-Rollen
     * ({@code inverter} …), eine PLATTFORM-KOMPONIERTE Zeile trägt aber ihren
     * Entitätstyp als Rolle ({@code battery-hybrid}). Ein Wechselrichter ließ
     * sich damit nie bearbeiten - jedes {@code PUT} endete im 409 „die Art lässt
     * sich nicht ändern", obwohl niemand etwas ändern wollte. Aufgefallen ist es
     * am WEG ZURÜCK aus der „ohne Ladestand"-Ausnahme, der genau dieses PUT ist.
     *
     * <p>Der Zaun bleibt eng: verglichen wird gegen die gespeicherte Rolle ODER
     * ihre EINE Übersetzung ({@code ROLE_ENTITY_TYPE}); eine echte Umwidmung
     * (Erzeuger → Verbraucher) ist weiterhin ein Konflikt.
     */
    private static boolean sameRole(String role, EntityRow existing) {
        String stored = existing.role();
        if (role.equals(stored)) {
            return true;
        }
        String entityType = ROLE_ENTITY_TYPE.get(role);
        return entityType != null
                && (entityType.equals(stored) || entityType.equals(existing.entityType()));
    }

    /**
     * Die Fähigkeiten, die das BEARBEITEN schreibt - {@code null} heißt „die
     * vorhandenen bleiben stehen" ({@code COALESCE} in
     * {@link ComponentDefinitionRepository#applyEditDefinition}).
     *
     * <p>⚠ Bleibt der Entitätstyp derselbe, wird hier NICHTS geschrieben. Der
     * gespeicherte Block ist dann der reichere: ein {@code battery-hybrid} trägt
     * aus dem Speicher-Asset komponierte {@code actuate}-Befehle und seine
     * Grenzen, ein Kunde kann Kanäle zugeschaltet haben (Mess-Selektion je
     * Komponente). Ihn beim Ändern von Name, Nennwert oder Verbindung durch den
     * Anlege-Vorgabewert zu ersetzen war genau die zweite Hälfte des Befunds:
     * eine korrekt komponierte Anlage verlor ihren PV-Knoten beim ersten
     * „Verbindung &amp; Modell"-Klick.
     *
     * <p>Nur ein ECHTER Typwechsel (oder eine Zeile, die noch gar keinen Typ
     * trägt) setzt sie neu - dann sind die alten Kanäle Aussagen über ein
     * anderes Gerät.
     */
    private String capabilitiesForEdit(String targetType, String role, EntityRow existing,
            ComponentTemplateDto template) {
        String storedType = existing.entityType();
        if (targetType != null && storedType != null && targetType.equals(storedType.trim())) {
            // Der Netz-Zähler bleibt grid-meter, aber seine Kanäle folgen dem GERÄT: über einen
            // Zähler gelesen trägt er dessen Zählerstände und Phasen (netzZaehlerKanaele).
            return ROLE_NETZ.equals(role)
                    ? ComponentDefaults.netzZaehlerAbgleich(mapper, entityTypes, existing.capabilitiesJson(),
                            template.communication())
                    : null;
        }
        return ComponentDefaults.capabilities(mapper, entityTypes, targetType, role);
    }

    /**
     * Ein Netz-Zähler, der über einen Zähler gelesen wird (Shelly Pro 3EM-400), meldet neben seiner
     * Leistung Zählerstände und Phasen; seine Komponente muss sie nennen, sonst verwirft die Box sie
     * (Box: {@code agent.meterEntityTelemetry}). Die Zeile ist meist die KOMPONIERTE grid-meter-Zeile
     * der Anlage, die nur {@code power_kw} trägt - der Anlege-Weg ergänzt die Kanäle hier.
     */
    private void netzZaehlerKanaele(UUID siteId, UUID entityId, String role, ComponentTemplateDto template) {
        if (!ROLE_NETZ.equals(role)) {
            return;
        }
        EntityRow row = entityRepo.entityForSite(siteId, entityId);
        if (row == null) {
            return;
        }
        String caps = ComponentDefaults.netzZaehlerAbgleich(mapper, entityTypes, row.capabilitiesJson(),
                template.communication());
        if (caps != null) {
            entityRepo.setCapabilities(entityId, caps);
        }
    }

    /**
     * Der Entitätstyp nach dem Bearbeiten. Die Rolle {@code consumer} übersetzt sich beim Anlegen in
     * {@code generic-load}; ein Verbraucher mit einem genaueren Typ (Heizstab, Wallbox, Pumpe, ...)
     * behält seinen Typ - sonst wäre jedes Bearbeiten eine stille Umwidmung zum Allerwelts-Verbraucher,
     * mit allem, was am Typ hängt (Stufenprofil, Schreibweg, Katalog-Vorgaben).
     */
    private String entityTypeForEdit(String role, ComponentTemplateDto template, EntityRow existing) {
        String target = entityTypeFor(role, template);
        String stored = existing.entityType() == null ? null : existing.entityType().trim();
        if (ROLE_CONSUMER.equals(role) && ROLE_ENTITY_TYPE.get(ROLE_CONSUMER).equals(target)
                && stored != null && !stored.isEmpty()) {
            EntityTypeCatalog.EntityType type = entityTypes == null ? null : entityTypes.find(stored);
            if (type != null && "consumer".equals(type.category()) && !type.composed()) {
                return stored;
            }
        }
        return target;
    }

    private void requireCompatibleRoleChange(UUID siteId, UUID entityId, String role,
            EntityRow existing) {
        if (sameRole(role, existing)) return;
        if (existing.control() && !ROLE_INVERTER.equals(role)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Das maßgebliche Speicher-/Steuergerät kann nicht in eine andere Bilanzrolle verschoben werden.");
        }
        boolean wasConsumer = "generic-load".equals(existing.entityType())
                || ROLE_CONSUMER.equals(existing.role());
        if (wasConsumer != ROLE_CONSUMER.equals(role)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Ein Wechsel in oder aus der Verbraucherrolle braucht ein passendes Steuerprofil und ist für dieses Gerät nicht verträglich.");
        }
        String targetType = ROLE_ENTITY_TYPE.get(role);
        if (targetType == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Diese elektrische Rolle passt nicht zu dieser Gerätevorlage.");
        }
        for (EntityRow row : entityRepo.entitiesForSite(siteId)) {
            if (!row.id().equals(entityId) && sameRole(role, row)
                    && (ROLE_INVERTER.equals(role) || ROLE_NETZ.equals(role))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        ROLE_NETZ.equals(role)
                                ? "Diese Anlage hat bereits einen Netz-Zähler."
                                : "Diese Anlage hat bereits einen Wechselrichter / Speicher.");
            }
        }
    }

    private void adjustPvCapacity(UUID tenantId, UUID siteId, EntityRow existing,
            String newRole, BigDecimal newCapacity) {
        boolean wasPv = ROLE_ERZEUGER.equals(existing.role())
                || "producer".equals(existing.entityType());
        boolean isPv = ROLE_ERZEUGER.equals(newRole);
        BigDecimal oldValue = wasPv ? orZero(existing.capacityKwp()) : BigDecimal.ZERO;
        BigDecimal newValue = isPv ? orZero(newCapacity) : BigDecimal.ZERO;
        BigDecimal delta = newValue.subtract(oldValue);
        if (delta.signum() != 0) assets.addPvCapacity(tenantId, siteId, delta);
    }

    private static String normalizeLabel(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static Map<String, Object> connectionFingerprint(Map<String, Object> input) {
        Map<String, Object> out = new LinkedHashMap<>(input);
        SERVER_OWNED_CONNECTION_KEYS.forEach(out::remove);
        return out;
    }

    private static ResponseStatusException stale(int current) {
        return new ResponseStatusException(HttpStatus.CONFLICT,
                "Dieses Gerät wurde inzwischen geändert (aktuelle Fassung " + current
                        + "). Bitte laden Sie die neuen Werte und prüfen Sie Ihre Änderungen erneut.");
    }

    /**
     * Eine SELBST GESCHRIEBENE Definition ist keine unbekannte Vorlage.
     *
     * <p>Die Fail-closed-Regel von {@link ComponentSecrets#maskedJson} greift,
     * wenn die Vorlage einer Komponente nicht (mehr) auflösbar ist: dann ist
     * JEDER gespeicherte Schlüssel verdächtig. Für den Anschluss, den die api
     * SELBST schreibt - der Modbus-Baukasten -, gibt es aber gar keine Vorlage,
     * die verschwinden könnte: seine Form ist Code, und sie ist bekannt.
     *
     * <p>Fail-closed dort anzuwenden wäre nicht sicherer, sondern nur
     * unbrauchbar: das Bearbeiten-Formular bekäme statt der Register acht
     * Punkte zurück. Die Geheimnis-HEURISTIK bleibt dabei unverändert scharf.
     */
    private static boolean selfAuthored(String communication) {
        return SelfBuildDefinition.COMMUNICATION.equals(communication);
    }

    private ComponentDefinitionDto masked(ComponentDefinitionDto row) {
        ComponentTemplateDto template = exactTemplate(row.templateRef(), row.templateVersion());
        boolean failClosed = template == null && !selfAuthored(row.communication());
        return new ComponentDefinitionDto(row.entityId(), row.version(), row.role(), row.label(),
                row.brand(), row.model(), row.family(), row.communication(),
                row.connection() == null ? null
                        : ComponentSecrets.maskedJson(row.connection(), ComponentSecrets.keys(template), failClosed),
                row.sourceKind(), row.templateRef(), row.templateVersion(), row.createdAt(),
                row.createdBy(), row.note(), row.slot(), row.wagoAnwenderskalierung(), row.wagoRegister35());
    }

    private SiteComponentsDto.ComponentRowDto toRow(EntityRow row, String soll, String applied,
            String held, String reportedAuthority, boolean gatewayAmbiguous,
            GeraetesucheHerkunft.Herkunft herkunft, String rejectedReason, UUID haengtAn) {
        ComponentTemplateDto template = exactTemplate(row.templateRef(), row.templateVersion());
        boolean failClosed = template == null && !selfAuthored(row.communication());
        return new SiteComponentsDto.ComponentRowDto(row.id(), row.role(), row.entityType(),
                row.label(), row.brand(), row.model(), row.family(), row.communication(),
                row.connectionJson() == null ? null
                        : ComponentSecrets.maskedJson(row.connectionJson(), ComponentSecrets.keys(template), failClosed),
                row.sourceKind(), row.templateRef(), row.templateVersion(),
                row.definitionVersion(), row.capacityKwp(), row.edgeSourceId(),
                syncStatus(soll, applied, held, reportedAuthority, gatewayAmbiguous),
                herkunft == null ? null : new SiteComponentsDto.HerkunftDto(
                        SiteComponentsDto.HerkunftDto.GERAETESUCHE, herkunft.suchId(), herkunft.gesuchtAm(),
                        herkunft.uebernommenAm()),
                rejectedReason, haengtAn);
    }

    private ComponentTemplateDto exactTemplate(String templateRef, Integer templateVersion) {
        if (templateRef == null || templateVersion == null) return null;
        return templates.findExactByRef(BuiltinComponentTemplates.PUBLIC_KINDS,
                templateRef, templateVersion).orElse(null);
    }

    /**
     * Soll gegen Ist, ohne zu raten.
     *
     * <ul>
     *   <li>{@code unreported} - die Box hat sich zur Geräte-Konfiguration nie
     *       geäußert (ältere Software, oder noch kein Herzschlag). „Unbekannt",
     *       nie „nicht angekommen".</li>
     *   <li>{@code in_sync} - die angewandte Revision IST die komponierte.</li>
     *   <li>{@code pending} - es liegt eine neuere Fassung an, die die Box noch
     *       nicht angewandt hat.</li>
     *   <li>{@code held} - die Box hat GENAU diese Fassung gesehen und bewusst
     *       nichts angewandt (Befund L1): das Portal nennt kein verbundenes
     *       Gerät mehr, und das ist ausdrücklich keine Anweisung, eine laufende
     *       Anlage leerzuräumen. Ohne diesen Zustand las sich der Halt für immer
     *       als „unterwegs" - eine Behauptung über einen Push, der längst
     *       beantwortet ist.</li>
     *   <li>{@code no_gateway_device} - es gibt gar keinen Empfaenger (L10,
     *       siehe die vier-Argument-Form darunter).</li>
     *   <li>{@code box_managed} - die BOX meldet, dass sie ihre Geraete selbst
     *       pflegt (Befund L8). Dann gibt es gar kein Soll/Ist-Verhaeltnis
     *       mehr: sie leitet ihre lokalen Dateien aus keinem Push ab, und die
     *       zuletzt angewandte Revision ist eine Aussage ueber eine Aera, die
     *       vorbei ist. Ohne diesen Zustand behauptete das Portal nach einer
     *       Rueckgabe der Autoritaet dauerhaft „Aenderung unterwegs zur Box".</li>
     * </ul>
     *
     * <p><b>⚠ {@code held} gilt nur für GENAU die anliegende Fassung.</b> Ist
     * der Halt einer ÄLTEREN Revision gemeldet und liegt inzwischen eine neuere
     * an, ist die Antwort wieder {@code pending} - die neue hat die Box noch
     * nicht gesehen.
     *
     * <p><b>⚠ Öffentlich, weil die Flotten-Sicht der Stufe 6 sie MITBENUTZT</b>
     * ({@code AdminComponentFleetController}). Dieselbe Frage darf nicht zwei
     * Antworten haben - eine zweite Ableitung im Admin-Aggregat wäre genau die
     * Doppeldeutigkeit, gegen die das ganze Einheitsmodell gebaut ist (das
     * {@code worstStatus}-Muster, nur richtig herum: EINE Stelle statt zweier
     * wortgleicher Kopien).
     */
    public static String syncStatus(String soll, String applied) {
        return syncStatus(soll, applied, null, null, false);
    }

    /**
     * Dasselbe Urteil MIT dem gemeldeten Halt, aber ohne die gemeldete
     * Autoritaet und ohne das Empfaenger-Wissen.
     *
     * <p>⚠ Die Flotten-Sicht der Stufe 6 faehrt seit Befund L8 die
     * FUENF-Argument-Form: sie kennt inzwischen auch die Autoritaet (sie steht
     * als Spalte auf {@code device_component_apply}), nur den fehlenden
     * Empfaenger nicht - und was sie nicht weiss, behauptet sie nicht. Diese
     * Form bleibt als schmale Stufe der Leiter „beantworte die Frage ohne das
     * jeweils fehlende Wissen".
     */
    public static String syncStatus(String soll, String applied, String held) {
        return syncStatus(soll, applied, held, null, false);
    }

    /**
     * Dasselbe Urteil, plus der EINE Fall, den Revisionen allein nicht
     * ausdruecken koennen: {@code no_gateway_device} - die Anlage hat mehrere
     * Geraete und keins davon ist als steuerndes Geraet des Speichers
     * hinterlegt, es gibt also keinen Empfaenger fuer den Push.
     *
     * <p>⚠ Er ersetzt nur die zwei Urteile, die dadurch UNEHRLICH wuerden:
     * {@code unreported} („unbekannt", obwohl der Grund bekannt ist) und
     * {@code pending} („unterwegs", obwohl nichts unterwegs sein kann). Ein
     * {@code in_sync} bleibt {@code in_sync} - was laeuft, laeuft, auch wenn
     * die naechste Aenderung erst ein Geraet braucht.
     *
     * <p>⚠ Und ein gemeldeter HALT schlaegt ihn: die Box hat GENAU diese
     * Fassung bekommen, also gab es einen Empfaenger. Was das Geraet SAGT
     * gewinnt gegen das, was wir aus den Stammdaten ableiten - beides zugleich
     * kann ohnehin nicht wahr sein (ohne Empfaenger geht kein Push hinaus, den
     * die Box halten koennte).
     *
     * <p>Die schmaleren Formen darueber beantworten die Frage ohne das jeweils
     * fehlende Wissen und behaupten dann bewusst nichts, statt einen Grund zu
     * erfinden.
     */
    public static String syncStatus(String soll, String applied, String held,
            boolean gatewayAmbiguous) {
        return syncStatus(soll, applied, held, null, gatewayAmbiguous);
    }

    /**
     * Dasselbe Urteil, plus die vom GERAET gemeldete Autoritaet (Befund L8).
     *
     * <p>{@code reportedAuthority} ist das IST - was die Box ueber sich selbst
     * sagt -, nie das Soll aus {@code site.component_authority}. Die zwei
     * koennen legitim auseinandergehen: unmittelbar nach einer Rueckgabe faehrt
     * eine offline gewesene Box noch den Portal-Stand, und dann ist „Laeuft auf
     * dem Geraet · Fassung N" die WAHRHEIT. Erst wenn sie den Push wirklich
     * gesehen und die Autoritaet zurueckgenommen hat, meldet sie {@code box} -
     * und ab da ist jede Revisions-Aussage sinnlos.
     *
     * <p><b>⚠ Verglichen wird WOERTLICH gegen {@code "box"}, nie ueber
     * {@link ComponentAuthority#of}</b>: dessen sichere Richtung („alles, was
     * nicht portal ist, ist box") ist hier genau falsch - {@code null} heisst
     * „die Box hat sich dazu nicht geaeussert" (eine aeltere Box meldet den
     * Block gar nicht) und darf nie zu einer Aussage werden.
     *
     * <p><b>Es steht ZUERST</b>, auch vor der Soll-Pruefung: ohne Soll/Ist-
     * Verhaeltnis ist {@code unreported} („unbekannt") unehrlich, sobald die
     * Box den Grund selbst genannt hat - dieselbe Regel, aus der
     * {@code no_gateway_device} das {@code pending} verdraengt.
     */
    public static String syncStatus(String soll, String applied, String held,
            String reportedAuthority, boolean gatewayAmbiguous) {
        if (ComponentAuthority.BOX.equals(reportedAuthority)) {
            return "box_managed";
        }
        if (soll == null || soll.isBlank()) {
            // Ohne Soll gibt es nichts zu vergleichen - auch ein gemeldeter
            // Halt macht daraus keine bewertbare Lage.
            return "unreported";
        }
        if (settled(soll, applied)) {
            return "in_sync";
        }
        if (holds(soll, held)) {
            return "held";
        }
        if (gatewayAmbiguous) {
            return "no_gateway_device";
        }
        return applied == null || applied.isBlank() ? "unreported" : "pending";
    }

    /** Ob Soll und Ist nachweislich dasselbe sagen. */
    private static boolean settled(String soll, String applied) {
        return applied != null && !applied.isBlank() && soll != null && !soll.isBlank()
                && soll.equals(applied);
    }

    /**
     * Ob die Box GENAU die anliegende Fassung gesehen und bewusst nichts
     * angewandt hat. Ein Halt einer AELTEREN Fassung beruhigt die neuere nicht -
     * die hat die Box noch gar nicht gesehen.
     */
    private static boolean holds(String soll, String held) {
        return held != null && !held.isBlank() && soll != null && soll.equals(held);
    }

    private String writeJson(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (Exception e) {
            throw new IllegalStateException("cannot serialize component definition", e);
        }
    }

}
