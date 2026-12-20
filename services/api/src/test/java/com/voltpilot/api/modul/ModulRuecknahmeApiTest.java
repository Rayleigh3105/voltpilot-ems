package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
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
 * Endet ein Modul, zieht der Server zurück (VOE-156, Teil modul-sperre): der Läufer sendet Registry und Soll-Satz der
 * Anlagen des Kunden neu - beim ersten Blick für jeden Kunden, danach nur, wenn sich sein Modulstand ändert. Gegen echte Buchungen in der Datenbank; Registry und Soll-Satz sind Ersatz, denn was sie dann weglassen,
 * prüfen {@code ModulSperreTest} (die Frage) und der Registry-Aufbau selbst.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class ModulRuecknahmeApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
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
        registry.add("voltpilot.module.durchsetzung", () -> "true");
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired ModulBuchungRepository buchungen;
    @Autowired ModulSperre sperre;
    @MockitoBean KeycloakAdminClient keycloak;
    @MockitoBean EntityRegistryService registry;
    @MockitoBean FlowActivationService flows;

    private JdbcTemplate root;
    private UUID tenant;
    private UUID site;

    @BeforeEach
    void seed() {
        reset(registry, flows);
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        tenant = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, 'B2C') RETURNING id", UUID.class,
                "Rücknahmekunde " + UUID.randomUUID());
        site = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, 'Anlage', 'DE-LU') "
                + "RETURNING id", UUID.class, tenant);
        EntityRegistryService.PushOutcome ok = new EntityRegistryService.PushOutcome(true, true, null, null, List.of());
        when(registry.pushRegistryBestEffort(any(UUID.class))).thenReturn(ok);
        when(flows.hasGatewayDevice(any(UUID.class))).thenReturn(true);
        when(flows.republishForSite(any(UUID.class))).thenReturn(true);
    }

    private ModulRuecknahmeLaeufer laeufer() {
        return new ModulRuecknahmeLaeufer(buchungen, sperre, provider(registry), provider(flows));
    }

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> provider(T wert) {
        ObjectProvider<T> p = mock(ObjectProvider.class);
        when(p.getIfAvailable()).thenReturn(wert);
        return p;
    }

    private static LocalDate heute() {
        return LocalDate.now(ModulLage.BETRIEBSZEIT);
    }

    private void buchen(String modul, LocalDate ab, LocalDate bis) {
        root.update("INSERT INTO tenant_modul (tenant_id, modul, gebucht_ab, endet_am, gebucht_von) VALUES (?, ?, ?, ?, 'test')",
                tenant, modul, ab, bis);
    }

    /** Beim ersten Blick sendet der Läufer jedem Kunden; die Fälle zählen erst danach. */
    private ModulRuecknahmeLaeufer eingelaufen() {
        ModulRuecknahmeLaeufer laeufer = laeufer();
        laeufer.einmal();
        clearInvocations(registry, flows);
        return laeufer;
    }

    @Test
    void einModulendeSendetRegistryUndSollSatzEinmalNeu() {
        buchen("speicher-fahrplan", heute().minusDays(30), null);
        ModulRuecknahmeLaeufer laeufer = eingelaufen();
        laeufer.einmal();
        verify(registry, never()).pushRegistryBestEffort(site);

        root.update("UPDATE tenant_modul SET endet_am = ? WHERE tenant_id = ?", heute().minusDays(1), tenant);
        assertThat(laeufer.einmal()).isEqualTo(1);
        verify(registry).pushRegistryBestEffort(site);
        verify(flows).republishForSite(site);

        laeufer.einmal();
        verify(registry).pushRegistryBestEffort(site); // genau einmal, der Stand ist gemerkt
    }

    /** Die Lade-Konfiguration gehört zur Rücknahme; ging sie nicht hinaus, wiederholt der nächste Takt. */
    @Test
    void dieLadeKonfigurationGehtMitUndWirdBeiFehlschlagWiederholt() {
        ChargingConfigService laden = mock(ChargingConfigService.class);
        when(laden.regelnNeuSenden(any(UUID.class), any(UUID.class))).thenReturn(true);
        ModulRuecknahmeLaeufer laeufer = laeufer();
        ReflectionTestUtils.invokeMethod(laeufer, "setLaden", provider(laden));
        laeufer.einmal();
        verify(laden).regelnNeuSenden(tenant, site);

        when(laden.regelnNeuSenden(tenant, site)).thenReturn(false);
        buchen("ladepark", heute(), null);
        assertThat(laeufer.einmal()).isZero();
        when(laden.regelnNeuSenden(tenant, site)).thenReturn(true);
        assertThat(laeufer.einmal()).isEqualTo(1);
    }

    @Test
    void eineNeueBuchungSendetEbenfallsNeu() {
        ModulRuecknahmeLaeufer laeufer = eingelaufen();
        buchen("ladepark", heute(), null);
        laeufer.einmal();
        verify(registry).pushRegistryBestEffort(site);
    }

    /** Wer beim Einschalten nichts gebucht hat, muss trotzdem zurückgezogen werden: die Basis trägt nicht alles. */
    @Test
    void derErsteBlickSendetAuchOhneJedeBuchung() {
        laeufer().einmal();
        verify(registry).pushRegistryBestEffort(site);
        verify(flows).republishForSite(site);
    }

    /** Eine Anlage ohne führende Box ist fertig; nur ein versuchter, gescheiterter Versand wird wiederholt. */
    @Test
    void ohneBoxWirdNichtEndlosWiederholtEinGescheiterterVersandSchon() {
        ModulRuecknahmeLaeufer laeufer = eingelaufen();
        when(registry.pushRegistryBestEffort(any(UUID.class)))
                .thenReturn(new EntityRegistryService.PushOutcome(false, false, "keine Box", null, List.of()));
        when(flows.hasGatewayDevice(any(UUID.class))).thenReturn(false);
        buchen("ladepark", heute(), null);
        assertThat(laeufer.einmal()).isEqualTo(1);
        assertThat(laeufer.einmal()).isZero();

        when(registry.pushRegistryBestEffort(any(UUID.class)))
                .thenReturn(new EntityRegistryService.PushOutcome(true, false, "Broker", null, List.of()));
        buchen("alarme", heute(), null);
        assertThat(laeufer.einmal()).isZero();
        clearInvocations(registry);
        laeufer.einmal();
        verify(registry).pushRegistryBestEffort(site);
    }
}
