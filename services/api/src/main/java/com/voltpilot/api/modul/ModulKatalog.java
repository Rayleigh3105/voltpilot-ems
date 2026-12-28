package com.voltpilot.api.modul;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Der EINE Modul-Katalog (VOE-156): zwei Basen, zehn Module, und je Recht und je Anwendung, wohin sie
 * gehören. Lädt {@code modul/modul-katalog.json} einmal beim Start. Der Vertrag liegt unter
 * {@code docs/contracts/v2/modul-katalog.json}; Server-Ressource und Portal-Kopie sind byte-gleich gepinnt
 * ({@code ModulKatalogTest}, {@code modulKatalog.sync.test.ts}) - alle drei zusammen ändern.
 */
@Component
public class ModulKatalog {

    public static final String BASIS_ZUHAUSE = "basis-zuhause";
    public static final String BASIS_INDUSTRIE = "basis-industrie";

    public record Basis(String id, String name, String segment) {
    }

    public record Modul(String id, String name, List<String> fuer, List<String> braucht, boolean fertig) {
    }

    /** Wo ein Befehl nach Zielart zu Hause ist: in welchen Basen enthalten, sonst welches Modul. */
    public record NachZiel(Set<String> inBasis, String sonst) {
    }

    private final Map<String, NachZiel> nachZiel = new LinkedHashMap<>();
    private final Map<String, Basis> basen = new LinkedHashMap<>();
    private final Map<String, Modul> module = new LinkedHashMap<>();
    private final Map<String, String> rechte = new LinkedHashMap<>();
    private final Map<String, String> anwendungen = new LinkedHashMap<>();
    private final Map<String, String> meldungen = new LinkedHashMap<>();

    /** Ausdrücklich genannt, weil es für die Tests einen zweiten Konstruktor gibt. */
    @Autowired
    public ModulKatalog(ObjectMapper mapper) {
        this(ausgeliefert(mapper));
    }

    private static JsonNode ausgeliefert(ObjectMapper mapper) {
        try (InputStream in = ModulKatalog.class.getResourceAsStream("/modul/modul-katalog.json")) {
            if (in == null) {
                throw new IllegalStateException("modul/modul-katalog.json missing from classpath");
            }
            return mapper.readTree(in);
        } catch (IOException e) {
            throw new IllegalStateException("modul/modul-katalog.json unreadable", e);
        }
    }

    ModulKatalog(JsonNode raw) {
        raw.path("basen").fields().forEachRemaining(e -> basen.put(e.getKey(),
                new Basis(e.getKey(), e.getValue().path("name").asText(), e.getValue().path("segment").asText())));
        for (JsonNode m : raw.path("module")) {
            module.put(m.path("id").asText(), new Modul(m.path("id").asText(), m.path("name").asText(),
                    texte(m.path("fuer")), texte(m.path("braucht")), m.path("fertig").asBoolean()));
        }
        raw.path("zuordnung").path("rechte").fields().forEachRemaining(e -> {
            for (JsonNode kennung : e.getValue()) {
                rechte.put(kennung.asText(), e.getKey());
            }
        });
        raw.path("zuordnung").path("anwendungen").fields()
                .forEachRemaining(e -> anwendungen.put(e.getKey(), e.getValue().path("zuordnung").asText()));
        raw.path("zuordnung").path("meldungen").fields()
                .forEachRemaining(e -> meldungen.put(e.getKey(), e.getValue().asText()));
        raw.path("nach_ziel_regel").fields().forEachRemaining(e -> nachZiel.put(e.getKey(),
                new NachZiel(Set.copyOf(texte(e.getValue().path("in_basis"))), e.getValue().path("sonst").asText())));
        for (ZielArt art : ZielArt.values()) {
            art.katalogSchluessel().ifPresent(s -> {
                if (!nachZiel.containsKey(s)) {
                    throw new IllegalStateException("modul/modul-katalog.json: nach_ziel_regel fehlt: " + s);
                }
            });
        }
        if (basen.isEmpty() || module.isEmpty()) {
            throw new IllegalStateException("modul/modul-katalog.json declares no basen or module");
        }
    }

    private static List<String> texte(JsonNode array) {
        List<String> out = new ArrayList<>();
        array.forEach(n -> out.add(n.asText()));
        return List.copyOf(out);
    }

    public List<Basis> basen() {
        return List.copyOf(basen.values());
    }

    public List<Modul> module() {
        return List.copyOf(module.values());
    }

    public Optional<Modul> modul(String id) {
        return Optional.ofNullable(module.get(id));
    }

    /** Recht -> Zuordnung ({@code basis}, {@code immer}, {@code nach-ziel}, {@code plattform} oder Modul-Kennung). */
    public Map<String, String> rechte() {
        return Map.copyOf(rechte);
    }

    /** Die Zuordnung eines Rechts; leer für eine Kennung, die der Katalog nicht kennt. */
    public Optional<String> zuordnungDesRechts(String kennung) {
        return Optional.ofNullable(rechte.get(kennung));
    }

    /** Wo ein Befehl dieser Zielart zu Hause ist. {@link ZielArt#IMMER} hat keine Regel. */
    public Optional<NachZiel> nachZiel(ZielArt art) {
        return art.katalogSchluessel().map(nachZiel::get);
    }

    /** Anwendung -> Zuordnung, wie bei {@link #rechte()}; zusätzlich {@code nicht-angeboten}. */
    public Map<String, String> anwendungen() {
        return Map.copyOf(anwendungen);
    }

    /**
     * Meldung ab Werk (Wertart des Werte-Katalogs der Überwachung) -> Zuordnung: {@code immer} für die fünf Meldungen
     * der Basis, sonst die Kennung des Moduls, dessen Funktion sie begleitet.
     */
    public Map<String, String> meldungen() {
        return Map.copyOf(meldungen);
    }

    /** Die Zuordnung einer Meldung ab Werk; leer für eine Wertart, die der Katalog nicht kennt. */
    public Optional<String> zuordnungDerMeldung(String wertart) {
        return Optional.ofNullable(meldungen.get(wertart));
    }

    /**
     * Die Basis eines Kunden aus {@code tenant.segment}: B2C ist Zuhause, CI ist Industrie. Ein unbekannter
     * oder fehlender Wert hat keine Basis - nie still eine geraten.
     */
    public Optional<Basis> basisFuerSegment(String segment) {
        return basen.values().stream().filter(b -> b.segment().equals(segment)).findFirst();
    }

    /**
     * Die Module, die ein Kunde dieser Basis zugebucht bekommen kann: fertig, für die Basis gedacht, noch nicht
     * gebucht, und jedes {@code braucht} ist gebucht. Nicht fertige Module sind nie dabei.
     */
    public List<Modul> buchbar(String basisId, Set<String> gebucht) {
        return module.values().stream()
                .filter(Modul::fertig)
                .filter(m -> m.fuer().contains(basisId))
                .filter(m -> !gebucht.contains(m.id()))
                .filter(m -> gebucht.containsAll(m.braucht()))
                .toList();
    }
}
