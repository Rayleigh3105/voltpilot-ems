package com.voltpilot.api.templates;

import com.voltpilot.api.web.dto.ComponentTemplateDto;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

/**
 * Wer eine gesperrte Vorlage ({@code customer_selectable}) trotzdem sieht und wählt: nur der
 * Plattform-Betreiber, um sie an echter Hardware zu prüfen. Dieselbe Regel gilt für Auswahl,
 * Anlegen und Gerätesuche.
 */
public final class VorlagenFreigabe {

    private VorlagenFreigabe() {
    }

    public static boolean darfWaehlen(ComponentTemplateDto template) {
        return template.waehlbar() || betreiber();
    }

    private static boolean betreiber() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        return auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_platform-admin".equals(a.getAuthority()));
    }
}
