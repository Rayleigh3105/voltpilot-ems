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
 *   <li>Jeder Controller, dessen Schreibrechte alle an einem Modul hängen, sperrt sein Lesen mit {@link ModulLesen} -
 *       oder steht mit Grund in {@link #OHNE_LESEGATE}. Die Liste ist genau.
 *   <li>Nie am Paket: kein Recht der Schutzgrenzen, des Anhaltens von Hand, des Exports, der Konten und der
 *       Fernwartung hängt an einem Modul.
 * </ol>
 */
class ModulSperreArchitekturTest {

    private static final ModulKatalog KATALOG = new ModulKatalog(new ObjectMapper());

    /** Controller mit Modul-Schreibrechten, deren Lesen bewusst offen bleibt. Schlüssel: Klassenname. */
    static final Map<String, String> OHNE_LESEGATE = ohneLesegate();

    private static Map<String, String> ohneLesegate() {
        Map<String, String> m = new TreeMap<>();
        m.put("MeldungenController", "zeigt neben den Modul-Meldungen die zwei Meldungen der Basis (Box meldet sich nicht, "
                + "Gerät liefert keine Daten) - nie am Paket");
        String gemischt = "Lesen und Schreiben dieses Controllers mischen Rechte der Basis mit einem Modul (Messen und "
                + "Auswerten von Hand ist Basis, das Auswerten darüber ein Modul) - die Basis darf nicht gesperrt sein";
        for (String c : List.of("AbrechnungController", "BilanzController", "GeraetEinstellungController",
                "GeraetWechselController", "MessmittelController", "OrtController", "WetterbezugController")) {
            m.put(c, gemischt);
        }
        m.put("SiteSteuerwegController", "zeigt je Gerät, WIE es geschaltet wird (Basis-Anzeige jedes Geräts); nur das Bearbeiten "
                + "hängt am Modul Individuell");
        m.put("BerichtController", "Berichte verschiedener Module in einer Liste; die Art des Berichts entscheidet, nicht die Route");
        return m;
    }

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
    void einControllerMitModulSchreibrechtenSperrtAuchSeinLesen() throws Exception {
        Map<Class<?>, Set<String>> zuordnungen = new TreeMap<>(java.util.Comparator.comparing(Class::getName));
        Map<Class<?>, Boolean> liest = new TreeMap<>(java.util.Comparator.comparing(Class::getName));
        for (Route r : routen()) {
            if (r.pfade().stream().anyMatch(p -> !p.startsWith("/api/v1/") || p.startsWith("/api/v1/admin/"))) {
                continue;
            }
            Recht recht = r.methode().getAnnotation(Recht.class);
            if (recht != null) {
                for (String k : recht.value()) {
                    zuordnungen.computeIfAbsent(r.controller(), c -> new TreeSet<>())
                            .add(KATALOG.zuordnungDesRechts(k).orElse("?"));
                }
            } else if (r.methoden().contains(RequestMethod.GET) && ModulTor.lesen(r.methode(), r.controller()) == null) {
                liest.put(r.controller(), true);
            }
        }
        List<String> befunde = new ArrayList<>();
        Set<String> gesehen = new TreeSet<>();
        for (Map.Entry<Class<?>, Set<String>> e : zuordnungen.entrySet()) {
            Set<String> z = e.getValue();
            boolean nurModul = z.stream().allMatch(s -> KATALOG.modul(s).isPresent());
            if (!nurModul || !liest.containsKey(e.getKey())) {
                continue;
            }
            String name = e.getKey().getSimpleName();
            if (OHNE_LESEGATE.containsKey(name)) {
                gesehen.add(name);
            } else {
                befunde.add(name + ": Schreibrechte nur an Modulen " + z + ", aber Leseroute ohne @ModulLesen");
            }
        }
        for (String k : OHNE_LESEGATE.keySet()) {
            if (!gesehen.contains(k)) {
                befunde.add(k + ": steht in OHNE_LESEGATE, braucht es aber nicht (mehr)");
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
