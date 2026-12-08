package com.voltpilot.api.ausstattung;

import java.time.Instant;
import java.util.List;

/**
 * Die Ausstattung einer Anlage, wie {@code GET/PUT /api/v1/sites/{siteId}/ausstattung} sie liefert (Schema
 * {@code AnlageAusstattung} in {@code docs/contracts/openapi.yaml}, Vertrag {@code anlage-ausstattung-v1.md} §7).
 *
 * @param arten        die wirksame Ausstattung in der Reihenfolge der Liste; {@code null} = unbekannt
 * @param quelle       {@code angabe} | {@code abgeleitet} | {@code unbekannt}
 * @param angabe       die gespeicherte Angabe des Kunden; {@code null} = keine
 * @param abgeleitet   was die vorhandenen Daten belegen, mit Belegen - auch neben einer Angabe
 * @param faehigkeiten aus {@code arten}; {@code null}, solange die Ausstattung unbekannt ist
 */
public record AusstattungDto(List<String> arten, String quelle, AngabeDto angabe,
        List<AusstattungRegel.Abgeleitet> abgeleitet, AusstattungRegel.Faehigkeiten faehigkeiten) {

    /** Die gespeicherte Angabe und wann sie sich zuletzt geändert hat. */
    public record AngabeDto(List<String> arten, Instant angegebenAm) {}

    /** Setzt die Antwort aus der gespeicherten Angabe und den vorhandenen Daten zusammen (Vertrag §5). */
    public static AusstattungDto aus(AusstattungRepository.Angabe angabe, AusstattungRegel.Bestand bestand) {
        List<AusstattungRegel.Abgeleitet> abgeleitet = AusstattungRegel.ableiten(bestand);
        List<String> angegeben = angabe == null ? null : angabe.arten();
        AusstattungRegel.Wirksam wirksam = AusstattungRegel.wirksam(angegeben, abgeleitet);
        return new AusstattungDto(wirksam.arten(), wirksam.quelle(),
                angegeben == null ? null : new AngabeDto(angegeben, angabe.angegebenAm()),
                abgeleitet, AusstattungRegel.faehigkeiten(wirksam.arten()));
    }
}
