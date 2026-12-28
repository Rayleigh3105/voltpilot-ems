package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.modul.ModulKatalog.Modul;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;

/**
 * Der Modul-Katalog (VOE-156, Teil modul-grundlage): jedes Recht der {@code rechte-matrix.json} und jede
 * Anwendung des Anwendungs-Katalogs steht GENAU EINMAL an einer Zuordnung, die es gibt. Die Erwartungen
 * kommen aus den beiden Quellen, nicht aus dem Modul-Katalog selbst. Rein; läuft ohne Docker.
 */
class ModulKatalogTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Path V2 = Path.of("..", "..", "docs", "contracts", "v2");
    private static final Path VERTRAG = V2.resolve("modul-katalog.json");

    private final ModulKatalog katalog = new ModulKatalog(MAPPER);

    @Test
    void dieServerRessourceIstByteGleichZumVertrag() throws IOException {
        byte[] ressource;
        try (var in = getClass().getResourceAsStream("/modul/modul-katalog.json")) {
            ressource = in.readAllBytes();
        }
        assertThat(ressource).isEqualTo(Files.readAllBytes(VERTRAG));
    }

    @Test
    void jedesRechtDerMatrixStehtGenauEinmalImKatalog() throws IOException {
        List<String> matrix = new ArrayList<>();
        MAPPER.readTree(V2.resolve("rechte-matrix.json").toFile()).path("aktionen")
                .forEach(a -> matrix.add(a.path("kennung").asText()));
        assertThat(matrix).as("Die Matrix hat 87 Rechte").hasSize(87);

        List<String> zugeordnet = new ArrayList<>();
        zuordnung().path("rechte").fields().forEachRemaining(e -> e.getValue().forEach(k -> zugeordnet.add(k.asText())));

        assertThat(zugeordnet).as("kein Recht doppelt zugeordnet").doesNotHaveDuplicates();
        assertThat(new TreeSet<>(zugeordnet)).as("fehlende (links) und unbekannte (rechts) Rechte")
                .isEqualTo(new TreeSet<>(matrix));
    }

    @Test
    void jedeAnwendungStehtGenauEinmalImKatalog() throws IOException {
        List<String> anwendungen = new ArrayList<>();
        MAPPER.readTree(getClass().getResourceAsStream("/anwendungen/catalog.json")).path("anwendungen")
                .forEach(a -> anwendungen.add(a.path("id").asText()));
        assertThat(anwendungen).as("Der Anwendungs-Katalog hat 11 Anwendungen").hasSize(11);

        List<String> zugeordnet = new ArrayList<>();
        zuordnung().path("anwendungen").fieldNames().forEachRemaining(zugeordnet::add);

        assertThat(zugeordnet).doesNotHaveDuplicates();
        assertThat(new TreeSet<>(zugeordnet)).isEqualTo(new TreeSet<>(anwendungen));
    }

    @Test
    void jedeZuordnungIstEinSchluesselDenEsGibt() throws IOException {
        Set<String> erlaubt = new TreeSet<>(Set.of("basis", "immer", "nach-ziel", "plattform", "nicht-angeboten"));
        katalog.module().forEach(m -> erlaubt.add(m.id()));

        Set<String> rechteSchluessel = new TreeSet<>();
        zuordnung().path("rechte").fieldNames().forEachRemaining(rechteSchluessel::add);
        assertThat(erlaubt).as("Rechte-Zuordnungen, die es nicht gibt").containsAll(rechteSchluessel);
        assertThat(erlaubt).as("Anwendungs-Zuordnungen, die es nicht gibt")
                .containsAll(katalog.anwendungen().values());
    }

    @Test
    void modulKennungenSindEindeutigUndVerweiseZeigenAufBekanntes() {
        List<String> ids = katalog.module().stream().map(Modul::id).toList();
        assertThat(ids).hasSize(10).doesNotHaveDuplicates();
        Set<String> basen = new TreeSet<>(katalog.basen().stream().map(ModulKatalog.Basis::id).toList());
        for (Modul m : katalog.module()) {
            assertThat(basen).as("%s: fuer", m.id()).containsAll(m.fuer());
            assertThat(ids).as("%s: braucht", m.id()).containsAll(m.braucht());
            assertThat(m.braucht()).as("%s braucht sich nicht selbst", m.id()).doesNotContain(m.id());
        }
    }

    @Test
    void nachZielRegelNenntNurBekannteBasenUndModule() throws IOException {
        JsonNode regel = MAPPER.readTree(Files.readAllBytes(VERTRAG)).path("nach_ziel_regel");
        List<String> module = katalog.module().stream().map(Modul::id).toList();
        regel.fields().forEachRemaining(e -> {
            assertThat(module).as("%s: sonst", e.getKey()).contains(e.getValue().path("sonst").asText());
            e.getValue().path("in_basis").forEach(b -> assertThat(
                    katalog.basen().stream().map(ModulKatalog.Basis::id)).contains(b.asText()));
        });
    }

    /**
     * VOE-167: jede Meldung, die die Aussaat ab Werk sät, hat eine Zuordnung. Die Erwartung kommt aus dem Werte-Katalog
     * (jeder Eintrag mit Vorschlag) und den zwei Preis- und Lastspitzen-Meldungen, die {@code UeberwachungsService}
     * eigens sät; die fünf der Basis und die Wallbox-Störung sind {@code immer}, jede andere hängt an einem Modul.
     */
    @Test
    void jedeMeldungAbWerkHatEineZuordnungUndNurDieFuenfDerBasisSindImmer() throws IOException {
        Set<String> gesaet = new TreeSet<>(Set.of("anlage.preis.jetzt", "anlage.netz.lastspitze_laufend"));
        MAPPER.readTree(getClass().getResourceAsStream("/wertekatalog/katalog.json")).path("eintraege")
                .forEach(e -> {
                    if (e.has("vorschlag")) {
                        gesaet.add(e.path("wertart").asText());
                    }
                });

        assertThat(new TreeSet<>(katalog.meldungen().keySet())).as("gesäte Meldungen ohne Zuordnung (links), "
                + "Zuordnungen ohne Meldung (rechts)").isEqualTo(gesaet);
        Set<String> immer = new TreeSet<>();
        katalog.meldungen().forEach((wertart, zuordnung) -> {
            if (zuordnung.equals("immer")) {
                immer.add(wertart);
            } else {
                assertThat(katalog.modul(zuordnung)).as("%s gehört zu einem Modul, das es gibt", wertart).isPresent();
            }
        });
        assertThat(immer).as("Box meldet sich nicht, Gerät liefert keine Daten, Wallbox-Störung und seit VOE-291 "
                        + "Wechselrichter liefert nichts, Gerät meldet Störung und seit VOE-293 Motor steht")
                .containsExactly("biogas.motor_steht", "box.erreichbar", "datenquelle.liefert_daten", "geraet.meldet_stoerung",
                        "ladepunkt.wallbox_meldet_sich_nicht", "pv.wechselrichter_liefert_nichts");
    }

    /** VOE-293: von den zehn Biogas-Meldungen gehört nur „Motor steht, obwohl Gas da ist“ zur Basis. */
    @Test
    void dieUebrigenBiogasMeldungenBleibenBeiErzeugerUndVermarktung() {
        assertThat(katalog.meldungen()).containsEntry("biogas.motor_steht", "immer")
                .containsEntry("biogas.motor_steht_ohne_grund", "erzeuger-vermarktung")
                .containsEntry("biogas.gasspeicher_voll", "erzeuger-vermarktung")
                .containsEntry("biogas.gasspeicher_voll_motor_steht", "erzeuger-vermarktung")
                .containsEntry("biogas.gasspeicher_fast_leer", "erzeuger-vermarktung")
                .containsEntry("biogas.sammelstoerung", "erzeuger-vermarktung")
                .containsEntry("biogas.ueberdruck", "erzeuger-vermarktung")
                .containsEntry("biogas.unterdruck", "erzeuger-vermarktung")
                .containsEntry("biogas.fackel", "erzeuger-vermarktung")
                .containsEntry("biogas.gasqualitaet", "erzeuger-vermarktung")
                .containsEntry("biogas.behaelter_zu_warm", "erzeuger-vermarktung")
                .containsEntry("biogas.behaelter_zu_kalt", "erzeuger-vermarktung")
                .containsEntry("biogas.antrieb_gestoert", "erzeuger-vermarktung")
                .containsEntry("biogas.antrieb_steht_lang", "erzeuger-vermarktung")
                .containsEntry("biogas.behaelter_fast_voll", "erzeuger-vermarktung");
    }

    @Test
    void dieBasisFolgtAusDemSegment() {
        assertThat(katalog.basisFuerSegment("B2C").orElseThrow().id()).isEqualTo(ModulKatalog.BASIS_ZUHAUSE);
        assertThat(katalog.basisFuerSegment("CI").orElseThrow().id()).isEqualTo(ModulKatalog.BASIS_INDUSTRIE);
        assertThat(katalog.basisFuerSegment("ZZ")).isEmpty();
        assertThat(katalog.basisFuerSegment(null)).isEmpty();
    }

    @Test
    void buchbarIstNurFertigesFuerDieBasisMitErfuelltemBraucht() {
        // Industrie ohne Buchung: Energiemanagement braucht Messstellen, Lastspitzen braucht den Speicher-Fahrplan,
        // Strings und Anomalien steht hier auf nicht fertig.
        ModulKatalog katalog = ModulKatalogVarianten.unfertig("strings-anomalien");
        List<String> ohne = ids(katalog.buchbar(ModulKatalog.BASIS_INDUSTRIE, Set.of()));
        assertThat(ohne).containsExactly("speicher-fahrplan", "weitere-geraete-regeln", "individuell", "alarme",
                "messstellen-berichte", "ladepark", "erzeuger-vermarktung");

        List<String> mit = ids(katalog.buchbar(ModulKatalog.BASIS_INDUSTRIE,
                Set.of("speicher-fahrplan", "messstellen-berichte")));
        assertThat(mit).contains("energiemanagement", "lastspitzen")
                .doesNotContain("speicher-fahrplan", "messstellen-berichte", "strings-anomalien");

        // Zuhause bekommt genau drei Module angeboten.
        assertThat(ids(katalog.buchbar(ModulKatalog.BASIS_ZUHAUSE, Set.of())))
                .containsExactly("speicher-fahrplan", "weitere-geraete-regeln", "individuell");
    }

    private static List<String> ids(List<Modul> module) {
        return module.stream().map(Modul::id).toList();
    }

    private static JsonNode zuordnung() throws IOException {
        return MAPPER.readTree(Files.readAllBytes(VERTRAG)).path("zuordnung");
    }
}
