package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.zugriff.Recht;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.core.type.classreading.MetadataReader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;

/**
 * Keine Route, die am Paket hängt, läuft an der Buchung vorbei (VOE-156, Teil modul-sperre). Wie
 * {@code RechtRoutenArchitekturTest} liest dieser Test den übersetzten Code, nicht den Quelltext, und ist rein.
 *
 * <ol>
 *   <li>Jede Schreibroute, deren Recht der Katalog "nach Ziel" zuordnet, sagt mit {@link ModulZiel}, was sie steuert;
 *       eine Zielart aus Pfad oder Ausgang hat ihre Pfadvariable.
 *   <li>{@link ModulLesen} steht nur an Leserouten ohne {@link Recht} (auf {@code @Recht} an Lesen ist verboten) und
 *       nennt ein echtes Modul.
 *   <li>Jede Leseroute des Kunden trägt {@link ModulLesen} - oder ihr Controller steht mit seinem eigenen Grund in
 *       {@link #OHNE_LESEGATE}. Die Liste ist genau.
 *   <li>Ein Schreiben der Basis in einem Controller eines Moduls nennt sein Modul ({@link ModulSchreiben}).
 *   <li>Nie am Paket: kein Recht der Schutzgrenzen, des Anhaltens von Hand, des Exports, der Konten und der
 *       Fernwartung hängt an einem Modul.
 * </ol>
 */
class ModulSperreArchitekturTest {

    private static final ModulKatalog KATALOG = new ModulKatalog(new ObjectMapper());

    /** Controller mit Leserouten, die bewusst ohne Modul lesbar sind. Schlüssel: Klassenname, Wert: warum. */
    static final Map<String, String> OHNE_LESEGATE = ohneLesegate();

