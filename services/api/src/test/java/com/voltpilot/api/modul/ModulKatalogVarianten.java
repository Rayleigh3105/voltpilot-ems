package com.voltpilot.api.modul;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;

/**
 * Der ausgelieferte Katalog mit einem Modul auf {@code fertig: false}. Seit alle Module fertig sind, ist das der einzige
 * Weg, die Regel „nicht Fertiges ist weder buchbar noch anfragbar“ zu prüfen.
 */
final class ModulKatalogVarianten {

    static ModulKatalog unfertig(String modul) {
        try (InputStream in = ModulKatalog.class.getResourceAsStream("/modul/modul-katalog.json")) {
            JsonNode raw = new ObjectMapper().readTree(in);
            for (JsonNode m : raw.path("module")) {
                if (modul.equals(m.path("id").asText())) {
                    ((ObjectNode) m).put("fertig", false);
                }
            }
            return new ModulKatalog(raw);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private ModulKatalogVarianten() {}
}
