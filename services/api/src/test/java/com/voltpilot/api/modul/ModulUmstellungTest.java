package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.modul.ModulNutzung.Nutzung;
import com.voltpilot.api.modul.ModulUmstellungService.Kunde;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die Umstellung auf Pakete (VOE-156, Teil umstellung) gegen echtes TimescaleDB: die Ermittlung der Nutzung gegen
 * einen Datenbestand mit jedem Fall (genutzt, nicht genutzt, von der Basis getragen, beendeter Kunde), der Stand je
 * Kunde, der Start nur bei vollständiger Entscheidung und die Rücknahme.
 *
 * <p>Der Bestand ist je Test ein eigener Kunde, damit kein Fall den anderen färbt; {@code nutzungVon} liest die
 * Ermittlung für alle und greift den einen heraus.
 */
@Testcontainers(disabledWithoutDocker = true)
class ModulUmstellungTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;
    private static JdbcTemplate admin;
    private static ModulNutzung nutzung;
    private static ModulUmstellung schalter;
    private static ModulUmstellungService service;
    private static ModulBuchungService buchung;

    @BeforeAll
    static void migrieren() {
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", APP_USER, "appDbPassword", APP_PW,
                        "adminDbUser", ADMIN_USER, "adminDbPassword", ADMIN_PW)));
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(ADMIN_USER);
        ds.setPassword(ADMIN_PW);
        admin = new JdbcTemplate(ds);
        Clock uhr = Clock.fixed(Instant.parse("2027-03-15T10:00:00Z"), BERLIN);
        ModulKatalog katalog = new ModulKatalog(new ObjectMapper());
        nutzung = new ModulNutzung(admin, katalog, new com.voltpilot.api.profile.AnwendungKatalog(new ObjectMapper()));
        schalter = new ModulUmstellung(admin, uhr);
        ModulBuchungRepository buchungen = new ModulBuchungRepository(admin);
        service = new ModulUmstellungService(katalog, nutzung, buchungen, schalter, new ModulProperties(false), admin,
                uhr, true);
        buchung = new ModulBuchungService(katalog, buchungen, new ModulAnfrageRepository(admin, admin),
                new com.voltpilot.api.repo.TenantRepository(admin), ds, uhr);
    }

    // ---------------------------------------------------------------------------------------------- Bestand

    private record Anlage(UUID tenant, UUID site) {
    }

    private Anlage kunde(String segment) {
        UUID tenant = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, ?) RETURNING id", UUID.class,
                "Kunde " + UUID.randomUUID().toString().substring(0, 8), segment);
        UUID site = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, 'Anlage', 'DE-LU')"
                + " RETURNING id", UUID.class, tenant);
        return new Anlage(tenant, site);
    }

    private UUID punkt(Anlage a, String typ) {
        return root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, entity_type, "
                + "edge_source_id) VALUES (?, ?, 'consumer', ?, ?, ?) RETURNING id", UUID.class, a.tenant(), a.site(),
                typ, typ, "quelle-" + UUID.randomUUID());
    }

    private void regel(Anlage a, String typ, String lebensphase) {
        UUID punkt = punkt(a, typ);
        root.update("INSERT INTO consumer_profile (entity_id, tenant_id, site_id, control_kind, rated_power_kw) "
                + "VALUES (?, ?, ?, 'on_off', 1)", punkt, a.tenant(), a.site());
        root.update("INSERT INTO consumer_policy (entity_id, tenant_id, site_id, version, lifecycle, document, "
                + "content_hash, created_by) VALUES (?, ?, ?, 1, ?, '{}'::jsonb, 'sha256:test', 'test')", punkt,
                a.tenant(), a.site(), lebensphase);
    }

    private void speicher(Anlage a, boolean gesteuert) {
        root.update("INSERT INTO device_battery_control (device_id, tenant_id, site_id, state, control_enabled, "
                + "certified, state_since, reported_at) VALUES (?, ?, ?, ?, ?, true, now(), now())",
                UUID.randomUUID(), a.tenant(), a.site(), gesteuert ? "gesteuert" : "beobachtet", gesteuert);
    }

    private void ueberwachung(Anlage a, String herkunft, boolean aktiv) {
        root.update("INSERT INTO ueberwachung (tenant_id, wertart, bezug, bedingung, schwere, empfaenger, herkunft, "
                + "aktiv, angelegt_von) VALUES (?, ?, '{\"anlage\":\"x\"}', "
                + "'{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"]}', 'warnung', '[]', ?, ?, 'test')",
                a.tenant(), "w-" + UUID.randomUUID(), herkunft, aktiv);
    }

    private void ladepunkt(Anlage a) {
        UUID geraet = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref, kind) VALUES "
                + "(?, ?, ?, 'charger') RETURNING id", UUID.class, a.tenant(), a.site(), "VP-" + UUID.randomUUID());
        root.update("INSERT INTO device_charge_point (device_id, charge_point_id, tenant_id, site_id, connected, "
                + "ready, reported_at) VALUES (?, ?, ?, ?, true, true, now())", geraet, "saeule-" + UUID.randomUUID(),
                a.tenant(), a.site());
    }

    private void direktvermarktung(Anlage a, String zustand) {
        root.update("INSERT INTO direktvermarktung (id, tenant_id, site_id, partner, zustand, ende) VALUES (?, ?, ?, "
                + "'luox', ?, ?)", UUID.randomUUID(), a.tenant(), a.site(), zustand,
                "beendet".equals(zustand) ? LocalDate.of(2027, 1, 1) : null);
    }

    private void erzeugerVorgabe(Anlage a, String urheber) {
        erzeugerVorgabe(a, urheber, null);
    }

    private void erzeugerVorgabe(Anlage a, String urheber, String ende) {
        UUID geraet = root.queryForObject("INSERT INTO geraet (tenant_id, site_id, kennzeichen, einbau_kennzeichen, "
                + "geraeteart, eingebaut_am) VALUES (?, ?, 'WR1', 'WR1', 'wechselrichter', '2027-01-01T00:00:00Z')"
                + " RETURNING id", UUID.class, a.tenant(), a.site());
        root.update("INSERT INTO erzeuger_vorgabe (id, tenant_id, site_id, geraet_id, urheber, art, beginn, "
                + "beginn_genau, gesehen_bis, ende) VALUES (?, ?, ?, ?, ?, 'p_begrenzung', '2020-03-01T10:00:00Z', true, "
                + "'2020-03-01T10:10:00Z', ?::timestamptz)", UUID.randomUUID(), a.tenant(), a.site(), geraet, urheber,
                ende);
    }

    private UUID anlagensteuerung(Anlage a) {
        return root.queryForObject("INSERT INTO geraet (tenant_id, site_id, kennzeichen, einbau_kennzeichen, "
                + "geraeteart, eingebaut_am) VALUES (?, ?, 'AS1', 'AS1', 'controller', '2027-01-01T00:00:00Z')"
                + " RETURNING id", UUID.class, a.tenant(), a.site());
    }

    private void koppelbildFreigabe(Anlage a, boolean widerrufen) {
        root.update("INSERT INTO koppelbild_freigabe (tenant_id, site_id, geraet_id, platz, art, ziel, nr, band_min, "
                + "band_max, kommando, test_at, test_urteil, test_wert, physisch_bestaetigt, freigegeben_at, widerrufen_at, "
                + "widerrufen_grund) VALUES (?, ?, ?, 1, 'limit_pct', 'erzeugung_gesamt', 1, 0, 100, 'limit_pct', '2027-03-01T10:00:00Z', "
                + "'angenommen', 50, true, '2027-03-01T10:00:00Z', ?::timestamptz, ?)", a.tenant(), a.site(),
                anlagensteuerung(a), widerrufen ? "2027-03-02T10:00:00Z" : null, widerrufen ? "zurueckgenommen" : null);
    }

    private void begrenzungVonHand(Anlage a, String endet) {
        root.update("INSERT INTO device_override (tenant_id, site_id, kind, entity_id, target_value, ends_at) "
                + "VALUES (?, ?, 'erzeugung_begrenzen', ?, 50, ?::timestamptz)", a.tenant(), a.site(),
                punkt(a, "producer"), endet);
    }

    private void messstelle(Anlage a, boolean archiviert) {
        root.update("INSERT INTO messstelle (tenant_id, kennzeichen, name, art, medium, groesse, richtung, einheit, "
                + "wertart, archiviert_am) VALUES (?, 'MS-0001', 'Halle 1', 'gemessen', 'Strom', 'Wirkenergie', "
                + "'Bezug', 'kWh', 'Intervallmenge', ?)", a.tenant(), archiviert ? java.sql.Timestamp.from(
                Instant.parse("2027-02-01T00:00:00Z")) : null);
    }

    /** Ein Ablauf, wie ihn das Tor an die Box lässt: auf der Box, mit Artefakt; {@code knoten} ist sein Strategie-Knoten. */
    private void flow(Anlage a, String lebensphase, UUID flowId, String knoten) {
        root.update("INSERT INTO flow_definition (flow_id, flow_version, tenant_id, site_id, name, runtime, lifecycle,"
                + " document, artifact) VALUES (?, 1, ?, ?, 'Ablauf', 'edge', ?, ?::jsonb, '{}'::jsonb)", flowId,
                a.tenant(), a.site(), lebensphase,
                knoten == null ? "{\"nodes\":[]}" : "{\"nodes\":[{\"type\":\"" + knoten + "\"}]}");
    }

    private void flow(Anlage a, String lebensphase) {
        flow(a, lebensphase, UUID.randomUUID(), null);
    }

    private void steuerlogik(Anlage a, String zustand) {
        steuerlogik(a, zustand, null, null);
    }

    private void steuerlogik(Anlage a, String zustand, String herkunft, UUID geraet) {
        root.update("INSERT INTO steuerlogik (logik_id, fassung, tenant_id, site_id, name, quelltext, kanonisch, "
                + "artefakt, content_hash, bericht, zustand, herkunft, herkunft_geraet, herkunft_flow_id) VALUES (?, 1, "
                + "?, ?, 'Logik', 'q', 'k', 'a', ?, '{}'::jsonb, ?, ?, ?, ?)", UUID.randomUUID(), a.tenant(), a.site(),
                "sha256:" + "0".repeat(64), zustand, herkunft, geraet, herkunft == null ? null : UUID.randomUUID());
    }

    private List<String> nutzungVon(Anlage a) {
        return nutzung.alle().get(a.tenant()).stream().map(Nutzung::kennung).toList();
    }

    private Kunde zeile(Anlage a) {
        return service.uebersicht().kunden().stream().filter(k -> k.tenantId().equals(a.tenant())).findFirst()
                .orElseThrow();
    }

    // ---------------------------------------------------------------------------------------------- Ermittlung

    @Test
    void einKundeOhneNutzungIstMitLeererListeDabei() {
        Anlage a = kunde("B2C");
        assertThat(nutzung.alle()).containsKey(a.tenant());
        assertThat(nutzungVon(a)).isEmpty();
    }

    @Test
    void heizstabUndWallboxTraegtDieBasisZuhause() {
        Anlage a = kunde("B2C");
        regel(a, "heating-rod", "active");
        regel(a, "wallbox", "active");
        ladepunkt(a);
        assertThat(nutzungVon(a)).isEmpty();
    }

    @Test
    void heizstabLadepunktUndWallboxRegelInDerIndustrieSindNutzung() {
        Anlage heizstab = kunde("CI");
        regel(heizstab, "heating-rod", "active");
        assertThat(nutzungVon(heizstab)).containsExactly("regeln");

        Anlage laden = kunde("CI");
        ladepunkt(laden);
        assertThat(nutzungVon(laden)).containsExactly("ladepunkte");

        Anlage wallboxRegel = kunde("CI");
        regel(wallboxRegel, "wallbox", "active");
        assertThat(nutzungVon(wallboxRegel)).containsExactly("ladepunkte");
    }

    @Test
    void regelnFuerAndereGeraeteUndAktiveAblaeufeSindNutzungAuchImZuhause() {
        Anlage pumpe = kunde("B2C");
        regel(pumpe, "pump", "active");
        assertThat(nutzungVon(pumpe)).containsExactly("regeln");

        Anlage ablauf = kunde("B2C");
        flow(ablauf, "active");
        assertThat(nutzungVon(ablauf)).containsExactly("regeln");
    }

    @Test
    void einEntwurfEineZurueckgezogeneRegelUndEinAblaufImEntwurfSindKeineNutzung() {
        Anlage a = kunde("CI");
        regel(a, "pump", "draft");
        regel(a, "pump", "retired");
        flow(a, "draft");
        flow(a, "retired");
        assertThat(nutzungVon(a)).isEmpty();
    }

    @Test
    void nurEinSpeicherUnterSteuerungIstNutzung() {
        Anlage gesteuert = kunde("B2C");
        speicher(gesteuert, true);
        assertThat(nutzungVon(gesteuert)).containsExactly("speicher");

        Anlage beobachtet = kunde("B2C");
        speicher(beobachtet, false);
        assertThat(nutzungVon(beobachtet)).isEmpty();
    }

    @Test
    void nurEigeneAktiveUeberwachungenZaehlen() {
        Anlage eigene = kunde("CI");
        ueberwachung(eigene, "eigen", true);
        assertThat(nutzungVon(eigene)).containsExactly("ueberwachungen");

        Anlage vorschlag = kunde("CI");
        ueberwachung(vorschlag, "vorschlag", true);
        assertThat(nutzungVon(vorschlag)).containsExactly("ueberwachungen");

        Anlage keine = kunde("CI");
        ueberwachung(keine, "ab_werk", true);
        ueberwachung(keine, "steuerung", true);
        ueberwachung(keine, "eigen", false);
        assertThat(nutzungVon(keine)).as("ab Werk gesät, von der Steuerung angelegt, abgeschaltet").isEmpty();
    }

    @Test
    void laufendeDirektvermarktungUndVorgabenDesVermarktersZaehlen() {
        Anlage laufend = kunde("CI");
        direktvermarktung(laufend, "verbunden");
        assertThat(nutzungVon(laufend)).containsExactly("erzeuger");

        Anlage entwurf = kunde("CI");
        direktvermarktung(entwurf, "entwurf");
        Anlage beendet = kunde("CI");
        direktvermarktung(beendet, "beendet");
        assertThat(nutzungVon(entwurf)).isEmpty();
        assertThat(nutzungVon(beendet)).isEmpty();

        Anlage vermarkter = kunde("CI");
        erzeugerVorgabe(vermarkter, "direktvermarkter");
        assertThat(nutzungVon(vermarkter)).containsExactly("erzeuger");

        Anlage netzbetreiber = kunde("CI");
        erzeugerVorgabe(netzbetreiber, "netzbetreiber");
        assertThat(nutzungVon(netzbetreiber)).as("Vorgaben des Netzbetreibers hängen nie am Paket").isEmpty();
    }

    @Test
    void eineMessstelleZaehltSolangeSieNichtArchiviertIst() {
        Anlage aktiv = kunde("CI");
        messstelle(aktiv, false);
        assertThat(nutzungVon(aktiv)).containsExactly("messstellen");

        Anlage archiviert = kunde("CI");
        messstelle(archiviert, true);
        assertThat(nutzungVon(archiviert)).isEmpty();
    }

    @Test
    void mitlaufendeSteuerlogikZaehltStillgelegteNicht() {
        Anlage mitlaufend = kunde("CI");
        steuerlogik(mitlaufend, "mitlaufend");
        assertThat(nutzungVon(mitlaufend)).containsExactly("steuerlogik");

        Anlage still = kunde("CI");
        steuerlogik(still, "stillgelegt");
        assertThat(nutzungVon(still)).isEmpty();
    }

    // ---------------------------------------------------------------------------------------------- Ermittlung nach dem Tor

    /** Quelle: Prüfung von VOE-168 (F3) - das Tor liefert auch scharfe Logik aus und ordnet sie nach der Herkunft ein. */
    @Test
    void scharfeSteuerlogikZaehltWieMitlaufende() {
        Anlage a = kunde("CI");
        steuerlogik(a, "scharf");
        assertThat(nutzungVon(a)).containsExactly("steuerlogik");
    }

    @Test
    void uebersetzteSteuerlogikFolgtIhremZielWieImTor() {
        Anlage heizstabZuhause = kunde("B2C");
        steuerlogik(heizstabZuhause, "scharf", "heizstab", null);
        assertThat(nutzungVon(heizstabZuhause)).as("der Heizstab-Regler ist Basis im Zuhause").isEmpty();

        Anlage heizstabIndustrie = kunde("CI");
        steuerlogik(heizstabIndustrie, "mitlaufend", "heizstab", null);
        assertThat(nutzungVon(heizstabIndustrie)).containsExactly("regeln");

        Anlage regel = kunde("B2C");
        steuerlogik(regel, "scharf", "regel", null);
        assertThat(nutzungVon(regel)).as("eine übersetzte Regel braucht Weitere Geräte und Regeln").containsExactly("regeln");

        Anlage wallboxZuhause = kunde("B2C");
        steuerlogik(wallboxZuhause, "mitlaufend", "steuerart", punkt(wallboxZuhause, "wallbox"));
        assertThat(nutzungVon(wallboxZuhause)).isEmpty();

        Anlage wallboxIndustrie = kunde("CI");
        steuerlogik(wallboxIndustrie, "mitlaufend", "steuerart", punkt(wallboxIndustrie, "wallbox"));
        assertThat(nutzungVon(wallboxIndustrie)).containsExactly("ladepunkte");
    }

    /** Quelle: Prüfung von VOE-168 (F4) - {@code FlowActivationService#paketTraegt}: erzeugte Flows folgen ihrem Gerät. */
    @Test
    void erzeugteAblaeufeFolgenIhremGeraetWieImTor() {
        Anlage zuhause = kunde("B2C");
        flow(zuhause, "active", com.voltpilot.api.consumers.ConsumerPolicyCompiler.generatedFlowId(punkt(zuhause, "wallbox")), null);
        flow(zuhause, "active", com.voltpilot.api.components.SelfBuildFlowCompiler.generatedFlowId(punkt(zuhause, "heating-rod")), null);
        assertThat(nutzungVon(zuhause)).as("Wallbox und Heizstab sind Basis").isEmpty();

        Anlage industrie = kunde("CI");
        flow(industrie, "active", com.voltpilot.api.consumers.ConsumerPolicyCompiler.generatedFlowId(punkt(industrie, "wallbox")), null);
        assertThat(nutzungVon(industrie)).containsExactly("ladepunkte");

        Anlage pumpe = kunde("B2C");
        flow(pumpe, "active", com.voltpilot.api.consumers.ConsumerPolicyCompiler.generatedFlowId(punkt(pumpe, "pump")), null);
        assertThat(nutzungVon(pumpe)).containsExactly("regeln");
    }

    @Test
    void ablaeufeEinerAnwendungFolgenDemModulDerAnwendung() {
        Anlage markt = kunde("CI");
        flow(markt, "active", UUID.randomUUID(), "vp.strategy.market");
        assertThat(nutzungVon(markt)).as("Marktvermarktung braucht den Speicher-Fahrplan").containsExactly("speicher");

        Anlage spitzen = kunde("CI");
        flow(spitzen, "active", UUID.randomUUID(), "vp.strategy.peakshaving");
        assertThat(nutzungVon(spitzen)).as("Lastspitzenkappung ist das Modul Lastspitzen, nicht der Speicher").containsExactly("lastspitzen");

        Anlage nichtAngeboten = kunde("CI");
        flow(nichtAngeboten, "active", UUID.randomUUID(), "vp.strategy.atypical-grid");
        assertThat(nutzungVon(nichtAngeboten)).containsExactly("regeln");
    }

    /** Quelle: Prüfung von VOE-168 (F12) - der Optimierer senkt die Bezugsspitze nur mit dem Modul Lastspitzen. */
    @Test
    void lastspitzenKappungIstEineEigeneNutzung() {
        Anlage kappung = kunde("CI");
        speicher(kappung, true);
        root.update("UPDATE site SET leistungspreis_eur_kw = 9.5 WHERE id = ?", kappung.site());
        assertThat(nutzungVon(kappung)).containsExactly("speicher", "lastspitzen");

        Anlage ohneSpeicher = kunde("CI");
        root.update("UPDATE site SET peak_reserve_soc_pct = 20 WHERE id = ?", ohneSpeicher.site());
        assertThat(nutzungVon(ohneSpeicher)).as("ohne Speicher unter Steuerung senkt nichts die Spitze").isEmpty();

        Anlage ladeStandort = kunde("CI");
        regel(ladeStandort, "pump", "active");
        root.update("UPDATE site SET leistungspreis_eur_kw = 9.5 WHERE id = ?", ladeStandort.site());
        assertThat(nutzungVon(ladeStandort)).as("der Planer preist die Spitze auch an einem Standort nur mit Verbrauchern")
                .containsExactly("lastspitzen", "regeln");

        Anlage getrennt = kunde("CI");
        speicher(getrennt, true);
        root.update("INSERT INTO site (tenant_id, name, bidding_zone, leistungspreis_eur_kw) VALUES (?, 'Halle', 'DE-LU', 9.5)",
                getrennt.tenant());
        assertThat(nutzungVon(getrennt)).as("Speicher an einem, Preis an einem anderen Standort senkt keine Spitze")
                .containsExactly("speicher");

        Anlage nurSpeicher = kunde("CI");
        speicher(nurSpeicher, true);
        assertThat(nutzungVon(nurSpeicher)).containsExactly("speicher");
    }

    @Test
    void einAblaufOhneArtefaktOderAufDerCloudGehtNieAnDieBox() {
        Anlage a = kunde("CI");
        root.update("INSERT INTO flow_definition (flow_id, flow_version, tenant_id, site_id, name, runtime, lifecycle,"
                + " document) VALUES (?, 1, ?, ?, 'Ablauf', 'edge', 'active', '{}'::jsonb)", UUID.randomUUID(),
                a.tenant(), a.site());
        root.update("INSERT INTO flow_definition (flow_id, flow_version, tenant_id, site_id, name, runtime, lifecycle,"
                + " document, artifact) VALUES (?, 1, ?, ?, 'Ablauf', 'cloud', 'active', '{}'::jsonb, '{}'::jsonb)",
                UUID.randomUUID(), a.tenant(), a.site());
        assertThat(nutzungVon(a)).isEmpty();
    }

    /** Quelle: Prüfung von VOE-168 (F5) - das Tor sperrt Erzeugersteuerung der Anlagensteuerung als ZielArt.ERZEUGER. */
    @Test
    void erzeugersteuerungUeberDieAnlagensteuerungZaehlt() {
        Anlage frei = kunde("CI");
        koppelbildFreigabe(frei, false);
        assertThat(nutzungVon(frei)).containsExactly("erzeuger");

        Anlage widerrufen = kunde("CI");
        koppelbildFreigabe(widerrufen, true);
        assertThat(nutzungVon(widerrufen)).isEmpty();

        Anlage begrenzt = kunde("CI");
        begrenzungVonHand(begrenzt, "2099-01-01T00:00:00Z");
        assertThat(nutzungVon(begrenzt)).containsExactly("erzeuger");

        Anlage dauerhaft = kunde("CI");
        begrenzungVonHand(dauerhaft, null);
        assertThat(nutzungVon(dauerhaft)).as("eine Begrenzung ohne Ende steht, bis jemand sie löst").containsExactly("erzeuger");

        Anlage erzeugerRegel = kunde("CI");
        regel(erzeugerRegel, "anlagensteuerung", "active");
        assertThat(nutzungVon(erzeugerRegel)).as("eine Regel auf die Anlagensteuerung sperrt das Tor als Erzeuger")
                .containsExactly("erzeuger");

        Anlage speicherRegel = kunde("CI");
        regel(speicherRegel, "battery-hybrid", "active");
        assertThat(nutzungVon(speicherRegel)).containsExactly("speicher");

        Anlage abgelaufen = kunde("CI");
        begrenzungVonHand(abgelaufen, "2026-01-01T00:00:00Z");
        assertThat(nutzungVon(abgelaufen)).as("eine Begrenzung von gestern").isEmpty();
    }

    @Test
    void vorgabenDesVermarktersZaehlenNurSolangeSieLaufen() {
        Anlage altVorgabe = kunde("CI");
        erzeugerVorgabe(altVorgabe, "direktvermarkter", "2026-01-01T00:00:00Z");
        assertThat(nutzungVon(altVorgabe)).as("eine beendete Vorgabe").isEmpty();

        Anlage laeuft = kunde("CI");
        erzeugerVorgabe(laeuft, "direktvermarkter", "2099-01-01T00:00:00Z");
        assertThat(nutzungVon(laeuft)).containsExactly("erzeuger");
    }

    @Test
    void einKundeMitAllemBekommtjedeNutzungInDerReihenfolgeDerArten() {
        Anlage a = kunde("CI");
        speicher(a, true);
        ueberwachung(a, "eigen", true);
        ladepunkt(a);
        direktvermarktung(a, "verbunden");
        messstelle(a, false);
        regel(a, "pump", "active");
        steuerlogik(a, "mitlaufend");
        assertThat(nutzungVon(a)).containsExactly("speicher", "ueberwachungen", "ladepunkte", "erzeuger",
                "messstellen", "regeln", "steuerlogik");
        assertThat(nutzung.alle().get(a.tenant())).extracting(Nutzung::modul).containsExactly("speicher-fahrplan",
                "alarme", "ladepark", "erzeuger-vermarktung", "messstellen-berichte", "weitere-geraete-regeln",
                "individuell");
    }

    @Test
    void einBeendeterKundeFehltInDerListe() {
        Anlage a = kunde("CI");
        messstelle(a, false);
        root.update("UPDATE tenant SET beendet_am = now() WHERE id = ?", a.tenant());
        assertThat(nutzung.alle()).doesNotContainKey(a.tenant());
        assertThat(service.uebersicht().kunden()).extracting(Kunde::tenantId).doesNotContain(a.tenant());
    }

    @Test
    void jedeArtGehoertZuEinemModulDesKatalogs() {
        ModulKatalog katalog = new ModulKatalog(new ObjectMapper());
        assertThat(ModulNutzung.ARTEN).allSatisfy(n -> assertThat(katalog.modul(n.modul())).isPresent());
        assertThat(ModulNutzung.ARTEN).extracting(Nutzung::kennung).doesNotHaveDuplicates();
    }

    // ---------------------------------------------------------------------------------------------- Stand

    @Test
    void ohneNutzungGenuegtDieBasis() {
        Kunde k = zeile(kunde("B2C"));
        assertThat(k.stand()).isEqualTo(ModulUmstellungService.BASIS_GENUEGT);
        assertThat(k.ohneBuchung()).isEmpty();
    }

    @Test
    void mitNutzungUndOhneBuchungMussEntschiedenWerden() {
        Anlage a = kunde("CI");
        messstelle(a, false);
        ladepunkt(a);
        Kunde k = zeile(a);
        assertThat(k.stand()).isEqualTo(ModulUmstellungService.ENTSCHEIDEN);
        assertThat(k.ohneBuchung()).containsExactly("ladepunkte", "messstellen");
    }

    @Test
    void sindAlleModuleGebuchtStehtDerKundeAufGebucht() {
        Anlage a = kunde("CI");
        messstelle(a, false);
        buchung.buchen(a.tenant(), "messstellen-berichte", "test");
        Kunde k = zeile(a);
        assertThat(k.stand()).isEqualTo(ModulUmstellungService.GEBUCHT);
        assertThat(k.ohneBuchung()).isEmpty();
        assertThat(k.nutzung()).extracting(Nutzung::kennung).containsExactly("messstellen");
    }

    @Test
    void auchBeiTeilbuchungFehltNochEntscheidung() {
        Anlage a = kunde("CI");
        messstelle(a, false);
        ladepunkt(a);
        buchung.buchen(a.tenant(), "messstellen-berichte", "test");
        Kunde k = zeile(a);
        assertThat(k.stand()).isEqualTo(ModulUmstellungService.ENTSCHEIDEN);
        assertThat(k.ohneBuchung()).containsExactly("ladepunkte");
    }

    @Test
    void basisGenuegtNimmtDasEndeHinUndGiltNichtFuerNeueNutzung() {
        Anlage a = kunde("CI");
        messstelle(a, false);
        service.basisGenuegt(a.tenant(), "Lena Voss");
        assertThat(zeile(a).stand()).isEqualTo(ModulUmstellungService.BASIS_GENUEGT);
        assertThat(zeile(a).ohneBuchung()).containsExactly("messstellen");

        ladepunkt(a);
        assertThat(zeile(a).stand()).as("neue Nutzung nach der Entscheidung").isEqualTo(ModulUmstellungService.ENTSCHEIDEN);
    }

    @Test
    void basisGenuegtFuerEinenUnbekanntenKundenIstEin404() {
        assertThatThrownBy(() -> service.basisGenuegt(UUID.randomUUID(), "x"))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("404");
    }

    // ---------------------------------------------------------------------------------------------- Start und Rücknahme

    /** Quelle: Entscheidung des Captains zur Prüfung von VOE-168 - Start bleibt gesperrt, bis die Einspeisegrenze ihren Weg hat. */
    @Test
    void startBleibtGesperrtSolangeDieEinspeisegrenzeKeinenEigenenWegHat() {
        Clock uhr = Clock.fixed(Instant.parse("2027-03-15T10:00:00Z"), BERLIN);
        ModulUmstellungService gesperrt = new ModulUmstellungService(new ModulKatalog(new ObjectMapper()), nutzung,
                new ModulBuchungRepository(admin), schalter, new ModulProperties(false), admin, uhr, false);
        for (Kunde k : gesperrt.uebersicht().kunden()) {
            if (ModulUmstellungService.ENTSCHEIDEN.equals(k.stand())) {
                gesperrt.basisGenuegt(k.tenantId(), "Lena Voss");
            }
        }
        ModulUmstellungService.Uebersicht u = gesperrt.uebersicht();
        assertThat(u.entschieden()).isEqualTo(u.gesamt());
        assertThat(u.startbar()).isFalse();
        assertThat(u.startSperre()).contains("Einspeisegrenze");
        assertThatThrownBy(() -> gesperrt.starten("Lena Voss")).hasMessageContaining("409")
                .hasMessageContaining("Einspeisegrenze");
        assertThat(schalter.neuLesen().durchsetzung()).isFalse();
    }

    /** Ein Test für die ganze Strecke, denn der Schalter ist ein einziger Wert der Datenbank. */
    @Test
    void startNurBeiVollstaendigerEntscheidungUndRuecknahmeStelltDenAltenStandHer() {
        Anlage offen = kunde("CI");
        messstelle(offen, false);
        assertThat(service.uebersicht().startbar()).isFalse();
        assertThatThrownBy(() -> service.starten("Lena Voss")).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("409");
        assertThat(schalter.neuLesen().durchsetzung()).as("ein abgelehnter Start schaltet nichts").isFalse();

        // Jeder Kunde der geteilten Datenbank wird entschieden: gebucht oder hingenommen.
        for (Kunde k : service.uebersicht().kunden()) {
            if (ModulUmstellungService.ENTSCHEIDEN.equals(k.stand())) {
                service.basisGenuegt(k.tenantId(), "Lena Voss");
            }
        }
        ModulUmstellungService.Uebersicht bereit = service.uebersicht();
        assertThat(bereit.startbar()).isTrue();
        assertThat(bereit.entschieden()).isEqualTo(bereit.gesamt());

        ModulUmstellungService.Uebersicht gestartet = service.starten("Lena Voss");
        assertThat(gestartet.durchsetzung()).isTrue();
        assertThat(gestartet.gestartetVon()).isEqualTo("Lena Voss");
        assertThat(gestartet.startbar()).isFalse();
        assertThat(schalter.laeuft()).isTrue();
        assertThatThrownBy(() -> service.starten("Lena Voss")).hasMessageContaining("409");

        ModulUmstellungService.Uebersicht zurueck = service.zuruecknehmen("Lena Voss");
        assertThat(zurueck.durchsetzung()).isFalse();
        assertThat(zurueck.boxenNeuSenden()).as("die Boxen bekommen den vollen Stand zurück").isTrue();
        assertThat(zurueck.zurueckgenommenVon()).isEqualTo("Lena Voss");
        assertThat(schalter.laeuft()).isFalse();
        assertThatThrownBy(() -> service.zuruecknehmen("Lena Voss")).hasMessageContaining("409");

        schalter.boxenNeuGesendet();
        assertThat(schalter.neuLesen().boxenNeuSenden()).isFalse();
    }
}
