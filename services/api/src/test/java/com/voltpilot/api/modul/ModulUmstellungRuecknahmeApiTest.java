package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.admin.KeycloakAdminClient;
import com.voltpilot.api.chargers.ChargingConfigService;
import com.voltpilot.api.entities.EntityRegistryService;
import com.voltpilot.api.flows.FlowActivationService;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.util.ReflectionTestUtils;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die Rücknahme der Umstellung auf Pakete erreicht die Boxen (VOE-156, Teil umstellung): nach dem Start schickt der
 * Läufer jedem Kunden den Stand ohne die Teile außerhalb des Pakets, nach der Rücknahme den vollen Stand, und das
 * Merkzeichen in der Datenbank fällt erst, wenn jede Box ihn hat.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class ModulUmstellungRuecknahmeApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("voltpilot.module.einspeisegrenze-eigener-weg", () -> "true");
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("voltpilot.admin-datasource.url", POSTGRES::getJdbcUrl);
        registry.add("voltpilot.admin-datasource.username", () -> "voltpilot_admin");
        registry.add("voltpilot.admin-datasource.password", () -> "voltpilot_admin_test_pw");
        registry.add("spring.flyway.placeholders.adminDbUser", () -> "voltpilot_admin");
        registry.add("spring.flyway.placeholders.adminDbPassword", () -> "voltpilot_admin_test_pw");
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> APP_USER);
        registry.add("spring.flyway.placeholders.appDbPassword", () -> APP_PW);
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired ModulBuchungRepository buchungen;
    @Autowired ModulSperre sperre;
    @Autowired ModulUmstellung umstellung;
    @MockitoBean KeycloakAdminClient keycloak;
    @MockitoBean EntityRegistryService registry;
    @MockitoBean FlowActivationService flows;

    private JdbcTemplate root;
    private UUID site;

    @BeforeEach
    void seed() {
        reset(registry, flows);
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        root.update("UPDATE modul_umstellung SET durchsetzung = FALSE, boxen_neu_senden = FALSE");
        umstellung.vergessen();
        UUID tenant = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, 'B2C') RETURNING id",
                UUID.class, "Rücknahmekunde " + UUID.randomUUID());
        site = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, 'Anlage', 'DE-LU') "
                + "RETURNING id", UUID.class, tenant);
        okAntwort();
        when(flows.hasGatewayDevice(any(UUID.class))).thenReturn(true);
        when(flows.republishForSite(any(UUID.class))).thenReturn(true);
    }

    private void okAntwort() {
        when(registry.pushRegistryBestEffort(any(UUID.class))).thenReturn(
                new EntityRegistryService.PushOutcome(true, true, null, null, List.of()));
    }

    private ModulRuecknahmeLaeufer laeufer() {
        ModulRuecknahmeLaeufer l = new ModulRuecknahmeLaeufer(buchungen, sperre, provider(registry), provider(flows));
        l.setModulUmstellung(umstellung);
        return l;
    }

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> provider(T wert) {
        ObjectProvider<T> p = mock(ObjectProvider.class);
        when(p.getIfAvailable()).thenReturn(wert);
        return p;
    }

    private boolean merkzeichen() {
        return Boolean.TRUE.equals(root.queryForObject("SELECT boxen_neu_senden FROM modul_umstellung", Boolean.class));
    }

    @Test
    void ohneUmstellungSendetDerLaeuferNichts() {
        assertThat(laeufer().einmal()).isZero();
        verifyNoInteractions(registry, flows);
    }

    @Test
    void nachStartUndRuecknahmeBekommtJedeBoxJeEinmalDenStand() {
        ModulRuecknahmeLaeufer laeufer = laeufer();
        umstellung.starten("Lena Voss");
        sperre.vergessen();
        assertThat(laeufer.einmal()).as("erster Blick nach dem Start").isPositive();
        verify(registry).pushRegistryBestEffort(site);
        clearInvocations(registry, flows);

        umstellung.zuruecknehmen("Lena Voss");
        sperre.vergessen();
        assertThat(merkzeichen()).isTrue();
        assertThat(laeufer.einmal()).as("voller Stand nach der Rücknahme").isPositive();
        verify(registry).pushRegistryBestEffort(site);
        verify(flows).republishForSite(site);
        assertThat(merkzeichen()).as("jede Box hat ihn").isFalse();

        clearInvocations(registry, flows);
        assertThat(laeufer.einmal()).isZero();
        verifyNoInteractions(registry, flows);
    }

    @Test
    void dasMerkzeichenBleibtBisJedeBoxDenStandHatUndUeberlebtEinenNeustart() {
        umstellung.starten("Lena Voss");
        umstellung.zuruecknehmen("Lena Voss");
        when(registry.pushRegistryBestEffort(any(UUID.class))).thenReturn(
                new EntityRegistryService.PushOutcome(true, false, "Broker", null, List.of()));
        assertThat(laeufer().einmal()).isZero();
        assertThat(merkzeichen()).isTrue();

        okAntwort();
        // Ein frischer Läufer kennt nur die Datenbank: der Neustart verliert nichts.
        assertThat(laeufer().einmal()).isPositive();
        assertThat(merkzeichen()).isFalse();
    }
}
