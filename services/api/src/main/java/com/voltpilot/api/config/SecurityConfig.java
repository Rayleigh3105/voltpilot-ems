package com.voltpilot.api.config;

import com.voltpilot.api.kundenbereich.KundenbereichEndeFilter;
import com.voltpilot.api.kundenbereich.KundenbereichEndeRepository;
import com.voltpilot.api.tenant.TenantFilter;
import com.voltpilot.api.zugriff.ZugriffFilter;
import com.voltpilot.api.zugriff.ZugriffKontextLader;
import jakarta.servlet.DispatcherType;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/**
 * Security wiring for the portal API.
 *
 * <p>OIDC (Keycloak) resource-server validation is toggled by
 * {@code voltpilot.security.oidc.enabled}. It is {@code true} by default
 * (fail-secure: a deployment that forgot the env var authenticates rather than
 * permits-all); offline unit tests and broker-less dev setups OPT OUT
 * explicitly via {@code VOLTPILOT_SECURITY_OIDC_ENABLED=false}. Either way the
 * actuator health/info endpoints stay open.
 *
 * <p>The {@link TenantFilter} runs right after bearer-token authentication so the
 * validated {@code tenant_id} claim is published to {@code TenantContext} for the
 * duration of the request, driving Postgres Row-Level-Security.
 *
 * <p>The {@link ZugriffFilter} (UEMS AP-03 IP-4) runs right after it: it loads the
 * caller's Zuweisungen into {@code ZugriffContext}, accepts {@code X-Kundenbereich}
 * for partner and platform accounts only against a valid Unterstützung, and answers
 * 404 on every customer route when it does not.
 */
@Configuration
@EnableMethodSecurity
public class SecurityConfig {

    @Value("${voltpilot.security.cors.allowed-origins:http://localhost:5173}")
    private List<String> allowedOrigins;

