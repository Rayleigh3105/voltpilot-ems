package com.voltpilot.api.web.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonRawValue;
import com.voltpilot.api.templates.Geraeteprofil;
import com.voltpilot.api.templates.WallboxDatenblatt;
import java.math.BigDecimal;
import java.time.Instant;

/**
 * EINE Komponenten-Vorlage, wie die Lese-Route sie ausliefert (Einheitsmodell
 * Stufe 0a). In dieser Stufe konsumiert sie NICHTS - sie ist der Unterbau des
 * späteren Anlege-Assistenten.
 *
 * <p>{@code transportSchema}, {@code channels} und {@code writes} reisen als
 * ROHES JSON ({@link JsonRawValue}) - sie werden nirgends interpretiert, nur
 * durchgereicht, und ein erneutes Parsen/Serialisieren würde die Feldreihenfolge
 * und Zahlenformate der Vorlage still umschreiben.
 *
 * <p><b>Die zwei Ehrlichkeitsfelder:</b> {@code channels} und {@code writes}
 * sind {@code null}, wenn die Vorlage sie NICHT erklärt - nicht {@code []}.
 * Eine eingebaute Vorlage trägt dort immer {@code null}: ihre Kanäle entstehen
 * im Decode-Profil auf der Box, ihr Schreibweg im Steuer-Adapter. {@code []}
 * hieße „liefert keine Messwerte" bzw. „kann nichts schreiben" und wäre für
 * einen Deye-Hybriden schlicht falsch. Ebenso {@code ratedKw}: {@code null} =
 * im Katalog unbekannt, nie 0.
 *
 * @param modelAliases        weitere TYPENSCHILD-Namen desselben Modells, roh
 *                            (JSON-Array). {@code null} = dieses Modell hat nur
 *                            seinen einen Namen. Reine Anzeige + Suche: KEINE
 *                            eigene Kennung, keine eigene Vorlage, kein Verhalten
 * @param templateRef         der stabile, OPAQUE Schlüssel - nie zerlegen
 * @param kind                Herkunft: builtin | certified (custom liefert die
 *                            Kunden-Route bis Stufe 3 nicht aus)
 * @param version             Definitions-Fassung; eingebaute bleiben auf 1
 * @param deviceType          Gerätetyp-Dimension des Katalogs (inverter | wallbox |
 *                            switch | meter | charge_point | custom); {@code null} =
 *                            die Vorlage sagt es nicht - nie ein geratener Typ
 * @param supersededBy        die Vorlage, die DIESE abgelöst hat; {@code null} =
 *                            sie gilt. Eine abgelöste Vorlage bleibt auflösbar
 *                            (Bestandsanlagen, Bestands-Übernahme), wird aber
 *                            nicht mehr angeboten
 * @param family              die Decode-Profil-Referenz (der Code, der sie ausführt)
 * @param transportSchema     das Formular je Anbindung (Feld-Vokabular), roh
 * @param controlTier         das deklarierte Steuer-PRIMITIV - autorisiert NICHTS
 * @param certificationStatus wofür die Plattform einsteht (≠ {@code kind})
 */
public record ComponentTemplateDto(
        String templateRef,
        String kind,
        int version,
        String brand,
        String brandLabel,
        String model,
        String modelLabel,
        @JsonRawValue String modelAliases,
        String deviceType,
        String supersededBy,
        String family,
        String familyLabel,
        String communication,
        String communicationLabel,
        @JsonRawValue String transportSchema,
        @JsonRawValue String channels,
        @JsonRawValue String writes,
        BigDecimal ratedKw,
        int controlTier,
        String certificationStatus,
        Instant certifiedAt,
        String certificationNote,
        String note,
        Instant updatedAt,
        Boolean customerSelectable,
        @JsonIgnore String profile) {

    public ComponentTemplateDto(String templateRef, String kind, int version, String brand, String brandLabel,
            String model, String modelLabel, String modelAliases, String deviceType, String supersededBy,
            String family, String familyLabel, String communication, String communicationLabel,
            String transportSchema, String channels, String writes, BigDecimal ratedKw, int controlTier,
            String certificationStatus, Instant certifiedAt, String certificationNote, String note,
            Instant updatedAt) {
        this(templateRef, kind, version, brand, brandLabel, model, modelLabel, modelAliases, deviceType,
                supersededBy, family, familyLabel, communication, communicationLabel, transportSchema, channels,
                writes, ratedKw, controlTier, certificationStatus, certifiedAt, certificationNote, note, updatedAt,
                null, null);
    }

    /** Neu bei VoltPilot: noch an keinem echten Gerät geprüft - eine Profil-Baureihe ohne bestandenen Prüfstand
     * oder eine gesperrte eingebaute Vorlage. */
    @JsonProperty("neu")
    public boolean neu() {
        if (!Geraeteprofil.COMMUNICATION.equals(communication)) {
            return Boolean.FALSE.equals(customerSelectable);
        }
        Geraeteprofil.Profile p = Geraeteprofil.gespeichert(profile);
        return p == null || !p.proven();
    }

    /** Das Profil liest die Solarleistung der ganzen Anlage; das Portal sagt es beim Einrichten. */
    @JsonProperty("anlagensumme")
    public boolean anlagensumme() {
        Geraeteprofil.Profile p = Geraeteprofil.gespeichert(profile);
        return p != null && p.channels().stream().anyMatch(Geraeteprofil.Channel::siteTotal);
    }

    /** Ob ein Wallbox-Modell ohne OCPP zum Steuern freigegeben ist. */
    @JsonProperty("steuernFreigegeben")
    public boolean steuernFreigegeben() {
        return !Geraeteprofil.COMMUNICATION.equals(communication)
                || WallboxDatenblatt.steuernFreigegeben(templateRef);
    }

    /** Ob Kunden diese Vorlage wählen dürfen. */
    public boolean waehlbar() {
        return Geraeteprofil.waehlbar(customerSelectable, communication, profile);
    }
}
