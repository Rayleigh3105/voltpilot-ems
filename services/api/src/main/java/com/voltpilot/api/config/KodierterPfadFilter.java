package com.voltpilot.api.config;

import com.voltpilot.api.web.Anfragepfad;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.regex.Pattern;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Ein prozentkodierter Buchstabe unter {@code /api/} wird abgewiesen: kein Client braucht ihn (RFC 3986 §2.3), er
 * dient nur dazu, einen Pfad anders aussehen zu lassen als die Route, die er trifft. Die Filter prüfen unabhängig davon
 * den dekodierten Pfad ({@link Anfragepfad}); Umlaute und andere Zeichen außerhalb von A-Z bleiben erlaubt.
 */
public class KodierterPfadFilter extends OncePerRequestFilter {

    /** {@code %41}-{@code %5A} und {@code %61}-{@code %7A}. */
    private static final Pattern KODIERTER_BUCHSTABE =
            Pattern.compile("%(?:4[1-9A-Fa-f]|5[0-9Aa]|6[1-9A-Fa-f]|7[0-9Aa])");

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        if (Anfragepfad.von(request).startsWith("/api/")
                && KODIERTER_BUCHSTABE.matcher(request.getRequestURI()).find()) {
            response.setStatus(HttpServletResponse.SC_BAD_REQUEST);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.getWriter().write("{\"code\":\"pfad_kodiert\"}");
            return;
        }
        filterChain.doFilter(request, response);
    }
}
