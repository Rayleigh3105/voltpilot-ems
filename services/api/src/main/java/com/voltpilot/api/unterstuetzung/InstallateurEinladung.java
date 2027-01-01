package com.voltpilot.api.unterstuetzung;

import com.voltpilot.api.admin.KeycloakAdminClient;
import com.voltpilot.api.admin.KeycloakAdminClient.KeycloakAdminException;
import com.voltpilot.api.admin.KeycloakAdminClient.KeycloakUser;
import com.voltpilot.api.admin.KeycloakAdminClient.PartnerStand;
import com.voltpilot.api.unterstuetzung.UnterstuetzungAbgelehnt.Ablehnung;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Der Weg eines Installateurs zu seinem Konto (AP-03 E7): eine Einladung an die eigene Adresse, die er
 * bestätigt und mit der er sein Passwort selbst setzt. Der Kunde erfährt nie ein Passwort, und ein Konto
 * anderer Art wird nie zum Partner gemacht.
 *
 * <p>Den Versand übernimmt Keycloak (Realm-SMTP): es stellt den Link aus, prüft ihn und nimmt das
 * Passwort entgegen - die API braucht dafür keine öffentliche Passwort-Seite.
 */
@Component
public class InstallateurEinladung {

    /** So lange gilt der Link in der Mail; das Ende der Unterstützung läuft unabhängig davon. */
    public static final Duration LINK_GUELTIG = Duration.ofDays(7);

    static final String PORTAL_CLIENT = "voltpilot-frontend";

    private static final Logger log = LoggerFactory.getLogger(InstallateurEinladung.class);

    private final KeycloakAdminClient keycloak;
    private final String portal;

    /** {@code portal}: die öffentliche Adresse(n) des Portals, die erste ist der Rückweg aus der Einladung. */
    public InstallateurEinladung(KeycloakAdminClient keycloak,
            @Value("${voltpilot.portal.url:}") String portal) {
        this.keycloak = keycloak;
        String erste = portal.split(",")[0].trim();
        this.portal = erste.isEmpty() ? null : erste.replaceAll("/+$", "") + "/";
    }

    /** Das Konto zur Adresse; {@code bestaetigt} heißt: es braucht keine Einladung mehr. */
    record Installateur(String sub, String name, String email, boolean bestaetigt) {}

    /**
     * Bekanntes Konto → nur ein Partner-Konto; unbekannte Adresse → ein neues ohne Passwort. Verschickt
     * noch nichts. Ein neu angelegtes Konto verschwindet wieder, wenn die Transaktion scheitert.
     */
    Installateur konto(String adresse) {
        try {
            Optional<KeycloakUser> bekannt = keycloak.findByEmail(adresse);
            if (bekannt.isPresent()) {
                KeycloakUser u = bekannt.get();
                PartnerStand stand = keycloak.partnerStand(u.id());
                if (!stand.installateur()) {
                    throw UnterstuetzungAbgelehnt.von(Ablehnung.ADRESSE_NICHT_EINLADBAR);
                }
                return new Installateur(u.id(), anzeige(u, adresse), u.email(), stand.bestaetigt());
            }
            KeycloakUser neu = keycloak.createInvitedPartner(adresse);
            beiAbbruchLoeschen(neu.id());
            return new Installateur(neu.id(), anzeige(neu, adresse), adresse, false);
        } catch (KeycloakAdminException e) {
            if (e.status() == 409) {
                // Der Anmeldename gehört schon jemandem, dessen E-Mail-Adresse eine andere ist.
                throw UnterstuetzungAbgelehnt.von(Ablehnung.ADRESSE_NICHT_EINLADBAR);
            }
            throw e.status() == 400 ? UnterstuetzungAbgelehnt.anfrage("email")
                    : UnterstuetzungAbgelehnt.von(Ablehnung.KONTO_NICHT_ERREICHBAR);
        } catch (UnterstuetzungAbgelehnt e) {
            throw e;
        } catch (RuntimeException e) {
            log.warn("UEMS-Unterstützung: Keycloak nicht erreichbar: {}", e.toString());
            throw UnterstuetzungAbgelehnt.von(Ablehnung.KONTO_NICHT_ERREICHBAR);
        }
    }

    /**
     * Verschickt die Einladung und erklärt das Konto für unbestätigt - in dieser Folge, damit ein
     * gescheiterter Versand einem bestehenden Konto nichts nimmt.
     */
    void senden(String sub, String email, Instant jetzt, String beiFehler) {
        try {
            keycloak.einladungSenden(sub, PORTAL_CLIENT, portal, LINK_GUELTIG);
            keycloak.einladungVermerken(sub, email, jetzt);
        } catch (RuntimeException e) {
            log.warn("UEMS-Unterstützung: Einladung an Konto {} nicht verschickt: {}", sub, e.toString());
            throw new UnterstuetzungAbgelehnt(Ablehnung.EINLADUNG_NICHT_GESENDET,
                    beiFehler == null ? Map.of() : Map.of("message", beiFehler));
        }
    }

    /**
     * Die offene Einladung eines Kontos, sonst leer. Ist Keycloak nicht lesbar, gilt sie als offen ohne
     * Datum: lieber „wartet“ zeigen als einen Zugang behaupten, den niemand geprüft hat.
     */
    public Optional<UnterstuetzungService.Einladung> offen(String sub) {
        try {
            PartnerStand stand = keycloak.partnerStand(sub);
            if (stand.angenommen()) {
                return Optional.empty();
            }
            Instant am = stand.gesendetAm();
            return Optional.of(new UnterstuetzungService.Einladung(am, am == null ? null : am.plus(LINK_GUELTIG)));
        } catch (RuntimeException e) {
            log.warn("UEMS-Unterstützung: Stand der Einladung von {} nicht lesbar: {}", sub, e.toString());
            return Optional.of(new UnterstuetzungService.Einladung(null, null));
        }
    }

    private void beiAbbruchLoeschen(String sub) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    try {
                        keycloak.deleteUser(sub);
                    } catch (RuntimeException ex) {
                        log.warn("Konto {} nach abgebrochener Einladung nicht entfernt", sub);
                    }
                }
            }
        });
    }

    private static String anzeige(KeycloakUser u, String fallback) {
        String voll = ((u.firstName() == null ? "" : u.firstName()) + " "
                + (u.lastName() == null ? "" : u.lastName())).trim();
        if (!voll.isEmpty()) {
            return voll;
        }
        return u.username() != null && !u.username().isBlank() ? u.username() : fallback;
    }
}
