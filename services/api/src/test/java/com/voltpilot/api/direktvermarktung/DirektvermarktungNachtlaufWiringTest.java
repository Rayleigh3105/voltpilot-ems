package com.voltpilot.api.direktvermarktung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.io.InputStream;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.autoconfigure.context.PropertyPlaceholderAutoConfiguration;
import org.springframework.boot.test.context.assertj.AssertableApplicationContext;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.config.ScheduledTaskHolder;
import org.yaml.snakeyaml.Yaml;

/**
 * Der Schalter des Direktvermarktungs-Nachtlaufs ({@code DirektvermarktungNachtlauf.takt}) nach der Regel aus
 * AGENTS.md: „{@code @Scheduled}-Jobs im Testlauf abschalten“. Ohne ihn liefe der Takt im zwischengespeicherten
 * Kontext einer früheren Testklasse gegen deren geschlossene Datenbank. Vorgabe AN in {@code application.yml}, AUS
 * im Testlauf (surefire).
 */
class DirektvermarktungNachtlaufWiringTest {

    private static final String SCHALTER = "voltpilot.direktvermarktung.nachtlauf.enabled";
    private static final String TAKT = DirektvermarktungNachtlauf.class.getName() + ".takt";

    /**
     * Im echten Testkontext schalten andere Klassen die Planung ohne Bedingung ein (etwa
     * {@code ComponentActivationOutboxService}); der Schalter muss den Takt also auch dann nehmen, wenn
     * {@link DirektvermarktungSchedulingConfig} aus ist.
     */
    @Configuration(proxyBeanMethods = false)
    @EnableScheduling
    static class FremderPlaner {
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withBean("adminJdbcTemplate", JdbcTemplate.class, () -> mock(JdbcTemplate.class))
            .withBean(DirektvermarktungService.class, () -> mock(DirektvermarktungService.class))
            .withConfiguration(AutoConfigurations.of(PropertyPlaceholderAutoConfiguration.class))
            .withUserConfiguration(FremderPlaner.class, DirektvermarktungSchedulingConfig.class,
                    DirektvermarktungNachtlauf.class);

    @Test
    void derEingeschalteteSchalterPlantDenTakt() {
        runner.withPropertyValues(SCHALTER + "=true").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).hasSingleBean(DirektvermarktungNachtlauf.class);
            assertThat(context).hasSingleBean(DirektvermarktungSchedulingConfig.class);
            assertThat(takte(context)).contains(TAKT);
        });
    }

    @Test
    void derAusgeschalteteSchalterNimmtDenTaktAuchBeiFremderPlanung() {
        runner.withPropertyValues(SCHALTER + "=false").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(DirektvermarktungNachtlauf.class);
            assertThat(context).doesNotHaveBean(DirektvermarktungSchedulingConfig.class);
            assertThat(takte(context)).doesNotContain(TAKT);
        });
    }

    @Test
    @SuppressWarnings("unchecked")
    void dieAusgelieferteVorgabeIstAnUndDerTestlaufSchaltetSieAus() throws Exception {
        Map<String, Object> yml;
        try (InputStream in = getClass().getResourceAsStream("/application.yml")) {
            assertThat(in).as("application.yml auf dem Klassenpfad").isNotNull();
            yml = (Map<String, Object>) new Yaml().loadAll(in).iterator().next();
        }
        assertThat(at(yml, "voltpilot", "direktvermarktung", "nachtlauf", "enabled"))
                .isEqualTo("${VOLTPILOT_DIREKTVERMARKTUNG_NACHTLAUF_ENABLED:true}");
        assertThat(System.getProperty(SCHALTER))
                .as("surefire setzt den Schalter für jede Testklasse (pom.xml, systemPropertyVariables)")
                .isEqualTo("false");
    }

    private static List<String> takte(AssertableApplicationContext context) {
        return context.getBean(ScheduledTaskHolder.class).getScheduledTasks().stream()
                .map(Object::toString)
                .toList();
    }

    @SuppressWarnings("unchecked")
    private static Object at(Map<String, Object> yml, String... pfad) {
        Object knoten = yml;
        for (String schluessel : pfad) {
            assertThat(knoten).as(String.join(".", pfad)).isInstanceOf(Map.class);
            knoten = ((Map<String, Object>) knoten).get(schluessel);
        }
        return knoten;
    }
}
