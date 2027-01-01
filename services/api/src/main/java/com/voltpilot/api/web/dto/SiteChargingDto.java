package com.voltpilot.api.web.dto;

import com.voltpilot.api.chargers.QuellenEcho;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Die Ladepunkt-Sicht EINER Anlage (Lastmanagement Stufe 3): das Budget, das
 * sich alle Säulen teilen, und je Säule ihre Stecker.
 *
 * <p>⚠ Jede Zahl und jeder deutsche Satz hierin stammt aus der BOX
 * ({@code internal/lastmgmt}) und wird nur weitergereicht. Zwei Renderings
 * desselben Urteils könnten es sonst verschieden sagen, und nur die Box kennt
 * die Zahlen dahinter - dieselbe Regel wie beim Einspeise-Wächter.
 *
 * <p>{@code budget == null} und eine leere Säulenliste sind der ehrliche
 * Zustand einer Anlage ohne Ladesäulen (oder mit einer älteren Box, die den
 * Block noch nicht sendet) - nie ein Budget von 0.
 */
public record SiteChargingDto(ChargingBudgetDto budget, List<ChargePointDto> chargers,
        List<ChargingBudgetDto> budgets) {

    /**
     * Das Standort-Budget. Alle {@code *Kw}-Felder sind NULLABLE: kein Messwert
     * ist NIE eine 0 (die drop-don't-fabricate-Regel des Hauses).
     */
    public record ChargingBudgetDto(UUID deviceId, boolean enabled, boolean controlEnabled,
            String controlNote, Double gridLimitKw, Double marginPct, Double minPowerKw,
            Double budgetKw, Double allocatedKw, Double reservedKw, Double measuredKw,
            Double siteLoadKw, Double siteGridKw, String budgetMode, String budgetNote,
            boolean budgetBlind, Double effLimitKw, Double safeDefaultKw, String safeDefaultNote,
            Boolean safeDefaultHolds, Double safeWorstCaseKw, Double maxHouseLoadKw,
            int connectorCount,
            // --- Stufe 4: die QUELLEN-Bahn (PV-Überschussladen) ---
            //
            // Sie ist die WIRTSCHAFTLICHE Wahl des Kunden und kann nur
            // VERENGEN, was der Anschluss ohnehin erlaubt. Beide Zahlen reisen,
            // damit eine Fläche sie ZUSAMMEN zeigen kann: eine Drosselung an
            // einem freien Anschluss läse sich sonst wie ein Defekt.
            String surplusPolicy, String storagePriority, boolean surplusActive,
            Double surplusKw, String surplusMode, String surplusNote, boolean surplusBlind,
            Double surplusTotalKw, Double surplusBatteryKw, Double sourceAllocatedKw,
            // --- Wo eine Saeule die Box anwaehlt ------------------------------
            //
            // Port und Pfad des OCPP-Servers. Die Adresse selbst kennt das
            // Portal seit D5 aus der Geraete-Zeile; diese zwei fehlten, also
            // musste der Anbinde-Assistent eine Vorgabe hinschreiben statt den
            // echten Endpunkt zu zeigen.
            //
            // ⚠ DREIWERTIG: null heisst "eine aeltere Box meldet es nicht" ODER
            // "der Server lauscht gerade nicht" - nie Port 0. Die Flaeche faellt
            // dann auf ihren ehrlichen Vorgabe-Satz zurueck.
            Integer ocppPort, String ocppUrlPath,
            Instant reportedAt,
            // --- „Sonne + Speicher" (06.10.2026) ------------------------------
            //
            // Was die BOX gerade aus der Untergrenze des Fahrplans macht. null
            // = eine aeltere Box, oder keine Saeule faehrt die Quelle.
            StorageReleaseDto storageRelease) {

        /** Das Budget ohne „Sonne + Speicher" (jeder Aufrufer vor 06.10.2026). */
        public ChargingBudgetDto(UUID deviceId, boolean enabled, boolean controlEnabled,
                String controlNote, Double gridLimitKw, Double marginPct, Double minPowerKw,
                Double budgetKw, Double allocatedKw, Double reservedKw, Double measuredKw,
                Double siteLoadKw, Double siteGridKw, String budgetMode, String budgetNote,
                boolean budgetBlind, Double effLimitKw, Double safeDefaultKw,
                String safeDefaultNote, Boolean safeDefaultHolds, Double safeWorstCaseKw,
                Double maxHouseLoadKw, int connectorCount, String surplusPolicy,
                String storagePriority, boolean surplusActive, Double surplusKw,
                String surplusMode, String surplusNote, boolean surplusBlind,
                Double surplusTotalKw, Double surplusBatteryKw, Double sourceAllocatedKw,
                Integer ocppPort, String ocppUrlPath, Instant reportedAt) {
            this(deviceId, enabled, controlEnabled, controlNote, gridLimitKw, marginPct,
                    minPowerKw, budgetKw, allocatedKw, reservedKw, measuredKw, siteLoadKw,
                    siteGridKw, budgetMode, budgetNote, budgetBlind, effLimitKw, safeDefaultKw,
                    safeDefaultNote, safeDefaultHolds, safeWorstCaseKw, maxHouseLoadKw,
                    connectorCount, surplusPolicy, storagePriority, surplusActive, surplusKw,
                    surplusMode, surplusNote, surplusBlind, surplusTotalKw, surplusBatteryKw,
                    sourceAllocatedKw, ocppPort, ocppUrlPath, reportedAt, null);
        }
    }

    /**
     * „Sonne + Speicher": die Freigabe der Box. Jede Zahl NULLABLE - kein
     * Messwert ist nie eine 0. {@code mode} ist das geschlossene Vokabular der
     * Box ({@code internal/lastmgmt/release.go}), {@code note} ihr Satz.
     *
     * @param active      gibt die Box gerade Speicherenergie an Autos?
     * @param kw          die freigegebene Speicherleistung (nur aktiv)
     * @param floorSocPct die Untergrenze der laufenden Viertelstunde
     * @param socPct      der gemessene Ladestand, gegen den sie entschied
     */
    public record StorageReleaseDto(boolean active, Double kw, Double floorSocPct,
            Double socPct, String mode, String note) {}

    /**
     * Eine Ladesäule. {@code entityId} ist die Komponente, die die Plattform für
     * sie komponiert hat (null = noch keine); Hersteller/Modell/Firmware sind
     * SELBSTAUSKUNFT der Station und ausschließlich zur Anzeige da.
     */
    public record ChargePointDto(UUID deviceId, String chargePointId, String label,
            boolean priority, boolean connected, String vendor, String model, String firmware,
            boolean ready, String note, Instant lastSeen,
            /*
             * connection = WO die Saeule laut BOX haengt (Cockpit Phase 1 / C1):
             * "haus" (hinter dem Hausanschluss - ihre Leistung steckt in der
             * Netzmessung der Anlage) oder "eigen" (eigener Netzanschluss).
             *
             * ⚠ null heisst "eine aeltere Box meldet es nicht" - NIE "eigen"
             * und auch nicht "haus": erst eine Meldung belegt, dass die
             * Unterscheidung dort wirklich angekommen ist. Was der KUNDE
             * gewaehlt hat, steht in der Allowlist (charging-config), nicht
             * hier - Soll und Ist sind zwei Aussagen.
             */
            String connection,
            UUID entityId, Instant reportedAt,
            /*
             * quelle = die Bahn, die die BOX fuer diese Saeule faehrt (Echo im
             * Herzschlag, Konzept k1 Regel 4); null = eine aeltere Box meldet
             * es nicht. quelleUebernommen = Vergleich mit der Wahl je Saeule:
             * true, false oder null (unbekannt - nie „uebernommen").
             */
            QuellenEcho.Echo quelle,
            Boolean quelleUebernommen,
            List<ChargeConnectorDto> connectors,
            /*
             * noteCode = das Maschinenwort neben note (ocpp-chargers-gruende.md,
             * z. B. verdrahtung_fehlt); null = eine aeltere Box oder kein Satz.
             * Das Portal liest nur das Wort, nie den Satz.
             */
            String noteCode,
            /*
             * rejected = die Kennungen, die an der Box dieser Wallbox gerade
             * anklopfen (Herzschlag, 24 h). ⚠ DREIWERTIG: null = unbekannt
             * (aeltere Box, Herzschlag zu alt, api neu gestartet), eine leere
             * Liste = es klopft niemand an.
             */
            List<KlopftAnDto> rejected,
            /*
             * lastContactAt / lastContactDeviceId = der letzte Kontakt dieser
             * Wallbox (dieselbe Kennung) an ALLEN Boxen der Anlage, auch
             * ausgebauten, und die Box, der sie sich zuletzt meldete;
             * null = nie gesehen.
             * boxSwapAt = wann diese Box ausgebaut wurde, wenn das nach diesem
             * Kontakt war - die Wallbox kennt dann die neue Box nicht.
             */
            Instant lastContactAt, UUID lastContactDeviceId, Instant boxSwapAt,
            /*
             * formerIds = die Kennungen, die diese Wallbox vor „Ja, uebernehmen“
             * trug (aelteste zuerst; leer = keine). Ladungen und OCPP-Journal
             * liegen unveraendert unter ihnen; die Ladungsliste der Wallbox
             * fragt aktuelle und fruehere Kennung.
             */
            List<String> formerIds) {

        public ChargePointDto withRejected(List<KlopftAnDto> abgewiesen) {
            return new ChargePointDto(deviceId, chargePointId, label, priority, connected, vendor, model, firmware,
                    ready, note, lastSeen, connection, entityId, reportedAt, quelle, quelleUebernommen, connectors,
                    noteCode, abgewiesen, lastContactAt, lastContactDeviceId, boxSwapAt, formerIds);
        }
    }

    /** Eine Kennung, die an der Box anklopft und abgewiesen wurde ({@code ocpp-klopft-an.md}). */
    public record KlopftAnDto(String id, Instant firstSeen, Instant lastSeen, int attempts) {}

    /** Ein Stecker: ein Fahrzeug, ein Anspruch auf das Budget. */
    public record ChargeConnectorDto(int connectorId, String status, boolean charging,
            Double allocatedKw, String reason, String reasonText, Instant nextTurn, Double powerKw,
            Double energyKwh, Double socPct, String commandStatus, String readback,
            String readbackNote, Instant sessionSince,
            /*
             * sessionKwh = die Bilanz DIESES Ladevorgangs (Cockpit Phase 1 /
             * E2). energyKwh daneben ist ein KUMULATIVES Register - was in der
             * laufenden Sitzung geflossen ist, weiss nur die Box, weil nur sie
             * den Registerstand bei StartTransaction kennt. null = kein
             * Ladevorgang / kein Register / ein rueckwaerts gesprungenes
             * Register, nie eine erfundene 0.
             *
             * meteredAt = wann die Saeule zuletzt MeterValues gemeldet hat, also
             * das ALTER von powerKw/energyKwh/socPct. Ohne es kann keine Flaeche
             * ein stehengebliebenes Kilowatt von einem lebenden unterscheiden;
             * null = nie gemessen bzw. ein aelterer Edge-Stand, und dann darf
             * eine Flaeche die Werte NICHT als aktuell ausgeben.
             */
            Double sessionKwh, Instant meteredAt,
            /*
             * boost = an diesem Stecker läuft „Jetzt voll laden". Der Wert kam
             * damit OHNE die Quellen-Bahn zustande und darf Netzstrom
             * enthalten; die Fläche SAGT das - eine volle Ladung, die niemand
             * angefordert hat, wäre ein stiller Bruch der eigenen Priorität
             * des Kunden.
             */
            boolean boost,
            /*
             * tagRef = das PSEUDONYM der Ladekarte, die diesen Ladevorgang
             * gestartet hat (Verbrauchsmanagement v1 / P7). Es ist der Wert,
             * den die BOX aus dem IdTag rechnet - der Klartext-IdTag verlaesst
             * sie nie.
             *
             * ⚠ Es ist NICHT der Bezug aus dem OCPP-Journal
             * (`ocpp_transaction.start_id_tag_ref`): den pfeffert die Cloud
             * beim Ingest ein zweites Mal, dieselbe Karte traegt dort also
             * einen anderen Wert. Die zwei Pseudonym-Raeume werden bewusst
             * nicht verbunden - nur DIESER hier ist der, den die Box selbst
             * wiedererkennt und gegen ein Fahrzeug-Profil pruefen kann.
             *
             * null = kein Ladevorgang, eine Saeule ohne Karte, oder ein
             * aelterer Box-Stand - nie eine erfundene Karte.
             */
            String tagRef,
            // needKw = Ueberschuss, ab dem "Nur Sonnenstrom" starten darf; nur neben reason
            // "kein_ueberschuss", null = nicht gemeldet (nie 0).
            Double needKw,
            // limitIgnored: die Saeule haelt ihre Ladegrenze nicht ein, das Lastmanagement
            // rechnet mit der gemessenen Leistung. false = kein Befund oder aeltere Box.
            boolean limitIgnored) {}
}
