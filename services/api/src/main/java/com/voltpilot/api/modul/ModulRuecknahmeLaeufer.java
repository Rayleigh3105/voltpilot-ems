package com.voltpilot.api.modul;

import com.voltpilot.api.entities.EntityRegistryService;
import com.voltpilot.api.flows.FlowActivationService;
import com.voltpilot.api.kundenbereich.BeendeteKundenbereiche;
import com.voltpilot.api.modul.ModulBuchungRepository.Gebucht;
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
 * Kunden die Registry und den Soll-Satz der Flows neu. Beide fragen {@link ModulSperre} und lassen weg, was das Paket nicht
 * mehr trägt - Fristaufträge und Heizstab-Regler außerhalb des Pakets, Regeln und Flows. Die Einstellungen und der Verlauf
 * bleiben; die Box regelt den Speicher mit dem Plan, den sie hat, selbst weiter, und ein Gerät ohne Auftrag geht in den
 * sicheren Zustand. Der Optimierer liest dieselbe Buchung selbst und plant nicht mehr.
 *
 * <p><b>Ohne neue Tabelle:</b> der Läufer merkt sich je Kunde den Satz der heute gebuchten Module nur im Speicher. Nach
 * einem Neustart handelt er beim ersten Blick nur für Kunden, deren Buchung ein Ende trägt (der Neusendung schadet nichts:
 * Registry und Soll-Satz sind je der vollständige Sollbestand), sonst erst bei einer Änderung. Das Ende eines Tages
 * (Mitternacht, {@link ModulLage#BETRIEBSZEIT}) fängt der nächste Takt.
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

    @Scheduled(fixedDelayString = "${voltpilot.module.ruecknahme-interval-ms:300000}",
            initialDelayString = "${voltpilot.module.ruecknahme-initial-delay-ms:90000}")
    public void takt() {
        try {
            einmal();
        } catch (RuntimeException e) {
            log.warn("Rücknahme nach Modulende übersprungen: {}", e.toString());
        }
    }

    /** Ein Durchlauf; gibt zurück, für wie viele Kunden er neu gesendet hat. Aus: keiner. */
    public int einmal() {
        if (!sperre.durchsetzung()) {
            return 0;
        }
        sperre.vergessen();
        int gesendet = 0;
        for (Gebucht g : buchungen.kundenMitBuchung()) {
            if (beendete.beendet(g.kundenbereich())) {
                continue;
            }
            try {
                var kunde = buchungen.kunde(g.kundenbereich(), LocalDate.now(uhr));
                if (kunde.isEmpty()) {
                    continue;
                }
                String stand = String.join(",", new TreeSet<>(kunde.get().gebucht()));
                String vorher = zuletzt.get(g.kundenbereich());
                boolean handeln = vorher == null ? g.mitEnde() : !vorher.equals(stand);
                if (handeln && neuSenden(g.kundenbereich())) {
                    gesendet++;
                    zuletzt.put(g.kundenbereich(), stand);
                } else if (!handeln) {
                    zuletzt.put(g.kundenbereich(), stand);
                }
            } catch (RuntimeException e) {
                log.warn("Rücknahme für {} nicht gesendet, nächster Takt: {}", g.kundenbereich(), e.toString());
            }
        }
        return gesendet;
    }

    /** Registry und Soll-Satz jeder Anlage des Kunden; {@code false}, wenn eine nicht hinausging (dann bleibt der Stand ungemerkt). */
    private boolean neuSenden(UUID kundenbereich) {
        EntityRegistryService reg = registry.getIfAvailable();
        FlowActivationService fl = flows.getIfAvailable();
        UUID vorher = TenantContext.get();
        boolean alles = true;
        try {
            TenantContext.set(kundenbereich);
            for (UUID anlage : buchungen.anlagen(kundenbereich)) {
                if (reg != null && !reg.pushRegistryBestEffort(anlage).published()) {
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
        log.info("Modulstand von {} hat sich geändert: Registry und Soll-Satz neu gesendet ({})", kundenbereich,
                alles ? "alles" : "teilweise");
        return alles;
    }
}
