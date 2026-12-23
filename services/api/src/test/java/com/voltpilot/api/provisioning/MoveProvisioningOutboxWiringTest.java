package com.voltpilot.api.provisioning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.voltpilot.api.entities.EntityRegistryService;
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
 * Der Schalter des Umzugs-Takts ({@code MoveProvisioningOutboxService.retryPending}) nach der Regel aus AGENTS.md:
 * „{@code @Scheduled}-Jobs im Testlauf abschalten“. Ohne ihn lief der 2-Sekunden-Takt im zwischengespeicherten
 * Kontext einer früheren Testklasse gegen deren gestoppte Datenbank und warf
 * {@code CannotGetJdbcConnectionException}. Vorgabe AN in {@code application.yml}, AUS im Testlauf (surefire).
 */
class MoveProvisioningOutboxWiringTest {

    private static final String SCHALTER = "voltpilot.devices.move-provisioning.enabled";
    private static final String TAKT = MoveProvisioningOutboxService.class.getName() + ".retryPending";

    @Configuration(proxyBeanMethods = false)
    @EnableScheduling
    static class Planer {
    }

    // registerSingleton statt @Bean: Spring spritzte sonst die @Autowired-Methoden der Oberklasse in die
    // Attrappe von EntityRegistryService und bräuchte deren ganze Nachbarschaft.
    // Eine Stunde Abstand: der Takt feuert beim Start genau einmal gegen das leere adminJdbcTemplate.
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withInitializer(ctx -> {
                ctx.getBeanFactory().registerSingleton("adminJdbcTemplate", mock(JdbcTemplate.class));
                ctx.getBeanFactory().registerSingleton("registry", mock(EntityRegistryService.class));
            })
            .withConfiguration(AutoConfigurations.of(PropertyPlaceholderAutoConfiguration.class))
            .withUserConfiguration(Planer.class, MoveProvisioningOutboxService.class)
            .withPropertyValues("voltpilot.devices.move-provisioning.interval-ms=3600000");

    @Test
    void derEingeschalteteSchalterPlantDenTakt() {
        runner.withPropertyValues(SCHALTER + "=true").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).hasSingleBean(MoveProvisioningOutboxService.class);
            assertThat(takte(context)).contains(TAKT);
        });
    }

    @Test
    void derAusgeschalteteSchalterNimmtDenTakt() {
        runner.withPropertyValues(SCHALTER + "=false").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(MoveProvisioningOutboxService.class);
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
        assertThat(at(yml, "voltpilot", "devices", "move-provisioning", "enabled"))
                .isEqualTo("${VOLTPILOT_DEVICES_MOVE_PROVISIONING_ENABLED:true}");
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
