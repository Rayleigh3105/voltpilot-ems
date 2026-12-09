package com.voltpilot.api.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.uems.RechteAbleitung;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Die Leserolle des Firstmate-Wartungsagenten ({@code firstmate-lesen}, Client
 * {@code voltpilot-firstmate}) — EIN zentraler Schnitt statt verstreuter
 * Annotationen: Rechte der Rolle = Lesesicht des Portal-Admins ∩ GET ∖
 * Geheimnis-Routen.
 *
 * <p>In der {@code secured}-Kette direkt nach der Bearer-Authentifizierung und
 * VOR dem {@code TenantFilter}. Trägt das Token die Rolle, gilt:
 *
 * <ol>
 *   <li><b>Nur GET.</b> Jede andere Methode ist 403 ({@code firstmate_nur_lesen}),
 *       bevor irgendein Controller sie sieht — die Rolle kann nichts anlegen,
 *       ändern oder löschen, auch keine künftige Route.</li>
 *   <li><b>Keine Geheimnis-Route.</b> GET-Routen, deren Antwort Geheimnisse oder
 *       Zugangsdaten trägt ({@link #GEHEIMNIS_ROUTEN}), sind 403
 *       ({@code firstmate_geheimnis_route}). Die Dienst-Bäume
 *       {@code /api/v1/fernwartung/**} (Techniker-Fenster-Schlüsselausgabe) und
 *       {@code /api/v1/werkstatt-dienst/**} (Einmal-Codes) brauchen keinen
 *       Eintrag: sie verlangen in {@code SecurityConfig} die Rollen
 *       {@code tunnel-dienst} bzw. {@code werkstatt-dienst}, die diese Sicht
 *       nie erhält.</li>
 *   <li><b>Sonst die Lesesicht des Portal-Admins.</b> Die Anfrage läuft mit den
 *       zusätzlichen Authorities {@code ROLE_platform-admin} und
 *       {@code KONTO_plattform} weiter: {@code TenantFilter} nimmt
 *       {@code X-Tenant-Id} an, {@code ZugriffKontextLader} behandelt sie wie
 *       den Mandanten-Umschalter der Plattform, und die GET-Routen des
 *       Admin-Baums antworten wie dem Portal-Admin. Das erweitert nichts über
 *       GET hinaus — die beiden Schranken davor sind in DIESEM Filter, an der
 *       Erhöhung führt kein anderer Weg vorbei.</li>
 * </ol>
 *
 * <p>Abschalten: den Client {@code voltpilot-firstmate} in Keycloak
 * deaktivieren; ohne Token mit der Rolle tut dieser Filter nichts.
 * Siehe docs/firstmate-leserolle.md; geprüft in {@code FirstmateLeserolleApiTest}.
 */
public class FirstmateLeseFilter extends OncePerRequestFilter {

    /** Die Realm-Rolle des Firstmate-Servicekontos. */
    public static final String ROLLE = "firstmate-lesen";
    static final String AUTHORITY = "ROLE_" + ROLLE;

    /** Der Code der 403 auf jede Methode außer GET. */
    public static final String NUR_LESEN_CODE = "firstmate_nur_lesen";
    /** Der Code der 403 auf eine Geheimnis-Route. */
    public static final String GEHEIMNIS_CODE = "firstmate_geheimnis_route";

    private static final ObjectMapper JSON = new ObjectMapper();

    /**
     * GET-Routen, deren Antwort Geheimnisse oder Zugangsdaten trägt oder die
     * beim Lesen etwas schalten — als Pfad-Präfixe gegen den Pfad ohne Kontext
     * ({@code /api/v1/...}). Jede neue Route, die Schlüssel, Codes oder Token
     * herausgibt, gehört hierher; die Liste ist in
     * {@code FirstmateLeserolleApiTest} verankert (je Präfix eine Probe).
     */
    public static final List<String> GEHEIMNIS_ROUTEN = List.of(
            // Das Werkstatt-Register nennt je Box in den Abnahmen passwortAge:
            // die age-verschluesselten Root-/Admin-Passwoerter der Box
            // (AdminWerkstattController.AbnahmeDto) - Zugangsdaten, auch als Chiffrat.
            "/api/v1/admin/werkstatt/boxen",
            // Der Gesamtabzug streamt jede Tabelle des Kundenbereichs als ZIP,
            // darunter webhook_ziel.geheimnis und die Push-Abo-Schluessel aller
            // Personen (Gesamtabzug.ZUGANGSDATEN deckt sie nicht) - und er
            // schreibt bei jedem Abruf in kundenbereich_abzug.
            "/api/v1/unternehmen/abzug",
            // Eigene Zustellwege: Push-Endpunkte und Webhook-URLs tragen
            // eingebettete Geheimnisse, und GET /bestaetigen schaltet mit dem
            // Token aus der E-Mail einen Zustellweg scharf - nichts davon ist
            // eine Wartungs-Lesefrage.
            "/api/v1/zustellwege",
            // GET mit Schreibwirkung: bestaetigt bzw. beendet per Token aus der
            // E-Mail einen externen Meldungs-Empfaenger (MeldungenController).
            "/api/v1/meldungen/externe-empfaenger/");

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (!(auth instanceof JwtAuthenticationToken jwt) || !traegtRolle(auth)) {
            filterChain.doFilter(request, response);
            return;
        }
        if (!"GET".equals(request.getMethod())) {
            abweisen(response, NUR_LESEN_CODE,
                    "Die Rolle firstmate-lesen liest nur (GET); " + request.getMethod() + " ist gesperrt.");
            return;
        }
        String pfad = pfad(request);
        if (GEHEIMNIS_ROUTEN.stream().anyMatch(pfad::startsWith)) {
            abweisen(response, GEHEIMNIS_CODE,
                    "Diese Route gibt Geheimnisse heraus und ist für firstmate-lesen gesperrt.");
            return;
        }
        SecurityContextHolder.getContext().setAuthentication(lesesicht(jwt));
        filterChain.doFilter(request, response);
    }

    private static boolean traegtRolle(Authentication auth) {
        for (GrantedAuthority a : auth.getAuthorities()) {
            if (AUTHORITY.equals(a.getAuthority())) {
                return true;
            }
        }
        return false;
    }

    /**
     * Dieselbe Anfrage mit der Lesesicht der Plattform: die Authorities des
     * Tokens plus {@code ROLE_platform-admin} und {@code KONTO_plattform}.
     * {@code ROLE_firstmate-lesen} bleibt dabei — am Token ist weiter ablesbar,
     * wer wirklich fragt.
     */
    private static JwtAuthenticationToken lesesicht(JwtAuthenticationToken jwt) {
        List<GrantedAuthority> authorities = new ArrayList<>(jwt.getAuthorities());
        authorities.add(new SimpleGrantedAuthority(
                "ROLE_" + KeycloakRealmRoleConverter.PLATFORM_ADMIN_ROLE));
        authorities.add(new SimpleGrantedAuthority(
                KeycloakRealmRoleConverter.KONTO_PREFIX + RechteAbleitung.Konto.PLATTFORM.code()));
        return new JwtAuthenticationToken(jwt.getToken(), authorities, jwt.getName());
    }

    private static void abweisen(HttpServletResponse response, String code, String satz) throws IOException {
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.getWriter().write(JSON.writeValueAsString(Map.of("code", code, "message", satz)));
    }

    private static String pfad(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String kontext = request.getContextPath();
        return kontext != null && !kontext.isEmpty() && uri.startsWith(kontext)
                ? uri.substring(kontext.length()) : uri;
    }
}
