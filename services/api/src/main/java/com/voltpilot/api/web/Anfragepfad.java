package com.voltpilot.api.web;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.server.PathContainer;

/**
 * Der Pfad, an dem jeder Filter entscheidet (Audit-Fund TENANT-1). {@code getRequestURI()} ist roh: Spring ordnet die
 * Route aber dem dekodierten Pfad zu, und ein Filter, der {@code /api/v%31/...} roh vergleicht, lässt eine Anfrage an
 * denselben Handler ungeprüft durch. Darum wird hier genauso zerlegt wie beim Zuordnen - je Segment dekodiert, ohne
 * {@code ;}-Parameter. Doppelte Schrägstriche und Punkt-Segmente weist schon die Firewall von Spring Security ab.
 */
public final class Anfragepfad {

    private static final String KUNDENROUTEN = "/api/v1/";
    private static final String ADMIN = "/api/v1/admin/";

    private Anfragepfad() {
    }

    /** Dekodiert und ohne Kontext-Pfad. */
    public static String von(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String kontext = request.getContextPath();
        if (kontext != null && !kontext.isEmpty() && uri.startsWith(kontext)) {
            uri = uri.substring(kontext.length());
        }
        StringBuilder pfad = new StringBuilder(uri.length());
        for (PathContainer.Element e : PathContainer.parsePath(uri).elements()) {
            pfad.append(e instanceof PathContainer.PathSegment s ? s.valueToMatch() : e.value());
        }
        return pfad.toString();
    }

    public static boolean adminroute(String pfad) {
        return pfad.startsWith(ADMIN);
    }

    /** {@code /api/v1/**} ohne den Plattform-Betrieb unter {@code /api/v1/admin/**}. */
    public static boolean kundenroute(String pfad) {
        return pfad.startsWith(KUNDENROUTEN) && !adminroute(pfad);
    }
}
