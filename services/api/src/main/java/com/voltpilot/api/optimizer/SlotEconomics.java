package com.voltpilot.api.optimizer;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Pure per-slot economics of a persisted optimizer plan - the read-side twin
 * of services/optimization {@code voltpilot_optimization/pricing.py} (P1
 * asymmetric import/export pricing) used by the admin "why" view. Everything
 * here is deterministic math over plain values; the service feeds it the
 * site's master data, the plan's slots and the Monatsmarktwert rows.
 *
 * <p><b>Consistency rule:</b> the import/export formulas mirror pricing.py
 * BYTE-FOR-BYTE in semantics (tarif_art branching, dynamic Marktprämie with
 * the §51 suspension, feste Vergütung incl. §51a and expiry, the merchant-mode
 * Ausschließlichkeitsprinzip guard, every missing datum degrading to bare
 * spot) - so the numbers shown ARE what the solver optimized against, not a
 * reporting-side reinterpretation. Where a value genuinely cannot be computed
 * (no spot price persisted for the slot), the result is {@code null}, never a
 * fabricated 0 (the platform's null-vs-zero discipline).
 *
 * <p>Units: the persisted {@code schedule.price_eur_mwh} is spot EUR/MWh; all
 * outputs are ct/kWh (EUR/MWh / 10).
 */
public final class SlotEconomics {

    /** Battery deadband mirroring frontend/portal src/schedule.ts SLOT_DEADBAND_KW. */
    public static final double SLOT_DEADBAND_KW = 0.05;
    /** Curtailment deadband mirroring schedule.ts CURTAIL_DEADBAND_KW. */
    public static final double CURTAIL_DEADBAND_KW = 0.01;

    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    /** One month's Monatsmarktwert Solar (the monthly_market_value row). */
    public record MarketValue(double ctKwh, boolean provisional) {
    }

    /**
     * One confirmed PV {@code register_einheit} feeding the §24 Abs. 3 EEG
     * per-unit blend (S4, vp-mastr-mehrere-einheiten-konzept §5.2): its own
     * kWp and commissioning date. {@code commissionedOn == null} is a Lücke
     * (report §5.2) - that unit's share floats at bare spot, exactly like a
     * plant without a date. The Python twin is pricing.py's {@code PvEinheit}.
     */
    public record UnitPv(double kwp, LocalDate commissionedOn) {
    }

    /**
     * One site's structured supply-price sheet (the {@code site_supply_price}
     * row - the pricing.py {@code SupplyPriceComponents} twin): volumetric
     * Bezugspreis components in ct/kWh NETTO, all nullable (NULL = unknown,
     * contributes 0); {@code ustPct} is the multiplicative USt on everything
     * incl. the spot share (household 19, C&I with Vorsteuer-Abzug 0).
     */
    public record SupplyPrice(
            Double netzentgeltArbeitspreisCt,
            Double stromsteuerCt,
            Double konzessionsabgabeCt,
            Double umlagenCt,
            Double vertriebsaufschlagCt,
            double ustPct) {

        /** Σ of the maintained (non-null) components, ct netto. */
        public double componentsCtKwh() {
            double sum = 0.0;
            for (Double c : new Double[] {netzentgeltArbeitspreisCt, stromsteuerCt,
                    konzessionsabgabeCt, umlagenCt, vertriebsaufschlagCt}) {
                if (c != null) {
                    sum += c;
                }
            }
            return sum;
        }

        /**
         * Whether at least one component is maintained - the load-bearing
         * activation gate (mirrors pricing.py {@code has_components}): a
         * degenerate all-NULL row behaves exactly like NO row, so only an
         * explicitly maintained sheet activates the structured composition.
         */
        public boolean hasComponents() {
            return netzentgeltArbeitspreisCt != null || stromsteuerCt != null
                    || konzessionsabgabeCt != null || umlagenCt != null
                    || vertriebsaufschlagCt != null;
        }
    }

    /**
     * The researched household default set (pricing.py
     * {@code DEFAULT_SUPPLY_COMPONENTS}, report vp-nacht-bezug-e7 Teil 2):
     * only ever applied behind the {@code OPTIMIZER_DEFAULT_SUPPLY_COMPONENTS}
     * flag mirrored from the optimizer env - keep both sides in sync.
     */
    public static final SupplyPrice DEFAULT_SUPPLY_PRICE =
            new SupplyPrice(7.6, 2.05, 1.59, 2.946, 1.5, 19.0);

    /**
     * The pricing-relevant site master data (the SiteTariff twin). Battery
     * fields are null for battery-less sites - stored-energy values are then
     * honestly absent. {@code roundtripEfficiency} is the 0..1 fraction
     * (defaulted to 0.92 when the asset column is NULL, mirroring
     * inputs.load_battery_sites); {@code wearCostCtPerKwh} is the EFFECTIVE
     * per-cycle rate (asset override or platform default).
     * {@code supplyPrice} is the site's structured supply-price sheet (null =
     * no {@code site_supply_price} row = the legacy import model).
     * {@code einspeiseverguetungCtKwh} is the customer-STATED feste
     * Einspeisevergütung ({@code site.einspeiseverguetung_ct_kwh}, null = no
     * statement): a layer ABOVE the EEG schedule, see
     * {@link #exportValueCtKwh(Double, Instant)}.
     * {@code inbetriebnahmeAbSolarspitzengesetz} is the customer's answer
     * "in Betrieb ab dem 25.02.2025?" ({@code site.inbetriebnahme_ab_solarspitzengesetz},
     * null = not given) - it decides §51a ONLY while {@code pvCommissionedOn}
     * is unknown; a commissioning date always wins.
     */
    public record SiteEconomics(
            String plantKind,
            boolean netzladenErlaubt,
            String tarifArt,
            Double tarifParamCtKwh,
            Double anzulegenderWertCtKwh,
            LocalDate pvCommissionedOn,
            Double pvCapacityKwp,
            Double einspeiseverguetungCtKwh,
            Boolean inbetriebnahmeAbSolarspitzengesetz,
            Double roundtripEfficiency,
            Double wearCostCtPerKwh,
            SupplyPrice supplyPrice) {
    }

    private final SiteEconomics site;
    private final EegRates eegRates;
    private final Map<LocalDate, MarketValue> marketValuesByMonth;
    private final boolean defaultSupplyComponents;
    /** Zuschlag des zeitabhängigen Netzentgelts (ct/kWh inkl. USt) je Viertelstundenbeginn; ohne Wahl leer. */
    private Map<Instant, Double> netzentgeltAufschlagCt = Map.of();

    public SlotEconomics(SiteEconomics site, EegRates eegRates,
            Map<LocalDate, MarketValue> marketValuesByMonth) {
        this(site, eegRates, marketValuesByMonth, false);
    }

    /**
     * @param defaultSupplyComponents the mirrored
     *     {@code OPTIMIZER_DEFAULT_SUPPLY_COMPONENTS} flag: whether the
     *     researched default component set stands in for a missing sheet on
     *     {@code dynamisch}-without-Aufschlag / {@code ohne} sites (default
     *     OFF - captain decision pending).
     */
    public SlotEconomics(SiteEconomics site, EegRates eegRates,
            Map<LocalDate, MarketValue> marketValuesByMonth,
            boolean defaultSupplyComponents) {
        this.site = site;
        this.eegRates = eegRates;
        this.marketValuesByMonth = marketValuesByMonth;
        this.defaultSupplyComponents = defaultSupplyComponents;
    }

    /**
     * What one imported kWh really costs the site in this slot (ct/kWh), per
     * its supply tariff - mirrors pricing.py {@code import_prices} branch for
     * branch (report vp-nacht-bezug-e7 §3.1): {@code fest} = the flat all-in
     * retail price, UNCHANGED (a maintained sheet is ignored - nothing is
     * double-counted); {@code dynamisch}/{@code ohne} with a maintained sheet
     * = {@code (spot + Σ Komponenten netto) × (1 + USt)} - the USt factor
     * covers the spot share too; {@code dynamisch} without a sheet = the
     * legacy spot + Aufschlag; no sheet and no Aufschlag = bare spot, or the
     * researched default set when the mirrored flag is on. Null when the slot
     * has no persisted spot price (except the flat tariff, which needs none).
     */
    public Double importPriceCtKwh(Double spotEurMwh) {
        boolean maintained = site.supplyPrice() != null && site.supplyPrice().hasComponents();
        if ("fest".equals(site.tarifArt()) && site.tarifParamCtKwh() != null) {
            return site.tarifParamCtKwh();
        }
        boolean structured = "dynamisch".equals(site.tarifArt())
                || "ohne".equals(site.tarifArt());
        if (structured && maintained) {
            return structuredImportCtKwh(site.supplyPrice(), spotEurMwh);
        }
        if ("dynamisch".equals(site.tarifArt()) && site.tarifParamCtKwh() != null) {
            return spotEurMwh == null ? null : spotEurMwh / 10.0 + site.tarifParamCtKwh();
        }
        if (structured && defaultSupplyComponents) {
            return structuredImportCtKwh(DEFAULT_SUPPLY_PRICE, spotEurMwh);
        }
        return spotCt(spotEurMwh);
    }

    /**
     * Dieselbe Rechnung mit dem zeitabhängigen Netzentgelt (§ 14a Modul 3) der Anlage. Die Werte kommen aus der
     * Datenbankfunktion, die auch {@link #importPriceCtSql} rechnet: eine zweite Java-Fassung gäbe es sonst nur, um
     * davon abweichen zu können.
     */
    public SlotEconomics mitNetzentgelt(Map<Instant, Double> aufschlagCtJeViertelstunde) {
        SlotEconomics copy = new SlotEconomics(site, eegRates, marketValuesByMonth, defaultSupplyComponents);
        copy.netzentgeltAufschlagCt = aufschlagCtJeViertelstunde;
        return copy;
    }

    /** Bezugspreis der Viertelstunde, in der {@code slotStart} liegt, samt ihrer Netzentgelt-Stufe. */
    public Double importPriceCtKwh(Double spotEurMwh, Instant slotStart) {
        Double tarif = importPriceCtKwh(spotEurMwh);
        if (tarif == null) {
            return null;
        }
        long second = slotStart.getEpochSecond();
        return tarif + netzentgeltAufschlagCt.getOrDefault(
                Instant.ofEpochSecond(second - Math.floorMod(second, 900L)), 0.0);
    }

    /**
     * Which rule sets this site's import price, for the admin diagnostics echo
     * (report vp-nacht-bezug-e7 Stufe 2) - branch-for-branch identical to
     * {@link #importPriceCtKwh(Double)}:
     * <ul>
     *   <li>{@code fest} - the flat all-in retail price (a maintained sheet is
     *       ignored: "fest gewinnt");</li>
     *   <li>{@code preisblatt} - the maintained {@code site_supply_price}
     *       components (the structured composition is active);</li>
     *   <li>{@code sammelaufschlag} - the legacy single {@code dynamisch}
     *       Aufschlag on spot;</li>
     *   <li>{@code default-flag} - the researched default component set stands
     *       in behind {@code OPTIMIZER_DEFAULT_SUPPLY_COMPONENTS};</li>
     *   <li>{@code spot} - bare spot (the un-maintained {@code ohne}/
     *       {@code dynamisch}-without-Aufschlag default - the dangerous one the
     *       report is about).</li>
     * </ul>
     */
    public String importPriceSource() {
        boolean maintained = site.supplyPrice() != null && site.supplyPrice().hasComponents();
        if ("fest".equals(site.tarifArt()) && site.tarifParamCtKwh() != null) {
            return "fest";
        }
        boolean structured = "dynamisch".equals(site.tarifArt())
                || "ohne".equals(site.tarifArt());
        if (structured && maintained) {
            return "preisblatt";
        }
        if ("dynamisch".equals(site.tarifArt()) && site.tarifParamCtKwh() != null) {
            return "sammelaufschlag";
        }
        if (structured && defaultSupplyComponents) {
            return "default-flag";
        }
        return "spot";
    }

    /** {@code (spot + Σ Komponenten netto) × (1 + USt)}, in ct/kWh. */
    private static Double structuredImportCtKwh(SupplyPrice supply, Double spotEurMwh) {
        if (spotEurMwh == null) {
            return null;
        }
        return (spotEurMwh / 10.0 + supply.componentsCtKwh()) * (1.0 + supply.ustPct() / 100.0);
    }

    // ---- SQL twins (the read-side aggregates' ONE price truth) --------------
    //
    // The Earnings/History aggregates value MILLIONS of 15-min slots in SQL, so
    // the import-price composition exists once more as a generated SQL fragment
    // - generated HERE, next to importPriceCtKwh, so both renderings of the
    // rule live in one file and change together (Stufe 3 of the
    // vp-nacht-bezug-e7 report: display and steering tell the SAME math).
    // Branch order and semantics MUST stay identical to importPriceCtKwh();
    // the equivalence is pinned vector-for-vector against real Postgres by
    // PortalApiTest.importPriceSqlMatchesTheSlotEconomicsCompositionVectors.

    // ---- The price basis of a slot: its Preisfassung (vp-tarif-ab-tag) ------
    //
    // Tariff, Preisblatt and customer-stated Einspeisevergütung are valid from a
    // DAY (V20261126223000__anlage_preisfassung.sql): every fragment below reads
    // them from the alias {@code pf}, a row of the view {@code anlage_preiszeitraum}
    // (the Fassung as a half-open interval [von, bis)). A query that values PAST
    // energy joins the Fassung of the slot ({@link #preisFassungJoinSql}); a
    // query about the CURRENT state (labels, today's configuration) joins
    // today's ({@link #heutigePreisFassungJoinSql}). The Fassung rows are
    // complete (one row per site and interval, every site has its founding
    // Fassung), so both are inner joins that never fan a slot out.

    /** The alias every price fragment of this class reads the price basis from. */
    public static final String PREISFASSUNG_ALIAS = "pf";

    /**
     * {@code JOIN} of the Preisfassung that is valid at {@code slotExpr} (a
     * timestamptz) for the site {@code siteIdExpr}, as alias {@code pf}: the
     * rate valid when the energy flowed, never today's.
     */
    public static String preisFassungJoinSql(String siteIdExpr, String slotExpr) {
        return "JOIN anlage_preiszeitraum pf ON pf.site_id = " + siteIdExpr
                + " AND " + slotExpr + " >= pf.von AND " + slotExpr + " < pf.bis ";
    }

    /**
     * {@code JOIN} of TODAY's Preisfassung of the site as alias {@code pf} -
     * for site-level labels and the current configuration, which equal
     * {@code site} / {@code site_supply_price}. Since vp-anlage-s4 a Fassung
     * CAN start after today (a change entered for a future day, not yet
     * delivered to {@code site} by {@code PreisfassungZustellungLaeufer}), so
     * this is no longer simply "the open-ended one" - it is
     * {@link #preisFassungJoinSql} evaluated at {@code now()}, the same
     * as-of-timestamp join every other reader uses.
     */
    public static String heutigePreisFassungJoinSql(String siteIdExpr) {
        return preisFassungJoinSql(siteIdExpr, "now()");
    }

    /** The maintained-sheet gate in SQL (SupplyPrice.hasComponents twin). */
    private static final String SQL_SHEET_MAINTAINED =
            "(pf.netzentgelt_arbeitspreis_ct IS NOT NULL OR pf.stromsteuer_ct IS NOT NULL"
                    + " OR pf.konzessionsabgabe_ct IS NOT NULL OR pf.umlagen_ct IS NOT NULL"
                    + " OR pf.vertriebsaufschlag_ct IS NOT NULL)";

    /** Σ of the maintained components in SQL (componentsCtKwh twin). */
    private static final String SQL_SHEET_COMPONENTS_CT =
            "(COALESCE(pf.netzentgelt_arbeitspreis_ct, 0) + COALESCE(pf.stromsteuer_ct, 0)"
                    + " + COALESCE(pf.konzessionsabgabe_ct, 0) + COALESCE(pf.umlagen_ct, 0)"
                    + " + COALESCE(pf.vertriebsaufschlag_ct, 0))";

    /**
     * The SQL twin of {@link #importPriceCtKwh(Double)}: a ct/kWh expression
     * over a query that joins the slot's Preisfassung as {@code pf}
     * ({@link #preisFassungJoinSql}: tariff and Preisblatt valid at the slot);
     * {@code slotStartExpr} is the slot's start (timestamptz, never NULL),
     * {@code spotEurMwhExpr} is the slot's day-ahead price expression in
     * EUR/MWh (NULL propagates to NULL, exactly like the Java twin - except
     * the flat {@code fest} tariff, which needs no spot). The
     * {@code defaultSupplyComponents} flag is folded in at query-build time
     * from the SAME mirrored {@code OPTIMIZER_DEFAULT_SUPPLY_COMPONENTS}
     * property the diagnostics view reads, its numbers taken from
     * {@link #DEFAULT_SUPPLY_PRICE} - flag semantics are identical for the
     * solver, the diagnostics and the earnings/history aggregates.
     */
    public static String importPriceCtSql(String spotEurMwhExpr, String slotStartExpr,
            boolean defaultSupplyComponents) {
        String spotCt = "(" + spotEurMwhExpr + " / 10.0)";
        StringBuilder sql = new StringBuilder("(CASE")
                .append(" WHEN pf.tarif_art = 'fest' AND pf.tarif_param_ct_kwh IS NOT NULL")
                .append(" THEN pf.tarif_param_ct_kwh")
                .append(" WHEN pf.tarif_art IN ('dynamisch', 'ohne') AND ").append(SQL_SHEET_MAINTAINED)
                .append(" THEN (").append(spotCt).append(" + ").append(SQL_SHEET_COMPONENTS_CT)
                .append(") * (1 + pf.ust_pct / 100.0)")
                .append(" WHEN pf.tarif_art = 'dynamisch' AND pf.tarif_param_ct_kwh IS NOT NULL")
                .append(" THEN ").append(spotCt).append(" + pf.tarif_param_ct_kwh");
        if (defaultSupplyComponents) {
            sql.append(" WHEN pf.tarif_art IN ('dynamisch', 'ohne')")
                    .append(" THEN (").append(spotCt).append(" + ")
                    .append(DEFAULT_SUPPLY_PRICE.componentsCtKwh()).append(") * ")
                    .append(1.0 + DEFAULT_SUPPLY_PRICE.ustPct() / 100.0);
        }
        sql.append(" ELSE ").append(spotCt).append(" END");
        // Das Netzentgelt nach Uhrzeit kommt auf jeden Tarif obendrauf, auch auf den festen.
        sql.append(" + CASE WHEN pf.modul3 THEN netz_modul3_aufschlag_ct(pf.modul3_netzbetreiber_id,")
                .append(" pf.modul3_eigen, COALESCE(pf.ust_pct, 19), ").append(slotStartExpr).append(") ELSE 0 END)");
        return sql.toString();
    }

    /**
     * SQL boolean: does {@link #importPriceCtSql} value this site's import
     * beyond bare spot (i.e. did any tariff/sheet/default branch engage)?
     * Same aliases and branch conditions as the price expression - drives the
     * honest "bewertet zu Ihrem Stromtarif" vs "zu Börsenpreisen" labeling
     * (a bare {@code tarif_art} echo cannot tell an {@code ohne} site with a
     * maintained Preisblatt from one without).
     */
    public static String tarifPricedSql(boolean defaultSupplyComponents) {
        String structured = defaultSupplyComponents
                ? "pf.tarif_art IN ('dynamisch', 'ohne')"
                : "pf.tarif_art IN ('dynamisch', 'ohne') AND " + SQL_SHEET_MAINTAINED;
        return "((pf.tarif_art = 'fest' AND pf.tarif_param_ct_kwh IS NOT NULL)"
                + " OR (" + structured + ")"
                + " OR (pf.tarif_art = 'dynamisch' AND pf.tarif_param_ct_kwh IS NOT NULL))";
    }

    /**
     * What one exported kWh really earns in this slot (ct/kWh), per the
     * plant's remuneration: Direktvermarktung = spot + dynamic Marktprämie
     * ({@code max(anzulegender Wert - Monatsmarktwert, 0)}, suspended at
     * negative spot, only when the month's value is known); Eigenverbrauch =
     * the feste Vergütung (flat; §51a zeroes it at negative spot for plants
     * commissioned on/after 2025-02-25; expired/unknown commissioning = bare
     * spot); merchant mode ({@code netzladen_erlaubt}) = bare spot regardless
     * (Ausschließlichkeitsprinzip - mirrors pricing.py's guard).
     *
     * <p>A customer-STATED rate ({@link SiteEconomics#einspeiseverguetungCtKwh})
     * is a layer above the EEG schedule, never a change to it: on an
     * Eigenverbrauch plant it replaces the derived rate AND the 20-year end (the
     * statement is what the customer gets today, so it needs no commissioning
     * date either); §51a keeps hanging on the commissioning date - and, while
     * that date is unknown, on the customer's answer "in Betrieb ab dem
     * 25.02.2025" ({@link #solarspitzengesetzGilt}). Merchant mode and
     * Direktvermarktung stay as they are: a statement only ever acts on an
     * Eigenverbrauch plant that may not grid-charge. The shared vectors
     * ({@code docs/contracts/einspeiseverguetung-vectors.json}) pin this
     * branch against pricing.py and {@link #exportValueCtSql}.
     */
    public Double exportValueCtKwh(Double spotEurMwh, Instant slotStart) {
        if (site.netzladenErlaubt()) {
            return spotCt(spotEurMwh);
        }
        if ("direktvermarktung".equals(site.plantKind())) {
            if (site.anzulegenderWertCtKwh() == null || spotEurMwh == null) {
                return spotCt(spotEurMwh);
            }
            MarketValue mv = marketValuesByMonth.get(berlinMonth(slotStart));
            if (mv == null || spotEurMwh < 0) {
                return spotEurMwh / 10.0;
            }
            return spotEurMwh / 10.0 + Math.max(site.anzulegenderWertCtKwh() - mv.ctKwh(), 0.0);
        }
        if ("eigenverbrauch".equals(site.plantKind())) {
            LocalDate commissioned = site.pvCommissionedOn();
            Double angegeben = site.einspeiseverguetungCtKwh();
            if (angegeben == null
                    && (commissioned == null || EegRates.remunerationExpired(commissioned, slotStart))) {
                return spotCt(spotEurMwh);
            }
            double rate = angegeben != null ? angegeben
                    : eegRates.festeVerguetungCtPerKwh(commissioned, site.pvCapacityKwp());
            if (solarspitzengesetzGilt(commissioned, site.inbetriebnahmeAbSolarspitzengesetz(),
                    site.pvCapacityKwp())) {
                if (spotEurMwh == null) {
                    return null; // §51a needs the spot sign - unknown = unknowable
                }
                return spotEurMwh >= 0 ? rate : 0.0;
            }
            return rate;
        }
        return spotCt(spotEurMwh);
    }

    /**
     * The §24 Abs. 3 EEG kWp-share blend across confirmed PV units (S4,
     * vp-mastr-mehrere-einheiten-konzept §5.2): {@code Wert = Σ (Anteil_i nach
     * kWp × Wert der Einheit_i)}. A {@code null}/empty {@code units}, a
     * merchant ({@code netzladenErlaubt}) or non-{@code eigenverbrauch} site,
     * or a non-positive total kWp all fall back to
     * {@link #exportValueCtKwh(Double, Instant)} UNCHANGED - the legacy
     * single-asset path, byte-identical for a site whose one confirmed unit
     * carries the SAME commissioning date/kWp as {@code site.pvCommissionedOn()}
     * /{@code site.pvCapacityKwp()} (its share is exactly 1.0, and
     * {@code 1.0 * x == x} in IEEE754 - every DB-backed caller feeds that
     * invariant, since {@code asset.pv_capacity_kwp} is kept as Σ
     * {@code register_einheit.leistung_kwp}, S1's {@code syncAssetPvSum}).
     *
     * <p>A customer-STATED rate ({@link SiteEconomics#einspeiseverguetungCtKwh})
     * still applies FLAT across every unit (report §5.2: "gilt für alle
     * Einheiten") - only its §51a suspension is evaluated per unit, from each
     * unit's own kWp/date (falling back to the site's
     * {@code inbetriebnahmeAbSolarspitzengesetz} answer for a unit without
     * one, exactly like the legacy branch). Otherwise each unit prices from
     * its OWN commissioning date and OWN kWp (tranche bands evaluated PER
     * UNIT - the § 24 Abs. 1 twelve-month pooling across siblings is a
     * documented, deliberate S4 simplification, see the PR body), floating at
     * bare spot once its OWN 20-year remuneration has ended or while its
     * commissioning date is unknown (report §5.2 Lücken). Mirrors pricing.py
     * {@code _feste_verguetung_values_per_unit}; the Python twin is the
     * authority. The SQL twin is {@link #exportValueCtSql}.
     */
    public Double exportValueCtKwh(List<UnitPv> units, Double spotEurMwh, Instant slotStart) {
        if (units == null || units.isEmpty() || site.netzladenErlaubt()
                || !"eigenverbrauch".equals(site.plantKind())) {
            return exportValueCtKwh(spotEurMwh, slotStart);
        }
        double totalKwp = 0.0;
        for (UnitPv unit : units) {
            totalKwp += unit.kwp();
        }
        if (totalKwp <= 0.0) {
            return exportValueCtKwh(spotEurMwh, slotStart);
        }
        Double angegeben = site.einspeiseverguetungCtKwh();
        double sum = 0.0;
        for (UnitPv unit : units) {
            Double unitValue;
            if (angegeben != null) {
                unitValue = suspendedToZero(angegeben, unit, spotEurMwh);
            } else if (unit.commissionedOn() == null
                    || EegRates.remunerationExpired(unit.commissionedOn(), slotStart)) {
                unitValue = spotCt(spotEurMwh);
            } else {
                double rate = eegRates.festeVerguetungCtPerKwh(unit.commissionedOn(), unit.kwp());
                unitValue = suspendedToZero(rate, unit, spotEurMwh);
            }
            if (unitValue == null) {
                return null; // §51a needs the spot sign - unknowable, like the single-unit path
            }
            sum += (unit.kwp() / totalKwp) * unitValue;
        }
        return sum;
    }

    /** {@code rate}, or 0 at negative spot, or {@code null} if unknowable - §51a
     * evaluated for ONE unit (its own kWp/date, falling back to the site's
     * answer without a date), the per-unit twin of the inline check in
     * {@link #exportValueCtKwh(Double, Instant)}. */
    private Double suspendedToZero(double rate, UnitPv unit, Double spotEurMwh) {
        if (!solarspitzengesetzGilt(unit.commissionedOn(),
                site.inbetriebnahmeAbSolarspitzengesetz(), unit.kwp())) {
            return rate;
        }
        if (spotEurMwh == null) {
            return null;
        }
        return spotEurMwh >= 0 ? rate : 0.0;
    }

    /**
     * Whether §51a EEG (Solarspitzengesetz: no remuneration in negative-price
     * slots) applies: by the commissioning date when it is known - always,
     * even when an older answer is still stored - else by the customer's
     * answer "in Betrieb ab dem 25.02.2025" (null = not given = no §51a).
     * §51 Abs. 2 Nr. 1 EEG carves out plants under
     * {@link EegRates#SOLARSPITZENGESETZ_KLEINANLAGE_KWP} until their smart
     * meter year, which VoltPilot does not track yet (N1): an unknown or
     * sub-threshold capacity never suspends. Mirrors pricing.py
     * {@code _solarspitzengesetz_gilt}.
     */
    public static boolean solarspitzengesetzGilt(
            LocalDate commissionedOn, Boolean abSolarspitzengesetz, Double pvCapacityKwp) {
        if (pvCapacityKwp == null || pvCapacityKwp < EegRates.SOLARSPITZENGESETZ_KLEINANLAGE_KWP) {
            return false;
        }
        if (commissionedOn != null) {
            return !commissionedOn.isBefore(EegRates.SOLARSPITZENGESETZ_CUTOFF);
        }
        return Boolean.TRUE.equals(abSolarspitzengesetz);
    }

    /**
     * The SQL twin of {@link #exportValueCtKwh(Double, Instant)}: a ct/kWh
     * expression over a query that aliases the site row as {@code s}
     * ({@code plant_kind}, {@code netzladen_erlaubt},
     * {@code anzulegender_wert_ct_kwh}), the slot's Preisfassung as {@code pf}
     * ({@link #preisFassungJoinSql}: the stated Einspeisevergütung and the
     * §51a answer valid at the slot), the slot's Monatsmarktwert row as
     * {@code mv} ({@code mv.value_ct_kwh}, joined for the slot's Berlin month)
     * and the site's PRIMARY pv asset as {@code pv}
     * ({@code LEFT JOIN asset pv ON pv.site_id = s.id AND pv.type = 'pv' AND
     * pv.is_primary} - the MaStR columns {@code commissioned_on}/
     * {@code pv_capacity_kwp}). {@code spotEurMwhExpr} is the slot's day-ahead
     * price in EUR/MWh, {@code slotStartExpr} its start instant (a
     * {@code timestamptz} expression). Fixes audit finding B2
     * (vp-geldzahlen-audit-x7): before this twin the earnings valued EVERY
     * export at bare spot, while the optimizer planned an
     * {@code eigenverbrauch} plant's feed-in at its feste Vergütung.
     *
     * <p>Branch-for-branch the Java twin - feste Vergütung (via
     * {@link EegRates#festeVerguetungCtSql}) only below the 20-year expiry of
     * the SLOT's Berlin year, §51a zeroing at negative spot for plants
     * commissioned on/after {@link EegRates#SOLARSPITZENGESETZ_CUTOFF}, the
     * netzladen guard on the EEG branch, everything else at bare
     * spot - with ONE deliberate, documented deviation: <b>the
     * Direktvermarktung premium branch does NOT carry the Java twin's
     * netzladen-first guard.</b> The earnings have always credited the
     * Marktprämie to a {@code netzladen_erlaubt} DV site's metered export
     * (the {@code PREMIUM_ELIGIBLE} rule), and B2's fix contract is that DV
     * sites stay byte-identical; re-gating them here would silently change
     * live DV numbers. The lockstep test pins the agreement vector-for-vector
     * AND this deviation by name
     * ({@code PortalApiTest.exportValueSqlMatchesTheSlotEconomicsCompositionVectors}).
     *
     * <p>The customer-stated rate {@code pf.einspeiseverguetung_ct_kwh} enters
     * exactly like in the Java twin: it wins over the schedule lookup
     * ({@code COALESCE}) and opens the fixed branch without a commissioning
     * date and past the 20-year end, while §51a stays on the commissioning
     * date - or, without one, on {@code pf.inbetriebnahme_ab_solarspitzengesetz}
     * (the shared vectors of {@code einspeiseverguetung-vectors.json}).
     *
     * <p><b>S4 (vp-mastr-mehrere-einheiten-konzept §5.2).</b> When the site is
     * {@code eigenverbrauch} and may not grid-charge, has no customer-stated
     * rate, has AT LEAST ONE confirmed PV {@code register_einheit}, and EVERY
     * confirmed PV unit carries a known {@code leistung_kwp} (the Lücken rule
     * - one incomplete unit falls the WHOLE site back to the legacy
     * {@code pv}-row formula below, never a guessed split), the fixed value is
     * the §24 Abs. 3 EEG kWp-share blend over those units instead: each unit
     * prices from its OWN {@code inbetriebnahme}/{@code leistung_kwp}
     * (tranche bands per unit, the twelve-month pooling across siblings is a
     * documented S4 simplification), floating at bare spot once its OWN
     * 20-year end has passed or while its OWN date is unknown - a customer-
     * stated rate still applies flat across every unit, only its §51a
     * suspension staying per unit. Mirrors
     * {@link #exportValueCtKwh(List, Double, Instant)} /
     * pricing.py {@code _feste_verguetung_values_per_unit} byte for byte; a
     * site with exactly one confirmed, complete unit reduces to the legacy
     * formula below EXACTLY (its NUMERIC share is {@code x / x = 1}, exact,
     * never a float rounding).
     */
    public static String exportValueCtSql(String spotEurMwhExpr, String slotStartExpr,
            EegRates eegRates) {
        return exportValueCtSql(spotEurMwhExpr, slotStartExpr, eegRates, null);
    }

    /**
     * Die Teile von {@link #exportValueCtSql(String, String, EegRates)}, die nur von der ANLAGE abhängen, als Spalten
     * einer Zeile je Anlage (vp-perf3-server H3) - statt sie in jeder Viertelstunde neu zu rechnen bzw. zu lesen. Die
     * Zeile baut {@link #vorabSpaltenSql}/{@link #vorabEinheitenJoinSql} über die Aliase {@code s} und {@code pv};
     * {@link #vorab(String)} nennt ihre Spalten.
     *
     * @param festePvCt die feste Vergütung aus der Tranchen-Tabelle über das primäre PV-Asset
     * @param mehrereEinheitenBereit ob der S4-Mischsatz über die Registereinheiten greifen kann
     * @param einheitenQuelle die bestätigten PV-Einheiten der Anlage als Relation {@code re} mit den Spalten
     *     {@code leistung_kwp}, {@code inbetriebnahme} und {@code feste_ct}, dazu {@code total} mit {@code kwp}
     *     (ihre Summe) - an Stelle der Lesung aus {@code register_einheit}
     */
    public record Vorab(String festePvCt, String mehrereEinheitenBereit, String einheitenQuelle) {}

    /** Die Spalten von {@link Vorab} in der Zeile je Anlage mit dem Alias {@code anlage}. */
    public static Vorab vorab(String anlage) {
        return new Vorab(anlage + ".vorab_feste_pv_ct", anlage + ".vorab_mehrere_bereit",
                "unnest(" + anlage + ".vorab_e_leistung_kwp, " + anlage + ".vorab_e_inbetriebnahme, "
                        + anlage + ".vorab_e_feste_ct) AS re(leistung_kwp, inbetriebnahme, feste_ct),"
                        + " (SELECT " + anlage + ".vorab_e_kwp AS kwp) total");
    }

    /**
     * Die Spalten der Zeile je Anlage für {@link #vorab(String)} - über die Aliase {@code s} (Anlage), {@code pv}
     * (primäres PV-Asset, LEFT JOIN) und {@code e} ({@link #vorabEinheitenJoinSql}). Jede Spalte ist der Ausdruck,
     * der inline in {@link #exportValueCtSql(String, String, EegRates)} steht.
     */
    public static String vorabSpaltenSql(EegRates eegRates) {
        return eegRates.festeVerguetungCtSql("pv.commissioned_on", "pv.pv_capacity_kwp") + " AS vorab_feste_pv_ct, "
                + mehrereEinheitenBereitSql() + " AS vorab_mehrere_bereit, "
                + "e.leistung_kwp AS vorab_e_leistung_kwp, e.inbetriebnahme AS vorab_e_inbetriebnahme, "
                + "e.feste_ct AS vorab_e_feste_ct, e.kwp AS vorab_e_kwp";
    }

    /**
     * Die bestätigten PV-Einheiten der Anlage {@code s} als Arrays (Alias {@code e}) - dieselben Zeilen und dieselbe
     * Summe wie die Lesung im Mischsatz, je Einheit ihre feste Vergütung aus der Tranchen-Tabelle. Ohne Einheit sind
     * die Arrays leer ({@code NULL}); der Mischsatz greift dann ohnehin nicht ({@link #mehrereEinheitenBereitSql}).
     */
    public static String vorabEinheitenJoinSql(EegRates eegRates) {
        return "LEFT JOIN LATERAL (SELECT array_agg(re.leistung_kwp ORDER BY re.id) AS leistung_kwp,"
                + " array_agg(re.inbetriebnahme ORDER BY re.id) AS inbetriebnahme,"
                + " array_agg(" + eegRates.festeVerguetungCtSql("re.inbetriebnahme", "re.leistung_kwp")
                + " ORDER BY re.id) AS feste_ct, sum(re.leistung_kwp) AS kwp"
                + " FROM register_einheit re WHERE re.site_id = s.id AND re.art = 'pv' AND re.bestaetigt_am IS NOT NULL) e"
                + " ON true ";
    }

    /**
     * Ob der S4-Mischsatz über die Registereinheiten greifen kann (Alias {@code s}): mindestens eine bestätigte
     * PV-Einheit, jede mit bekannter Leistung - nur die Anlage zählt.
     */
    public static String mehrereEinheitenBereitSql() {
        return "(EXISTS (SELECT 1 FROM register_einheit re0 WHERE re0.site_id = s.id"
                + "   AND re0.art = 'pv' AND re0.bestaetigt_am IS NOT NULL)"
                + " AND NOT EXISTS (SELECT 1 FROM register_einheit re1 WHERE re1.site_id = s.id"
                + "   AND re1.art = 'pv' AND re1.bestaetigt_am IS NOT NULL AND re1.leistung_kwp IS NULL))";
    }

    /**
     * Wie {@link #exportValueCtSql(String, String, EegRates)}; mit {@code vorab} stehen an Stelle der Teile, die nur
     * von der Anlage abhängen, die Spalten, in denen der Aufrufer sie je Anlage EINMAL gerechnet hat
     * ({@link #vorab(String)}). Sonst dieselbe Komposition, Ausdruck für Ausdruck - die Erlös-Abfragen sparen so die
     * Tranchen-Tabelle viermal im SQL-Text (Planung) und je Viertelstunde die Registereinheiten-Proben (Ausführung).
     * {@code null} = alles inline wie bisher, Zeichen für Zeichen.
     */
    public static String exportValueCtSql(String spotEurMwhExpr, String slotStartExpr,
            EegRates eegRates, Vorab vorab) {
        String spotCt = "(" + spotEurMwhExpr + " / 10.0)";
        String yearExpr = "EXTRACT(YEAR FROM (" + slotStartExpr + " AT TIME ZONE 'Europe/Berlin'))";
        String rate = "COALESCE(pf.einspeiseverguetung_ct_kwh, "
                + (vorab == null ? eegRates.festeVerguetungCtSql("pv.commissioned_on", "pv.pv_capacity_kwp")
                        : vorab.festePvCt()) + ")";
        // The DV premium exactly as the earnings' PREMIUM_ELIGIBLE /
        // PREMIUM_RATE_CT pair applies it (incl. the per-slot §51 suspension);
        // 0 for every other plant kind, NULL-spot propagates to NULL via the
        // spot term next to it.
        String premiumCt = "(CASE WHEN s.plant_kind = 'direktvermarktung'"
                + " AND s.anzulegender_wert_ct_kwh IS NOT NULL"
                + " AND mv.value_ct_kwh IS NOT NULL AND " + spotEurMwhExpr + " >= 0"
                + " THEN GREATEST(s.anzulegender_wert_ct_kwh - mv.value_ct_kwh, 0)"
                + " ELSE 0 END)";
        // §51a needs the spot SIGN: with a NULL spot both comparisons are
        // unknown and the CASE yields NULL - the Java twin's "unknowable".
        // Whether §51a applies at all is solarspitzengesetzGilt in SQL: the
        // commissioning date when known, else the customer's answer (a NULL
        // date comparison is unknown, so only an explicit TRUE answer counts)
        // - AND ONLY for plants at/above SOLARSPITZENGESETZ_KLEINANLAGE_KWP
        // (§51 Abs. 2 Nr. 1 EEG's smart-meter-year carve-out for smaller
        // plants, not yet tracked - N1); an unknown pv_capacity_kwp makes the
        // AND unknown too, so it never suspends, same as the Java twin.
        String s51aAware = "(CASE WHEN (pv.pv_capacity_kwp >= "
                + EegRates.SOLARSPITZENGESETZ_KLEINANLAGE_KWP
                + " AND (pv.commissioned_on >= DATE '" + EegRates.SOLARSPITZENGESETZ_CUTOFF + "'"
                + " OR (pv.commissioned_on IS NULL AND pf.inbetriebnahme_ab_solarspitzengesetz)))"
                + " THEN (CASE WHEN " + spotEurMwhExpr + " >= 0 THEN " + rate
                + " WHEN " + spotEurMwhExpr + " < 0 THEN 0 END)"
                + " ELSE " + rate + " END)";
        String legacyValue = "(CASE WHEN " + eegFixedAppliesSql(yearExpr)
                + " THEN " + s51aAware + " ELSE " + spotCt + " + " + premiumCt + " END)";

        // S4 multi-unit blend - see the Javadoc above. Only ever substituted
        // for the eigenverbrauch/no-netzladen fixed branch, never for DV or
        // merchant mode (those keep legacyValue's ELSE untouched).
        String perUnitRate = vorab == null ? eegRates.festeVerguetungCtSql("re.inbetriebnahme", "re.leistung_kwp")
                : "re.feste_ct";
        String perUnitS51a = "(CASE WHEN (re.leistung_kwp >= "
                + EegRates.SOLARSPITZENGESETZ_KLEINANLAGE_KWP
                + " AND re.inbetriebnahme >= DATE '" + EegRates.SOLARSPITZENGESETZ_CUTOFF + "')"
                + " THEN (CASE WHEN " + spotEurMwhExpr + " >= 0 THEN " + perUnitRate
                + " WHEN " + spotEurMwhExpr + " < 0 THEN 0 END)"
                + " ELSE " + perUnitRate + " END)";
        // A customer-stated rate is flat across every unit (report §5.2); only
        // §51a's suspension still reads the unit's own date/kWp.
        String perUnitAngegeben = "(CASE WHEN (re.leistung_kwp >= "
                + EegRates.SOLARSPITZENGESETZ_KLEINANLAGE_KWP
                + " AND re.inbetriebnahme >= DATE '" + EegRates.SOLARSPITZENGESETZ_CUTOFF + "')"
                + " THEN (CASE WHEN " + spotEurMwhExpr + " >= 0 THEN pf.einspeiseverguetung_ct_kwh"
                + " WHEN " + spotEurMwhExpr + " < 0 THEN 0 END)"
                + " ELSE pf.einspeiseverguetung_ct_kwh END)";
        String perUnitValue = "(CASE WHEN pf.einspeiseverguetung_ct_kwh IS NOT NULL THEN " + perUnitAngegeben
                + " WHEN re.inbetriebnahme IS NULL OR " + yearExpr
                + " > EXTRACT(YEAR FROM re.inbetriebnahme) + 20 THEN " + spotCt
                + " ELSE " + perUnitS51a + " END)";
        // SUM() silently skips NULL rows - wrong here, since one unit's
        // unknowable §51a share (NULL spot) must make the WHOLE blend
        // unknowable (the null-vs-zero discipline, like the Java/SQL single-
        // unit twins), not quietly drop that unit's weight. bool_or(v IS
        // NULL) catches it before SUM ever runs.
        String einheiten = vorab != null ? vorab.einheitenQuelle()
                : "register_einheit re, (SELECT SUM(leistung_kwp) AS kwp FROM register_einheit"
                + "         WHERE site_id = s.id AND art = 'pv' AND bestaetigt_am IS NOT NULL) total"
                + "       WHERE re.site_id = s.id AND re.art = 'pv' AND re.bestaetigt_am IS NOT NULL";
        String multiUnitBlend = "(SELECT CASE WHEN bool_or(q.v IS NULL) THEN NULL ELSE SUM(q.w * q.v) END"
                + " FROM (SELECT (re.leistung_kwp / total.kwp) AS w, " + perUnitValue + " AS v"
                + "       FROM " + einheiten + ") q)";
        String readyMultiUnit = vorab == null ? mehrereEinheitenBereitSql() : vorab.mehrereEinheitenBereit();

        return "(CASE WHEN (s.plant_kind = 'eigenverbrauch' AND NOT s.netzladen_erlaubt) AND "
                + readyMultiUnit + " THEN " + multiUnitBlend
                + " ELSE " + legacyValue + " END)";
    }

    /**
     * SQL boolean: does {@link #exportValueCtSql} value this site's export at
     * a feste Einspeisevergütung (derived from the EEG or stated by the
     * customer, see {@link #exportVerguetungQuelleSql}) instead of bare spot -
     * the export-side sibling of {@link #tarifPricedSql} (same aliases
     * {@code s}, {@code pf} - today's Fassung - and {@code pv}), so the portal can say WHAT the
     * Einspeise-Erlös was valued with. Deliberately narrow: {@code false} for
     * Direktvermarktung (its spot + Marktprämie valuation is already explained
     * by the premium fields), and evaluated against TODAY's Berlin year (a
     * site-level label like {@code tarifPriced}; the per-slot expiry precision
     * stays in the money math itself).
     */
    public static String exportVerguetungPricedSql() {
        return eegFixedAppliesSql(TODAY_BERLIN_YEAR_SQL);
    }

    /**
     * WHERE the fixed export valuation of {@link #exportVerguetungPricedSql}
     * comes from, as SQL text: {@code 'angegeben'} (the customer-stated rate
     * {@code pf.einspeiseverguetung_ct_kwh}), {@code 'eeg'} (the rate derived
     * from the EEG schedule) or NULL (no fixed valuation - bare spot, or
     * Direktvermarktung). Same aliases and the same TODAY rule as its boolean
     * sibling, so the label can never name a source the money math did not
     * use; the portal says "Ihre angegebene" vs "Ihre gesetzliche
     * Einspeisevergütung" from it.
     */
    public static String exportVerguetungQuelleSql() {
        return "(CASE WHEN " + eegFixedAppliesSql(TODAY_BERLIN_YEAR_SQL)
                + " THEN (CASE WHEN pf.einspeiseverguetung_ct_kwh IS NOT NULL"
                + " THEN 'angegeben' ELSE 'eeg' END) END)";
    }

    /** Today's Berlin year - the site-level labels' expiry reference. */
    private static final String TODAY_BERLIN_YEAR_SQL =
            "EXTRACT(YEAR FROM now() AT TIME ZONE 'Europe/Berlin')";

    /**
     * When the feste-Vergütung branch applies at the given Berlin-year
     * expression: an {@code eigenverbrauch} plant that may NOT grid-charge
     * (the Ausschließlichkeitsprinzip guard, mirroring the Java twin's
     * netzladen-first rule), with either a customer-stated rate or a known
     * commissioning date whose 20-year remuneration has not expired
     * ({@link EegRates#remunerationExpired}).
     */
    private static String eegFixedAppliesSql(String atYearExpr) {
        return "(s.plant_kind = 'eigenverbrauch' AND NOT s.netzladen_erlaubt"
                + " AND (pf.einspeiseverguetung_ct_kwh IS NOT NULL"
                + " OR (pv.commissioned_on IS NOT NULL"
                + " AND " + atYearExpr + " <= EXTRACT(YEAR FROM pv.commissioned_on) + 20)))";
    }

    /**
     * The wear rate this slot's battery move actually spent (ct per kWh of
     * throughput), derived from the PERSISTED {@code schedule.wear_cost_eur} -
     * the real P2 objective term, not an estimate. Null for idle slots (no
     * throughput = no rate) and for pre-P2 rows (NULL column).
     */
    public static Double wearCostCtKwh(Double wearCostEur, Double batteryKw, double slotHours) {
        if (wearCostEur == null || batteryKw == null
                || Math.abs(batteryKw) <= SLOT_DEADBAND_KW) {
            return null;
        }
        double throughputKwh = Math.abs(batteryKw) * slotHours;
        return wearCostEur * 100.0 / throughputKwh;
    }

    /**
     * The approximate value of one kWh sitting in the battery at each slot
     * (ct/kWh): the best forward best-use price still reachable within the
     * horizon ({@code max(import, export)} over the remaining slots - avoided
     * import counts, like the P3 terminal value's best-use definition),
     * discounted by one-way efficiency and the pending discharge wear:
     * {@code eta * (maxForwardBestUse - wear/2)}, floored at 0.
     *
     * <p><b>An APPROXIMATION by design</b> (design report §4.2 option (b)): the
     * exact number is the MILP's SoC shadow price, which is not persisted. The
     * UI must label it as such. Null per slot when no forward slot has a
     * computable price, and null throughout for battery-less sites (no
     * efficiency/wear to discount with) - never a fake 0.
     */
    public List<Double> storedEnergyValuesCtKwh(List<Double> importCt, List<Double> exportCt) {
        int n = importCt.size();
        List<Double> values = new ArrayList<>(java.util.Collections.nCopies(n, (Double) null));
        if (site.roundtripEfficiency() == null || site.wearCostCtPerKwh() == null) {
            return values;
        }
        double eta = Math.sqrt(site.roundtripEfficiency());
        double wearEachWayCt = site.wearCostCtPerKwh() / 2.0;
        Double forwardBest = null;
        for (int i = n - 1; i >= 0; i--) {
            Double best = maxNullable(importCt.get(i), exportCt.get(i));
            forwardBest = maxNullable(forwardBest, best);
            if (forwardBest != null) {
                values.set(i, Math.max(0.0, eta * (forwardBest - wearEachWayCt)));
            }
        }
        return values;
    }

    /** Mirrors frontend/portal src/schedule.ts PV_SOURCE_DEADBAND_KW. */
    public static final double PV_SOURCE_DEADBAND_KW = 0.1;

    /**
     * What the slot does with the battery - the server-side twin of
     * frontend/portal src/schedule.ts {@code chargeKind} (same deadbands, same
     * energy-source-honest netzladen derivation): {@code solarladen} |
     * {@code netzladen} | {@code entladen} | {@code ruhe}.
     *
     * <p>PV-aware since FK3 (PV-bus semantics): an EEG site legitimately
     * charges solar WHILE the house imports its load, so a charging slot is
     * {@code netzladen} only when the charge EXCEEDS the slot's available PV
     * ({@code pv - curtail}) - the solver's own solar-only bound. Without a PV
     * value the old, coarser charging-while-importing rule applies.
     */
    public static String decisionLabel(Double batteryKw, Double gridKw, Double pvKw,
            Double curtailKw) {
        if (batteryKw == null || Math.abs(batteryKw) <= SLOT_DEADBAND_KW) {
            return "ruhe";
        }
        if (batteryKw < 0) {
            return "entladen";
        }
        // Grid energy can only flow INTO the battery while the slot net-imports.
        if (gridKw == null || gridKw <= SLOT_DEADBAND_KW) {
            return "solarladen";
        }
        if (pvKw == null) {
            return "netzladen"; // no PV data: the pre-pvKw fallback
        }
        double available = Math.max(pvKw - Math.max(curtailKw == null ? 0 : curtailKw, 0), 0);
        return batteryKw > available + PV_SOURCE_DEADBAND_KW ? "netzladen" : "solarladen";
    }

    /**
     * Below this the next-best margin is a TIE, not a decision (ct/kWh) - the
     * display precision of the stored-energy value, so a "Gleichstand" claim
     * is literally true at the accuracy shown. MUST mirror the optimizer's
     * {@code explain.NEXT_BEST_TIE_CT} and the portal's
     * {@code fahrplanWhy.NEXT_BEST_TIE_CT} - change all three together.
     */
    public static final double NEXT_BEST_TIE_CT = 0.05;

    /**
     * The optimizer's next-best vocabulary as the OPERATOR reads it
     * (Erklärbarkeit Stufe 1 §4.2 C; the customer twin lives in the portal's
     * {@code fahrplanWhy}). An unknown word yields {@code null} - a solver
     * that grows a new alternative must not make this side guess at it.
     */
    static String nextBestLabel(String nextBest) {
        if (nextBest == null) {
            return null;
        }
        return switch (nextBest) {
            case "decken" -> "Verbrauch aus dem Speicher decken";
            case "verkaufen" -> "Einspeisen";
            case "solar_speichern" -> "PV-Überschuss speichern";
            case "netzladen" -> "aus dem Netz laden";
            default -> null;
        };
    }

    /**
     * The rest branch's KNAPPHEIT clause (Erklärbarkeit Stufe 1): what the
     * resting slot rejected and by how much. It is the one thing the old
     * default sentence claimed and could not know - so it is stated ONLY from
     * the exported facts, and an exact tie is named a tie instead of being
     * dressed up as a decision. Null whenever a fact is missing or unknown.
     */
    static String nextBestClause(String nextBest, Double marginCt) {
        String label = nextBestLabel(nextBest);
        if (label == null || marginCt == null) {
            return null;
        }
        if (Math.abs(marginCt) <= NEXT_BEST_TIE_CT) {
            return String.format(Locale.GERMANY,
                    " Nächstbeste Option: %s - praktisch gleichwertig (±0,0 ct/kWh).", label);
        }
        return String.format(Locale.GERMANY,
                " Nächstbeste Option: %s (%.1f ct/kWh schlechter).", label, Math.abs(marginCt));
    }

    /**
     * ONE plain-German sentence explaining the slot's decision from its real
     * economics (the brief's "warum" ask). Composed from the already-computed
     * fields; degrades to a number-free sentence when a needed value is null
     * instead of inventing one.
     *
     * <p>Since Erklärbarkeit Stufe 1 the REST branch carries the exported
     * next-best facts when the run has them (§4.4: "der Admin darf technischer
     * formulieren, aber nie etwas ANDERES behaupten") - the same driver the
     * customer surface names, from the same columns.
     */
    public static String whyText(String label, Double batteryKw, Double gridKw,
            Double curtailKw, Double importCt, Double exportCt, Double storedCt) {
        return whyText(label, batteryKw, gridKw, curtailKw, importCt, exportCt, storedCt,
                null, null);
    }

    public static String whyText(String label, Double batteryKw, Double gridKw,
            Double curtailKw, Double importCt, Double exportCt, Double storedCt,
            String nextBest, Double nextBestMarginCt) {
        String base = switch (label) {
            case "entladen" -> {
                double kw = Math.abs(batteryKw != null ? batteryKw : 0);
                boolean exporting = gridKw != null && gridKw < -SLOT_DEADBAND_KW;
                if (exporting) {
                    yield exportCt != null && storedCt != null
                            ? String.format(Locale.GERMANY,
                                    "Entlädt %.1f kW und speist ein: Einspeisewert %.1f ct/kWh "
                                            + "liegt über dem Wert gespeicherter Energie (≈ %.1f ct/kWh).",
                                    kw, exportCt, storedCt)
                            : String.format(Locale.GERMANY, "Entlädt %.1f kW und speist ein.", kw);
                }
                yield importCt != null && storedCt != null
                        ? String.format(Locale.GERMANY,
                                "Entlädt %.1f kW für den Eigenverbrauch: vermiedener Netzbezug zu "
                                        + "%.1f ct/kWh liegt über dem Wert gespeicherter Energie (≈ %.1f ct/kWh).",
                                kw, importCt, storedCt)
                        : String.format(Locale.GERMANY,
                                "Entlädt %.1f kW für den Eigenverbrauch.", kw);
            }
            case "netzladen" -> importCt != null && storedCt != null
                    ? String.format(Locale.GERMANY,
                            "Lädt %.1f kW aus dem Netz: Bezug zu %.1f ct/kWh ist günstiger als der "
                                    + "spätere Wert der gespeicherten Energie (≈ %.1f ct/kWh nach "
                                    + "Verlusten und Verschleiß).",
                            batteryKw, importCt, storedCt)
                    : String.format(Locale.GERMANY, "Lädt %.1f kW aus dem Netz.", batteryKw);
            case "solarladen" -> {
                // PV-Bus (FK3): der Slot lädt PV, während das Haus aus dem
                // Netz bezieht - es gibt keinen Überschuss, und die Alternative
                // zur gespeicherten kWh ist der Netzbezug, nicht die Einspeisung
                // (K0 vp-wr-k0-plandaten, Herzogau 22.09. 16:30Z: „Überschuss"
                // bei Last 17,75 > PV 7,72 und „26,6 mehr wert als 41,8").
                if (gridKw != null && gridKw > SLOT_DEADBAND_KW) {
                    String head = String.format(Locale.GERMANY,
                            "Lädt %.1f kW PV in den Speicher, während das Haus %.1f kW aus dem "
                                    + "Netz bezieht",
                            batteryKw, gridKw);
                    // Der Vergleich wird nur behauptet, wenn er stimmt.
                    yield storedCt != null && importCt != null && storedCt > importCt
                            ? head + String.format(Locale.GERMANY,
                                    ": spätere Nutzung (≈ %.1f ct/kWh) ist mehr wert als der "
                                            + "Netzbezug zu %.1f ct/kWh.",
                                    storedCt, importCt)
                            : head + ".";
                }
                yield storedCt != null && exportCt != null && storedCt > exportCt
                        ? String.format(Locale.GERMANY,
                                "Speichert %.1f kW PV-Überschuss: spätere Nutzung (≈ %.1f ct/kWh) ist "
                                        + "mehr wert als sofortige Einspeisung zu %.1f ct/kWh.",
                                batteryKw, storedCt, exportCt)
                        : String.format(Locale.GERMANY, "Speichert %.1f kW PV-Überschuss.",
                                batteryKw);
            }
            // BEOBACHTEND, nicht kausal (Erklärbarkeit Stufe 0, Konzept
            // vp-warum-erklaerbar-e2 §3.2/§4.1 - der Betreiber-Blick übernimmt
            // dieselbe Entschärfung wie die Kundenfläche): Ruhe hat strukturell
            // mehrere Treiber (Spanne zu klein · Wert gespeicherter Energie über
            // jedem Nutzwert · exakter Gleichstand · voll · Reserve), und keiner
            // davon ist AUS DIESEM SLOT allein belegbar. Der frühere Satz
            // behauptete die Spannen-Ursache; am 17.08. war sie arithmetisch
            // richtig und kausal falsch. Genannt wird die Beobachtung plus die
            // eine Zahl, die wirklich vorliegt - ohne Kausal-Verknüpfung.
            default -> {
                String rest = storedCt != null
                        ? String.format(Locale.GERMANY,
                                "Speicher ruht: weder Laden noch Entladen eingeplant. "
                                        + "Wert gespeicherter Energie ≈ %.1f ct/kWh.",
                                storedCt)
                        : "Speicher ruht: weder Laden noch Entladen eingeplant.";
                String clause = nextBestClause(nextBest, nextBestMarginCt);
                yield clause == null ? rest : rest + clause;
            }
        };
        if (curtailKw != null && curtailKw > CURTAIL_DEADBAND_KW) {
            if (exportCt != null && exportCt < 0) {
                base += String.format(Locale.GERMANY,
                        " Drosselt %.1f kW PV: Einspeisung würde bei %.1f ct/kWh Geld kosten.",
                        curtailKw, exportCt);
            } else {
                base += String.format(Locale.GERMANY,
                        " Drosselt %.1f kW PV (Einspeisebegrenzung).", curtailKw);
            }
        }
        return base;
    }

    /** First day of the German calendar month containing the slot (the
     * monthly_market_value.month key - mirrors pricing.py berlin_month). */
    public static LocalDate berlinMonth(Instant at) {
        return at.atZone(BERLIN).toLocalDate().withDayOfMonth(1);
    }

    private static Double spotCt(Double spotEurMwh) {
        return spotEurMwh == null ? null : spotEurMwh / 10.0;
    }

    private static Double maxNullable(Double a, Double b) {
        if (a == null) {
            return b;
        }
        if (b == null) {
            return a;
        }
        return Math.max(a, b);
    }
}
