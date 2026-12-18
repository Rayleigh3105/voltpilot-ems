package com.voltpilot.api.modul;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Der Schalter je Plattform für die Durchsetzung der Module (VOE-156). Solange {@code durchsetzung}
 * aus ist, sieht und darf jeder Kunde, was er vor den Modulen sah und durfte; {@code /tenant-context}
 * meldet Basis und Module trotzdem, damit man vor dem Umschalten prüfen kann, was ein Kunde bekäme.
 */
@ConfigurationProperties(prefix = "voltpilot.module")
public record ModulProperties(boolean durchsetzung) {
}
