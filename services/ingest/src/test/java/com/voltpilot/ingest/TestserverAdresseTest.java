package com.voltpilot.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.BindException;
import java.net.InetSocketAddress;
import java.net.StandardProtocolFamily;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.channels.ClosedChannelException;
import java.nio.channels.ServerSocketChannel;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * Der eingebettete Server der Ingest-Tests teilt nie einen Port mit einem Programm, das dort schon
 * über IPv4 lauscht: Anfragen an {@code localhost} erreichen den Ingest, oder er lehnt den Port ab.
 * Ohne das konnten {@code MetrikEndpunktTest} und {@code ProbeEndpointsTest} unter macOS einen
 * solchen Port bekommen, und jede Anfrage endete beim anderen Programm mit "HTTP/1.1 header parser
 * received no bytes" (in services/api so geschehen, dort mit {@code StandortApiTest}). Die Abhilfe
 * ist {@code server.address} in der Surefire-Konfiguration ({@code pom.xml}); dieser Test startet
 * den Ingest darum über Spring Boot, das sie aus den Systemeigenschaften liest.
 *
 * <p>Der Port ist fest statt 0: so tritt der Zusammenstoß sicher ein, den die Portwahl nur
 * gelegentlich trifft. Unter Linux lehnt der Server einen solchen Port auch ohne Abhilfe ab;
 * scheitern kann der Test nur unter macOS, wo der Fehler auftrat.
 */
class TestserverAdresseTest {

    private static final HttpClient HTTP =
            HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    @ParameterizedTest(name = "anderes Programm auf {0}")
    @ValueSource(strings = {"0.0.0.0", "127.0.0.1"})
    void einPortAufDemSchonEinIpv4ProgrammLauschtWirdNieGeteilt(String adresse) throws Exception {
        try (ServerSocketChannel anderesProgramm = ServerSocketChannel.open(StandardProtocolFamily.INET)) {
            anderesProgramm.bind(new InetSocketAddress(adresse, 0));
            Thread.ofVirtual().start(() -> nimmtAnUndSchliesst(anderesProgramm));
            int port = ((InetSocketAddress) anderesProgramm.getLocalAddress()).getPort();

            AtomicReference<ConfigurableApplicationContext> ingest = new AtomicReference<>();
            Throwable start = catchThrowable(() -> ingest.set(new SpringApplicationBuilder(IngestApplication.class)
                    .run("--server.port=" + port,
                            "--voltpilot.provisioning.enabled=false",
                            "--voltpilot.telemetry-v2.enabled=false",
                            "--spring.integration.endpoint.no-auto-startup=*")));
            if (start != null) {
                // Nicht PortInUseException: Spring Boot erkennt den belegten Port nur am englischen Systemtext
                // "in use". Unter deutscher Systemsprache heißt er "Die Adresse wird bereits verwendet", dann
                // kommt eine WebServerException. Die BindException darunter steht in jeder Sprache da.
                assertThat(start).hasRootCauseInstanceOf(BindException.class);
                return;
            }
            try (ConfigurableApplicationContext laufend = ingest.get()) {
                HttpResponse<String> antwort = HTTP.send(
                        HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/health/liveness"))
                                .timeout(Duration.ofSeconds(10))
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
                assertThat(antwort.statusCode()).isEqualTo(200);
                assertThat(antwort.body()).contains("\"status\":\"UP\"");
            }
        }
    }

    /** Wie das Programm, auf das der API-Testlauf traf: es nimmt Verbindungen an und schließt sie gleich. */
    private static void nimmtAnUndSchliesst(ServerSocketChannel kanal) {
        try {
            while (true) {
                kanal.accept().close();
            }
        } catch (ClosedChannelException testEnde) {
            return;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