    private static Map<String, String> ohneLesegate() {
        Map<String, String> m = new TreeMap<>();
        m.put("AenderungsprotokollController",
                "wer was wann geändert hat: Nachweis der Basis, bleibt immer lesbar");
        m.put("AnlageStandortController",
                "Vorschau der Zuordnung einer Anlage zu einem Standort (Stammdaten der Basis)");
        m.put("AnlagenCheckController",
                "Plausibilität der eigenen Anlage und Speicherbilanz aus Messwerten (Überwachen der Basis)");
        m.put("AnlagenCheckQuotenController",
                "Erwartungsquote je Anlage für die Übersicht, gleiche Quelle wie der Anlagen-Check (Überwachen der Basis)");
        m.put("AnlagensteuerungController",
                "Werte und Stammdaten Netz und Vermarktung: die Anzeige der Vorgaben ist nie am Paket");
        m.put("AnliegenController",
                "die eigenen offenen Anliegen; melden geht auch in der Basis, und ohne diesen Stand böte der Knopf schon Gemeldetes erneut an");
        m.put("AuffaelligkeitenController",
                "die Auffälligkeiten aller Anlagen, darunter die fünf Meldungen der Basis");
        m.put("BenutzerController",
                "Konten und ihr Protokoll, nie am Paket");
        m.put("PhaseProtectionController",
                "Strom je Phase und Stand der Schutzgrenze: Schutzgrenzen sind nie am Paket");
        m.put("BerichtController",
                "Berichte verschiedener Module in einer Liste; die Art des Berichts entscheidet, nicht die Route");
        m.put("BerichtVorlagenController",
                "Vorlagen der Berichte verschiedener Module in einer Liste, ohne Kundendaten");
        m.put("BoxSoftwareController",
                "Stand der Box-Software: Box-Updates, nie am Paket");
        m.put("ComponentTemplateController",
                "Gerätevorlagen der Einrichtung (Basis), ohne Kundendaten");
        m.put("DatenquelleController",
                "Datenquellen und ihr Protokoll: Messen ist Basis");
        m.put("DeviceController",
                "die Boxen des Kunden (Basis)");
        m.put("DeviceMeasurementSelectionController",
                "Messwerte, ihr Export und die heutige Auswahl sind Basis; nur das Ändern der Auswahl ist Individuell");
        m.put("DeviceGeraeteMeldungenController",
                "Karte Das Gerät meldet auf der Geräteseite: Gerät meldet Störung gehört zur Basis");
        m.put("PvBefundController",
                "Befund in der Kachel Solaranlage des Cockpits: wie der Anlagen-Check Basis; nur die Meldung hängt am Modul Alarme");
        m.put("BiogasBefundController",
                "Befund in der Kachel Motoren des Cockpits: wie der Anlagen-Check Basis; von den Meldungen läuft nur Motor steht in der Basis, die übrigen hängen am Modul Erzeuger und Vermarktung");
        m.put("DirektvermarkterKatalogController",
                "Liste der Direktvermarkter ohne Kundendaten; Wählen und Zustimmen fragen das Modul");
        m.put("EarningsController",
                "Erlöse aller Anlagen aus Messwerten (Cockpit der Basis)");
        m.put("EdgeLightProgrammController",
                "die Box holt ihr Programm: Box-Updates, nie am Paket");
        m.put("EdgeTrustSetController",
                "öffentlicher Vertrauenssatz der Box-Updates");
        m.put("EdgeVersionController",
                "verfügbare Box-Versionen: Box-Updates, nie am Paket");
        m.put("EnrollmentController",
                "Zertifikat der Box, Teil der Einrichtung");
        m.put("EntityController",
                "Komponenten, Energie und Verlauf: Überwachen ist Basis");
        m.put("ErzeugerJetztController",
                "aktuelle Messwerte der Erzeuger (Überwachen der Basis)");
        m.put("ErzeugerVorgabenController",
                "wer die Anlage begrenzt hat, samt Export: Netzbetreiber-Vorgaben und Export sind nie am Paket");
        m.put("FernwartungSollController",
                "Fernwartung, nie am Paket");
        m.put("FunktionController",
                "welche Funktionen laufen und angehalten werden können; Anhalten ist nie am Paket");
        m.put("GemeinsameSteuerungController",
                "Stand der Gemeinsamen Steuerung: wer anhalten darf, muss ihn auch ohne Modul sehen");
        m.put("GeraetController",
                "die Geräte der Anlage (Basis)");
        m.put("GeraetEinstellungController",
                "Einstellungen und ihr Stand auf der Geräteseite der Basis; nur das Ändern ist Messstellen und Berichte");
        m.put("GeraetWechselController",
                "Vorschau des Gerätetauschs auf der Geräteseite der Basis; nur der Tausch selbst ist am Modul");
        m.put("GeraetesucheController",
                "Geräte finden gehört zur Einrichtung der Basis");
        m.put("GrundlastController",
                "Grundlast aus Messwerten (Cockpit der Basis)");
        m.put("KomponenteMesskanalController",
                "die Messkanäle einer Komponente (Messen ist Basis)");
        m.put("KoppelbildController",
                "Bild zum Koppeln der Box (Einrichtung)");
        m.put("LeistungsgrenzeController",
                "die von Hand gesetzte Leistungsgrenze: Schutz und Zurücknehmen sind nie am Paket");
        m.put("MastrController",
                "Stammdaten der Anlage aus dem Marktstammdatenregister");
        m.put("HochlastBetriebController",
                "antwortet leer, solange „Hochlastzeiten meiden“ nicht läuft; das Einschalten hat das Modul-Tor");
        m.put("HochlastzeitenController",
                "Netzbetreiber und Netzebene sind Stammdaten der Anlage; ob sich die atypische Netznutzung lohnt, "
                        + "sieht ein Betrieb auch ohne Modul");
        m.put("MeController",
                "das eigene Konto, nie am Paket");
        m.put("MeasurementPointController",
                "die Messpunkte der Anlage (Messen ist Basis)");
        m.put("MeldungenController",
                "zeigt neben den Modul-Meldungen die fünf Meldungen der Basis (Box meldet sich nicht, Gerät liefert keine Daten, Wechselrichter liefert nichts, Gerät meldet Störung, Motor steht)");
        m.put("MessmittelController",
                "Angaben zum Messmittel auf der Geräteseite der Basis; nur das Pflegen ist Messstellen und Berichte");
        m.put("ModulAnfrageController",
                "zeigt, was gebucht ist und angefragt werden kann - muss ohne Modul lesbar sein");
        m.put("NetzanschlussController",
                "Netzanschluss und Grenzblatt: Schutzgrenzen, nie am Paket");
        m.put("NetzspannungController",
                "die Spannung je Phase aus Messwerten unter Anlage › Angaben: Überwachen der Basis, auch reine Messkunden sehen sie");
        m.put("OrtController",
                "die Ortsstruktur, in der Anlagen und Geräte der Basis stehen; nur das Pflegen ist Messstellen und Berichte");
        m.put("OrteSucheController",
                "Adresssuche der Einrichtung");
        m.put("OverviewController",
                "Übersicht aller Anlagen (Cockpit der Basis)");
        m.put("PortfolioKpiController",
                "Kennwerte aller Anlagen aus Messwerten (Cockpit der Basis)");
        m.put("PushController",
                "öffentlicher Schlüssel der Benachrichtigungen");
        m.put("RuhezeitController",
                "eigene Ruhezeiten; gelten auch für die fünf Meldungen der Basis");
        m.put("SimulationController",
                "gespeicherte Simulationen mit dem Recht Messwerte ansehen (Basis); sie steuern nichts");
        m.put("SiteAusstattungController",
                "was an der Anlage vorhanden ist (Basis)");
        m.put("SiteChargerController",
                "die Ladepunkte mit Zustand und Werten: Überwachen; die Wallbox gehört zur Basis Zuhause");
        m.put("SiteChargingConfigController",
                "Anschlussgrenze und Ladepunkte: Schutzgrenze und Wallbox der Basis");
        m.put("SiteCockpitLayoutController",
                "Anordnung des Cockpits (Basis)");
        m.put("SiteCommandHistoryController",
                "was an die Box ging: Nachweis, bleibt lesbar");
        m.put("SiteComponentController",
                "Komponenten, ihre Fassungen und Ereignisse (Einrichtung der Basis)");
        m.put("SiteConsumerController",
                "Verbraucher mit Zustand, Plan und Verlauf: Heizstab und Wallbox sind Basis, und Anhalten braucht die Anzeige");
        m.put("SiteController",
                "Stammdaten, Messwerte, Wetter, Preise und Plan der Anlage (Cockpit und Verlauf der Basis)");
        m.put("SiteEarningsController",
                "Erlöse aus Messwerten (Cockpit der Basis)");
        m.put("SiteEinspeiseverguetungController",
                "die Einspeisevergütung als Stammdatum der Anlage");
        m.put("SiteFlowController",
                "vorhandene Regeln und ihr Zustand: nach dem Ende weiter lesbar, um sie abzuschalten oder zu löschen");
        m.put("SiteForecastModelController",
                "welches Prognosemodell gilt (Anzeige der Prognose)");
        m.put("SiteInterventionController",
                "laufende Handeingriffe: Anhalten von Hand braucht die Anzeige");
        m.put("SiteMeasurementHistoryController",
                "Auswahlliste des Verlaufs der Basis");
        m.put("SiteOcppControlController",
                "OCPP-Einstellungen der Wallbox (Basis Zuhause); Ändern fragt das Recht nach Ziel");
        m.put("SiteOcppController",
                "Ladevorgänge, Zählerwerte und Protokoll der Ladepunkte: Überwachen und Verlauf");
        m.put("Modul3Controller",
                "das zeitabhängige Netzentgelt ist ein Bestandteil der Preisfassung, Stammdaten der Anlage");
        m.put("SitePreisfassungController",
                "die Preisfassungen als Stammdaten der Anlage");
        m.put("SiteProfileController",
                "welche Anwendungen an sind; Ausschalten ist nie am Paket");
        m.put("SiteRollenController",
                "Rollen der Messwerte im Energiefluss (Basis)");
        m.put("SiteRuleEventController",
                "Verlauf der Regel-Ereignisse, bleibt lesbar");
        m.put("SiteSceneController",
                "die aktive Szene, die auch nach dem Ende beendet werden kann (Anhalten)");
        m.put("SiteSteuerwegController",
                "zeigt je Gerät, WIE es geschaltet wird (Basis-Anzeige); nur das Bearbeiten ist Individuell");
        m.put("SiteSuggestionController",
                "Vorschläge an den Kunden; ablehnen geht ohne Modul");
        m.put("SiteSupplyPriceController",
                "der Strompreis als Stammdatum der Anlage");
        m.put("SiteVerbraucherController",
                "Verbraucher und Reihenfolge (Heizstab und Wallbox sind Basis)");
        m.put("StandortController",
                "Standorte und Versorgung (Stammdaten der Basis)");
        m.put("TenantCockpitLayoutController",
                "Anordnung der Übersicht (Basis)");
        m.put("TenantContextController",
                "der gewählte Kundenbereich, nie am Paket");
        m.put("TopologyController",
                "Energiefluss der Anlage (Basis)");
        m.put("UmzugMerkzettelController",
                "Merkzettel zum Umzug der Stammdaten");
        m.put("UnternehmenAbzugController",
                "Datenexport, nie am Paket");
        m.put("UnternehmenController",
                "Stammdaten des Unternehmens (Basis)");
        m.put("UnterstuetzungController",
                "Fernzugriff und Unterstützung, nie am Paket");
        m.put("UsageProfileController",
                "das Nutzungsprofil als Stammdatum");
        m.put("WagoMetadataController",
                "Gerätedaten der WAGO-Steuerung auf der Geräteseite");
        m.put("WerkstattDienstController",
                "Werkstatt und Box-Übergabe, nie am Paket");
        m.put("WerteController",
                "Messwerte (Überwachen der Basis)");
        m.put("WetterbezugController",
                "Wetter am Standort (Anzeige der Basis); nur der Bezug als Größe ist Messstellen und Berichte");
        m.put("ZugriffController",
                "wer Zugriff hatte: Protokoll, nie am Paket");
        m.put("ZustellwegController",
                "eigene Zustellwege; sie tragen auch die fünf Meldungen der Basis");
        return m;
    }

