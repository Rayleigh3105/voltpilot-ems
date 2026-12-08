package com.voltpilot.api.web.dto;

import com.voltpilot.api.fernwartung.TunnelGesundheit;
import java.time.Instant;
import java.util.List;

/**
 * Die Gesundheit des Wartungszugangs einer Box ({@link TunnelGesundheit}):
 * {@code zustand} {@code ok | gestoert | nicht_verbunden | unbekannt | gesperrt};
 * {@code seit} nur bei {@code gestoert} (mit {@code seitMindestens}, wenn es
 * nur eine Untergrenze ist); {@code ursachen} aus dem geschlossenen Vokabular
 * {@link TunnelGesundheit#URSACHEN}. {@code boxGrund} und {@code boxAntwortAm}
 * sind, was die Box selbst zuletzt über ihren Schlüssel-Abholer meldete -
 * {@code null}, wenn sie es nicht (frisch) meldet. Nur Anzeige.
 */
public record TunnelGesundheitDto(String zustand, Instant seit, boolean seitMindestens, List<String> ursachen,
        String boxGrund, Instant boxAntwortAm) {

    public static TunnelGesundheitDto of(TunnelGesundheit.Urteil u) {
        return new TunnelGesundheitDto(u.zustand(), u.seit(), u.seitMindestens(), u.ursachen(), u.boxGrund(),
                u.boxAntwortAm());
    }
}
