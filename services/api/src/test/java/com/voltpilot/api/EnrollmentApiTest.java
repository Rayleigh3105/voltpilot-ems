package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.enrollment.TestPki;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.PublicKey;
import java.security.Signature;
import java.security.cert.X509Certificate;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.security.auth.x500.X500Principal;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * End-to-end proof of first-boot device enrollment over HTTPS against a REAL
 * Keycloak + TimescaleDB - the "kinderleicht" mTLS onboarding journey:
 *
 * <ol>
 *   <li><b>The full journey.</b> A fresh device (knowing only its sticker ref
 *       and the portal URL) uploads its CSR; the poll stays pending; the
 *       customer claims the ref in the portal; the next poll returns a CA-signed
 *       client certificate whose identity is ENFORCED from the claim
 *       (CN=device_id, O=tenant, OU=site, SPIFFE SAN) - the hostile subject the
 *       CSR requested is ignored - plus the broker params; the ACL grant is
 *       written exactly like tools/pki/voltpilot-ca.sh does; the certificate
 *       stays retrievable for retries; unclaiming removes the grant and the
 *       poll goes back to pending.</li>
 *   <li><b>Gates and guards.</b> Unknown sticker refs are refused (422, like
 *       the claim endpoint); pending and unknown refs answer identically (no
 *       enumeration); garbage/weak-key CSRs are refused; the first waiting
 *       request stays unless the same or the previous key, or the platform
 *       administration, says otherwise; the rate limiter trips per client
 *       address.</li>
 * </ol>
 *
 * <p>Auto-skips where Docker is unavailable ({@code disabledWithoutDocker}).
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
class EnrollmentApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";

    /** Dev seed (V100): tenant A and its Berlin site, what the demo user sees. */
    private static final String TENANT_A = "00000000-0000-0000-0000-000000000001";
    private static final String BERLIN_SITE = "00000000-0000-0000-0000-000000000002";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @Container
    static final TestKeycloak KEYCLOAK = new TestKeycloak();

    static final Path PKI_DIR = createPkiDir();
    static final Path ACL_FILE = PKI_DIR.resolve("acl.conf");

    private static Path createPkiDir() {
        try {
            Path dir = Files.createTempDirectory("voltpilot-enrollment-test");
            TestPki.writeCa(dir.resolve("ca"));
            Files.writeString(ACL_FILE_IN(dir), """
                    {allow, {username, "vp-internal"}, all, ["#"]}.
                    %%<<BEGIN GENERATED DEVICE GRANTS>>
                    %%<<END GENERATED DEVICE GRANTS>>
                    {allow, all}.
                    """, StandardCharsets.UTF_8);
            return dir;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static Path ACL_FILE_IN(Path dir) {
        return dir.resolve("acl.conf");
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("voltpilot.admin-datasource.url", POSTGRES::getJdbcUrl);
        registry.add("voltpilot.admin-datasource.username", () -> ADMIN_USER);
        registry.add("voltpilot.admin-datasource.password", () -> ADMIN_PW);
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> APP_USER);
        registry.add("spring.flyway.placeholders.appDbPassword", () -> APP_PW);
        registry.add("spring.flyway.placeholders.adminDbUser", () -> ADMIN_USER);
        registry.add("spring.flyway.placeholders.adminDbPassword", () -> ADMIN_PW);

        String realm = KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot";
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> realm);
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> realm + "/protocol/openid-connect/certs");

        // Enrollment against the throwaway CA + ACL file.
        registry.add("voltpilot.enrollment.enabled", () -> "true");
        registry.add("voltpilot.enrollment.ca-dir", () -> PKI_DIR.resolve("ca").toString());
        registry.add("voltpilot.enrollment.acl-file", () -> ACL_FILE.toString());
        registry.add("voltpilot.enrollment.mqtt-host", () -> "mqtt.example.com");
        registry.add("voltpilot.enrollment.mqtt-port", () -> "8883");
        // Rate-limit budget: the rate-limit test hammers from a synthetic
        // X-Forwarded-For address (trusted-proxies=1 makes the limiter honor
        // it); every OTHER test here calls from plain 127.0.0.1 and must stay
        // within this cap in total - keep headroom in mind when adding tests.
        registry.add("voltpilot.enrollment.rate-limit.per-client-max", () -> "80");
        registry.add("voltpilot.enrollment.rate-limit.trusted-proxies", () -> "1");
    }

    @LocalServerPort
    int port;

    @Autowired
    TestRestTemplate rest;

    @Autowired
    com.voltpilot.api.enrollment.EnrollmentDeviceLookup deviceLookup;

    @Autowired
    org.springframework.jdbc.core.JdbcTemplate jdbc;

    // ---- (1) the full first-boot journey --------------------------------------

    @Test
    void firstBootEnrollmentIssuesTheCertificateOnceTheRefIsClaimed() throws Exception {
        // The device's sticker ID was registered at manufacture.
        provisionSticker("VP-ENROLL-0001");

        // The device generated its own key and a CSR with a HOSTILE subject -
        // proof below that the claim, not the CSR, decides the identity. It
        // enrolls under the lowercased ref (canonicalized like the claim).
        KeyPair deviceKey = TestPki.rsaKeyPair(2048);
        String csr = TestPki.csrPem(deviceKey, "CN=attacker,O=evil-corp,OU=takeover");
        ResponseEntity<Map<String, Object>> posted = postCsr("vp-enroll-0001", csr, "SimBox v2");
        assertThat(posted.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
        assertThat(posted.getBody()).containsEntry("status", "pending")
                .containsEntry("ref", "VP-ENROLL-0001");

        // Unclaimed: the poll stays pending.
        ResponseEntity<Map<String, Object>> pending = getCertificate("VP-ENROLL-0001");
        assertThat(pending.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(pending.getBody()).containsEntry("status", "pending");

        // The customer claims the ref in the portal (tenant A, Berlin site).
        ResponseEntity<Map<String, Object>> claimed = rest.exchange(
                url("/api/v1/devices/claim"), HttpMethod.POST,
                new HttpEntity<>(Map.of("siteId", BERLIN_SITE, "externalRef", "VP-ENROLL-0001"),
                        bearer(token("demo", "demo"))),
                new ParameterizedTypeReference<>() {});
        assertThat(claimed.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String deviceId = (String) claimed.getBody().get("id");

        // The next poll returns the certificate + broker params.
        ResponseEntity<Map<String, Object>> issued = getCertificate("VP-ENROLL-0001");
        assertThat(issued.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(issued.getBody())
                .containsEntry("mqttHost", "mqtt.example.com")
                .containsEntry("mqttPort", 8883)
                .containsEntry("tenantId", TENANT_A)
                .containsEntry("siteId", BERLIN_SITE)
                .containsEntry("deviceId", deviceId);

        // The certificate carries the CLAIM-derived identity - the CSR's
        // hostile subject is gone - certifies the device's own key, and chains
        // to the CA the response ships for broker verification.
        X509Certificate cert = TestPki.parseCertificate(
                (String) issued.getBody().get("deviceCertPem"));
        String subject = cert.getSubjectX500Principal().getName(X500Principal.RFC2253);
        assertThat(subject).contains("CN=" + deviceId)
                .contains("O=" + TENANT_A).contains("OU=" + BERLIN_SITE)
                .doesNotContain("attacker").doesNotContain("evil-corp");
        assertThat(cert.getPublicKey()).isEqualTo(deviceKey.getPublic());
        X509Certificate caCert = TestPki.parseCertificate((String) issued.getBody().get("caPem"));
        cert.verify(caCert.getPublicKey());
        assertThat(cert.getExtendedKeyUsage()).containsExactly("1.3.6.1.5.5.7.3.2"); // clientAuth
        assertThat(cert.getSubjectAlternativeNames()).anySatisfy(san ->
                assertThat(san.get(1)).isEqualTo("spiffe://voltpilot/ems/" + TENANT_A + "/"
                        + BERLIN_SITE + "/" + deviceId));

        // The broker ACL grant was written the way voltpilot-ca.sh writes it...
        String acl = Files.readString(ACL_FILE);
        assertThat(acl).contains("%%<<device " + deviceId + " tenant " + TENANT_A
                        + " site " + BERLIN_SITE + ">>")
                .contains("ems/" + TENANT_A + "/" + BERLIN_SITE + "/" + deviceId + "/telemetry");
        // ...and the issuance landed in the openssl CA database (revocable).
        assertThat(Files.readString(PKI_DIR.resolve("ca/index.txt"))).contains("/CN=" + deviceId);

        // Retries re-fetch the SAME certificate (the private key never traveled).
        ResponseEntity<Map<String, Object>> again = getCertificate("VP-ENROLL-0001");
        assertThat(again.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(again.getBody().get("deviceCertPem"))
                .isEqualTo(issued.getBody().get("deviceCertPem"));

        // Unclaiming drops the ACL grant and the poll goes back to pending -
        // the stale certificate is never handed out again.
        assertThat(rest.exchange(url("/api/v1/devices/" + deviceId), HttpMethod.DELETE,
                new HttpEntity<>(bearer(token("demo", "demo"))), Void.class)
                .getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(Files.readString(ACL_FILE)).doesNotContain(deviceId);
        assertThat(getCertificate("VP-ENROLL-0001").getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    /**
     * N1 (vp-box-rueckkehr-diagnose, Abschnitt 6): after ausbauen/lösen gives a sticker ref
     * back, reconnecting claims a NEW device row under the SAME ref - {@code
     * device_enrollment} still points at the OLD device row's issuance until the box's next
     * poll re-issues. {@code schluesselAbgeholtAm} must come ONLY from an issuance scoped to
     * THIS device row ({@code en.device_id = d.id}, like {@code BoxBefundSql}); leaking the
     * old row's {@code issued_at} made the setup path's 75s-Datensperre fire immediately with
     * a stale, days-old counter instead of waiting for the box's actual re-issuance.
     */
    @Test
    void schluesselAbgeholtAmNeverLeaksAPriorDeviceRowsIssuance() throws Exception {
        provisionSticker("VP-RUECKKEHR-0001");
        KeyPair deviceKey = TestPki.rsaKeyPair(2048);
        String csr = TestPki.csrPem(deviceKey, "CN=box,O=x,OU=y");
        assertThat(postCsr("vp-rueckkehr-0001", csr, null).getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);

        String demo = token("demo", "demo");
        String deviceId1 = claimDevice(demo, "VP-RUECKKEHR-0001");
        assertThat(getCertificate("VP-RUECKKEHR-0001").getStatusCode()).isEqualTo(HttpStatus.OK);

        // "Vom Kunden lösen"/ausbauen: gives the sticker ref back WITHOUT touching the
        // enrollment row (device_enrollment.device_id still names the old row).
        assertThat(rest.exchange(url("/api/v1/devices/" + deviceId1), HttpMethod.DELETE,
                new HttpEntity<>(bearer(demo)), Void.class).getStatusCode())
                .isEqualTo(HttpStatus.NO_CONTENT);

        String deviceId2 = claimDevice(demo, "VP-RUECKKEHR-0001");
        assertThat(deviceId2).isNotEqualTo(deviceId1);

        // Before the box's first poll under the new row: the OLD device's issuance must NOT
        // leak onto the new one.
        assertThat(anmeldungFuer(demo, deviceId2))
                .as("neue Gerätezeile hat noch kein eigenes Zertifikat")
                .containsEntry("schluesselAbgeholtAm", null);

        // The box's next poll re-issues the SAME key's certificate, now to the new device.
        assertThat(getCertificate("VP-RUECKKEHR-0001").getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(anmeldungFuer(demo, deviceId2).get("schluesselAbgeholtAm"))
                .as("jetzt hat die neue Gerätezeile ihre EIGENE Ausstellung")
                .isNotNull();
    }

    /**
     * vp-einrichtung-verbunden-keine-wahl: the real case the portal's "wie soll Ihre Box ins
     * Internet?" question needs to skip. A fresh claim is a plain INSERT - {@code last_seen}
     * (the status heartbeat) stays null no matter what, even for a box the platform has heard
     * from for minutes already via its certificate poll. {@code anmeldung.zuletztAbgefragtAm}
     * is that sign of life, and it must survive the claim unscoped by device id - the box polled
     * before any device row for it existed.
     */
    @Test
    void anmeldungZuletztAbgefragtAmUeberlebtDenClaimAlsLebenszeichenOhneHerzschlag() throws Exception {
        String ref = "VP-SCHON-ERREICHBAR";
        provisionSticker(ref);
        assertThat(postCsr(ref.toLowerCase(java.util.Locale.ROOT),
                TestPki.csrPem(TestPki.rsaKeyPair(2048), "CN=dev"), null).getStatusCode())
                .isEqualTo(HttpStatus.ACCEPTED);

        // Vor dem Claim fragt die Box schon im Takt - jede Abfrage ist pending, aber ein
        // Lebenszeichen (dieZertifikatsAbfrageEinerGetrenntenBoxIstIhrLebenszeichen gilt genauso
        // für eine Box, die NIE zugeordnet war).
        assertThat(getCertificate(ref).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        String demo = token("demo", "demo");
        String deviceId = claimDevice(demo, ref);

        // last_seen (der Status-Herzschlag) bleibt nach einem frischen Claim IMMER null - die
        // Box hat noch nie Telemetrie geschickt.
        assertThat(anmeldungFuer(demo, deviceId)).as("der Herzschlag fehlt, die Anmeldung nicht")
                .containsEntry("schluesselAbgeholtAm", null);
        java.time.Instant abgefragt = java.time.Instant.parse(
                (String) anmeldungFuer(demo, deviceId).get("zuletztAbgefragtAm"));
        assertThat(abgefragt).isAfter(java.time.Instant.now().minusSeconds(60));
    }

    @Test
    void concurrentPollsIssueExactlyOneCertificateWithoutBurningSerials() throws Exception {
        provisionSticker("VP-ENROLL-RACE");
        KeyPair deviceKey = TestPki.rsaKeyPair(2048);
        String csr = TestPki.csrPem(deviceKey, "CN=dev");
        assertThat(postCsr("VP-ENROLL-RACE", csr, null).getStatusCode())
                .isEqualTo(HttpStatus.ACCEPTED);
        ResponseEntity<Map<String, Object>> claimed = rest.exchange(
                url("/api/v1/devices/claim"), HttpMethod.POST,
                new HttpEntity<>(Map.of("siteId", BERLIN_SITE, "externalRef", "VP-ENROLL-RACE"),
                        bearer(token("demo", "demo"))),
                new ParameterizedTypeReference<>() {});
        assertThat(claimed.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String deviceId = (String) claimed.getBody().get("id");

        // Fire many parallel first-polls at the just-claimed ref. Without a
        // per-ref guard each would call ca.issue(), burning a serial and leaving
        // an orphaned cert line in index.txt; with the guard exactly one signs.
        int n = 8;
        java.util.concurrent.ExecutorService pool =
                java.util.concurrent.Executors.newFixedThreadPool(n);
        java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
        java.util.List<java.util.concurrent.Future<ResponseEntity<Map<String, Object>>>> futures =
                new java.util.ArrayList<>();
        for (int i = 0; i < n; i++) {
            futures.add(pool.submit(() -> {
                start.await();
                return getCertificate("VP-ENROLL-RACE");
            }));
        }
        start.countDown();
        java.util.Set<Object> certs = new java.util.HashSet<>();
        for (var f : futures) {
            ResponseEntity<Map<String, Object>> resp = f.get();
            assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.OK);
            certs.add(resp.getBody().get("deviceCertPem"));
        }
        pool.shutdown();

        // Every poll got the SAME certificate...
        assertThat(certs).hasSize(1);
        // ...and the CA database recorded exactly ONE issuance for this device
        // (no serial burned on a discarded concurrent sign).
        long linesForDevice = Files.readAllLines(PKI_DIR.resolve("ca/index.txt")).stream()
                .filter(line -> line.contains("/CN=" + deviceId)).count();
        assertThat(linesForDevice).isEqualTo(1);
    }

    // ---- (2) registry gate, no enumeration, CSR policy, replace, rate limit ---

    @Test
    void unknownStickerRefIsRefusedLikeTheClaimEndpoint() throws Exception {
        String csr = TestPki.csrPem(TestPki.rsaKeyPair(2048), "CN=dev");
        assertThat(postCsr("VP-TYPO-9999", csr, null).getStatusCode())
                .isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
    }

    @Test
    void pendingAndUnknownRefsAnswerIdentically() throws Exception {
        // A free-form (ungated) ref with a stored CSR, still unclaimed...
        String csr = TestPki.csrPem(TestPki.rsaKeyPair(2048), "CN=dev");
        assertThat(postCsr("enroll-pending-ref", csr, null).getStatusCode())
                .isEqualTo(HttpStatus.ACCEPTED);
        ResponseEntity<Map<String, Object>> pendingKnown = getCertificate("enroll-pending-ref");
        // ...and a ref nobody ever enrolled: byte-identical answers, so polling
        // cannot probe which refs exist.
        ResponseEntity<Map<String, Object>> unknown = getCertificate("enroll-never-seen");
        assertThat(pendingKnown.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(unknown.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(unknown.getBody()).isEqualTo(pendingKnown.getBody());
    }

    /**
     * vp-entkoppelte-box-meldet-verbunden (edge-px6jphw, D3 = A): eine im Portal getrennte Box
     * mit Zertifikat schickt nie wieder eine CSR - das Portal sah nur {@code csrUpdatedAt} (7 Tage
     * alt) und zeigte „Meldet sich nicht", obwohl die Box alle 5 min nach ihrem Zertifikat fragte.
     * Die Abfrage selbst ist jetzt das Lebenszeichen: notiert je Kennung, höchstens einmal je
     * Minute, nur für eine bekannte Kennung, und die Antwort bleibt dieselbe 404.
     */
    @Test
    void dieZertifikatsAbfrageEinerGetrenntenBoxIstIhrLebenszeichen() throws Exception {
        String ref = "edge-getrennt-fragt";
        assertThat(postCsr(ref, TestPki.csrPem(TestPki.rsaKeyPair(2048), "CN=dev"), null).getStatusCode())
                .isEqualTo(HttpStatus.ACCEPTED);
        // Der Stand von edge-px6jphw: vor 7 Tagen zuletzt eine CSR, damals ein Zertifikat
        // ausgestellt, heute keiner Anlage zugeordnet.
        jdbc.update("UPDATE device_enrollment SET csr_updated_at = now() - interval '7 days', "
                + "issued_at = now() - interval '7 days' WHERE external_ref = ?", ref);

        ResponseEntity<Map<String, Object>> erste = getCertificate(ref);
        assertThat(erste.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(erste.getBody()).as("die Antwort verrät nichts Neues")
                .isEqualTo(getCertificate("edge-nie-gesehen-fragt").getBody());

        Map<String, Object> zeile = wartendeZeile(ref);
        assertThat(zeile).containsEntry("everIssued", true);
        java.time.Instant abgefragt = java.time.Instant.parse((String) zeile.get("zuletztAbgefragtAm"));
        assertThat(abgefragt).isAfter(java.time.Instant.now().minusSeconds(60));
        assertThat(java.time.Instant.parse((String) zeile.get("csrUpdatedAt")))
                .isBefore(java.time.Instant.now().minus(java.time.Duration.ofDays(6)));

        // Höchstens einmal je Minute: die zweite Abfrage gleich danach schreibt nichts.
        getCertificate(ref);
        assertThat(java.time.Instant.parse((String) wartendeZeile(ref).get("zuletztAbgefragtAm")))
                .isEqualTo(abgefragt);

        // Eine unbekannte Kennung legt keine Zeile an.
        assertThat(jdbc.queryForObject("SELECT count(*) FROM device_enrollment WHERE external_ref = ?",
                Integer.class, "edge-nie-gesehen-fragt")).isZero();
    }

    private Map<String, Object> wartendeZeile(String ref) {
        ResponseEntity<List<Map<String, Object>>> pending = rest.exchange(
                url("/api/v1/admin/enrollments/pending"), HttpMethod.GET,
                new HttpEntity<>(bearer(token("admin", "admin"))), new ParameterizedTypeReference<>() {});
        assertThat(pending.getStatusCode()).isEqualTo(HttpStatus.OK);
        return pending.getBody().stream().filter(e -> ref.equals(e.get("externalRef")))
                .findFirst().orElseThrow();
    }

    @Test
    void garbageAndWeakKeyCsrsAreRefused() throws Exception {
        assertThat(postCsr("enroll-bad-csr", "not a csr", null).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        String weak = TestPki.csrPem(TestPki.rsaKeyPair(1024), "CN=dev");
        assertThat(postCsr("enroll-weak-key", weak, null).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        // Neither refusal stored anything.
        assertThat(getCertificate("enroll-bad-csr").getBody())
                .isEqualTo(getCertificate("enroll-never-seen-2").getBody());
    }

    /** Audit finding BOX-1/AUTH-6: without an account nobody may swap the key a waiting reference stands for. */
    @Test
    void theFirstRequestStaysUntilIssued() throws Exception {
        provisionSticker("VP-ENROLL-0002");
        KeyPair boxKey = TestPki.ecKeyPair("secp256r1");
        assertThat(postCsr("VP-ENROLL-0002", TestPki.csrPem(boxKey, "CN=dev"), null).getStatusCode())
                .isEqualTo(HttpStatus.ACCEPTED);

        ResponseEntity<Map<String, Object>> foreign = postCsr("VP-ENROLL-0002",
                TestPki.csrPem(TestPki.ecKeyPair("secp256r1"), "CN=dev"), "foreign");
        assertThat(foreign.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(foreign.getBody()).containsEntry("code", "anfrage_liegt_vor");

        // A box restart sends a fresh request (new signature bytes) with the same key.
        assertThat(postCsr("VP-ENROLL-0002", TestPki.csrPem(boxKey, "CN=dev"), "restarted").getStatusCode())
                .isEqualTo(HttpStatus.ACCEPTED);
        assertThat(wartendeZeile("VP-ENROLL-0002")).containsEntry("deviceInfo", "restarted");

        claimDevice(token("demo", "demo"), "VP-ENROLL-0002");
        assertThat(certifiedKey("VP-ENROLL-0002")).isEqualTo(boxKey.getPublic());

        // Once issued, the refusal is about the certificate, not about the waiting request.
        ResponseEntity<Map<String, Object>> late = postCsr("VP-ENROLL-0002",
                TestPki.csrPem(TestPki.ecKeyPair("secp256r1"), "CN=dev"), null);
        assertThat(late.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(late.getBody()).doesNotContainEntry("code", "anfrage_liegt_vor");
    }

    /** Audit finding BOX-1/AUTH-6: a change signed with the previous key comes from its holder. */
    @Test
    void aChangeSignedWithThePreviousKeyReplacesTheRequest() throws Exception {
        provisionSticker("VP-ENROLL-0003");
        KeyPair first = TestPki.ecKeyPair("secp256r1");
        assertThat(postCsr("VP-ENROLL-0003", TestPki.csrPem(first, "CN=dev"), null).getStatusCode())
                .isEqualTo(HttpStatus.ACCEPTED);
        KeyPair next = TestPki.rsaKeyPair(2048);
        String csr = TestPki.csrPem(next, "CN=dev");

        assertThat(postSignedCsr("VP-ENROLL-0003", csr, signature(next, "VP-ENROLL-0003", csr)))
                .as("signed by the new key itself").isEqualTo(HttpStatus.CONFLICT);
        assertThat(postSignedCsr("VP-ENROLL-0003", csr, signature(first, "VP-ENROLL-0004", csr)))
                .as("signed for another reference").isEqualTo(HttpStatus.CONFLICT);
        assertThat(postSignedCsr("VP-ENROLL-0003", csr, "not base64!")).isEqualTo(HttpStatus.CONFLICT);
        assertThat(postSignedCsr("vp-enroll-0003", csr, signature(first, "VP-ENROLL-0003", csr)))
                .as("signed by the previous key over the canonical ref").isEqualTo(HttpStatus.ACCEPTED);

        claimDevice(token("demo", "demo"), "VP-ENROLL-0003");
        assertThat(certifiedKey("VP-ENROLL-0003")).isEqualTo(next.getPublic());
    }

    /** Audit finding BOX-1/AUTH-6: a box set up anew before connecting is released by the platform. */
    @Test
    void thePlatformReleasesTheReferenceOfABoxThatWasSetUpAnew() throws Exception {
        provisionSticker("VP-ENROLL-0005");
        assertThat(postCsr("VP-ENROLL-0005", TestPki.csrPem(TestPki.ecKeyPair("secp256r1"), "CN=dev"), null)
                .getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
        KeyPair anew = TestPki.ecKeyPair("secp256r1");
        assertThat(postCsr("VP-ENROLL-0005", TestPki.csrPem(anew, "CN=dev"), null).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);

        assertThat(rest.exchange(url("/api/v1/admin/enrollments/pending/VP-ENROLL-0005"), HttpMethod.DELETE,
                new HttpEntity<>(bearer(token("admin", "admin"))), Void.class).getStatusCode())
                .isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(postCsr("VP-ENROLL-0005", TestPki.csrPem(anew, "CN=dev"), null).getStatusCode())
                .isEqualTo(HttpStatus.ACCEPTED);

        claimDevice(token("demo", "demo"), "VP-ENROLL-0005");
        assertThat(certifiedKey("VP-ENROLL-0005")).isEqualTo(anew.getPublic());
    }

    @Test
    void pollingIsRateLimitedPerClientAddress() {
        // A hammering client (synthetic address via the trusted-proxy header)
        // burns through its budget...
        HttpStatus last = null;
        for (int i = 0; i < 81; i++) {
            last = (HttpStatus) getCertificate("enroll-rate-probe", "198.51.100.66").getStatusCode();
        }
        assertThat(last).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        // ...while a neighbour polls unaffected.
        assertThat(getCertificate("enroll-rate-probe", "198.51.100.77").getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    // ---- (3) the source of truth for the startup ACL regeneration -------------

    @Test
    void enrolledDeviceIdentitiesListDrivesTheStartupAclRegeneration() throws Exception {
        // A device that has a CSR but is NOT yet claimed must NOT appear - it has
        // no issued certificate, so it needs no grant (pending).
        provisionSticker("VP-TRUTH-PENDING");
        assertThat(postCsr("VP-TRUTH-PENDING", TestPki.csrPem(TestPki.rsaKeyPair(2048), "CN=dev"),
                null).getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);

        // A device that is claimed AND enrolled (cert issued) IS the source of
        // truth for its ACL grant - this is what the startup self-heal
        // regenerates so a dropped grant is restored.
        provisionSticker("VP-TRUTH-CLAIMED");
        assertThat(postCsr("VP-TRUTH-CLAIMED", TestPki.csrPem(TestPki.rsaKeyPair(2048), "CN=dev"),
                null).getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
        ResponseEntity<Map<String, Object>> claimed = rest.exchange(
                url("/api/v1/devices/claim"), HttpMethod.POST,
                new HttpEntity<>(Map.of("siteId", BERLIN_SITE, "externalRef", "VP-TRUTH-CLAIMED"),
                        bearer(token("demo", "demo"))),
                new ParameterizedTypeReference<>() {});
        assertThat(claimed.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        UUID deviceId = UUID.fromString((String) claimed.getBody().get("id"));
        // The poll issues the certificate (enrolls it).
        assertThat(getCertificate("VP-TRUTH-CLAIMED").getStatusCode()).isEqualTo(HttpStatus.OK);

        assertThat(deviceLookup.allEnrolledDeviceIdentities())
                .as("the claimed+enrolled device is the ACL source of truth")
                .contains(new com.voltpilot.api.enrollment.EnrollmentDeviceLookup.DeviceIdentity(
                        UUID.fromString(TENANT_A), UUID.fromString(BERLIN_SITE), deviceId))
                .as("a CSR-only (unclaimed, no cert) device is not in the list")
                .noneSatisfy(d -> assertThat(d.deviceId()).isNull());

        // Unclaim -> the device row is gone -> it drops out of the source of truth
        // (its grant should no longer be regenerated).
        assertThat(rest.exchange(url("/api/v1/devices/" + deviceId), HttpMethod.DELETE,
                new HttpEntity<>(bearer(token("demo", "demo"))), Void.class)
                .getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(deviceLookup.allEnrolledDeviceIdentities())
                .as("an unclaimed device leaves the source of truth")
                .noneSatisfy(d -> assertThat(d.deviceId()).isEqualTo(deviceId));
    }

    // ---- Vorgangs-Kennung (docs/k8s-readiness.md, Abschnitt "Logs") -----------

    /**
     * Die Verdrahtung von {@code VorgangsKennung} in der echten Anwendung, hier geprüft, weil diese
     * Klasse sie ohnehin auf einem echten Port startet: auch eine Antwort, die schon die gesicherte
     * Kette gibt (401 ohne Token), nennt ihre Kennung - übernommen, wenn eine mitkommt, sonst erzeugt.
     */
    @Test
    void jedeAntwortDerAnwendungNenntIhreVorgangsKennung() {
        HttpHeaders vomIngress = new HttpHeaders();
        vomIngress.set("X-Request-ID", "0a1b2c3d4e5f60718293a4b5c6d7e8f9");

        ResponseEntity<String> uebernommen = rest.exchange(url("/api/v1/sites"), HttpMethod.GET,
                new HttpEntity<>(vomIngress), String.class);
        ResponseEntity<String> erzeugt = rest.exchange(url("/api/v1/sites"), HttpMethod.GET,
                HttpEntity.EMPTY, String.class);

        assertThat(uebernommen.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(uebernommen.getHeaders().getFirst("X-Request-ID")).isEqualTo("0a1b2c3d4e5f60718293a4b5c6d7e8f9");
        assertThat(erzeugt.getHeaders().getFirst("X-Request-ID")).matches("[0-9a-f]{32}");
    }

    // ---- helpers ---------------------------------------------------------------

    private void provisionSticker(String ref) {
        ResponseEntity<Map<String, Object>> provisioned = rest.exchange(
                url("/api/v1/admin/provisioned-devices"), HttpMethod.POST,
                new HttpEntity<>(Map.of("externalRef", ref), bearer(token("admin", "admin"))),
                new ParameterizedTypeReference<>() {});
        assertThat(provisioned.getStatusCode().is2xxSuccessful()).isTrue();
    }

    private ResponseEntity<Map<String, Object>> postCsr(String ref, String csrPem, String info) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        Map<String, Object> body = info == null
                ? Map.of("csrPem", csrPem) : Map.of("csrPem", csrPem, "deviceInfo", info);
        return rest.exchange(url("/api/v1/enrollment/" + ref + "/csr"), HttpMethod.POST,
                new HttpEntity<>(body, headers), new ParameterizedTypeReference<>() {});
    }

    private HttpStatus postSignedCsr(String ref, String csrPem, String signature) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return (HttpStatus) rest.exchange(url("/api/v1/enrollment/" + ref + "/csr"), HttpMethod.POST,
                new HttpEntity<>(Map.of("csrPem", csrPem, "previousKeySignature", signature), headers),
                new ParameterizedTypeReference<Map<String, Object>>() {}).getStatusCode();
    }

    /** The signed text as docs/connect-a-device.md states it. */
    private static String signature(KeyPair key, String ref, String csrPem) throws Exception {
        Signature signer = Signature.getInstance(
                "EC".equals(key.getPrivate().getAlgorithm()) ? "SHA256withECDSA" : "SHA256withRSA");
        signer.initSign(key.getPrivate());
        signer.update(("voltpilot-csr-wechsel-v1\n" + ref + "\n" + csrPem).getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(signer.sign());
    }

    private PublicKey certifiedKey(String ref) throws Exception {
        ResponseEntity<Map<String, Object>> issued = getCertificate(ref);
        assertThat(issued.getStatusCode()).isEqualTo(HttpStatus.OK);
        return TestPki.parseCertificate((String) issued.getBody().get("deviceCertPem")).getPublicKey();
    }

    private ResponseEntity<Map<String, Object>> getCertificate(String ref) {
        return rest.exchange(url("/api/v1/enrollment/" + ref + "/certificate"), HttpMethod.GET,
                HttpEntity.EMPTY, new ParameterizedTypeReference<>() {});
    }

    /** Poll arriving via the trusted proxy for the given client address. */
    private ResponseEntity<Map<String, Object>> getCertificate(String ref, String clientIp) {
        HttpHeaders headers = new HttpHeaders();
        headers.add("X-Forwarded-For", clientIp);
        return rest.exchange(url("/api/v1/enrollment/" + ref + "/certificate"), HttpMethod.GET,
                new HttpEntity<>(headers), new ParameterizedTypeReference<>() {});
    }

    private String claimDevice(String token, String externalRef) {
        ResponseEntity<Map<String, Object>> claimed = rest.exchange(
                url("/api/v1/devices/claim"), HttpMethod.POST,
                new HttpEntity<>(Map.of("siteId", BERLIN_SITE, "externalRef", externalRef), bearer(token)),
                new ParameterizedTypeReference<>() {});
        assertThat(claimed.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return (String) claimed.getBody().get("id");
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> anmeldungFuer(String token, String deviceId) {
        ResponseEntity<Map<String, Object>> liste = rest.exchange(url("/api/v1/devices"), HttpMethod.GET,
                new HttpEntity<>(bearer(token)), new ParameterizedTypeReference<>() {});
        List<Map<String, Object>> eintraege = (List<Map<String, Object>>) liste.getBody().get("eintraege");
        Map<String, Object> row = eintraege.stream()
                .filter(e -> deviceId.equals(e.get("id"))).findFirst().orElseThrow();
        return (Map<String, Object>) row.get("anmeldung");
    }

    private String url(String path) {
        return "http://localhost:" + port + path;
    }

    private static HttpHeaders bearer(String token) {
        HttpHeaders h = new HttpHeaders();
        h.setBearerAuth(token);
        h.setContentType(MediaType.APPLICATION_JSON);
        return h;
    }

    /** Direct-access-grant token via the confidential api client. */
    private String token(String username, String password) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "password");
        form.add("client_id", "voltpilot-api");
        form.add("client_secret", "voltpilot-api-dev-secret");
        form.add("username", username);
        form.add("password", password);
        form.add("scope", "openid");

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        Map<String, Object> body = new TestRestTemplate().postForObject(
                KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot/protocol/openid-connect/token",
                new HttpEntity<>(form, headers), Map.class);
        assertThat(body).as("token response for " + username).containsKey("access_token");
        return (String) body.get("access_token");
    }
}
