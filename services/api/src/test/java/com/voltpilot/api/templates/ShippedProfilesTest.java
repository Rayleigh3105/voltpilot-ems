package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Jede mitgelieferte Profildatei hält die Regeln von {@code geraeteprofil.md} ein, und eine nie an echter
 * Hardware geprüfte Baureihe bleibt für Kunden gesperrt (Absprache zu neu gelesenen Marken). Ohne Docker.
 */
class ShippedProfilesTest {

    private final List<ShippedProfile> profiles = ShippedProfile.all(new ObjectMapper());

    @Test
    void jedeDateiIstEineAnnehmbareVorlage() {
        assertThat(profiles).isNotEmpty();
        for (ShippedProfile p : profiles) {
            var checked = ComponentTemplateDefinition.validate(p.input());
            assertThat(checked.errors()).as(p.file()).isEmpty();
            assertThat(p.deviceType()).as(p.file()).isIn("inverter", "meter", "wallbox");
            assertThat(p.input().brand() + "_" + p.input().model() + ".json").isEqualTo(p.file());
        }
        assertThat(profiles).extracting(ShippedProfile::templateRef).doesNotHaveDuplicates();
    }

    @Test
    void ohnePruefstandWaehltSieKeinKunde() {
        for (ShippedProfile p : profiles) {
            var profile = Geraeteprofil.lies(p.input().profile()).profile();
            if (!profile.proven()) {
                var checked = ComponentTemplateDefinition.validate(p.input());
                if (!"wallbox".equals(p.deviceType())) {
                    assertThat(Geraeteprofil.waehlbar(p.input().customerSelectable(), Geraeteprofil.COMMUNICATION,
                            checked.profileJson())).as(p.file()).isFalse();
                } else {
                    assertThat(WallboxDatenblatt.hatDatenblatt(p.templateRef())).as(p.file()).isTrue();
                    assertThat(WallboxDatenblatt.steuernFreigegeben(p.templateRef())).as(p.file()).isFalse();
                }
                assertThat(p.input().certificationStatus()).as(p.file()).isNotEqualTo("certified");
            }
        }
    }
}
