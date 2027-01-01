package com.voltpilot.api.preisfassung;

import com.voltpilot.api.kundenbereich.BeendeteKundenbereiche;
import com.voltpilot.api.repo.EinspeiseverguetungRepository;
import com.voltpilot.api.repo.EinspeiseverguetungRepository.Grundlage;
import com.voltpilot.api.repo.SiteRepository;
import com.voltpilot.api.repo.SiteSupplyPriceRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.SiteDto;
import com.voltpilot.api.web.dto.SupplyPriceDto;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Der Tageswechsel einer künftigen Preisfassung (vp-anlage-s4, Bericht vp-anlage-konzept-n1 §6.6/§9 E4): eine
 * Preisänderung ab einem Tag NACH heute schreibt {@code anlage_preisfassung_voraus_setzen} sofort als künftige
 * Fassung, lässt aber {@code site}/{@code site_supply_price} - die heute wirksame Fassung, die Optimierer und Box
 * lesen - bewusst unverändert (V20261128220000). Dieser Läufer zieht sie nach: je Anlage vergleicht er die Fassung,
 * die JETZT gilt ({@code anlage_preiszeitraum}, dieselbe {@code now()}-Abfrage wie
 * {@link com.voltpilot.api.optimizer.SlotEconomics#heutigePreisFassungJoinSql}), mit dem heutigen Stand von
 * {@code site}/{@code site_supply_price} und schreibt nur bei einem Unterschied - zustandslos, wie
 * {@code LadeparkGrenzeLaeufer}/{@code ChargingConfigService#netzgrenzeNachziehen}: kein eigenes Feld "zugestellt"
 * nötig, ein verpasster Takt holt beim nächsten nach.
 *
 * <p>Stündlich statt täglich aus demselben Grund wie beim Grenzblatt-Anstoß: „heute" ist Europe/Berlin, nicht UTC,
 * und ein stündlicher, stets wiederholbarer Vergleich macht den genauen Minuten-Zeitpunkt des Tageswechsels
 * irrelevant.
 *
 * <p><b>⚠ Wie jeder {@code @Scheduled} ist er im TESTLAUF AUS</b> (surefire-Systemeigenschaft) und in PRODUKTION AN
 * ({@code application.yml}, {@code matchIfMissing}); wer ihn prüft, ruft {@link #lauf()} oder {@link #zustellen}
 * selbst. Er wirft nie.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.preisfassung.zustellung.enabled", havingValue = "true", matchIfMissing = true)
public class PreisfassungZustellungLaeufer {

    private static final Logger log = LoggerFactory.getLogger(PreisfassungZustellungLaeufer.class);

    private final JdbcTemplate adminJdbc;
    private final JdbcTemplate jdbc;
    private final SiteRepository sites;
    private final SiteSupplyPriceRepository supplyPrices;
    private final EinspeiseverguetungRepository verguetung;

    /** Beendete Kundenbereiche lässt der Läufer aus (AP-20, E10 = A); ohne Spring gilt KEINE. */
    private BeendeteKundenbereiche beendete = BeendeteKundenbereiche.KEINE;

    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    public PreisfassungZustellungLaeufer(
            @Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc,
            JdbcTemplate jdbc, SiteRepository sites, SiteSupplyPriceRepository supplyPrices,
            EinspeiseverguetungRepository verguetung) {
        this.adminJdbc = adminJdbc;
        this.jdbc = jdbc;
        this.sites = sites;
        this.supplyPrices = supplyPrices;
        this.verguetung = verguetung;
    }

    @Scheduled(cron = "${voltpilot.preisfassung.zustellung.cron:0 2 * * * *}", zone = "UTC")
    public void takt() {
        try {
            int n = lauf();
            if (n > 0) {
                log.info("Preisfassung-Zustellung: {} Anlage(n) auf eine künftige Fassung nachgezogen", n);
            }
        } catch (RuntimeException e) {
            log.warn("Preisfassung-Zustellung übersprungen: {}", e.toString());
        }
    }

    /** Ein Takt über alle Kundenbereiche; gibt die Zahl der nachgezogenen Anlagen zurück. Wirft nie je Anlage. */
    public int lauf() {
        List<UUID> kundenbereiche = adminJdbc.queryForList("SELECT id FROM tenant ORDER BY created_at, id", UUID.class);
        int zugestellte = 0;
        for (UUID tenant : kundenbereiche) {
            if (beendete.beendet(tenant)) continue; // Kundenbereich beendet: der Läufer lässt ihn aus
            try {
                TenantContext.set(tenant);
                for (SiteDto site : sites.findAll()) {
                    try {
                        if (zustellen(site.id())) {
                            zugestellte++;
                        }
                    } catch (RuntimeException e) {
                        log.warn("Preisfassung-Zustellung für Anlage {} gescheitert: {}", site.id(), e.toString());
                    }
                }
            } catch (RuntimeException e) {
                log.warn("Preisfassung-Zustellung für Kundenbereich {} gescheitert: {}", tenant, e.toString());
            } finally {
                TenantContext.clear();
            }
        }
        return zugestellte;
    }

    /**
     * Zieht EINE Anlage nach, wenn die jetzt wirksame Fassung von {@code site}/{@code site_supply_price} abweicht.
     * {@code true}, wenn etwas geschrieben wurde. Muss unter einem aktiven {@link TenantContext} laufen.
     *
     * <p>Die vier Teile (Tarif, Einspeisevergütung, Netzentgelt nach Uhrzeit, Preisblatt) schreibt sie als eigene Anweisungen, nicht in
     * einer Transaktion: ein Selbstaufruf aus {@link #lauf()} innerhalb derselben Klasse würde Springs Proxy ohnehin
     * umgehen ({@code @Transactional} griffe hier nicht), und die zustandslose Vergleichs-Konvergenz (wie bei
     * {@code LadeparkGrenzeLaeufer}) macht das unschädlich - ein Abbruch mittendrin holt der nächste Takt nach.
     */
    public boolean zustellen(UUID siteId) {
        JetzigeFassung jetzt = jetzigeFassung(siteId);
        if (jetzt == null) {
            return false; // keine Fassung - kann nur bei einer gerade gelöschten Anlage vorkommen
        }
        boolean geaendert = false;

        SiteDto site = sites.findById(siteId);
        if (site != null && (!Objects.equals(jetzt.tarifArt(), site.tarifArt())
                || !gleich(jetzt.tarifParamCtKwh(), site.tarifParamCtKwh()))) {
            sites.tarifSetzen(siteId, jetzt.tarifArt(), jetzt.tarifParamCtKwh());
            geaendert = true;
        }

        Grundlage g = verguetung.find(siteId);
        if (g != null && (!gleich(jetzt.einspeiseverguetungCtKwh(), g.angegebenCtKwh())
                || !Objects.equals(jetzt.inbetriebnahmeAbSolarspitzengesetz(), g.inbetriebnahmeAbSolarspitzengesetz()))) {
            verguetung.setAngegeben(siteId, jetzt.einspeiseverguetungCtKwh(), jetzt.inbetriebnahmeAbSolarspitzengesetz());
            geaendert = true;
        }

        // Nach den übrigen Teilen: der Trigger zeichnet die Wahl mit dem Netzbetreiber von heute auf.
        if (jdbc.update("UPDATE site SET netzentgelt_modul3 = ?, netzentgelt_modul3_eigen = ?::jsonb"
                + " WHERE id = ? AND (netzentgelt_modul3 IS DISTINCT FROM ?"
                + " OR netzentgelt_modul3_eigen IS DISTINCT FROM ?::jsonb)",
                jetzt.modul3(), jetzt.modul3Eigen(), siteId, jetzt.modul3(), jetzt.modul3Eigen()) > 0) {
            geaendert = true;
        }

        if (jetzt.preisblatt()) {
            SupplyPriceDto vorher = supplyPrices.find(siteId);
            if (!vorher.present() || !gleich(jetzt.netzentgeltArbeitspreisCt(), vorher.netzentgeltArbeitspreisCt())
                    || !gleich(jetzt.stromsteuerCt(), vorher.stromsteuerCt())
                    || !gleich(jetzt.konzessionsabgabeCt(), vorher.konzessionsabgabeCt())
                    || !gleich(jetzt.umlagenCt(), vorher.umlagenCt())
                    || !gleich(jetzt.vertriebsaufschlagCt(), vorher.vertriebsaufschlagCt())
                    || !gleich(jetzt.ustPct(), vorher.ustPct())
                    || !Objects.equals(jetzt.komponentenStand(), vorher.komponentenStand())) {
                Map<String, Object> present = new LinkedHashMap<>();
                present.put("netzentgelt_arbeitspreis_ct", jetzt.netzentgeltArbeitspreisCt());
                present.put("stromsteuer_ct", jetzt.stromsteuerCt());
                present.put("konzessionsabgabe_ct", jetzt.konzessionsabgabeCt());
                present.put("umlagen_ct", jetzt.umlagenCt());
                present.put("vertriebsaufschlag_ct", jetzt.vertriebsaufschlagCt());
                present.put("ust_pct", jetzt.ustPct());
                present.put("komponenten_stand", jetzt.komponentenStand());
                supplyPrices.upsert(siteId, TenantContext.get(), present);
                geaendert = true;
            }
        }
        return geaendert;
    }

    /** Wertgleich wie der Datenbank-Trigger (NUMERIC-Vergleich), nicht {@code BigDecimal.equals} (Skala). */
    private static boolean gleich(BigDecimal a, BigDecimal b) {
        if (a == null || b == null) {
            return a == b;
        }
        return a.compareTo(b) == 0;
    }

    /** Die Fassung, die GENAU JETZT gilt - alle Felder, die {@code site}/{@code site_supply_price} spiegeln. */
    private record JetzigeFassung(
            String tarifArt, BigDecimal tarifParamCtKwh, boolean preisblatt,
            BigDecimal netzentgeltArbeitspreisCt, BigDecimal stromsteuerCt, BigDecimal konzessionsabgabeCt,
            BigDecimal umlagenCt, BigDecimal vertriebsaufschlagCt, BigDecimal ustPct, LocalDate komponentenStand,
            BigDecimal einspeiseverguetungCtKwh, Boolean inbetriebnahmeAbSolarspitzengesetz,
            boolean modul3, String modul3Eigen) {
    }

    private JetzigeFassung jetzigeFassung(UUID siteId) {
        List<JetzigeFassung> rows = jdbc.query(
                "SELECT tarif_art, tarif_param_ct_kwh, preisblatt, netzentgelt_arbeitspreis_ct, stromsteuer_ct,"
                        + " konzessionsabgabe_ct, umlagen_ct, vertriebsaufschlag_ct, ust_pct, komponenten_stand,"
                        + " einspeiseverguetung_ct_kwh, inbetriebnahme_ab_solarspitzengesetz,"
                        + " modul3, modul3_eigen::text AS modul3_eigen"
                        + " FROM anlage_preiszeitraum WHERE site_id = ? AND von <= now() AND bis > now()",
                (rs, i) -> new JetzigeFassung(
                        rs.getString("tarif_art"), rs.getBigDecimal("tarif_param_ct_kwh"), rs.getBoolean("preisblatt"),
                        rs.getBigDecimal("netzentgelt_arbeitspreis_ct"), rs.getBigDecimal("stromsteuer_ct"),
                        rs.getBigDecimal("konzessionsabgabe_ct"), rs.getBigDecimal("umlagen_ct"),
                        rs.getBigDecimal("vertriebsaufschlag_ct"), rs.getBigDecimal("ust_pct"),
                        rs.getObject("komponenten_stand", LocalDate.class),
                        rs.getBigDecimal("einspeiseverguetung_ct_kwh"),
                        rs.getObject("inbetriebnahme_ab_solarspitzengesetz", Boolean.class),
                        rs.getBoolean("modul3"), rs.getString("modul3_eigen")),
                siteId);
        return rows.isEmpty() ? null : rows.get(0);
    }
}
