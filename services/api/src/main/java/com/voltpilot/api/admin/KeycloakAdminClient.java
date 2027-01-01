package com.voltpilot.api.admin;

import com.voltpilot.api.config.KeycloakRealmRoleConverter;
import com.voltpilot.api.benutzer.Startpasswort;
import com.voltpilot.api.tenant.AnfrageVerbindung;
import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

/**
 * Thin client over the Keycloak Admin REST API for provisioning customer users.
 *
 * <p>Authenticates as the {@code voltpilot-api} service account
 * (client_credentials) and caches the short-lived admin token. All customer user
 * records it creates carry the {@code tenant_id} attribute, so the very same
 * OIDC + RLS spine that isolates the seeded demo tenants also isolates every
 * admin-provisioned customer.
 *
 * <p><b>UEMS AP-03 IP-3.</b> A customer account gets NO realm role any more - what it
 * may do is its Zuweisung in the API (E11); {@code operator} stays only on existing
 * accounts. A partner account ({@link #createInvitedPartner}) carries the realm role
 * {@code partner} and never a {@code tenant_id}. The access token itself is unchanged.
 */
@Component
public class KeycloakAdminClient {

    private static final Logger log = LoggerFactory.getLogger(KeycloakAdminClient.class);

    private final KeycloakAdminProperties props;
    private final RestClient http;

    // Cached service-account token (refreshed ~30s before expiry).
    private String cachedToken;
    private Instant cachedTokenExpiry = Instant.EPOCH;

    public KeycloakAdminClient(KeycloakAdminProperties props) {
        this.props = props;
        var anfragen = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        anfragen.setConnectTimeout(props.getConnectTimeout());
        anfragen.setReadTimeout(props.getReadTimeout());
        this.http = RestClient.builder().baseUrl(props.getBaseUrl()).requestFactory(anfragen)
                // Nicht mit einer Verbindung des Anfrage-Pools auf Keycloak warten (Lasttest Rang 13).
                .requestInterceptor((anfrage, koerper, ausfuehrung) -> {
                    AnfrageVerbindung.freigeben();
                    return ausfuehrung.execute(anfrage, koerper);
                })
                .build();
    }

    /** A provisioned/queried Keycloak user, projected to what the portal needs. */
    public record KeycloakUser(String id, String username, String email, String firstName,
            String lastName, boolean enabled, String tenantId) {
    }

    /**
     * Raised when Keycloak rejects an operation (mapped to HTTP status by the
     * controller). The message is always a FIXED string - controllers pass it
     * as a {@code ResponseStatusException} reason, which can surface in HTTP
     * responses (e.g. under {@code server.error.include-message: always}), so
     * raw upstream Keycloak error bodies must never end up in it or in logs.
     */
    public static class KeycloakAdminException extends RuntimeException {
        private final int status;
        private final String code;

        public KeycloakAdminException(int status, String message) {
            this(status, null, message);
        }

        /** N5: ein {@code code}, der das 409 genauer fasst als „konto_vorhanden“ (etwa {@code anmeldename_vergeben}). */
        public KeycloakAdminException(int status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }

        public int status() {
            return status;
        }

        public String code() {
            return code;
        }
    }

    // ---- provisioning --------------------------------------------------------

    /**
     * Create a customer user in the tenant and set the password. Returns the
     * projected user. Throws with status 409 if the username/email already exists.
     *
     * <p>No realm role (AP-03 IP-3): the account is a customer account through its
     * {@code tenant_id} alone ({@code KONTO_benutzer} in {@code KeycloakRealmRoleConverter}).
     */
    public KeycloakUser createCustomerUser(UUID tenantId, String username, String email,
            String firstName, String lastName, String password, boolean temporaryPassword) {
        Map<String, Object> body = userBody(username, email, firstName, lastName, password,
                temporaryPassword);
        body.put("attributes", Map.of("tenant_id", List.of(tenantId.toString())));
        String userId;
        try {
            userId = create(body);
        } catch (KeycloakAdminException ex) {
            throw ex.status() == 409 ? duplicateException(username, email) : ex;
        }
        try {
            KeycloakUser user = getUser(userId);
            log.info("Provisioned customer user {} in tenant {}", userId, tenantId);
            return user;
        } catch (RuntimeException ex) {
            // All-or-nothing: a created user the caller never hears about would strand
            // the email - every retry hits 409 and only manual Keycloak surgery recovers
            // it. Roll the creation back so the caller can simply retry.
            bestEffortDeleteUser(userId);
            throw ex;
        }
    }

