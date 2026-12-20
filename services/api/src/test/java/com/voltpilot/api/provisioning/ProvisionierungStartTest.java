package com.voltpilot.api.provisioning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.voltpilot.api.uems.HerzschlagVollAnforderung;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.TypeConverter;
import org.springframework.beans.factory.NoSuchBeanDefinitionException;
import org.springframework.beans.factory.config.DependencyDescriptor;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.convert.ApplicationConversionService;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.util.TestPropertyValues;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.ClassPathBeanDefinitionScanner;

/**
 * Mit {@code voltpilot.provisioning.enabled=true} (so liefern es beide Compose-Dateien aus) muss die API starten.
 * Im Testlauf ist der Schalter aus; was an ihm hängt, startet sonst nur in Testklassen mit Containern. Quelle der
 * Absicht: {@link HerzschlagVollAnforderung} hatte zwei Konstruktoren, keiner davon für Spring bezeichnet, und die
 * API brach beim Start mit „No default constructor found" ab.
 *
 * <p>Spring legt hier jede Klasse, die an dem Schalter hängt, wirklich an, mit der ausgelieferten
 * {@code application.yml}. Nur was sie von außerhalb brauchen (Repositories, Dienste), ist ein Platzhalter.
 */
class ProvisionierungStartTest {

    private static final String SCHALTER = "voltpilot.provisioning.enabled";

    @Test
    void jedeKlasseHinterDemSchalterStartet() {
        try (var api = new AnnotationConfigApplicationContext(new MitPlatzhaltern())) {
            // Port 9 nimmt nichts an: der Start darf auf keinen Broker warten und trifft keinen lokal laufenden.
            TestPropertyValues.of(SCHALTER + "=true", "voltpilot.provisioning.broker-url=tcp://127.0.0.1:9")
                    .applyTo(api);
            new ConfigDataApplicationContextInitializer().initialize(api);
            api.getBeanFactory().setConversionService(ApplicationConversionService.getSharedInstance());

            var sucher = new ClassPathBeanDefinitionScanner(api, false, api.getEnvironment());
            sucher.addIncludeFilter((klasse, leser) -> haengtAmSchalter(
                    klasse.getAnnotationMetadata().getAnnotationAttributes(ConditionalOnProperty.class.getName())));
            sucher.scan("com.voltpilot.api");

            api.refresh();

            assertThat(api.getBeansOfType(HerzschlagVollAnforderung.class)).hasSize(1);
            assertThat(api.getBeansOfType(ProvisioningPublisher.class)).hasSize(1);
        }
    }

    private static boolean haengtAmSchalter(Map<String, Object> bedingung) {
        return bedingung != null && Arrays.asList((String[]) bedingung.get("name")).contains(SCHALTER);
    }

    private static final class MitPlatzhaltern extends DefaultListableBeanFactory {
        @Override
        public Object resolveDependency(DependencyDescriptor gesucht, String bean, Set<String> benutzt,
                TypeConverter umwandler) {
            try {
                return super.resolveDependency(gesucht, bean, benutzt, umwandler);
            } catch (NoSuchBeanDefinitionException fehlt) {
                return mock(gesucht.getDependencyType());
            }
        }
    }
}
