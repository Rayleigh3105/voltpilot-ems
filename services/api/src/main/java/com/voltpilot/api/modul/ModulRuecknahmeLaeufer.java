package com.voltpilot.api.modul;

import com.voltpilot.api.chargers.ChargingConfigService;
import com.voltpilot.api.entities.EntityRegistryService;
import com.voltpilot.api.flows.FlowActivationService;
import com.voltpilot.api.kundenbereich.BeendeteKundenbereiche;
import com.voltpilot.api.tenant.TenantContext;
import java.time.Clock;
import java.time.LocalDate;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Endet ein Modul (oder fängt eines an), zieht der Server zurück, was daran hing (VOE-156): er sendet für jede Anlage des
 * Kunden die Registry, die Lade-Konfiguration und den Soll-Satz der Flows neu. Alle drei fragen {@link ModulSperre} und lassen weg, was das Paket nicht
 * mehr trägt - Fristaufträge und Heizstab-Regler außerhalb des Pakets, Regeln und Flows. Die Einstellungen und der Verlauf
 * bleiben; die Box regelt den Speicher mit dem Plan, den sie hat, selbst weiter, und ein Gerät ohne Auftrag geht in den
 * sicheren Zustand. Der Optimierer liest dieselbe Buchung selbst und plant nicht mehr.
 *
 * <p><b>Gedächtnis:</b> der Läufer merkt sich je Kunde den Satz der heute gebuchten Module nur im Speicher; nur die Rücknahme der Umstellung hält eine Marke in der Datenbank ({@code modul_umstellung.boxen_neu_senden}), damit sie einen Neustart übersteht. Beim
 * ersten Blick - also nach dem Einschalten der Durchsetzung und nach jedem Neustart - handelt er für JEDEN Kunden, auch
 * ohne Buchung: was die Basis nicht trägt, muss dann von der Box. Jedes Dokument ist der vollständige Sollbestand;
 * eine Lade-Konfiguration geht nur an Anlagen, für die das Portal eine gespeichert hat. Das Ende eines Tages (Mitternacht, {@link ModulLage#BETRIEBSZEIT}) fängt der nächste Takt.
 *
 * <p>Wie jeder {@code @Scheduled} im Testlauf aus ({@code voltpilot.module.ruecknahme-enabled=false} per surefire).
 * Ein Fehlschlag wird protokolliert und beim nächsten Takt wiederholt; der Läufer wirft nie.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.module.ruecknahme-enabled", havingValue = "true", matchIfMissing = true)
public class ModulRuecknahmeLaeufer {

    private static final Logger log = LoggerFactory.getLogger(ModulRuecknahmeLaeufer.class);

    private final ModulBuchungRepository buchungen;
    private final ModulSperre sperre;
    private final ObjectProvider<EntityRegistryService> registry;
    private final ObjectProvider<FlowActivationService> flows;
    private final Clock uhr;
    private final Map<UUID, String> zuletzt = new ConcurrentHashMap<>();
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    @Autowired
    public ModulRuecknahmeLaeufer(ModulBuchungRepository buchungen, ModulSperre sperre,
            ObjectProvider<EntityRegistryService> registry, ObjectProvider<FlowActivationService> flows) {
        this(buchungen, sperre, registry, flows, Clock.system(ModulLage.BETRIEBSZEIT));
    }

    ModulRuecknahmeLaeufer(ModulBuchungRepository buchungen, ModulSperre sperre,
            ObjectProvider<EntityRegistryService> registry, ObjectProvider<FlowActivationService> flows, Clock uhr) {
        this.buchungen = buchungen;
        this.sperre = sperre;
        this.registry = registry;
        this.flows = flows;
        this.uhr = uhr;
    }

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    private ObjectProvider<ChargingConfigService> laden;

    @Autowired(required = false)
    void setLaden(ObjectProvider<ChargingConfigService> laden) {
        this.laden = laden;
    }

    @Scheduled(fixedDelayString = "${voltpilot.module.ruecknahme-interval-ms:300000}",
            initialDelayString = "${voltpilot.module.ruecknahme-initial-delay-ms:90000}")
    public void takt() {
        try {
            einmal();
        } catch (RuntimeException e) {
            log.warn("Rücknahme nach Modulende übersprungen: {}", e.toString());
        }
    }

    /** Ein Durchlauf; gibt zurück, für wie viele Kunden er neu gesendet hat. Bei ausgeschalteter Durchsetzung sendet er nur nach einer Rücknahme der Umstellung, einmal für jeden Kunden. */
    public int einmal() {
        if (!sperre.durchsetzung()) {
            return zurueckNachRuecknahme();
        }
        sperre.vergessen();
        int gesendet = 0;
        for (UUID kundenbereich : buchungen.kundenbereiche()) {
            if (beendete.beendet(kundenbereich)) {
                continue;
            }
            try {
                var kunde = buchungen.kunde(kundenbereich, LocalDate.now(uhr));
                if (kunde.isEmpty()) {
                    continue;
                }
                String stand = String.join(",", new TreeSet<>(kunde.get().gebucht()));
                if (!stand.equals(zuletzt.get(kundenbereich)) && neuSenden(kundenbereich)) {
                    gesendet++;
                    zuletzt.put(kundenbereich, stand);
                }
            } catch (RuntimeException e) {
                log.warn("Rücknahme für {} nicht gesendet, nächster Takt: {}", kundenbereich, e.toString());
            }
        }
        return gesendet;
    }

    private ModulUmstellung umstellung;

    @Autowired(required = false)
    void setModulUmstellung(ModulUmstellung umstellung) {
        this.umstellung = umstellung;
    }

    /**
     * Nach der Rücknahme der Umstellung im Portal: jede Box bekommt den vollen Stand zurück, auch Teile, die die
     * Durchsetzung weggelassen hatte. Das Merkzeichen steht in der Datenbank ({@code boxen_neu_senden}), damit ein
     * Neustart es nicht verliert; es fällt erst, wenn jede Box den Stand hat. Ohne Umstellung: nichts zu tun.
     */
    private int zurueckNachRuecknahme() {
        if (umstellung == null || !umstellung.neuLesen().boxenNeuSenden()) {
            return 0;
        }
        sperre.vergessen();
        zuletzt.clear();
        int gesendet = 0;
        boolean alles = true;
        for (UUID kundenbereich : buchungen.kundenbereiche()) {
            if (beendete.beendet(kundenbereich)) {
                continue;
            }
            try {
                if (neuSenden(kundenbereich)) {
                    gesendet++;
                } else {
                    alles = false;
                }
            } catch (RuntimeException e) {
                alles = false;
                log.warn("Voller Stand nach der Rücknahme für {} nicht gesendet, nächster Takt: {}", kundenbereich,
                        e.toString());
            }
        }
        if (alles) {
            umstellung.boxenNeuGesendet();
        }
        return gesendet;
    }

    /** Registry, Lade-Konfiguration und Soll-Satz jeder Anlage des Kunden; {@code false}, wenn eine nicht hinausging (dann bleibt der Stand ungemerkt). */
    private boolean neuSenden(UUID kundenbereich) {
        EntityRegistryService reg = registry.getIfAvailable();
        FlowActivationService fl = flows.getIfAvailable();
        ChargingConfigService ladepark = laden == null ? null : laden.getIfAvailable();
        UUID vorher = TenantContext.get();
        boolean alles = true;
        try {
            TenantContext.set(kundenbereich);
            for (UUID anlage : buchungen.anlagen(kundenbereich)) {
                // Ohne führende Box wurde nichts versucht: es liegt nichts auf einer Box, das zurück müsste.
                var zustellung = reg == null ? null : reg.pushRegistryBestEffort(anlage);
                if (zustellung != null && zustellung.attempted() && !zustellung.published()) {
                    alles = false;
                }
                if (ladepark != null && !ladepark.regelnNeuSenden(kundenbereich, anlage)) {
                    alles = false;
                }
                if (fl != null && fl.hasGatewayDevice(anlage) && !fl.republishForSite(anlage)) {
                    alles = false;
                }
            }
        } finally {
            if (vorher == null) {
                TenantContext.clear();
            } else {
                TenantContext.set(vorher);
            }
        }
        log.info("Modulstand von {} an die Boxen gesendet: Registry, Lade-Konfiguration und Soll-Satz ({})", kundenbereich,
                alles ? "alles" : "teilweise");
        return alles;
    }
}
