package com.voltpilot.api;

import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.GenericContainer;

/**
 * Fährt die Skripte für den laufenden Realm mit angemeldetem {@code kcadm} in einem Keycloak-Container.
 *
 * <p>Jeder Aufruf von {@code kcadm.sh} startet ein eigenes Java, ein {@code angleichen} über 60 davon. Auf einem
 * vollen Rechner dauert ein Lauf darum Minuten, ohne dass etwas hängt; von außen sieht beides gleich aus (der
 * Hauptfaden von Java wartet immer auf einem Futex). Deshalb hat jeder Aufruf eine Grenze, der ganze Lauf eine
 * zweite, und ein Abbruch nennt den Aufruf und was bis dahin lief.
 */
final class KcadmImContainer {

    private static final Logger LOG = LoggerFactory.getLogger(KcadmImContainer.class);

    /** Grenze für EINEN Aufruf von kcadm (mit nur einem halben Prozessor dauerte ein Start 2,8 s). */
    private static final Duration GRENZE_AUFRUF = Duration.ofSeconds(90);
    /** Grenze für einen ganzen Lauf: Anmeldung und Skript. */
    private static final Duration GRENZE_LAUF = Duration.ofMinutes(12);
    private static final String PROTOKOLL = "/tmp/kcadm-aufrufe.log";

    /** Wo {@link #SKRIPT_MIT_GRENZE} im Container liegt; die Skripte nehmen es über {@code KCADM}. */
    static final String MIT_GRENZE = "/opt/keycloak/kcadm-mit-grenze.sh";
    /** Reicht jeden Aufruf an kcadm.sh durch, mit Grenze und je einer Zeile zu Beginn und Ende im Protokoll. */
    static final String SKRIPT_MIT_GRENZE = """
            #!/usr/bin/env bash
            grenze="${KCADM_GRENZE:-%1$d}"
            beginn=$(date +%%s%%3N)
            echo "beginnt: ${1:-} ${2:-}" >> %2$s
            status=0
            timeout --foreground --kill-after=5 "$grenze" /opt/keycloak/bin/kcadm.sh "$@" || status=$?
            echo "  endet nach $(( $(date +%%s%%3N) - beginn )) ms mit $status" >> %2$s
            if (( status == 124 || status == 137 )); then
              echo "ZEITLIMIT: kcadm ${1:-} ${2:-} lief laenger als $grenze s" >&2
            fi
            exit $status
            """.formatted(GRENZE_AUFRUF.toSeconds(), PROTOKOLL);

    /**
     * Kurzlebiges Java: nur der schnelle Übersetzer, der einfache Speicherbereiniger und ein Klassenarchiv, das der
     * erste Aufruf anlegt. {@code -Xlog:disable}: Java schriebe Hinweise zum Archiv sonst auf die Standardausgabe,
     * und die liest das Skript.
     */
    private static final String JAVA_KURZ = "-XX:TieredStopAtLevel=1 -XX:+UseSerialGC -Xlog:disable"
            + " -XX:+AutoCreateSharedArchive -XX:SharedArchiveFile=/tmp/kcadm.jsa";

    private KcadmImContainer() {
    }

    /** Meldet kcadm an (Schritt „Anmelden“ der Blätter) und fährt danach den Befehl. */
    static ExecResult angemeldet(GenericContainer<?> keycloak, String konto, String passwort, String befehl)
            throws Exception {
        String lauf = "export HOME=/tmp KCADM=" + MIT_GRENZE + " KC_OPTS='" + JAVA_KURZ + "'\n"
                + "anmeldung=$(" + MIT_GRENZE + " config credentials --server http://localhost:8080 --realm master"
                + " --user " + konto + " --password " + passwort + " 2>&1) || { echo \"$anmeldung\" >&2; exit 1; }\n"
                + befehl;
        LOG.info("kcadm beginnt: {}", befehl);
        long beginn = System.nanoTime();
        ExecResult r = mitGrenze(keycloak, lauf, befehl, GRENZE_LAUF);
        LOG.info("kcadm endet nach {} s mit {} Aufrufen: {}", Duration.ofNanos(System.nanoTime() - beginn).toSeconds(),
                keycloak.execInContainer("grep", "-c", "^beginnt", PROTOKOLL).getStdout().strip(), befehl);
        return r;
    }

    /**
     * Die Grenze im Container beendet den Lauf samt kcadm; die zweite hier greift, wenn Docker nicht antwortet.
     * Ein abgebrochener Aufruf zählt aus dem Protokoll: die Skripte fangen manche Fehler von kcadm ab
     * ({@code if}, {@code ||}, {@code local x=$(…)}) und enden dann ohne den Status der Grenze.
     */
    static ExecResult mitGrenze(GenericContainer<?> keycloak, String lauf, String name, Duration grenze)
            throws Exception {
        CompletableFuture<ExecResult> ergebnis = new CompletableFuture<>();
        Thread.ofVirtual().start(() -> {
            try {
                ergebnis.complete(keycloak.execInContainer("timeout", "--kill-after=10",
                        String.valueOf(grenze.toSeconds()), "bash", "-c", ": > " + PROTOKOLL + "\n" + lauf));
            } catch (Exception e) {
                ergebnis.completeExceptionally(e);
            }
        });
        ExecResult r;
        try {
            r = ergebnis.get(grenze.toSeconds() + 60, TimeUnit.SECONDS);
        } catch (TimeoutException e) {
            throw new AssertionError("ZEITLIMIT: Docker meldet kein Ende von: " + name, e);
        }
        boolean aufrufAbgebrochen = keycloak.execInContainer("grep", "-qE", "mit (124|137)$", PROTOKOLL)
                .getExitCode() == 0;
        if (aufrufAbgebrochen || r.getExitCode() == 124 || r.getExitCode() == 137) {
            throw new AssertionError("ZEITLIMIT: " + name + " (Grenze je Aufruf " + GRENZE_AUFRUF.toSeconds()
                    + " s, je Lauf " + grenze.toSeconds() + " s).\nLetzte Aufrufe von kcadm:\n"
                    + keycloak.execInContainer("tail", "-n", "12", PROTOKOLL).getStdout()
                    + "Ausgabe bis dahin:\n" + r.getStdout() + r.getStderr());
        }
        return r;
    }
}
