package com.voltpilot.api.web;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import com.voltpilot.api.repo.PreisfassungRepository;

/**
 * „Ab wann?“ einer Preisänderung (vp-tarif-ab-tag, künftig seit vp-anlage-s4):
 * das Feld {@code gueltigAb} der Schreibwege für Tarif, Preisblatt und
 * Einspeisevergütung.
 *
 * <ul>
 *   <li>fehlt / {@code null}: ab heute (Europe/Berlin) - eine Änderung ohne
 *       Tag schreibt nie die Vergangenheit um;</li>
 *   <li>{@code "YYYY-MM-DD"}: ab diesem Tag - in der Vergangenheit, heute oder
 *       in der Zukunft (vp-anlage-s4, Bericht §6.6: „Ab einem Tag“, auch
 *       künftig). Ein Tag NACH heute ändert {@code site}/{@code site_supply_price}
 *       nicht sofort - sie bleiben die heute wirksame Fassung, bis
 *       {@code PreisfassungZustellungLaeufer} sie am Tag selbst nachzieht
 *       ({@link com.voltpilot.api.repo.PreisfassungRepository#voraus});</li>
 *   <li>{@code "beginn"}: von Anfang an - die Angabe war schon immer falsch.</li>
 * </ul>
 */
public final class PreisGueltigAb {

    private PreisGueltigAb() {
    }

    /**
     * Der geprüfte Wert: {@code null} (heute), ein ISO-Tag (Vergangenheit,
     * heute oder Zukunft) oder {@link PreisfassungRepository#BEGINN}.
     *
     * @throws ResponseStatusException 400 bei einem unlesbaren Tag
     */
    public static String pruefen(Object raw) {
        if (raw == null) {
            return null;
        }
        String text = raw.toString().trim();
        if (text.isEmpty()) {
            return null;
        }
        if (PreisfassungRepository.BEGINN.equals(text)) {
            return PreisfassungRepository.BEGINN;
        }
        LocalDate tag;
        try {
            tag = LocalDate.parse(text);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Ab wann gilt die Änderung? Bitte einen Tag (JJJJ-MM-TT) oder \"beginn\" angeben.");
        }
        return tag.toString();
    }
}