    /**
     * N5: Keycloak unterscheidet Anmeldename und E-Mail (409 „User exists with same username/email“), die
     * bisherige Antwort fasste beides in einer Nachricht zusammen - das Formular konnte das falsche Feld
     * nicht markieren. Zwei weitere Abfragen, NUR auf dem Fehlerpfad.
     */
    private KeycloakAdminException duplicateException(String username, String email) {
        boolean anmeldenameVergeben = findByUsername(username).isPresent();
        boolean emailVergeben = findByEmail(email).isPresent();
        if (anmeldenameVergeben && !emailVergeben) {
            return new KeycloakAdminException(409, "anmeldename_vergeben", "Dieser Anmeldename ist bereits vergeben.");
        }
        if (emailVergeben && !anmeldenameVergeben) {
            return new KeycloakAdminException(409, "email_vergeben", "Diese E-Mail-Adresse ist bereits vergeben.");
        }
        return new KeycloakAdminException(409, "A user with that username or email already exists");
    }

    // ---- Installateur-Einladung ----------------------------------------------

    /** Nutzer-Attribute der Einladung: nur die Verwaltung schreibt sie ({@code unmanagedAttributePolicy}). */
    static final String EINLADUNG_ADRESSE = "einladung_adresse";
    static final String EINLADUNG_GESENDET = "einladung_gesendet_am";

    /**
     * Was eine Gewährung über ein bekanntes Konto wissen muss.
     *
     * @param installateur aktives Partner-Konto - weder Kunden- noch Plattform-Konto
     * @param angenommen   E-Mail bestätigt und keine offene Pflichtaktion
     * @param eingeladen   das Konto kam per Einladung an GENAU diese Adresse (ändert der Installateur sie,
     *                     verfällt das)
     * @param gesendetAm   letzte Einladung, sonst {@code null}
     */
    public record PartnerStand(boolean installateur, boolean angenommen, boolean eingeladen, Instant gesendetAm) {

        public boolean bestaetigt() {
            return installateur && angenommen && eingeladen;
        }
    }

