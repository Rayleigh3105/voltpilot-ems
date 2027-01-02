package com.voltpilot.api.web;

import com.voltpilot.api.modul.ModulZiel;
import com.voltpilot.api.modul.ZielArt;
import com.voltpilot.api.components.ComponentConnectionReceipts;
import com.voltpilot.api.components.ComponentConnectionSchema;
import com.voltpilot.api.components.ComponentService;
import com.voltpilot.api.components.ModbusGeraetService;
import com.voltpilot.api.components.SelfBuildComponentService;
import com.voltpilot.api.probe.ProbeResult;
import com.voltpilot.api.probe.ProbeService;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.uems.BelegeImWeg;
import com.voltpilot.api.web.dto.ComponentDefinitionDto;
import com.voltpilot.api.web.dto.ComponentMatchDto;
import com.voltpilot.api.web.dto.ComponentTemplateDto;
import com.voltpilot.api.web.dto.ComponentActivationStatusDto;
import com.voltpilot.api.web.dto.ComponentTestRequest;
import com.voltpilot.api.web.dto.SaveComponentRequest;
import com.voltpilot.api.web.dto.SaveSelfBuildRequest;
import com.voltpilot.api.web.dto.RollbackComponentRequest;
import com.voltpilot.api.web.dto.SelfBuildReadRequest;
import com.voltpilot.api.web.dto.SelfBuildReadResult;
import com.voltpilot.api.web.dto.SiteComponentTemplateDto;
import com.voltpilot.api.web.dto.SiteComponentTemplateRequest;
import com.voltpilot.api.web.dto.SiteComponentsDto;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import jakarta.validation.Valid;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Der EINE Anlege-Weg als Kunden-Route (Einheitsmodell Stufe 1, Konzept
 * vp-komponenten-einheit-h2 Teil 4).
 *
 * <p>Mandanten-gefenced wie jede {@code /api/v1/sites/**}-Route
 * ({@link SiteConsumerController}, {@link SiteFlowController},
 * {@link SiteProbeController}): KEIN {@code @PreAuthorize} - Authentifizierung
 * plus Postgres-RLS sind der Zaun. Der Mandant eines Kunden kommt aus dem
 * JWT-Anspruch, ein Portal-Admin erreicht jede Anlage über den
 * {@code X-Tenant-Id}-Umschalter auf demselben RLS-Pfad, und eine fremde Anlage
 * ist 404 statt 403.
 *
 * <p><b>Der Verbindungstest ist Teil DIESER Fläche</b>, nicht ein Nachbar:
 * er hinterlegt den Beleg, ohne den {@code POST}/{@code PUT} nicht speichern
 * (die Verbindungstest-Pflicht, {@link ComponentConnectionReceipts}). Die
 * Prüfung selbst führt die BOX aus - über den Probe-Kanal, mit genau der
 * Maschinerie, die die {@code :8484}-Taste seit je benutzt.
 *
 * <p>Das Löschen läuft weiterhin über
 * {@link SiteEntityAdoptController#deleteEntity} - die Folgenliste, der
 * kWp-Rückbau und die Schutz-Regeln (eine plattform-komponierte Basis-Zeile ist
 * nicht löschbar) wohnen dort und werden hier nicht ein zweites Mal formuliert.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}")
public class SiteComponentController {

    private final Geltungsbereich geltungsbereich;
    private final ComponentService components;
    private final ComponentConnectionReceipts receipts;
    private final ProbeService probes;
    private final SelfBuildComponentService selfBuild;
    private final com.voltpilot.api.components.ZaehlerbaumService zaehlerbaum;
    private final ModbusGeraetService geraete;

    public SiteComponentController(Geltungsbereich geltungsbereich, ComponentService components,
            ComponentConnectionReceipts receipts,
            ProbeService probes, SelfBuildComponentService selfBuild,
            com.voltpilot.api.components.ZaehlerbaumService zaehlerbaum, ModbusGeraetService geraete) {
        this.selfBuild = selfBuild;
        this.geraete = geraete;
        this.geltungsbereich = geltungsbereich;
        this.components = components;
        this.receipts = receipts;
        this.probes = probes;
        this.zaehlerbaum = zaehlerbaum;
    }

    /** Die Komponenten dieser Anlage samt Autoritäts- und Soll/Ist-Stand. */
    @GetMapping("/components")
    public SiteComponentsDto list(@PathVariable UUID siteId) {
        return components.list(siteId);
    }

    /** Anlegen. Ohne bestandenen Verbindungstest: 422 mit dem Grund. */
    @PostMapping("/components")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto create(@PathVariable UUID siteId,
            @Valid @RequestBody SaveComponentRequest request, @AuthenticationPrincipal Jwt jwt) {
        return components.create(siteId, request, subject(jwt));
    }

    /** Verbindung ändern - eine NEUE Fassung, die alte bleibt abrufbar. */
    @PutMapping("/components/{entityId}")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto update(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @Valid @RequestBody SaveComponentRequest request, @AuthenticationPrincipal Jwt jwt) {
        return components.update(siteId, entityId, request, subject(jwt));
    }

    /**
     * Umhängen (Zählerbaum-Konzept, R5 „Seit wann?"): dieselbe Prüfung wie
     * beim Anlegen (R6), nur mit der Tages-Mechanik eines Bestandswerts.
     */
    @PutMapping("/components/{entityId}/haengt-an")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto haengtAnSetzen(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @RequestBody com.voltpilot.api.web.dto.HaengtAnRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        String seitWannWort = request.seitWann();
        com.voltpilot.api.components.ZaehlerbaumService.SeitWann seitWann;
        if (com.voltpilot.api.web.dto.HaengtAnRequest.SCHON_IMMER.equals(seitWannWort)) {
            seitWann = com.voltpilot.api.components.ZaehlerbaumService.SeitWann.SCHON_IMMER;
        } else if (com.voltpilot.api.web.dto.HaengtAnRequest.AB_TAG.equals(seitWannWort)) {
            if (request.ab() == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "„Umgebaut am …“ braucht ein Datum.");
            }
            seitWann = com.voltpilot.api.components.ZaehlerbaumService.SeitWann.AB_TAG;
        } else {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "„Seit wann?“ fehlt: schon_immer oder ab_tag.");
        }
        zaehlerbaum.umhaengen(siteId, entityId, request.haengtAn(), seitWann, request.ab(), subject(jwt));
        return components.list(siteId);
    }

    /** Die Fassungen einer Komponente, neueste zuerst. */
    @GetMapping("/components/{entityId}/versions")
    public List<ComponentDefinitionDto> versions(@PathVariable UUID siteId,
            @PathVariable UUID entityId) {
        return components.versions(siteId, entityId);
    }

    /** Änderungsmarker; alte Messwerte bleiben unverändert. */
    @GetMapping("/components/{entityId}/events")
    public List<com.voltpilot.api.web.dto.ComponentChangeEventDto> events(
            @PathVariable UUID siteId, @PathVariable UUID entityId) {
        return components.events(siteId, entityId);
    }

    @GetMapping("/components/{entityId}/activation-status")
    public ComponentActivationStatusDto activationStatus(@PathVariable UUID siteId,
            @PathVariable UUID entityId) {
        return components.activationStatus(siteId, entityId);
    }

    /** Zurück auf eine frühere Fassung - ein Klick, kein Support-Fall. */
    @PostMapping("/components/{entityId}/versions/{version}/rollback")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto rollback(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @PathVariable int version, @Valid @RequestBody RollbackComponentRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        return components.rollback(siteId, entityId, version, request.expectedRevision(), subject(jwt));
    }

    // ---- Die SELBSTBAU-TÜR (Einheitsmodell Stufe 3) -----------------------

    /**
     * „Jetzt lesen": EIN Kanal, einmal, am echten Gerät - mit Roh- UND
     * skaliertem Wert nebeneinander (Konzept vp-modbus-baukasten-k6 §2.3).
     *
     * <p>Es ist zugleich der Verbindungstest von Schritt 1: ein Erfolg
     * hinterlegt den Beleg, der das Speichern freigibt. Ein Timeout ist wie
     * überall auf dieser Fläche ein ehrlicher AUSGANG (HTTP 200 mit
     * {@code errorCode}), kein Fehler.
     */
    @PostMapping("/components/custom/read")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SelfBuildReadResult readCustom(@PathVariable UUID siteId,
            @Valid @RequestBody SelfBuildReadRequest request, @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.read(siteId, request.deviceId(), request.connection(), request.channel(),
                subject(jwt));
    }

    /** Ein selbst definiertes Modbus-Gerät anlegen. */
    @PostMapping("/components/custom")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto createCustom(@PathVariable UUID siteId,
            @Valid @RequestBody SaveSelfBuildRequest request, @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.create(siteId, request, subject(jwt));
    }

    /** Ein selbst definiertes Gerät ändern - eine NEUE Fassung. */
    @PutMapping("/components/custom/{entityId}")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto updateCustom(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @Valid @RequestBody SaveSelfBuildRequest request, @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.update(siteId, entityId, request, subject(jwt));
    }

    /**
     * Ein selbst definiertes Gerät entfernen - samt seinem Lese-Flow.
     *
     * <p>Es ist bewusst eine EIGENE Route und nicht der Entitäts-Löschweg: nur
     * hier wird auch der generierte Leseplan zurückgezogen, und eine Komponente
     * ohne Gerät, deren Flow weiterläuft, wäre genau die halbe Wahrheit, die
     * dieses Modell vermeidet.
     */
    @DeleteMapping("/components/custom/{entityId}")
    @Recht(value = "komponente.loeschen", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto deleteCustom(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.delete(siteId, entityId, subject(jwt));
    }

    // ---- Steuern freigeben (Einheitsmodell Stufe 4) -----------------------

    /**
     * Der gefuehrte Schalt-Test: schreibt EINMAL, laesst die Box das
     * automatische Aus armieren und speichert nur den Beleg. Er ist noch keine
     * Freigabe - die entsteht erst mit der Bestaetigung des Kunden.
     */
    @PostMapping("/components/custom/{entityId}/switch-test")
    @Recht(value = "schalttest.durchfuehren", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.ANDERES)
    public SelfBuildComponentService.SwitchTestResult switchTest(@PathVariable UUID siteId,
            @PathVariable UUID entityId,
            @RequestBody SelfBuildComponentService.SwitchTestRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.switchTest(siteId, entityId, request, subject(jwt));
    }

    /** Bricht den laufenden Test ab und schreibt den Sicherheitswert SOFORT. */
    @PostMapping("/components/custom/{entityId}/switch-test/cancel")
    @Recht(value = "schalttest.durchfuehren", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.ANDERES)
    public SelfBuildComponentService.SwitchTestResult switchCancel(@PathVariable UUID siteId,
            @PathVariable UUID entityId,
            @RequestBody SelfBuildComponentService.SwitchTestRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.switchCancel(siteId, entityId, request, subject(jwt));
    }

    /** Die Freigabe - nur mit bestandenem Test UND bestaetigter Wirkung. */
    @PostMapping("/components/custom/{entityId}/switch-release")
    @Recht(value = "freigabe.erteilen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.ANDERES)
    public SiteComponentsDto switchRelease(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @RequestBody SelfBuildComponentService.SwitchReleaseRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.switchRelease(siteId, entityId, request, subject(jwt));
    }

    /** Nimmt die Freigabe zurueck - das Geraet ist danach wieder ein Sensor. */
    @DeleteMapping("/components/custom/{entityId}/switch-release")
    @Recht(value = "freigabe.erteilen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public SiteComponentsDto switchRevoke(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.switchRevoke(siteId, entityId, subject(jwt));
    }

    // ---- Gerät mit Schreibwerten (Steuerlogik K3) ---------------------------

    /** Ein eigenes Modbus-Gerät mit Schreibwerten anlegen; die Box liest und schreibt es selbst. */
    @PostMapping("/components/custom/geraet")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto createGeraet(@PathVariable UUID siteId,
            @RequestBody ModbusGeraetService.SpeichernRequest request, @AuthenticationPrincipal Jwt jwt) {
        return geraete.speichern(siteId, null, request, subject(jwt));
    }

    /** Die Definition eines Selbstbau-Geräts mit Schreibwerten ersetzen - eine neue Fassung. */
    @PutMapping("/components/custom/{entityId}/geraet")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public SiteComponentsDto updateGeraet(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @RequestBody ModbusGeraetService.SpeichernRequest request, @AuthenticationPrincipal Jwt jwt) {
        return geraete.speichern(siteId, entityId, request, subject(jwt));
    }

    /** Der Test EINES Schreibwerts: schreibt einmal, zurück auf den Ruhewert nach 30 s. */
    @PostMapping("/components/custom/{entityId}/geraet/test")
    @Recht(value = "schalttest.durchfuehren", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.ANDERES)
    public SelfBuildComponentService.SwitchTestResult testGeraet(@PathVariable UUID siteId,
            @PathVariable UUID entityId, @RequestBody ModbusGeraetService.TestRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        return geraete.test(siteId, entityId, request, subject(jwt));
    }

    /** Die Freigabe der Schreibwerte - nur mit bestandenem Test je Schreibwert UND bestätigter Wirkung. */
    @PostMapping("/components/custom/{entityId}/geraet/freigabe")
    @Recht(value = "freigabe.erteilen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.ANDERES)
    public SiteComponentsDto freigabeGeraet(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @RequestBody ModbusGeraetService.FreigabeRequest request, @AuthenticationPrincipal Jwt jwt) {
        return geraete.freigeben(siteId, entityId, request, subject(jwt));
    }

    /** Nimmt die Freigabe der Schreibwerte zurück - die Box liest weiter, schreibt nichts mehr. */
    @DeleteMapping("/components/custom/{entityId}/geraet/freigabe")
    @Recht(value = "freigabe.erteilen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public SiteComponentsDto freigabeGeraetZuruecknehmen(@PathVariable UUID siteId, @PathVariable UUID entityId,
            @AuthenticationPrincipal Jwt jwt) {
        return geraete.zuruecknehmen(siteId, entityId, subject(jwt));
    }

    /** Die PRIVATEN Vorlagen dieser Anlage (kein Katalog, kein Teilen). */
    @GetMapping("/component-templates")
    public List<SiteComponentTemplateDto> siteTemplates(@PathVariable UUID siteId) {
        return selfBuild.templates(siteId);
    }

    /** „Duplizieren": aus einem Gerät wird eine private Vorlage dieser Anlage. */
    @PostMapping("/components/custom/{entityId}/duplicate")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public List<SiteComponentTemplateDto> duplicate(@PathVariable UUID siteId,
            @PathVariable UUID entityId,
            @Valid @RequestBody(required = false) SiteComponentTemplateRequest body,
            @AuthenticationPrincipal Jwt jwt) {
        return selfBuild.duplicate(siteId, entityId, body == null ? null : body.label(),
                subject(jwt));
    }

    /**
     * Eine private Vorlage umbenennen (Einheitsmodell Stufe 6).
     *
     * <p>VOLLE Darstellung von Name und Notiz: ein leerer Name wird abgelehnt
     * (eine namenlose Vorlage wäre in der Auswahl nicht unterscheidbar), eine
     * leere Notiz LÖSCHT sie - die Semantik des Komponenten-Alias.
     */
    @PutMapping("/component-templates/{templateRef}")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public List<SiteComponentTemplateDto> renameTemplate(@PathVariable UUID siteId,
            @PathVariable String templateRef,
            @Valid @RequestBody SiteComponentTemplateRequest body) {
        return selfBuild.renameTemplate(siteId, templateRef, body.label(), body.note());
    }

    /** Eine private Vorlage entfernen. Geräte, die daraus entstanden, bleiben. */
    @DeleteMapping("/component-templates/{templateRef}")
    @Recht(value = "komponente.loeschen", ziel = RechtZiel.ANLAGE)
    public List<SiteComponentTemplateDto> deleteTemplate(@PathVariable UUID siteId,
            @PathVariable String templateRef) {
        return selfBuild.deleteTemplate(siteId, templateRef);
    }

    /**
     * „Verbindung testen": die Box liest das NOCH NICHT gespeicherte Gerät
     * einmal und antwortet mit den dekodierten Messwerten oder einer benannten
     * deutschen Fehlerklasse.
     *
     * <p>Ein ERFOLG hinterlegt den Beleg, der das Speichern freigibt - und zwar
     * für genau diese Anlage, Vorlage und Verbindung. Ein Fehlschlag hinterlegt
     * nichts: das ist die Verbindungstest-Pflicht, und sie ist genau dann etwas
     * wert, wenn sie nur ein echtes Ja durchlässt.
     *
     * <p>Ein Timeout ist ein ehrlicher AUSGANG (HTTP 200 mit
     * {@code errorCode: timeout}), kein Fehler - dieselbe Regel wie beim
     * Register-Probe.
     */
    @PostMapping("/component-test")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public ProbeResult test(@PathVariable UUID siteId,
            @Valid @RequestBody ComponentTestRequest request, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        ComponentTemplateDto template = components.templateForTest(siteId, request.entityId(),
                request.templateRef(), request.templateVersion());
        Map<String, Object> connection = new LinkedHashMap<>();
        if (request.connection() != null) {
            connection.putAll(request.connection());
        }
        if (request.entityId() != null) {
            connection = components.connectionForTest(siteId, request.entityId(), template,
                    connection);
        }
        // Dieselbe Regel wie beim Speichern, mit demselben Satz: der Test ist die
        // Stelle, an der der Kunde die Eckpunkte AUSPROBIERT, und er soll dort
        // dieselbe Auskunft bekommen wie beim Klick auf Speichern.
        components.requireUsableVoltageBounds(connection);
        // Und dieselbe Typgrenze wie beim Speichern: ein Test mit einem Zahlenfeld als Text
        // wäre sonst grün, obwohl die Box das gespeicherte Gerät später ablehnt.
        ComponentConnectionSchema.require(template, connection);

        Map<String, Object> fuerBox = components.verbindungFuerBox(siteId, template, connection);
        ProbeResult result = probes.testConnection(siteId, request.deviceId(), request.entityId(), "verbindung",
                template.brand(), template.model(), template.family(), request.role(), fuerBox,
                subject(jwt));
        if (passed(result)) {
            receipts.record(siteId, template.templateRef(), template.version(), connection);
        } else {
            // Der HALBE Beleg (Live-Fall Mühlfeldweg 2, 21.08.2026): das Gerät hat
            // geantwortet, die übrigen Kanäle sind angekommen, und GENAU EINER
            // fehlt nachweislich (heute: der Ladestand einer Batterie ohne
            // gekoppeltes BMS). Das beantwortet die Frage, für die die
            // Verbindungstest-Pflicht existiert - „ist dieses Gerät unter dieser
            // Adresse erreichbar?" -, also wird der Beleg hinterlegt, aber MIT dem
            // Namen des fehlenden Kanals. Er gibt das Speichern erst frei, wenn
            // der Kunde genau diesen Kanal ausdrücklich abnickt
            // ({@code ComponentService.requireTestedConnection}).
            //
            // Der Kanal kommt aus dem Ergebnis der BOX, nie aus dem Aufruf: der
            // Client kann sich damit keinen Ausnahmeweg herbeireden.
            String channel = overridableChannel(result);
            if (channel != null) {
                receipts.recordOverridable(siteId, template.templateRef(),
                        template.version(), connection, channel);
            }
        }
        return result;
    }

    /**
     * Der Kanal, den dieser Lauf als FEHLEND ausgewiesen hat - oder {@code null}.
     *
     * <p>Bewusst eng: die GANZE Anfrage muss durchgelaufen sein (keine
     * Ratenbegrenzung, kein Timeout), es muss GENAU EINE Zeile geben, sie muss
     * wirklich Messwerte gelesen haben, und ihr Befund muss einen Kanal nennen,
     * ohne den eine Anlage überhaupt betrieben werden DARF. Ein kaputter Rahmen
     * ({@code out_of_range}) und die Leerantwort des Loggers ({@code no_answer})
     * sind ausdrücklich KEINE solchen Fälle - sie sagen, dass die Lesung selbst
     * nicht zu trauen ist.
     */
    private static String overridableChannel(ProbeResult result) {
        if (result == null || result.errorCode() != null || result.results() == null
                || result.results().size() != 1) {
            return null;
        }
        ProbeResult.OpResult line = result.results().get(0);
        if (line.ok() || line.finding() == null || !line.finding().overridable()
                || line.reading() == null || !line.reading().any()) {
            return null;
        }
        return line.finding().channel();
    }

    /**
     * „Kennen wir dieses Gerät schon?": die verwaiste Komponente, die ein
     * Speichern ÜBERNEHMEN würde - der Vorschlag VOR dem Klick
     * (Alias-Kontinuität, Live-Fall Herzogau 20.08.2026).
     *
     * <p>Er existiert, damit der Assistent sagen kann „Das ist vermutlich Ihre
     * bisherige ‚Fronius Anlage WR1'" statt stillschweigend eine namenlose
     * Parallel-Komponente anzulegen. Die ENTSCHEIDUNG bleibt beim Server: es ist
     * wörtlich dieselbe Regel, die {@code create} danach fährt - ein zweiter
     * Fingerabdruck im Portal würde von ihr abdriften.
     *
     * <p>Er ändert NICHTS: kein Schreibvorgang, kein Beleg, keine Nachricht an
     * die Box. Kein Treffer ist {@code 204}, nie ein Fehler - „es entsteht eine
     * neue Komponente" ist ein völlig normaler Ausgang.
     */
    @PostMapping("/component-match")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public ResponseEntity<ComponentMatchDto> match(@PathVariable UUID siteId,
            @Valid @RequestBody ComponentTestRequest request) {
        ComponentMatchDto hit = components.match(siteId, request.role(), request.templateRef(),
                request.connection());
        return hit == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(hit);
    }

    /**
     * „Auf ‚aus‘ stellen“ (Heizstab V1, HZ-5 = A): die Box stellt an jedem Ausgang des Shelly
     * „nach Stromausfall: aus“ ein - nur auf diesen ausdrücklichen Klick, nie beim Anlegen. Eine
     * Geräte-EINSTELLUNG, kein Schaltbefehl. Dieselbe Form wie der Verbindungstest; die Antwort
     * trägt je Ausgang die danach gelesene Einstellung ({@code ausgaenge}). Nur für Shelly.
     */
    @PostMapping("/component-nach-stromausfall-aus")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public ProbeResult nachStromausfallAus(@PathVariable UUID siteId,
            @Valid @RequestBody ComponentTestRequest request, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        ComponentTemplateDto template = components.templateForTest(siteId, request.entityId(),
                request.templateRef(), request.templateVersion());
        if (!"shelly_http".equals(template.communication())) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Diese Einstellung gibt es nur an einem Shelly.");
        }
        Map<String, Object> connection =
                request.connection() == null ? Map.of() : new LinkedHashMap<>(request.connection());
        if (request.entityId() != null) {
            connection = components.connectionForTest(siteId, request.entityId(), template, connection);
        }
        return probes.nachStromausfallAus(siteId, request.deviceId(), request.entityId(), connection,
                subject(jwt));
    }

    /**
     * Ob dieser Lauf das Speichern freigibt. Bewusst streng: die GANZE Anfrage
     * muss ohne Ablehnung durchgelaufen sein UND die eine Zeile {@code ok}
     * melden. Ein Timeout, eine Ratenbegrenzung oder eine leere Antwort sind
     * kein Ja.
     */
    private static boolean passed(ProbeResult result) {
        if (result == null || result.errorCode() != null || result.results() == null
                || result.results().isEmpty()) {
            return false;
        }
        return result.results().stream().allMatch(ProbeResult.OpResult::ok);
    }

    private void requireSite(UUID siteId) {
        geltungsbereich.requireSite(siteId);
    }

    private static String subject(Jwt jwt) {
        return jwt == null ? null : jwt.getSubject();
    }

    /** Deutsche Gründe erreichen das Portal als {"message": ...} (MastrController-Muster). */
    /**
     * Ein selbst definiertes Gerät ist Beleg freigegebener Berichtsstände
     * (UEMS AP-12 E13 S2): 409 {@code berichts_belege} mit der Liste - nichts geschrieben.
     */
    @ExceptionHandler(BelegeImWeg.class)
    public ResponseEntity<Map<String, Object>> belegeImWeg(BelegeImWeg e) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(e.koerper());
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, Object>> onStatusException(ResponseStatusException e) {
        return ResponseEntity.status(e.getStatusCode())
                .body(Map.of("message", e.getReason() == null ? "Fehler" : e.getReason()));
    }

}
