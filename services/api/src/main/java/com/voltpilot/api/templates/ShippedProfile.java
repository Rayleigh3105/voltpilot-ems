package com.voltpilot.api.templates;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;

/**
 * Ein mitgeliefertes Geräteprofil: eine Datei je Baureihe unter {@code componenttemplates/profile/}
 * (Format in {@code docs/contracts/v2/geraeteprofil.md}). Unbekannte Felder der Datei werden überlesen;
 * das Profil selbst prüft {@link Geraeteprofil} streng.
 */
public record ShippedProfile(String file, int version, String deviceType, ComponentTemplateDefinition.Input input) {

    public static final String LOCATION = "classpath*:componenttemplates/profile/*.json";

    public String templateRef() {
        return ComponentTemplateDefinition.refFor(input.brand(), input.model());
    }

    /** Die Dateien in fester Reihenfolge. */
    public static List<Resource> files() {
        try {
            Resource[] found = new PathMatchingResourcePatternResolver().getResources(LOCATION);
            return Arrays.stream(found).sorted(Comparator.comparing(r -> String.valueOf(r.getFilename()))).toList();
        } catch (IOException e) {
            throw new IllegalStateException("componenttemplates/profile unreadable", e);
        }
    }

    public static ShippedProfile read(Resource resource, ObjectMapper mapper) {
        String file = resource.getFilename();
        JsonNode t;
        try (InputStream in = resource.getInputStream()) {
            t = mapper.readTree(in);
        } catch (IOException e) {
            throw new IllegalStateException(file + " unreadable", e);
        }
        int version = t.path("version").asInt(0);
        if (version < 1) {
            throw new IllegalStateException(file + ": version fehlt");
        }
        String deviceType = text(t, "device_type");
        if (deviceType == null) {
            throw new IllegalStateException(file + ": device_type fehlt");
        }
        var input = new ComponentTemplateDefinition.Input(
                text(t, "brand"), text(t, "brand_label"), text(t, "model"), text(t, "model_label"),
                text(t, "family"), text(t, "family_label"), Geraeteprofil.COMMUNICATION,
                text(t, "communication_label"), null, null, null,
                t.hasNonNull("rated_kw") ? t.get("rated_kw").decimalValue() : null, 0,
                text(t, "certification_status"), text(t, "certification_note"), text(t, "note"),
                t.get("profile"),
                t.hasNonNull("customer_selectable") ? t.get("customer_selectable").asBoolean() : null);
        return new ShippedProfile(file, version, deviceType, input);
    }

    /** Alle Dateien; eine unlesbare bricht ab (der Test hält den ausgelieferten Bestand lesbar). */
    public static List<ShippedProfile> all(ObjectMapper mapper) {
        List<ShippedProfile> out = new ArrayList<>();
        files().forEach(r -> out.add(read(r, mapper)));
        return out;
    }

    private static String text(JsonNode node, String field) {
        return node.hasNonNull(field) ? node.get(field).asText() : null;
    }
}
