package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/**
 * Belegt die Grenze „ein Startversuch je Testlauf“: nach einem Fehlschlag wird der Start nie wieder
 * ausgeführt, und jede Folgeklasse bekommt sofort Zeitpunkt und Ursache des einen Versuchs
 * (Nachtlauf #715: wiederholte 5-Minuten-Wartezeiten je Klasse rissen die Job-Zeitgrenze, der
 * Abbruch ließ den CI-Fehlerbericht nie laufen).
 */
class EinmalStartTest {

    @Test
    void nachDemErstenFehlschlagScheitertJederWeitereVersuchSofortMitVerweis() {
        EinmalStart start = new EinmalStart("Der Probe-Container");
        AtomicInteger versuche = new AtomicInteger();
        RuntimeException ursache = new RuntimeException("Start zu langsam");

        assertThatThrownBy(() -> start.versuche(() -> {
            versuche.incrementAndGet();
            throw ursache;
        })).isSameAs(ursache);

        assertThatThrownBy(() -> start.versuche(() -> {
            versuche.incrementAndGet();
            return "nie";
        })).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Der Probe-Container")
                .hasMessageContaining("ein Startversuch je Testlauf")
                .hasMessageContaining("Start zu langsam")
                .cause().isSameAs(ursache);

        assertThat(versuche).as("der Start läuft nach einem Fehlschlag nie wieder").hasValue(1);
    }

    @Test
    void erfolgreicheStartsBleibenUnbegrenzt() {
        EinmalStart start = new EinmalStart("Der Probe-Container");
        assertThat(start.versuche(() -> "a")).isEqualTo("a");
        assertThat(start.versuche(() -> "b")).isEqualTo("b");
    }
}