    /**
     * OIDC on (the DEFAULT - fail-secure): validate Bearer JWTs from Keycloak,
     * open only health/info + the public onboarding endpoints.
     */
    @Bean
    @ConditionalOnProperty(name = "voltpilot.security.oidc.enabled", havingValue = "true",
            matchIfMissing = true)
    SecurityFilterChain secured(HttpSecurity http, TenantFilter tenantFilter, ZugriffFilter zugriffFilter,
            KundenbereichEndeFilter kundenbereichEndeFilter)
            throws Exception {
        http
            .cors(Customizer.withDefaults())
            .csrf(csrf -> csrf.disable())
            .authorizeHttpRequests(auth -> auth
                // Spring Security 6 filters ERROR dispatches too; without this an
                // anonymous caller's 400/409 would be masked as 401 by the /error
                // forward (relevant for the public registration endpoint).
                .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                // /health alone does NOT cover the probe groups: the management
                // base-path is the root (application.yml), so Spring serves the
                // Kubernetes probes at /health/liveness and /health/readiness -
                // both fell through to .anyRequest().authenticated() and answered
                // 401, which restart-looped every api pod in the cluster (the
                // compose healthcheck asks for the bare /health, so the VM never
                // showed it). Listed EXPLICITLY rather than as /health/**: these
                // two expose only UP/DOWN, while a wildcard would also hand out
                // whatever per-component paths a future show-details setting adds.
                .requestMatchers("/health", "/health/liveness", "/health/readiness",
                        "/info", "/actuator/**").permitAll()
                // Prometheus scrapes without a token, so the scrape endpoint has
                // to answer anonymously - the SAME shape of hole the probe paths
                // above needed, and listed with the same discipline: the EXACT
                // path, never a wildcard. (It is /metrics, not /prometheus:
                // application.yml remaps the endpoint; and not /actuator/metrics,
                // because the management base-path is the root.)
                //
                // What it hands out is deliberately bounded to platform-operations
                // facts - see com.voltpilot.api.metrics.FleetMetrics: site and
                // tenant appear as internal UUIDs only, never a name, address or
                // meter reading. It is also not publicly reachable (the frontend
                // nginx proxies only /api/ and /auth/), so this opens the endpoint
                // to the pod/compose network, not to the internet.
                .requestMatchers(HttpMethod.GET, "/metrics").permitAll()
                // Self-service registration is the front door - it must work
                // before the caller has any token (the controller can be turned
                // off via voltpilot.registration.enabled).
                .requestMatchers(HttpMethod.POST, "/api/v1/registration").permitAll()
                // First-boot device enrollment: a fresh edge device has no token,
                // only its reference - it uploads a CSR and polls for its mTLS
                // certificate. Rate-limited + validated in EnrollmentController
                // (absent unless voltpilot.enrollment.enabled).
                .requestMatchers(HttpMethod.POST, "/api/v1/enrollment/*/csr").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/v1/enrollment/*/certificate").permitAll()
                // Werkstatt-Automatik (D2): Die frisch eingerichtete Box löst ihren
                // Einmal-Code ein - dieselbe Lage wie beim Enrollment, kein Token.
                // Der Code (30 min, einmal, an die Referenz gebunden) und die
                // Signatur mit dem Geräteschlüssel sind der Nachweis; Rate-Limit
                // und Prüfung in WerkstattEinloesenController. EXAKTER Pfad.
                .requestMatchers(HttpMethod.POST, "/api/v1/werkstatt/einloesen").permitAll()
                // Das root-signierte Trust-Set beim EINRICHTEN: eine Box, die
                // gerade installiert wird, hat noch kein Token - dieselbe Lage
                // wie beim Enrollment. Herausgegeben wird ausschliesslich
                // OEFFENTLICHES Schluesselmaterial (die .pub-Teile der
                // Release-Schluessel plus die Signatur der kalten Wurzel
                // darueber), und die Box prueft die Root-Signatur weiterhin
                // selbst gegen ihre EINGEBACKENE Wurzel - der Kanal
                // transportiert nur, er begruendet kein Vertrauen.
                // EXAKTE Pfade, kein /api/v1/edge/** - dieselbe Ueberlegung wie
                // bei den Probe-Pfaden oben: ein Platzhalter oeffnete auch
                // jede kuenftige Route unter diesem Praefix. Die Routen heissen
                // wie die ZIELDATEIEN auf dem Geraet, damit der Installer
                // schlicht schreibt, was er laedt.
                .requestMatchers(HttpMethod.GET, "/api/v1/edge/trust-set/trust-set.json",
                        "/api/v1/edge/trust-set/trust-set.json.sig").permitAll()
                // Edge Light (Konzept vp-edge-light-update, U-4 A): die gepackten
                // Programme SIGNIERTER Edge-Light-Releases, benannt nach ihrer
                // Pruefsumme. Die Box laedt ohne Token; die Echtheit entsteht
                // auf ihr (Manifest gegen die eingebackene Wurzel, Bytes gegen
                // gz_sha256 aus diesem Manifest). Genau EIN Pfadsegment.
                .requestMatchers(HttpMethod.GET, "/api/v1/edge/light-programm/*").permitAll()
                // Der Paket-Anhang (Direktvermarktung Stufe 5): offen wie die
                // Programme - die Echtheit entsteht auf der Box, die den
                // Download gegen die Pruefsumme aus ihrem signierten Manifest haelt.
                .requestMatchers(HttpMethod.GET, "/api/v1/edge/light-pakete/*").permitAll()
                // Alerting Scheibe 0 (§6.6): der Bestätigungslink aus der E-Mail
                // hat keine Anmeldung - die Person hat zu diesem Zeitpunkt noch
                // keinen bestätigten Zustellweg; der einmalige, ablaufende Token
                // selbst ist der Nachweis (ZustellwegController).
                .requestMatchers(HttpMethod.GET, "/api/v1/zustellwege/bestaetigen").permitAll()
                // Kunden-Alarmierung P2 (KA-1 A): „Abmelden“ unter jeder Mail - wer
                // die Mail liest, ist oft nicht angemeldet. Der feste, zufällige
                // Schlüssel des Weges ist der Nachweis; die Wirkung ist nur
                // „Weg abschalten“ (ZustellwegController#abmelden).
                .requestMatchers(HttpMethod.POST, "/api/v1/zustellwege/abmelden").permitAll()
                // Alerting Scheibe 6 (Entscheid 11B): ein externer Meldungs-Empfänger
                // hat KEIN Portal-Konto, seine Links aus der Mail kommen nie mit
                // einer Anmeldung. Nachweis ist allein der Token: zum Bestätigen
                // einmalig und nach zwei Tagen abgelaufen, zum Abbestellen fest und
                // nur „abschalten“ (ExterneEmpfaengerRepository). EXAKTE Pfade, nur
                // GET; die Verwaltung der Empfänger im selben Baum bleibt angemeldet.
                .requestMatchers(HttpMethod.GET, "/api/v1/meldungen/externe-empfaenger/bestaetigen",
                        "/api/v1/meldungen/externe-empfaenger/abbestellen").permitAll()
                // Alerting Scheibe 6: Telegram selbst ruft den Update-Webhook auf,
                // ohne jedes Benutzer-Token - die Absicherung ist Telegrams eigener
                // secret_token-Header, den TelegramWebhookController zeitkonstant
                // gegen das aus der Umgebung gelesene Geheimnis prüft (403 bei
                // Fehlen/Abweichung, und immer 403, solange kein Geheimnis
                // gesetzt ist). Ohne diese Freigabe bekäme Telegrams Server
                // 401 und könnte die Box nie verbinden.
                .requestMatchers(HttpMethod.POST, "/api/v1/zustellwege/telegram/webhook").permitAll()
                // Gürtel UND Hosenträger für den Admin-Baum: die eigentliche
                // Autorisierung ist weiterhin @PreAuthorize je Controller, aber
                // seit es eine ZWEITE, eng geschnittene Admin-Rolle gibt
                // (edge-release-publisher, siehe AdminEdgeReleaseController)
                // hängt zu viel daran, dass niemand eine Annotation vergisst.
                // Diese Zeile stellt sicher, dass eine künftige, versehentlich
                // un-annotierte Admin-Route KEINEM Kunden-Token offensteht -
                // sie erweitert nichts (Methodensicherheit schneidet danach
                // weiter zu), sie schließt nur die Rückfallebene.
                .requestMatchers("/api/v1/admin/**")
                        .hasAnyRole("platform-admin", "edge-release-publisher")
                // Dieselbe Rückfallebene für die beiden Routen des Tunnel-Dienstes
                // (FernwartungSollController, FernwartungRueckmeldungController):
                // nur das Dienstkonto mit der Rolle tunnel-dienst, kein Kunden-
                // und kein Admin-Token.
                // Bewusst ein EIGENER Baum statt unter /api/v1/admin/**, damit
                // die Rolle dort nichts erreicht.
                .requestMatchers("/api/v1/fernwartung/**").hasRole("tunnel-dienst")
                // Ebenso der Baum des Werkstatt-Dienstes (WerkstattDienstController):
                // nur das Dienstkonto mit der Rolle werkstatt-dienst.
                .requestMatchers("/api/v1/werkstatt-dienst/**").hasRole("werkstatt-dienst")
                .anyRequest().authenticated())
            // Map Keycloak realm roles -> ROLE_* authorities so @PreAuthorize on the
            // admin API can gate Portal-Admins (platform-admin) from Portal-Users.
            .oauth2ResourceServer(oauth2 -> oauth2.jwt(jwt ->
                jwt.jwtAuthenticationConverter(new KeycloakRealmRoleConverter())))
            // Vor der Token-Prüfung, damit er deren AuthenticationServiceException (Schlüssel von
            // Keycloak nicht prüfbar) als 503 statt 500 beantwortet.
            .addFilterBefore(new SchluesselAusfallFilter(), BearerTokenAuthenticationFilter.class)
            // Noch vor der Anmeldung, damit auch die offenen Routen ihn haben.
            .addFilterBefore(new KodierterPfadFilter(), SchluesselAusfallFilter.class)
            // Firstmate-Leserolle (firstmate-lesen): VOR dem TenantFilter, damit die
            // Lesesicht der Plattform dessen X-Tenant-Id-Umschalter erreicht; die
            // Schranken (nur GET, keine Geheimnis-Route) stehen im Filter selbst.
            .addFilterAfter(new FirstmateLeseFilter(), BearerTokenAuthenticationFilter.class)
            .addFilterAfter(tenantFilter, FirstmateLeseFilter.class)
            .addFilterAfter(zugriffFilter, TenantFilter.class)
            // UEMS AP-20 IP-16: nach dem angenommenen Kundenbereich die Sperre des beendeten (409 an jedem Schreibweg).
            .addFilterAfter(kundenbereichEndeFilter, ZugriffFilter.class);
        return http.build();
    }

    /**
     * OIDC off (EXPLICIT opt-out for offline unit tests / broker-less dev):
     * permit everything, no tenant context. Never the default - a deployment
     * has to say {@code VOLTPILOT_SECURITY_OIDC_ENABLED=false} to get this.
     */
    @Bean
    @ConditionalOnProperty(name = "voltpilot.security.oidc.enabled", havingValue = "false")
    SecurityFilterChain open(HttpSecurity http) throws Exception {
        http
            .cors(Customizer.withDefaults())
            .csrf(csrf -> csrf.disable())
            .addFilterBefore(new KodierterPfadFilter(), AuthorizationFilter.class)
            .authorizeHttpRequests(auth -> auth.anyRequest().permitAll());
        return http.build();
    }

    @Bean
    TenantFilter tenantFilter() {
        return new TenantFilter();
    }

    @Bean
    ZugriffFilter zugriffFilter(ZugriffKontextLader lader) {
        return new ZugriffFilter(lader);
    }

    @Bean
    KundenbereichEndeFilter kundenbereichEndeFilter(ObjectProvider<KundenbereichEndeRepository> zustand) {
        return new KundenbereichEndeFilter(zustand);
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration cfg = new CorsConfiguration();
        cfg.setAllowedOrigins(allowedOrigins);
        cfg.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        // X-Tenant-Id is the Portal-Admin tenant switcher (see TenantFilter);
        // X-Kundenbereich the partner/platform choice against an Unterstützung (ZugriffFilter);
        // Idempotency-Key the Anfrage-Kennung of the create routes (Anlage-Flow a1, B3).
        cfg.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-Tenant-Id",
                ZugriffKontextLader.KUNDENBEREICH_HEADER, com.voltpilot.api.web.AnfrageKennungen.KOPF));
        // Downloads nennen ihren Dateinamen über Content-Disposition (Gesamtabzug, Meldungen-Verlauf,
        // Box-Druckdatei) - ohne das als "exposed" zu nennen, verweigert der Browser JS cross-origin
        // den Zugriff darauf und der Download fällt auf einen Platzhalternamen zurück.
        cfg.setExposedHeaders(List.of("Content-Disposition"));
        cfg.setAllowCredentials(true);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", cfg);
        return source;
    }
}
