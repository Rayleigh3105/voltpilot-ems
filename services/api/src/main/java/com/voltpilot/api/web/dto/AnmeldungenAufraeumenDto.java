package com.voltpilot.api.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * Sammel-Löschen unbekannter Anmeldungen. Die Anfrage nennt jede Kennung, die der Admin gesehen hat; die Antwort
 * sagt je Kennung, ob sie gelöscht wurde oder bleiben musste.
 */
public final class AnmeldungenAufraeumenDto {

    private AnmeldungenAufraeumenDto() {
    }

    public record Anfrage(@NotEmpty @Size(max = 500) List<@NotNull @NotBlank @Size(max = 200) String> externalRefs) {
    }

    public record Ergebnis(List<String> geloescht, List<String> behalten) {
    }
}
