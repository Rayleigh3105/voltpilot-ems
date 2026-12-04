package com.voltpilot.api.web.dto;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import java.math.BigDecimal;

/**
 * Die installierte elektrische Leistung des Biogas-/BHKW-Generators, vom Kunden eingetragen (noch kein
 * MaStR-Weg, vp-luox-antworten). Die Grenzen folgen der Spalte {@code asset.bhkw_capacity_kw}.
 */
public record SaveBhkwRequest(
        @NotNull @Positive @DecimalMax("100000") @Digits(integer = 6, fraction = 2) BigDecimal capacityKw) {
}
