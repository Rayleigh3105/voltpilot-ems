package com.voltpilot.api.zugriff;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.voltpilot.api.config.KeycloakRealmRoleConverter;
import com.voltpilot.api.fleet.AdminFlottenSpeicher;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.EdgeUpdatesDto;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

/**
 * Audit-Fund TENANT-1 (VOE-491), die zweite Schranke: fehlt auf einer Kundenroute der Zugriff-Kontext eines Kontos,
 * gibt die Rechteprüfung nichts frei. Dienste ohne Kundenzugriff und Plattform-Routen bleiben ungeprüft wie bisher.
 * Über den echten Webserver ist dieser Zustand nicht mehr erreichbar ({@link KodierterPfadWebserverTest}), darum hier
 * direkt.
 */
class RechtOhneZugriffTest {

    private final RechtPruefung pruefung = new RechtPruefung(null, null, null, new SimpleMeterRegistry());

    @AfterEach
    void abraeumen() {
        SecurityContextHolder.clearContext();
        RequestContextHolder.resetRequestAttributes();
        TenantContext.clear();
    }

    @Test
    void einKontoAufEinerKundenrouteOhneZugriffBekommtNichts() {
        anfrage("/api/v1/sites/x/battery-override", Map.of("tenant_id", UUID.randomUUID().toString()));
        TenantContext.set(UUID.randomUUID());

        assertThatThrownBy(() -> pruefung.pruefen("anlage.verwalten", RechtZiel.UNTERNEHMEN, null, null))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThatThrownBy(() -> pruefung.lesbar(RechtZiel.ANLAGE, UUID.randomUUID()))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(RechtPruefung::aufrufer).isInstanceOf(ResponseStatusException.class);
    }

    @Test
    void dienstkontoPlattformRouteUndPlattformOhneKundeBleibenWieBisher() {
        anfrage("/api/v1/sites/x", Map.of("realm_access", Map.of("roles", List.of("platform-admin"))));
        assertThat(RechtPruefung.aufrufer()).isEmpty();

        TenantContext.set(UUID.randomUUID());
        anfrage("/api/v1/sites/x", Map.of());
        assertThat(pruefung.erlaubt("anlage.verwalten", RechtZiel.UNTERNEHMEN, null)).isTrue();

        anfrage("/api/v1/admin/tenants", Map.of("realm_access", Map.of("roles", List.of("platform-admin"))));
        assertThat(pruefung.erlaubt("anlage.verwalten", RechtZiel.UNTERNEHMEN, null)).isTrue();
    }

    /** Die kodierte Ziffer trifft dieselbe Admin-Route; auch sie verwirft den festgehaltenen Stand. */
    @Test
    void eineKodiertGeschriebeneAdminAnfrageVerwirftDieFlottenAntwort() throws Exception {
        AdminFlottenSpeicher speicher = new AdminFlottenSpeicher(Duration.ofMinutes(5), Clock.systemUTC());
        AtomicInteger gerechnet = new AtomicInteger();
        Runnable abruf = () -> speicher.edgeUpdates(() -> {
            gerechnet.incrementAndGet();
            return new EdgeUpdatesDto(List.of(), List.of(), List.of(), List.of(),
                    new EdgeUpdatesDto.KpiDto(0, 0, 0, 0, 0, null), List.of());
        });
        abruf.run();

        new AdminFlottenSpeicher.Schreibstand(speicher).doFilter(
                new MockHttpServletRequest("POST", "/api/v%31/admin/edge-updates/rollouts"),
                new MockHttpServletResponse(), new MockFilterChain());
        abruf.run();

        assertThat(gerechnet).hasValue(2);
    }

    private static void anfrage(String pfad, Map<String, Object> claims) {
        Jwt.Builder jwt = Jwt.withTokenValue("t").header("alg", "none").claim("sub", "sub-ohne-zugriff")
                .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(60));
        claims.forEach(jwt::claim);
        SecurityContextHolder.getContext().setAuthentication(new KeycloakRealmRoleConverter().convert(jwt.build()));
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(new MockHttpServletRequest("GET", pfad)));
    }
}