    private static final Map<String, String> SCHREIBEN_BLEIBT_OFFEN = Map.of("SiteDirektvermarktungController#beenden",
            "den Vertrag beenden geht immer, auch nach dem Ende des Moduls");

    /** Rechte, die nie an einem Modul hängen (Auftrag: Schutzgrenzen, Netzbetreiber, Anhalten, Export, Konto). */
    private static final List<String> NIE_AM_PAKET = List.of("netzanschluss.verwalten", "grenze.eintragen",
            "steuerung.anhalten_fortsetzen", "export.standort", "export.unternehmen", "konto.eigenes");

    private record Route(String schluessel, Class<?> controller, Method methode, List<String> pfade,
            Set<RequestMethod> methoden) {
    }

    @Test
    void jedeNachZielSchreibrouteSagtWasSieSteuert() throws Exception {
        List<String> befunde = new ArrayList<>();
        int gezaehlt = 0;
        for (Route r : routen()) {
            Recht recht = r.methode().getAnnotation(Recht.class);
            if (recht == null) {
                continue;
            }
            boolean nachZiel = Arrays.stream(recht.value())
                    .anyMatch(k -> KATALOG.zuordnungDesRechts(k).filter("nach-ziel"::equals).isPresent());
            ModulZiel ziel = r.methode().getAnnotation(ModulZiel.class);
            if (!nachZiel) {
                if (ziel != null) {
                    befunde.add(r.schluessel() + ": @ModulZiel an einem Recht, das nicht nach Ziel entscheidet");
                }
                continue;
            }
            gezaehlt++;
            if (ziel == null) {
                befunde.add(r.schluessel() + ": Recht nach Ziel ohne @ModulZiel");
                continue;
            }
            if (ziel.quelle() != ModulZiel.Quelle.FEST) {
                for (String p : r.pfade()) {
                    if (ziel.variable().isEmpty() || !p.contains("{" + ziel.variable() + "}")) {
                        befunde.add(r.schluessel() + ": Pfadvariable {" + ziel.variable() + "} fehlt in " + p);
                    }
                }
            }
        }
        assertThat(befunde).as("Befunde").isEmpty();
        assertThat(gezaehlt).as("Routen nach Ziel - ein kaputter Sucher fiele auf").isGreaterThanOrEqualTo(50);
    }

