package com.voltpilot.api.config;

import com.nimbusds.jose.KeySourceException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.authentication.AuthenticationServiceException;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Antwortet 503 statt 500, wenn die API ein Token nicht prüfen kann, weil die Schlüssel von
 * Keycloak weder erreichbar noch (innerhalb der Ausfalltoleranz) im Speicher sind.
 *
 * <p>Spring macht daraus eine {@link AuthenticationServiceException}, die der
 * BearerTokenAuthenticationFilter bewusst weiterwirft (Serverfehler, kein 401) - ohne diesen
 * Filter davor wäre das ein 500. 503 mit {@code Retry-After} sagt dem Portal, dass es nach
 * kurzer Zeit dasselbe Token noch einmal senden kann; ein 401 wäre falsch, denn das Token ist
 * nicht ungültig. Jede andere Ausnahme läuft unverändert weiter.
 */
public class SchluesselAusfallFilter extends OncePerRequestFilter {

    private static final Logger LOG = LoggerFactory.getLogger(SchluesselAusfallFilter.class);

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
            FilterChain chain) throws ServletException, IOException {
        try {
            chain.doFilter(request, response);
        } catch (AuthenticationServiceException ex) {
            if (!schluesselNichtErreichbar(ex) || response.isCommitted()) {
                throw ex;
            }
            LOG.warn("Anmeldeschlüssel von Keycloak nicht verfügbar - antworte 503: {}", ex.getMessage());
            response.resetBuffer();
            response.setStatus(HttpServletResponse.SC_SERVICE_UNAVAILABLE);
            response.setHeader("Retry-After", "5");
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.setContentType("application/json");
            response.getWriter().write("{\"code\":\"anmeldung_voruebergehend_nicht_pruefbar\",\"message\":\"Die Anmeldung kann gerade nicht geprüft werden. Bitte gleich noch einmal versuchen.\"}");
        }
    }

    private static boolean schluesselNichtErreichbar(Throwable ex) {
        for (Throwable t = ex; t != null; t = t.getCause()) {
            if (t instanceof KeySourceException) {
                return true;
            }
            if (t.getCause() == t) {
                break;
            }
        }
        return false;
    }
}
