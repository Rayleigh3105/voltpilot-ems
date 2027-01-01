package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** Die Formen der Hochlastzeiten-Schnittstellen (Kunde: {@code /api/v1}, Plattform: {@code /api/v1/admin}). */
public final class HochlastzeitenDto {
    private HochlastzeitenDto() {}

    /** Eine Wahlmöglichkeit der Netzbetreiber-Liste. */
    public record Netzbetreiber(UUID id, String name) {}

    /** Eine geprüfte Veröffentlichung eines Netzbetreibers für eine Netzebene und ein Jahr. */
    public record Veroeffentlichung(String netzebene, int jahr, List<Fenster> zeiten, String quelleUrl,
            LocalDate veroeffentlichtAm, LocalDate geprueftAm) {}

    /** {@code hochlastzeiten} ist {@code null}, solange für das Jahr keine geprüften Uhrzeiten eingetragen sind. */
    public record Vorschau(int jahr, Veroeffentlichung hochlastzeiten) {}

    /** Netzbetreiber und Netzebene einer Anlage; {@code null} = nicht gewählt. */
    public record Wahl(UUID netzbetreiberId, String netzebene) {}

    /**
     * Die Wahl mit dem, was dazu bekannt ist: {@code hochlastzeiten} ist die Veröffentlichung des laufenden Jahres,
     * {@code null} ohne geprüfte Uhrzeiten.
     */
    public record AnlageWahl(UUID netzbetreiberId, String netzbetreiber, String netzebene, int jahr,
            Veroeffentlichung hochlastzeiten) {}

    /**
     * Die Prüfung einer Anlage. {@code zutreffend}: sie hat eine Netzebene und Leistungsmessung; nur dann zeigt das
     * Portal die Prüfung. {@code fehlt} ({@code netzbetreiber} · {@code veroeffentlichung}) nur bei
     * {@code uhrzeiten_fehlen}. Jede Zahl ist in kW und {@code null}, wo sie nicht bekannt ist.
     * {@code voltpilot} bekommt nur die Plattform.
     */
    public record Pruefung(boolean zutreffend, String zustand, String fehlt, String netzbetreiber, String netzebene,
            int hochlastJahr, int messJahr, BigDecimal jahresspitzeKw, BigDecimal hochlastspitzeKw,
            BigDecimal abstandKw, BigDecimal noetigKw, Integer prozent, BigDecimal hoechstensKw, BigDecimal fehlenKw,
            HochlastzeitenRegel.Messwerte messwerte, Veroeffentlichung hochlastzeiten, Rechnung voltpilot) {}

    /**
     * Rechnung nur für VoltPilot: {@code abstandKw} × Jahresleistungspreis der Anlage. Die Untergrenze von 20 % des
     * allgemeinen Netzentgelts ist darin nicht geprüft.
     */
    public record Rechnung(BigDecimal abstandKw, BigDecimal leistungspreisEurKw, BigDecimal eurImJahr) {}

    public record AdminBetreiber(UUID id, String name, List<AdminNutzung> anlagen,
            List<Veroeffentlichung> veroeffentlichungen) {}

    /** So viele Anlagen dieses Netzbetreibers liegen auf der Netzebene; {@code netzebene} kann fehlen. */
    public record AdminNutzung(String netzebene, int anlagen) {}

    /** Für genutzte Netzbetreiber fehlende Uhrzeiten (laufendes Jahr, ab November auch das Folgejahr). */
    public record Fehlt(UUID netzbetreiberId, String netzbetreiber, String netzebene, int jahr) {}

    /** Ein am Netzanschluss als Text eingetragener Netzbetreiber, den die Liste noch nicht kennt. */
    public record Unbekannt(String name, int netzanschluesse) {}

    public record AdminUebersicht(List<AdminBetreiber> netzbetreiber, List<Fehlt> fehlt, List<Unbekannt> unbekannt) {}

    public record NeuerNetzbetreiber(String name) {}
}