    @Test
    void lesenIstNurAnLeseroutenOhneRechtUndMitEchtemModul() throws Exception {
        List<String> befunde = new ArrayList<>();
        for (Route r : routen()) {
            ModulLesen lesen = ModulTor.lesen(r.methode(), r.controller());
            if (lesen == null) {
                continue;
            }
            // Die Annotation an der Klasse gilt dem Lesen; eine Route mit @Recht fragt der Interceptor nach Recht und
            // Ziel, nie nach ihr. An der Methode selbst wäre sie dort ein stilles Versprechen.
            if (r.methode().isAnnotationPresent(Recht.class) && r.methode().isAnnotationPresent(ModulLesen.class)) {
                befunde.add(r.schluessel() + ": @ModulLesen und @Recht an derselben Methode");
            }
            if (r.methoden().stream().anyMatch(x -> x != RequestMethod.GET)
                    && !r.methode().isAnnotationPresent(Recht.class)) {
                befunde.add(r.schluessel() + ": @ModulLesen an einer Route ohne @Recht, die nicht nur liest " + r.methoden());
            }
            if (r.pfade().stream().anyMatch(p -> !p.startsWith("/api/v1/") || p.startsWith("/api/v1/admin/"))) {
                befunde.add(r.schluessel() + ": @ModulLesen außerhalb der Kunden-Routen " + r.pfade());
            }
            if (KATALOG.modul(lesen.value()).isEmpty()) {
                befunde.add(r.schluessel() + ": kein Modul im Katalog: " + lesen.value());
            }
        }
        assertThat(befunde).as("Befunde").isEmpty();
    }