    public PartnerStand partnerStand(String userId) {
        Map<String, Object> u = darstellung(userId);
        List<Map<String, Object>> rollen;
        try {
            rollen = admin().get()
                    .uri("/admin/realms/{realm}/users/{id}/role-mappings/realm/composite", props.getRealm(), userId)
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<List<Map<String, Object>>>() {});
        } catch (RestClientResponseException ex) {
            throw upstreamError("role lookup", ex);
        }
        List<String> namen = rollen == null ? List.of()
                : rollen.stream().map(r -> String.valueOf(r.get("name"))).toList();
        boolean installateur = namen.contains(KeycloakRealmRoleConverter.PARTNER_ROLE)
                && !namen.contains(KeycloakRealmRoleConverter.PLATFORM_ADMIN_ROLE)
                && tenantOf(u) == null
                && !Boolean.FALSE.equals(u.get("enabled"));
        boolean angenommen = Boolean.TRUE.equals(u.get("emailVerified"))
                && !(u.get("requiredActions") instanceof List<?> offen && !offen.isEmpty());
        String adresse = attribut(u, EINLADUNG_ADRESSE);
        String gesendet = attribut(u, EINLADUNG_GESENDET);
        return new PartnerStand(installateur, angenommen,
                adresse != null && adresse.equalsIgnoreCase((String) u.get("email")),
                gesendet == null ? null : Instant.parse(gesendet));
    }

    /**
     * Ein Partner-Konto (AP-03 E7: Realm-Rolle {@code partner}, nie ein {@code tenant_id}) OHNE Passwort und
     * mit unbestätigter Adresse: anmelden kann sich erst, wer die
     * Einladung im eigenen Postfach annimmt ({@link #einladungSenden}). Fehlt dem Realm die Rolle, wird das
     * Konto wieder entfernt.
     */
    public KeycloakUser createInvitedPartner(String email) {
        String userId = create(Map.of("username", email, "email", email, "enabled", true,
                "emailVerified", false));
        try {
            assignRealmRole(userId, KeycloakRealmRoleConverter.PARTNER_ROLE);
            KeycloakUser user = getUser(userId);
            log.info("Provisioned invited partner user {}", userId);
            return user;
        } catch (RuntimeException ex) {
            bestEffortDeleteUser(userId);
            throw ex;
        }
    }

    /**
     * Keycloak verschickt die Mail selbst (Realm-SMTP) und scheitert hier, wenn es das nicht kann.
     *
     * @param redirectUri Rückweg ins Portal oder {@code null}; muss beim Client als Redirect-URI stehen
     */
    public void einladungSenden(String userId, String clientId, String redirectUri, java.time.Duration gueltig) {
        try {
            admin().put()
                    .uri(uriBuilder -> {
                        uriBuilder.path("/admin/realms/{realm}/users/{id}/execute-actions-email")
                                .queryParam("lifespan", gueltig.toSeconds());
                        if (redirectUri != null) {
                            uriBuilder.queryParam("client_id", "{client}").queryParam("redirect_uri", "{ziel}");
                            return uriBuilder.build(props.getRealm(), userId, clientId, redirectUri);
                        }
                        return uriBuilder.build(props.getRealm(), userId);
                    })
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(List.of("VERIFY_EMAIL", "UPDATE_PASSWORD"))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            throw upstreamError("invitation mail", ex);
        }
    }

    /**
     * Nach dem Versand: das Konto gilt als unbestätigt. Ein früheres Passwort (das ein Kunde als
     * Startpasswort gesehen haben kann) und jede laufende Sitzung verfallen; nur der Link in der Mail
     * führt wieder hinein.
     */
    public void einladungVermerken(String userId, String email, Instant gesendetAm) {
        Map<String, Object> u = new java.util.HashMap<>(darstellung(userId));
        Map<String, Object> attribute = new java.util.HashMap<>();
        if (u.get("attributes") instanceof Map<?, ?> alt) {
            alt.forEach((k, v) -> attribute.put(String.valueOf(k), v));
        }
        attribute.put(EINLADUNG_ADRESSE, List.of(email));
        attribute.put(EINLADUNG_GESENDET, List.of(gesendetAm.toString()));
        u.put("attributes", attribute);
        u.put("emailVerified", false);
        // Keycloak bestätigt die Adresse schon mit der ersten Seite des Links und merkt sich dessen
        // Aktionen nicht am Konto. Erst diese Pflichtaktion hält eine abgebrochene Annahme offen; sie
        // fällt, sobald das Passwort gesetzt ist.
        java.util.Set<Object> pflicht = new java.util.LinkedHashSet<>();
        if (u.get("requiredActions") instanceof List<?> bisher) {
            pflicht.addAll(bisher);
        }
        pflicht.add("UPDATE_PASSWORD");
        u.put("requiredActions", pflicht);
        try {
            admin().put().uri("/admin/realms/{realm}/users/{id}", props.getRealm(), userId)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(u)
                    .retrieve()
                    .toBodilessEntity();
            List<Map<String, Object>> zugangsdaten = admin().get()
                    .uri("/admin/realms/{realm}/users/{id}/credentials", props.getRealm(), userId)
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<List<Map<String, Object>>>() {});
            if (zugangsdaten != null) {
                for (Map<String, Object> c : zugangsdaten) {
                    if ("password".equals(c.get("type"))) {
                        admin().delete().uri("/admin/realms/{realm}/users/{id}/credentials/{credential}",
                                        props.getRealm(), userId, c.get("id"))
                                .retrieve()
                                .toBodilessEntity();
                    }
                }
            }
            admin().post().uri("/admin/realms/{realm}/users/{id}/logout", props.getRealm(), userId)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            throw upstreamError("invitation bookkeeping", ex);
        }
    }

    private Map<String, Object> darstellung(String userId) {
        try {
            return admin().get()
                    .uri("/admin/realms/{realm}/users/{id}", props.getRealm(), userId)
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<Map<String, Object>>() {});
        } catch (RestClientResponseException ex) {
            throw upstreamError("user lookup", ex);
        }
    }

    private static String attribut(Map<String, Object> user, String name) {
        return user.get("attributes") instanceof Map<?, ?> m && m.get(name) instanceof List<?> werte
                && !werte.isEmpty() ? String.valueOf(werte.get(0)) : null;
    }

    private static Map<String, Object> userBody(String username, String email, String firstName,
            String lastName, String password, boolean temporaryPassword) {
        Map<String, Object> body = new java.util.HashMap<>();
        body.put("username", username);
        body.put("enabled", true);
        body.put("emailVerified", true);
        if (email != null && !email.isBlank()) {
            body.put("email", email);
        }
        if (firstName != null && !firstName.isBlank()) {
            body.put("firstName", firstName);
        }
        if (lastName != null && !lastName.isBlank()) {
            body.put("lastName", lastName);
        }
        if (password != null && !password.isBlank()) {
            body.put("credentials", List.of(Map.of(
                    "type", "password",
                    "value", new Startpasswort(password),
                    "temporary", temporaryPassword)));
            if (temporaryPassword) body.put("requiredActions", List.of("UPDATE_PASSWORD"));
        }
        return body;
    }

    /** POST the user representation; returns the new Keycloak user id. */
    private String create(Map<String, Object> body) {
        ResponseEntity<Void> res;
        try {
            res = admin().post().uri("/admin/realms/{realm}/users", props.getRealm())
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(body)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == 409) {
                throw new KeycloakAdminException(409, "A user with that username or email already exists");
            }
            throw upstreamError("user creation", ex);
        }
        return extractId(res.getHeaders().getLocation());
    }

    /**
     * Compensating delete for a partially provisioned user. Best-effort: if
     * this fails too the original error still propagates, we just could not
     * clean up.
     */
    private void bestEffortDeleteUser(String userId) {
        try {
            admin().delete().uri("/admin/realms/{realm}/users/{id}", props.getRealm(), userId)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RuntimeException cleanupEx) {
            log.warn("Could not roll back partially provisioned user {}", userId);
        }
    }

    /** Assign a realm role to a user (idempotent from Keycloak's side). */
    public void assignRealmRole(String userId, String roleName) {
        Map<String, Object> role;
        try {
            role = admin().get().uri("/admin/realms/{realm}/roles/{role}", props.getRealm(), roleName)
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<Map<String, Object>>() {});
        } catch (RestClientResponseException ex) {
            throw new KeycloakAdminException(ex.getStatusCode().value(),
                    "Realm role '" + roleName + "' not found in Keycloak");
        }
        try {
            admin().post().uri("/admin/realms/{realm}/users/{id}/role-mappings/realm",
                            props.getRealm(), userId)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(List.of(Map.of("id", role.get("id"), "name", role.get("name"))))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            throw upstreamError("role assignment", ex);
        }
    }

    // ---- queries -------------------------------------------------------------

    /**
     * Wie viele Konten eine Abfrage je Kundenbereich höchstens holt. Meldet Keycloak so viele, kann die Liste
     * abgeschnitten sein — {@code ZugriffBestandLaeufer} setzt dann KEINEN Stichtag (UEMS AP-03, Befund E12).
     */
    public static final int MAX_KONTEN_JE_KUNDENBEREICH = 1000;

    /** All users carrying the given {@code tenant_id} attribute. */
    public List<KeycloakUser> listUsersForTenant(UUID tenantId) {
        List<Map<String, Object>> users;
        try {
            users = admin().get()
                    .uri(uriBuilder -> uriBuilder.path("/admin/realms/{realm}/users")
                            .queryParam("q", "tenant_id:" + tenantId)
                            .queryParam("briefRepresentation", false)
                            .queryParam("max", MAX_KONTEN_JE_KUNDENBEREICH)
                            .build(props.getRealm()))
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<List<Map<String, Object>>>() {});
        } catch (RestClientResponseException ex) {
            throw upstreamError("user listing", ex);
        }
        List<KeycloakUser> result = new ArrayList<>();
        if (users != null) {
            String want = tenantId.toString();
            for (Map<String, Object> u : users) {
                // The `q` attribute filter can be fuzzy; keep only exact tenant matches.
                if (want.equals(tenantOf(u))) {
                    result.add(project(u));
                }
            }
        }
        return result;
    }

    /**
     * The account with exactly this e-mail address, if the realm has one (AP-03 IP-8): granting an
     * Unterstützung looks the installer up by e-mail and only creates a partner account when the
     * realm does not know the address yet. Empty is a clear "unknown" - a realm that cannot be
     * reached throws, so an outage never silently creates a second account for the same person.
     */
    public java.util.Optional<KeycloakUser> findByEmail(String email) {
        if (email == null || email.isBlank()) {
            return java.util.Optional.empty();
        }
        String wanted = email.trim().toLowerCase(java.util.Locale.ROOT);
        List<Map<String, Object>> users;
        try {
            users = admin().get()
                    .uri(uriBuilder -> uriBuilder.path("/admin/realms/{realm}/users")
                            .queryParam("email", wanted)
                            .queryParam("exact", true)
                            .queryParam("briefRepresentation", false)
                            .queryParam("max", 2)
                            .build(props.getRealm()))
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<List<Map<String, Object>>>() {});
        } catch (RestClientResponseException ex) {
            throw upstreamError("user lookup", ex);
        }
        if (users == null) {
            return java.util.Optional.empty();
        }
        // `exact` is honoured by Keycloak, but the comparison is ours: an account we would hand a
        // customer's data to is never chosen by a fuzzy match.
        return users.stream()
                .filter(u -> u.get("email") != null
                        && wanted.equals(u.get("email").toString().trim().toLowerCase(java.util.Locale.ROOT)))
                .map(this::project)
                .findFirst();
    }

