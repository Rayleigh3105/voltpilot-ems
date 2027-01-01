package com.voltpilot.api.versand.webpush;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Audit-Fund 3 (VOE-487): nur https und nur die Push-Dienste von Google, Mozilla, Apple und Windows. */
class PushZielPruefungTest {

    @ParameterizedTest
    @ValueSource(strings = {
        "https://fcm.googleapis.com/fcm/send/dGVzdA:APA91b",
        "https://fcm.googleapis.com/wp/dGVzdA",
        "https://jmt17.google.com/fcm/send/dGVzdA",
        "https://updates.push.services.mozilla.com/wpush/v2/gAAAAAB",
        "https://web.push.apple.com/QGuQyavXutnMH",
        "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAC",
        "https://FCM.googleapis.com:443/fcm/send/dGVzdA",
    })
    void bekanntePushDiensteSindErlaubt(String endpoint) {
        assertThatCode(() -> PushZielPruefung.pruefen(endpoint)).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "http://fcm.googleapis.com/fcm/send/x",
        "https://127.0.0.1/x",
        "https://[::1]/x",
        "https://10.0.0.5/x",
        "https://192.168.1.1/x",
        "https://169.254.169.254/latest/meta-data/",
        "https://localhost/x",
        "https://keycloak/admin",
        "https://redpanda.voltpilot-prod.svc.cluster.local/x",
        "https://push.example/x",
        "https://fcm.googleapis.com.evil.example/x",
        "https://evilpush.apple.com/x",
        "https://notify.windows.com.evil.example/x",
        "https://fcm.googleapis.com@127.0.0.1/x",
        "https://user@fcm.googleapis.com/x",
        "https://fcm.googleapis.com:8443/x",
        "file:///etc/passwd",
        "fcm.googleapis.com/x",
        "https://exa mple/x",
        "",
    })
    void allesAndereIstAbgelehnt(String endpoint) {
        assertThatThrownBy(() -> PushZielPruefung.pruefen(endpoint))
                .isInstanceOf(PushZielPruefung.UnerlaubtesZielException.class);
    }
}
