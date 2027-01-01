package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** Ziel aus VOE-526: jeder Aufruf von kcadm hat eine Grenze. Die Grenzen greifen wirklich: ein {@code kcadm}, das nie endet, im Image ohne laufenden Keycloak. */
@Testcontainers(disabledWithoutDocker = true)
class KcadmImContainerTest {

    @Container
    static final GenericContainer<?> CONTAINER = new GenericContainer<>(DockerImageName.parse(TestKeycloak.BILD))
            .withCreateContainerCmdModifier(c -> c.withEntrypoint("sleep", "600"))
            .withCopyToContainer(Transferable.of("#!/bin/sh\nexec sleep 600\n", 0755), "/opt/keycloak/bin/kcadm.sh")
            .withCopyToContainer(Transferable.of(KcadmImContainer.SKRIPT_MIT_GRENZE, 0755), KcadmImContainer.MIT_GRENZE);

    @Test
    void einHaengenderAufrufEndetAnSeinerGrenzeUndNenntSich() throws Exception {
        ExecResult r = CONTAINER.execInContainer("bash", "-c",
                "KCADM_GRENZE=2 " + KcadmImContainer.MIT_GRENZE + " get realms/voltpilot");
        assertThat(r.getExitCode()).isEqualTo(124);
        assertThat(r.getStderr()).contains("ZEITLIMIT: kcadm get realms/voltpilot lief laenger als 2 s");
        // Auch ein Skript, das den Fehler abfängt und weiterläuft, lässt den Test scheitern.
        assertThatThrownBy(() -> KcadmImContainer.mitGrenze(CONTAINER,
                "KCADM_GRENZE=2 " + KcadmImContainer.MIT_GRENZE + " get realms/voltpilot || true", "pruefen",
                Duration.ofSeconds(30)))
                .isInstanceOf(AssertionError.class)
                .hasMessageContaining("ZEITLIMIT: pruefen")
                .hasMessageContaining("beginnt: get realms/voltpilot");
    }

    @Test
    void einHaengenderLaufScheitertMitDemLetztenAufruf() throws Exception {
        assertThatThrownBy(() -> KcadmImContainer.mitGrenze(CONTAINER,
                "echo Schritt 1; " + KcadmImContainer.MIT_GRENZE + " update realms/voltpilot", "angleichen",
                Duration.ofSeconds(3)))
                .isInstanceOf(AssertionError.class)
                .hasMessageContaining("ZEITLIMIT: angleichen (Grenze je Aufruf 90 s, je Lauf 3 s)")
                .hasMessageContaining("beginnt: update realms/voltpilot")
                .hasMessageContaining("Schritt 1");
        // Übrig bleibt nur der Hauptprozess des Containers: das hängende kcadm (hier ein sleep) ist beendet.
        assertThat(CONTAINER.execInContainer("bash", "-c", "grep -lx sleep /proc/[0-9]*/comm").getStdout().strip())
                .isEqualTo("/proc/1/comm");
    }
}
