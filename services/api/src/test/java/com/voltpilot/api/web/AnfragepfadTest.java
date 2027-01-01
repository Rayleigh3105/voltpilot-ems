package com.voltpilot.api.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Audit-Fund TENANT-1: eine Prüfung liest einen Pfadwert so, wie Spring ihn dem Handler gibt. Sonst gilt
 * {@code /sites/%20<uuid>} oder der Kanal {@code %201} der Prüfung als "kein Ziel", und der Handler führt aus.
 */
class AnfragepfadTest {

    @Test
    void liestKennungUndKanalTrotzLeerraumWieDerHandler() {
        UUID id = UUID.fromString("00000000-0000-0000-0000-000000000002");

        assertThat(Anfragepfad.wert(" 00000000-0000-0000-0000-000000000002 ", UUID.class)).contains(id);
        assertThat(Anfragepfad.wert(" 1", Integer.class)).contains(1);
        assertThat(Anfragepfad.wert("kein-wert", UUID.class)).isEmpty();
        assertThat(Anfragepfad.wert("eins", Integer.class)).isEmpty();
        assertThat(Anfragepfad.wert(null, UUID.class)).isEmpty();
    }
}
