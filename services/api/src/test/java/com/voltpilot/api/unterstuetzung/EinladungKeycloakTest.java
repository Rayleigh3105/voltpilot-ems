package com.voltpilot.api.unterstuetzung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.icegreen.greenmail.util.GreenMail;
import com.icegreen.greenmail.util.ServerSetup;
import com.voltpilot.api.admin.KeycloakAdminClient;
import com.voltpilot.api.admin.KeycloakAdminProperties;
import com.voltpilot.api.benutzer.StartpasswortKonten;
import com.voltpilot.api.unterstuetzung.UnterstuetzungAbgelehnt.Ablehnung;
import jakarta.mail.internet.MimeMessage;
import jakarta.mail.internet.MimeMultipart;
import java.io.IOException;
import java.net.ServerSocket;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;

/**
 * VOE-490 (Audit AUTH-1, PORTAL-3) gegen den echten Keycloak mit dem Produktions-Realm und dem
 * VoltPilot-Thema: der Installateur bekommt die Einladung an seine eigene Adresse, setzt sein Passwort
 * selbst, und erst dann gilt sein Konto als bestätigt. Ein Kundenkonto wird nie zum Partner.
 */
@Testcontainers(disabledWithoutDocker = true)
class EinladungKeycloakTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String ORIGIN = "http://localhost:5173";
    private static final String API_SECRET = "api-geheimnis-nur-fuer-diesen-test";
    private static final String KC_ADMIN = "kcadmin";
    private static final String KC_ADMIN_PASSWORT = "kcadmin-nur-fuer-diesen-test";

    private static GreenMail post;
    private static GenericContainer<?> keycloak;
    private static KeycloakAdminClient client;
    private static InstallateurEinladung einladung;

    private final HttpClient http = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
    private final Map<String, String> cookies = new LinkedHashMap<>();

    @BeforeAll
    static void starte() throws Exception {
        int smtp = freierPort();
        post = new GreenMail(new ServerSetup(smtp, "0.0.0.0", ServerSetup.PROTOCOL_SMTP));
        post.start();
        org.testcontainers.Testcontainers.exposeHostPorts(smtp);
        String dockerfile = Files.readString(Path.of("..", "..", "deploy", "keycloak", "Dockerfile"));
        Matcher version = Pattern.compile("ARG KEYCLOAK_VERSION=(\\S+)").matcher(dockerfile);
        assertThat(version.find()).isTrue();
        keycloak = new GenericContainer<>(DockerImageName.parse("quay.io/keycloak/keycloak:" + version.group(1)))
                .withAccessToHost(true)
                .withCopyFileToContainer(MountableFile.forHostPath(
                        Path.of("..", "..", "infra", "prod", "keycloak", "voltpilot-realm.json")),
                        "/opt/keycloak/data/import/voltpilot-realm.json")
                .withCopyFileToContainer(MountableFile.forHostPath(
                        Path.of("..", "..", "deploy", "keycloak", "themes", "voltpilot")),
                        "/opt/keycloak/themes/voltpilot")
                .withEnv("KC_BOOTSTRAP_ADMIN_USERNAME", KC_ADMIN)
                .withEnv("KC_BOOTSTRAP_ADMIN_PASSWORD", KC_ADMIN_PASSWORT)
                .withEnv("VP_PUBLIC_ORIGIN", ORIGIN)
                .withEnv("VP_API_CLIENT_SECRET", API_SECRET)
                .withEnv("VP_PORTAL_ADMIN_PASSWORD", "Betrieb-Anmeldung-2026")
                .withEnv("VP_RELEASE_PUBLISHER_SECRET", "publisher-geheimnis-nur-fuer-diesen-test")
                .withCommand("start", "--import-realm", "--http-enabled=true", "--hostname-strict=false")
                .withExposedPorts(8080)
                .waitingFor(Wait.forHttp("/realms/voltpilot").forPort(8080).forStatusCode(200)
                        .withStartupTimeout(java.time.Duration.ofMinutes(4)));
        keycloak.start();
        KeycloakAdminProperties p = new KeycloakAdminProperties();
        p.setBaseUrl(basis());
        p.setClientSecret(API_SECRET);
        client = new KeycloakAdminClient(p);
        einladung = new InstallateurEinladung(client, new StartpasswortKonten(client), ORIGIN);
        mailserver(smtp);
    }

    @AfterAll
    static void stoppe() {
        if (keycloak != null) keycloak.stop();
        if (post != null) post.stop();
    }

    @Test
    void einladungAnDieEigeneAdresseUndErstDieAnnahmeBestaetigt() throws Exception {
        String adresse = "thomas.brunner@einladung.example";
        var neu = einladung.konto(adresse);
        assertThat(neu.bestaetigt()).isFalse();
        einladung.senden(neu.sub(), neu.email(), Instant.now(), null);

        // Eine zweite Gewährung an das unbestätigte Konto gibt kein Recht.
        var nochmal = einladung.konto(adresse);
        assertThat(nochmal.sub()).isEqualTo(neu.sub());
        assertThat(nochmal.bestaetigt()).isFalse();
        assertThat(einladung.offen(neu.sub())).hasValueSatisfying(e ->
                assertThat(e.gueltigBis()).isEqualTo(e.gesendetAm().plus(InstallateurEinladung.LINK_GUELTIG)));

        MimeMessage mail = letzteMail(adresse);
        assertThat(mail.getSubject()).isEqualTo("Einladung zu VoltPilot");
        assertThat(text(mail)).contains("Einladung annehmen").contains("Der Link gilt 7 Tage");

        annehmen(mail, "Brunner-eigenes-Passwort-2026");

        JsonNode claims = anmelden(adresse, "Brunner-eigenes-Passwort-2026");
        assertThat(claims.path("email_verified").asBoolean()).isTrue();
        assertThat(claims.path("realm_access").path("roles").toString()).contains("\"partner\"");
        assertThat(einladung.konto(adresse).bestaetigt()).isTrue();
        assertThat(einladung.offen(neu.sub())).isEmpty();
    }

    /**
     * VOE-490, Konzept „erst bestätigte Adresse und keine offene Aktion“: wer nach der ersten Seite des Links
     * aufhört, hat nicht angenommen und kann erneut eingeladen werden.
     */
    @Test
    void eineAbgebrocheneAnnahmeBleibtOffen() throws Exception {
        String adresse = "abgebrochen@einladung.example";
        var neu = einladung.konto(adresse);
        einladung.senden(neu.sub(), neu.email(), Instant.now(), null);

        passwortSeite(letzteMail(adresse));

        assertThat(client.partnerStand(neu.sub()).angenommen()).isFalse();
        assertThat(einladung.konto(adresse).bestaetigt()).isFalse();
        assertThat(einladung.offen(neu.sub())).isPresent();

        einladung.senden(neu.sub(), neu.email(), Instant.now(), null);
        cookies.clear();
        annehmen(letzteMail(adresse), "Zweiter-Anlauf-Passwort-2026");

        anmelden(adresse, "Zweiter-Anlauf-Passwort-2026");
        assertThat(einladung.konto(adresse).bestaetigt()).isTrue();
    }

    @Test
    void einKontoNachAltemWegVerliertSeinPasswortUndWirdEingeladen() throws Exception {
        String adresse = "alt@einladung.example";
        String id = anlegen(Map.of("username", adresse, "email", adresse, "enabled", true,
                "emailVerified", true, "credentials", List.of(Map.of("type", "password",
                        "value", "Startpasswort-vom-Kunden-gesehen", "temporary", false))));
        client.assignRealmRole(id, "partner");
        assertThat(passwortGrant(adresse, "Startpasswort-vom-Kunden-gesehen")).isEqualTo(200);

        var konto = einladung.konto(adresse);
        assertThat(konto.bestaetigt()).as("ohne Einladung nie bestätigt").isFalse();
        einladung.senden(id, adresse, Instant.now(), null);

        assertThat(passwortGrant(adresse, "Startpasswort-vom-Kunden-gesehen")).isNotEqualTo(200);
        assertThat(client.partnerStand(id).angenommen()).isFalse();
    }

    @Test
    void dasKundenkontoEinesDrittenWirdNiePartner() throws Exception {
        String adresse = "chefin@fremder-kunde.example";
        String id = anlegen(Map.of("username", "fremde-chefin", "email", adresse, "enabled", true,
                "emailVerified", true,
                "attributes", Map.of("tenant_id", List.of("10000000-0000-0000-0000-000000000001")),
                "credentials", List.of(Map.of("type", "password", "value", "Kundin-eigenes-Passwort-2026",
                        "temporary", false))));
        JsonNode vorher = admin("GET", "/users/" + id, null);

        assertThatThrownBy(() -> einladung.konto(adresse))
                .isInstanceOfSatisfying(UnterstuetzungAbgelehnt.class,
                        e -> assertThat(e.ablehnung()).isEqualTo(Ablehnung.ADRESSE_NICHT_EINLADBAR));

        assertThat(admin("GET", "/users/" + id, null)).isEqualTo(vorher);
        assertThat(admin("GET", "/users/" + id + "/role-mappings/realm", null).toString())
                .doesNotContain("\"partner\"");
        assertThat(passwortGrant("fremde-chefin", "Kundin-eigenes-Passwort-2026")).isEqualTo(200);
    }

    @Test
    void ohneMailversandVerliertEinBestehendesKontoNichts() throws Exception {
        String adresse = "ohne-mail@einladung.example";
        String id = anlegen(Map.of("username", adresse, "email", adresse, "enabled", true,
                "emailVerified", true, "credentials", List.of(Map.of("type", "password",
                        "value", "Altes-Passwort-2026", "temporary", false))));
        client.assignRealmRole(id, "partner");
        mailserver(freierPort());
        try {
            assertThatThrownBy(() -> einladung.senden(id, adresse, Instant.now(), null))
                    .isInstanceOfSatisfying(UnterstuetzungAbgelehnt.class,
                            e -> assertThat(e.ablehnung()).isEqualTo(Ablehnung.EINLADUNG_NICHT_GESENDET));
            assertThat(passwortGrant(adresse, "Altes-Passwort-2026")).isEqualTo(200);
        } finally {
            mailserver(post.getSmtp().getPort());
        }
    }

    // ------------------------------------------------------------------ Postfach und Anmeldeseiten

    private static MimeMessage letzteMail(String adresse) throws Exception {
        assertThat(post.waitForIncomingEmail(10_000, 1)).isTrue();
        MimeMessage treffer = null;
        for (MimeMessage m : post.getReceivedMessages()) {
            if (m.getAllRecipients()[0].toString().equals(adresse)) treffer = m;
        }
        assertThat(treffer).as("Mail an " + adresse).isNotNull();
        return treffer;
    }

    private static String text(jakarta.mail.Part teil) throws Exception {
        if (teil.getContent() instanceof MimeMultipart m) {
            StringBuilder alles = new StringBuilder();
            for (int i = 0; i < m.getCount(); i++) alles.append(text(m.getBodyPart(i))).append('\n');
            return alles.toString();
        }
        return teil.getContent().toString();
    }

    /** Der Weg des Installateurs: Link, „weiter“, Passwort zweimal. */
    private void annehmen(MimeMessage mail, String passwort) throws Exception {
        oeffnen(passwortSeite(mail), Map.of("password-new", passwort, "password-confirm", passwort));
    }

    /** Link und „weiter“; zurück kommt die Adresse des Passwortformulars. */
    private String passwortSeite(MimeMessage mail) throws Exception {
        Matcher link = Pattern.compile("href=\"([^\"]+action-token[^\"]+)\"").matcher(text(mail));
        assertThat(link.find()).as("Link in der Mail").isTrue();
        String seite = oeffnen(entschluesselt(link.group(1)), null);
        Matcher weiter = Pattern.compile("href=\"([^\"]*login-actions/action-token[^\"]+)\"").matcher(seite);
        if (weiter.find()) seite = oeffnen(entschluesselt(weiter.group(1)), null);
        Matcher formular = Pattern.compile("action=\"([^\"]+required-action[^\"]+)\"").matcher(seite);
        assertThat(formular.find()).as("Passwortformular: " + seite).isTrue();
        return entschluesselt(formular.group(1));
    }

    private static String entschluesselt(String html) {
        return html.replace("&amp;", "&");
    }

    private String oeffnen(String adresse, Map<String, String> formular) throws Exception {
        URI ziel = URI.create(basis()).resolve(adresse);
        for (int i = 0; i < 8; i++) {
            HttpRequest.Builder b = HttpRequest.newBuilder(ziel);
            if (!cookies.isEmpty()) {
                b.header("Cookie", cookies.entrySet().stream().map(e -> e.getKey() + "=" + e.getValue())
                        .collect(Collectors.joining("; ")));
            }
            if (formular != null) {
                b.header("Content-Type", "application/x-www-form-urlencoded")
                        .POST(HttpRequest.BodyPublishers.ofString(form(formular)));
                formular = null;
            }
            HttpResponse<String> r = http.send(b.build(), HttpResponse.BodyHandlers.ofString());
            for (String cookie : r.headers().allValues("set-cookie")) {
                String[] kv = cookie.split(";", 2)[0].split("=", 2);
                cookies.put(kv[0], kv.length > 1 ? kv[1] : "");
            }
            var weiter = r.headers().firstValue("location");
            if (weiter.isEmpty() || weiter.get().startsWith(ORIGIN)) {
                return r.body();
            }
            ziel = ziel.resolve(weiter.get());
        }
        throw new AssertionError("zu viele Weiterleitungen ab " + adresse);
    }

    // ------------------------------------------------------------------ Keycloak von außen

    private static String basis() {
        return "http://" + keycloak.getHost() + ":" + keycloak.getMappedPort(8080);
    }

    private static int freierPort() throws IOException {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        }
    }

    private static void mailserver(int port) throws Exception {
        admin("PUT", "", Map.of("smtpServer", Map.of("host", "host.testcontainers.internal",
                "port", String.valueOf(port), "from", "meldungen@voltpilot.example")));
    }

    private static JsonNode admin(String methode, String pfad, Object koerper) throws Exception {
        HttpClient c = HttpClient.newHttpClient();
        HttpResponse<String> token = c.send(HttpRequest.newBuilder(
                        URI.create(basis() + "/realms/master/protocol/openid-connect/token"))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form(Map.of("grant_type", "password",
                        "client_id", "admin-cli", "username", KC_ADMIN, "password", KC_ADMIN_PASSWORT))))
                .build(), HttpResponse.BodyHandlers.ofString());
        HttpResponse<String> r = c.send(HttpRequest.newBuilder(
                        URI.create(basis() + "/admin/realms/voltpilot" + pfad))
                .header("Authorization", "Bearer " + JSON.readTree(token.body()).path("access_token").asText())
                .header("Content-Type", "application/json")
                .method(methode, koerper == null ? HttpRequest.BodyPublishers.noBody()
                        : HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(koerper)))
                .build(), HttpResponse.BodyHandlers.ofString());
        assertThat(r.statusCode()).as(methode + " " + pfad + " " + r.body()).isLessThan(300);
        if (r.statusCode() == 201) {
            String ort = r.headers().firstValue("location").orElseThrow();
            return JSON.getNodeFactory().textNode(ort.substring(ort.lastIndexOf('/') + 1));
        }
        return r.body().isBlank() ? null : JSON.readTree(r.body());
    }

    private static String anlegen(Map<String, Object> konto) throws Exception {
        return admin("POST", "/users", konto).asText();
    }

    private HttpResponse<String> grant(String name, String passwort) throws Exception {
        return http.send(HttpRequest.newBuilder(
                        URI.create(basis() + "/realms/voltpilot/protocol/openid-connect/token"))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form(Map.of("grant_type", "password",
                        "client_id", "voltpilot-api", "client_secret", API_SECRET, "scope", "openid",
                        "username", name, "password", passwort))))
                .build(), HttpResponse.BodyHandlers.ofString());
    }

    private int passwortGrant(String name, String passwort) throws Exception {
        return grant(name, passwort).statusCode();
    }

    private JsonNode anmelden(String name, String passwort) throws Exception {
        HttpResponse<String> r = grant(name, passwort);
        assertThat(r.statusCode()).as(r.body()).isEqualTo(200);
        String jwt = JSON.readTree(r.body()).path("access_token").asText();
        return JSON.readTree(Base64.getUrlDecoder().decode(jwt.split("\\.")[1]));
    }

    private static String form(Map<String, String> felder) {
        return felder.entrySet().stream()
                .map(e -> e.getKey() + "=" + URLEncoder.encode(e.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&"));
    }
}
