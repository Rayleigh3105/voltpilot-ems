package com.voltpilot.api.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * Request to create a tenant. {@code segment} is optional and defaults to
 * {@code CI} (matches the {@code tenant.segment} CHECK: 'CI' | 'B2C').
 *
 * <p>{@code basis} (VOE-156, additiv) wählt die Basis ({@code basis-zuhause} = B2C, {@code basis-industrie} = CI)
 * und {@code module} die Module, die der Kunde von Anfang an gebucht hat. Ohne beide bleibt alles wie bisher.
 */
public record CreateTenantRequest(
        @NotBlank String name,
        @Pattern(regexp = "CI|B2C", message = "segment must be 'CI' or 'B2C'") String segment,
        @Pattern(regexp = "basis-zuhause|basis-industrie", message = "unknown basis") String basis,
        @Size(max = 20) List<@NotBlank String> module) {

    /** Die beiden Felder wie vor den Modulen. */
    public CreateTenantRequest(String name, String segment) {
        this(name, segment, null, null);
    }

    public String segmentOrDefault() {
        return segment == null || segment.isBlank() ? "CI" : segment;
    }
}
