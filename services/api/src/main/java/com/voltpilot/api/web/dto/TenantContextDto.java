package com.voltpilot.api.web.dto;

import java.util.List;
import java.util.UUID;

/**
 * The caller's tenant context, echoed to the portal at login (the U0 bootstrap
 * read). {@code betriebsart} is the EFFECTIVE Kontotyp/Betriebsart frame
 * ('endkunde' | 'betreiber' | null = unknown) - the explicit override when set,
 * resolved in the api's ONE authoritative place
 * ({@link com.voltpilot.api.tenant.Betriebsart}); the portal shell consumes it
 * as-is and never re-derives, falling back to the site-count heuristic on null.
 *
 * <p>{@code basis} ({@code basis-zuhause} | {@code basis-industrie} | null bei unbekanntem Segment),
 * {@code module} (gebucht und buchbar, heute) und der Schalter {@code durchsetzung} kommen aus dem
 * Modul-Katalog (VOE-156). {@code durchsetzung} false: nichts wird gesperrt oder verborgen.
 */
public record TenantContextDto(UUID tenantId, String name, String segment, String betriebsart,
        String basis, boolean durchsetzung, List<String> gebuchteModule, List<String> buchbareModule) {
}
