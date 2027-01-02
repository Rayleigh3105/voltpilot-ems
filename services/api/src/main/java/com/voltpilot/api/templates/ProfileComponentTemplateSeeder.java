package com.voltpilot.api.templates;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.io.Resource;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Component;

/**
 * Legt die mitgelieferten Geräteprofile ({@link ShippedProfile}) als geprüfte Vorlagen an. Eine Fassung wird
 * nie überschrieben, und eine vom Betreiber angelegte neuere Fassung (etwa mit Prüfstand) bleibt die gültige:
 * geschrieben wird nur eine Dateifassung, die höher ist als jede vorhandene.
 */
@Component
public class ProfileComponentTemplateSeeder {

    public static final String ACTOR = "startup:shipped-profiles";

    private static final Logger log = LoggerFactory.getLogger(ProfileComponentTemplateSeeder.class);

    private final ComponentTemplateAdminRepository repo;
    private final ObjectMapper mapper;

    public ProfileComponentTemplateSeeder(ComponentTemplateAdminRepository repo, ObjectMapper mapper) {
        this.repo = repo;
        this.mapper = mapper;
    }

    /** Ein Fehlschlag verhindert nie den Start der api; nur die betroffene Baureihe fehlt. */
    @EventListener(ApplicationReadyEvent.class)
    public void seedOnStartup() {
        for (Resource file : ShippedProfile.files()) {
            try {
                seed(ShippedProfile.read(file, mapper));
            } catch (RuntimeException e) {
                log.error("Geräteprofil {} nicht angelegt: {}", file.getFilename(), e.toString(), e);
            }
        }
    }

    /** @return ob eine Fassung angelegt wurde */
    public boolean seed(ShippedProfile profile) {
        var checked = ComponentTemplateDefinition.validate(profile.input());
        if (!checked.ok()) {
            throw new IllegalStateException(profile.file() + ": " + String.join(" ", checked.errors()));
        }
        String ref = profile.templateRef();
        if (repo.maxVersion(ref) >= profile.version()) {
            return false;
        }
        try {
            repo.insert(ref, profile.version(), profile.input(), checked,
                    "certified".equals(profile.input().certificationStatus()) ? Instant.now() : null, ACTOR,
                    profile.deviceType());
        } catch (DuplicateKeyException e) {
            return false; // eine zweite Instanz war schneller
        }
        return true;
    }
}