/**
     * Das Konto mit genau diesem Anmeldenamen, wenn der Realm eines hat (N5): das 409 beim Anlegen trägt sonst
     * keine Information, OB der Anmeldename oder die E-Mail-Adresse der Grund war.
     */
    public java.util.Optional<KeycloakUser> findByUsername(String username) {
        if (username == null || username.isBlank()) {
            return java.util.Optional.empty();
        }
        List<Map<String, Object>> users;
        try {
            users = admin().get()
                    .uri(uriBuilder -> uriBuilder.path("/admin/realms/{realm}/users")
                            .queryParam("username", username.trim())
                            .queryParam("exact", true)
                            .queryParam("briefRepresentation", false)
                            .queryParam("max", 2)
                            .build(props.getRealm()))
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<List<Map<String, Object>>>() {});
        } catch (RestClientResponseException ex) {
            throw upstreamError("user lookup", ex);
        }
        if (users == null) {
            return java.util.Optional.empty();
        }
        return users.stream().map(this::project).findFirst();
    }

/**
     * Personensuche über ALLE Kunden (Lücke L6, Adminview-Konzept Abschnitt
     * 3.4/4.5): Keycloaks eigene freitext-{@code search} - sucht realmweit über
     * Benutzername, E-Mail, Vor- und Nachname, also über jeden Mandanten
     * hinweg in EINEM Aufruf. Jeder Treffer wird wie überall über
     * {@link #tenantOf} und {@link #project} abgebildet, {@code tenantId}
     * bleibt {@code null} für ein Konto ohne dieses Attribut (z.B. ein
     * Partner-Konto).
     */
    public List<KeycloakUser> searchUsers(String query) {
        if (query == null || query.isBlank()) {
            return List.of();
        }
        List<Map<String, Object>> users;
        try {
            users = admin().get()
                    .uri(uriBuilder -> uriBuilder.path("/admin/realms/{realm}/users")
                            .queryParam("search", query.trim())
                            .queryParam("briefRepresentation", false)
                            .queryParam("max", MAX_KONTEN_JE_KUNDENBEREICH)
                            .build(props.getRealm()))
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<List<Map<String, Object>>>() {});
        } catch (RestClientResponseException ex) {
            throw upstreamError("Personensuche", ex);
        }
        if (users == null) {
            return List.of();
        }
        return users.stream().map(this::project).toList();
    }

    /** Fetch a single user by id. */
    public KeycloakUser getUser(String userId) {
        try {
            Map<String, Object> u = admin().get()
                    .uri("/admin/realms/{realm}/users/{id}", props.getRealm(), userId)
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<Map<String, Object>>() {});
            return project(u);
        } catch (RestClientResponseException ex) {
            throw new KeycloakAdminException(ex.getStatusCode().value(),
                    "User not found: " + userId);
        }
    }

    /**
     * Set a new password through the authorized customer-administrator flow.
     * {@code temporary} forces a password change on the next
     * login. Also lifts any brute-force lockout so the new password works
     * immediately instead of being refused until the escalating wait expires.
     */
    public void resetPassword(String userId, String password, boolean temporary) {
        try {
            admin().put().uri("/admin/realms/{realm}/users/{id}/reset-password",
                            props.getRealm(), userId)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(Map.of("type", "password", "value", new Startpasswort(password), "temporary", temporary))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            throw upstreamError("password reset", ex);
        }
        clearBruteForceLockout(userId);
        log.info("Reset password for user {} (temporary={})", userId, temporary);
    }

    /**
     * Lift a temporary brute-force lockout. Best-effort: a failure here only
     * means the lock expires on its own, so it must never fail the reset that
     * triggered it.
     */
    public void clearBruteForceLockout(String userId) {
        try {
            admin().delete().uri("/admin/realms/{realm}/attack-detection/brute-force/users/{id}",
                            props.getRealm(), userId)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RuntimeException ex) {
            log.warn("Could not clear brute-force lockout for user {}", userId);
        }
    }

    /**
     * Update a user's profile (email/name). The username is the login identity
     * and stays untouched; sending only the changed fields keeps Keycloak's
     * other attributes (incl. {@code tenant_id}) as they are.
     */
    public KeycloakUser updateProfile(String userId, String email, String firstName,
            String lastName) {
        return updateProfile(userId, null, email, firstName, lastName);
    }

    /**
     * P3: wie {@link #updateProfile(String, String, String, String)}, mit dem Anmeldenamen ({@code null} =
     * unverändert). Das Labor (Konzept-Bericht §4.2) verlangt dafür im Realm {@code editUsernameAllowed} UND
     * den Anmeldenamen nur admin-bearbeitbar - fehlt eine der beiden Einstellungen, lehnt Keycloak mit 400
     * {@code error-user-attribute-read-only} ab; dieser Fall bekommt eine eigene, erklärende Antwort statt
     * eines rohen 502.
     */
    public KeycloakUser updateProfile(String userId, String username, String email, String firstName,
            String lastName) {
        Map<String, Object> body = new java.util.HashMap<>();
        if (username != null && !username.isBlank()) {
            body.put("username", username.trim());
        }
        body.put("email", email == null || email.isBlank() ? null : email.trim());
        body.put("firstName", firstName == null || firstName.isBlank() ? null : firstName.trim());
        body.put("lastName", lastName == null || lastName.isBlank() ? null : lastName.trim());
        try {
            admin().put().uri("/admin/realms/{realm}/users/{id}", props.getRealm(), userId)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(body)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == 409) {
                throw username != null
                        ? new KeycloakAdminException(409, "anmeldename_vergeben", "Dieser Anmeldename ist bereits vergeben.")
                        : new KeycloakAdminException(409, "A user with that email already exists");
            }
            if (ex.getStatusCode().value() == 400 && username != null
                    && ex.getResponseBodyAsString().contains("error-user-attribute-read-only")) {
                throw new KeycloakAdminException(400, "realm_anmeldename_gesperrt",
                        "Der Realm lässt den Anmeldenamen noch nicht ändern. Bitte den Realm-Handgriff nachholen "
                                + "(infra/prod/keycloak/live-realm-anmeldung.sh).");
            }
            throw upstreamError("user update", ex);
        }
        return getUser(userId);
    }

    /** Permanently delete a user (their login stops working immediately). */
    public void deleteUser(String userId) {
        try {
            admin().delete().uri("/admin/realms/{realm}/users/{id}", props.getRealm(), userId)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            throw upstreamError("user deletion", ex);
        }
        log.info("Deleted user {}", userId);
    }

    /** Enable/disable a user (disabling blocks their logins immediately). */
    public KeycloakUser setEnabled(String userId, boolean enabled) {
        try {
            admin().put().uri("/admin/realms/{realm}/users/{id}", props.getRealm(), userId)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(Map.of("enabled", enabled))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            throw upstreamError("user update", ex);
        }
        return getUser(userId);
    }

    // ---- internals -----------------------------------------------------------

    /**
     * Maps an upstream Keycloak error to a {@link KeycloakAdminException} with a
     * FIXED message. Upstream bodies can echo credentials and must never be logged or returned.
     */
    private static KeycloakAdminException upstreamError(String operation,
            RestClientResponseException ex) {
        log.warn("Keycloak {} failed with status {}", operation, ex.getStatusCode().value());
        return new KeycloakAdminException(ex.getStatusCode().value(),
                "Keycloak " + operation + " failed");
    }

    @SuppressWarnings("unchecked")
    private String tenantOf(Map<String, Object> user) {
        Object attrs = user.get("attributes");
        if (attrs instanceof Map<?, ?> m && m.get("tenant_id") instanceof List<?> vals && !vals.isEmpty()) {
            return String.valueOf(vals.get(0));
        }
        return null;
    }

    private KeycloakUser project(Map<String, Object> u) {
        return new KeycloakUser(
                String.valueOf(u.get("id")),
                (String) u.get("username"),
                (String) u.get("email"),
                (String) u.get("firstName"),
                (String) u.get("lastName"),
                !Boolean.FALSE.equals(u.get("enabled")),
                tenantOf(u));
    }

    private static String extractId(URI location) {
        if (location == null) {
            throw new KeycloakAdminException(502, "Keycloak did not return a Location for the new user");
        }
        String path = location.getPath();
        return path.substring(path.lastIndexOf('/') + 1);
    }

    /** A RestClient request spec pre-loaded with a valid admin bearer token. */
    private RestClient admin() {
        String token = accessToken();
        return http.mutate()
                .defaultHeaders(h -> h.setBearerAuth(token))
                .build();
    }

    private synchronized String accessToken() {
        if (cachedToken != null && Instant.now().isBefore(cachedTokenExpiry)) {
            return cachedToken;
        }
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "client_credentials");
        form.add("client_id", props.getClientId());
        form.add("client_secret", props.getClientSecret());

        Map<String, Object> token;
        try {
            token = http.post()
                    .uri("/realms/{realm}/protocol/openid-connect/token", props.getRealm())
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_FORM_URLENCODED_VALUE)
                    .body(form)
                    .retrieve()
                    .body(new org.springframework.core.ParameterizedTypeReference<Map<String, Object>>() {});
        } catch (RestClientResponseException ex) {
            log.warn("Keycloak admin token request failed with status {}", ex.getStatusCode().value());
            throw new KeycloakAdminException(ex.getStatusCode().value(),
                    "Could not obtain Keycloak admin token (check the service-account roles)");
        }
        if (token == null || token.get("access_token") == null) {
            throw new KeycloakAdminException(502, "Keycloak returned no admin access_token");
        }
        cachedToken = (String) token.get("access_token");
        long expiresIn = token.get("expires_in") instanceof Number n ? n.longValue() : 60L;
        cachedTokenExpiry = Instant.now().plusSeconds(Math.max(10, expiresIn - 30));
        return cachedToken;
    }
}