    @Test
    void jedeLeserouteDesKundenHatEinTorOderEinenGrund() throws Exception {
        Map<String, List<String>> offen = new TreeMap<>();
        for (Route r : routen()) {
            if (r.pfade().stream().anyMatch(p -> !p.startsWith("/api/v1/") || p.startsWith("/api/v1/admin/"))) {
                continue;
            }
            if (r.methode().getAnnotation(Recht.class) == null && r.methoden().contains(RequestMethod.GET)
                    && ModulTor.lesen(r.methode(), r.controller()) == null) {
                offen.computeIfAbsent(r.controller().getSimpleName(), c -> new ArrayList<>()).add(r.methode().getName());
            }
        }
        List<String> befunde = new ArrayList<>();
        offen.forEach((controller, methoden) -> {
            if (!OHNE_LESEGATE.containsKey(controller)) {
                befunde.add(controller + " " + methoden + ": Leseroute ohne @ModulLesen und ohne Grund");
            }
        });
        for (String k : OHNE_LESEGATE.keySet()) {
            if (!offen.containsKey(k)) {
                befunde.add(k + ": steht in OHNE_LESEGATE, braucht es aber nicht (mehr)");
            }
        }
        assertThat(befunde).as("Befunde").isEmpty();
    }

    @Test
    void einSchreibenDerBasisInEinemModulControllerNenntSeinModul() throws Exception {
        List<String> befunde = new ArrayList<>();
        for (Route r : routen()) {
            Recht recht = r.methode().getAnnotation(Recht.class);
            ModulLesen klasse = AnnotatedElementUtils.findMergedAnnotation(r.controller(), ModulLesen.class);
            if (recht == null || klasse == null) {
                continue;
            }
            boolean nurBasis = Arrays.stream(recht.value()).allMatch(k -> KATALOG.zuordnungDesRechts(k)
                    .filter(z -> z.equals("basis") || z.equals("immer")).isPresent());
            ModulSchreiben pflicht = r.methode().getAnnotation(ModulSchreiben.class);
            if (nurBasis && pflicht == null && !SCHREIBEN_BLEIBT_OFFEN.containsKey(r.schluessel())) {
                befunde.add(r.schluessel() + ": Recht der Basis im Controller des Moduls " + klasse.value()
                        + " ohne @ModulSchreiben und ohne Grund");
            }
            if (pflicht != null && KATALOG.modul(pflicht.value()).isEmpty()) {
                befunde.add(r.schluessel() + ": kein Modul im Katalog: " + pflicht.value());
            }
        }
        assertThat(befunde).as("Befunde").isEmpty();
    }

