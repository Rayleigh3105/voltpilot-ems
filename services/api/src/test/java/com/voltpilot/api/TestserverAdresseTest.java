package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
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
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.Banner;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.tomcat.autoconfigure.servlet.TomcatServletWebServerAutoConfiguration;
import org.springframework.boot.web.servlet.ServletRegistrationBean;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;

/**
 * Der eingebettete Server der Testklassen teilt nie einen Port mit einem Programm, das dort schon
 * über IPv4 lauscht: Anfragen an {@code localhost} erreichen ihn, oder er lehnt den Port ab. Ohne
 * das bekam {@code StandortApiTest} im vollen Gate unter macOS einen solchen Port, und jede Anfrage
 * endete beim anderen Programm mit "HTTP/1.1 header parser received no bytes". Die Abhilfe ist
 * {@code server.address} in der Surefire-Konfiguration ({@code pom.xml}); dieser Test startet den
 * Server darum über Spring Boot, das sie aus den Systemeigenschaften liest.
 *
 * <p>Der Port ist fest statt 0: so tritt der Zusammenstoß sicher ein, den die Portwahl im Gate nur
 * gelegentlich traf. Unter Linux lehnt der Server einen solchen Port auch ohne Abhilfe ab; scheitern
 * kann der Test nur unter macOS, wo der Fehler auftrat.
 */
class TestserverAdresseTest {

    private static final HttpClient HTTP = HttpClient.newHttpClient();

    @ParameterizedTest(name = "anderes Programm auf {0}")
    @ValueSource(strings = {"0.0.0.0", "127.0.0.1"})
    void einPortAufDemSchonEinIpv4ProgrammLauschtWirdNieGeteilt(String adresse) throws Exception {
        try (ServerSocketChannel anderesProgramm = ServerSocketChannel.open(StandardProtocolFamily.INET)) {
            anderesProgramm.bind(new InetSocketAddress(adresse, 0));
            Thread.ofVirtual().start(() -> nimmtAnUndSchliesst(anderesProgramm));
            int port = ((InetSocketAddress) anderesProgramm.getLocalAddress()).getPort();

            AtomicReference<ConfigurableApplicationContext> server = new AtomicReference<>();
            Throwable start = catchThrowable(() -> server.set(new SpringApplicationBuilder(Testserver.class)
                    .bannerMode(Banner.Mode.OFF)
                    .run("--server.port=" + port)));
            if (start != null) {
                // Nicht PortInUseException: Spring Boot erkennt den belegten Port nur am englischen Systemtext
                // "in use". Unter deutscher Systemsprache heißt er "Die Adresse wird bereits verwendet", dann
                // kommt eine WebServerException. Die BindException darunter steht in jeder Sprache da.
                assertThat(start).hasRootCauseInstanceOf(BindException.class);
                return;
            }
            try (ConfigurableApplicationContext laufend = server.get()) {
                HttpResponse<String> antwort = HTTP.send(
                        HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/wer")).build(),
                        HttpResponse.BodyHandlers.ofString());
                assertThat(antwort.body()).isEqualTo(Testserver.ANTWORT);
            }
        }
    }

    /** Wie das Programm, auf das der Gate-Lauf traf: es nimmt Verbindungen an und schließt sie gleich. */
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

    @TestConfiguration(proxyBeanMethods = false)
    @ImportAutoConfiguration(TomcatServletWebServerAutoConfiguration.class)
    static class Testserver {

        static final String ANTWORT = "eingebetteter Testserver";

        @Bean
        ServletRegistrationBean<HttpServlet> wer() {
            return new ServletRegistrationBean<>(new HttpServlet() {
                @Override
                protected void doGet(HttpServletRequest anfrage, HttpServletResponse antwort) throws IOException {
                    antwort.getWriter().write(ANTWORT);
                }
            }, "/wer");
        }
    }
}
