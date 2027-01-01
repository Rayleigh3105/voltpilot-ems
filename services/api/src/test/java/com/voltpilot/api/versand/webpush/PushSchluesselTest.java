package com.voltpilot.api.versand.webpush;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * Audit-Fund: unbrauchbare Schlüssel eines Push-Abos werden beim Anlegen abgelehnt. Das gültige Paar ist das Beispiel
 * aus RFC 8291, Abschnitt 5; jede Zeile unten verändert genau einen der beiden Werte.
 */
class PushSchluesselTest {

    private static final String P256DH =
            "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
    private static final String AUTH = "BTBZMqHH6r4Tts7J_aSIgg";

    @Test
    void dasBeispielpaarAusDemRfcIstBrauchbar() {
        PushSchluessel schluessel = PushSchluessel.lesen(P256DH, AUTH);

        assertThat(schluessel.p256dh()).hasSize(65);
        assertThat(schluessel.auth()).hasSize(16);
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource({
        "kein Base64url, %%%",
        "leer, ''",
        "ein Byte zu kurz, BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw",
        "komprimierter Punkt, AiVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx",
        "hybride Form, BiVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        "nicht auf der Kurve, BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw8",
    })
    void einUnbrauchbarerP256dhWirdAbgelehnt(String fall, String p256dh) {
        assertThatThrownBy(() -> PushSchluessel.lesen(p256dh, AUTH))
                .isInstanceOf(PushSchluessel.UnbrauchbarException.class).hasMessageContaining("p256dh");
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource({
        "kein Base64url, %%%",
        "leer, ''",
        "15 Bytes, BTBZMqHH6r4Tts7J_aSI",
        "17 Bytes, BTBZMqHH6r4Tts7J_aSIggA",
    })
    void einUnbrauchbaresAuthWirdAbgelehnt(String fall, String auth) {
        assertThatThrownBy(() -> PushSchluessel.lesen(P256DH, auth))
                .isInstanceOf(PushSchluessel.UnbrauchbarException.class).hasMessageContaining("auth");
    }
}