    @Test
    void nieAmPaketHaengtKeinRechtAnEinemModul() {
        for (String recht : NIE_AM_PAKET) {
            String z = KATALOG.zuordnungDesRechts(recht).orElseThrow(() -> new AssertionError(recht + " fehlt im Katalog"));
            assertThat(KATALOG.modul(z)).as(recht + " ist zugeordnet an " + z).isEmpty();
        }
    }

    @Test
    void dieSiebenRechteNachZielHabenFuerJedeZielartEineRegel() {
        for (ZielArt art : ZielArt.values()) {
            if (art != ZielArt.IMMER) {
                assertThat(KATALOG.nachZiel(art)).as(art.name()).isPresent();
            }
        }
        assertThat(KATALOG.rechte().values().stream().filter("nach-ziel"::equals).count()).isEqualTo(7);
    }

    // ------------------------------------------------------------------ Sucher

    private static List<Route> routen() throws Exception {
        ClassPathScanningCandidateComponentProvider scanner = new ClassPathScanningCandidateComponentProvider(false) {
            @Override
            protected boolean isCandidateComponent(MetadataReader leser) {
                return leser.getAnnotationMetadata().hasAnnotation(RestController.class.getName());
            }
        };
        List<Route> aus = new ArrayList<>();
        for (BeanDefinition b : scanner.findCandidateComponents("com.voltpilot.api")) {
            Class<?> c = Class.forName(b.getBeanClassName());
            if (c.getProtectionDomain().getCodeSource().getLocation().toString().contains("test-classes")) {
                continue;
            }
            RequestMapping basis = AnnotatedElementUtils.findMergedAnnotation(c, RequestMapping.class);
            List<String> basen = basis == null || basis.path().length == 0 ? List.of("") : List.of(basis.path());
            for (Method m : c.getDeclaredMethods()) {
                RequestMapping rm = AnnotatedElementUtils.findMergedAnnotation(m, RequestMapping.class);
                if (rm == null) {
                    continue;
                }
                List<String> eigene = rm.path().length == 0 ? List.of("") : List.of(rm.path());
                List<String> pfade = new ArrayList<>();
                for (String b1 : basen) {
                    for (String e : eigene) {
                        pfade.add(b1 + e);
                    }
                }
                aus.add(new Route(c.getSimpleName() + "#" + m.getName(), c, m, pfade,
                        new TreeSet<>(Arrays.asList(rm.method()))));
            }
        }
        assertThat(aus).as("gefundene Routen").hasSizeGreaterThan(300);
        return aus;
    }
}
