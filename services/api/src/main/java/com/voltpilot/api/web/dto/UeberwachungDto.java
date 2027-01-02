package com.voltpilot.api.web.dto;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.List;

/**
 * Eine Regel im Reiter "Überwachungen" (Alerting Scheibe 1+2, Konzept §6.8 "Überwachungen ist eine
 * Liste von Sätzen mit Zustand, Empfängern und letzter Meldung"). Scheibe 1 zeigte sie nur lesend;
 * Scheibe 2 fügt {@link Anlegen} hinzu - "Vom Wert zur fertigen Regel: drei Taps" (§6.8) - und den
 * 30-Tage-Probelauf: {@code probelaufBis} ist {@code null}, sobald die Regel scharf ist (ab Werk
 * gesäte Regeln kennen keinen Probelauf; eine eigene endet damit nach 30 Tagen oder per Tipper).
 * {@code bezugJson} ist derselbe rohe Bezug wie im Anfragekörper (§6.3, {@link BezugEintrag}) - die
 * Fläche braucht ihn, um "schon überwacht" an einem konkreten Wertverweis zu erkennen: bei der
 * Familie {@code geraet.messwert} identifiziert die Wertart allein keinen Wert, erst Wertart+Bezug.
 */
public record UeberwachungDto(String id, String name, String wertart, String schwere, String herkunft,
        boolean aktiv, Instant probelaufBis, String bezugJson, String standortId, JsonNode bedingung,
        List<EmpfaengerAnzeige> empfaenger, Integer fassung, List<EmpfaengerAnzeige> vertretung,
        Integer vertretungNachS, String nichtVerfuegbar, String ereignisName, String dingName) {

    /** Die Form vor der Vertretung: ohne Vertretung und mit der Vorgabefrist unbelegt ({@code null}). */
    public UeberwachungDto(String id, String name, String wertart, String schwere, String herkunft,
            boolean aktiv, Instant probelaufBis, String bezugJson, String standortId, JsonNode bedingung,
            List<EmpfaengerAnzeige> empfaenger, Integer fassung) {
        this(id, name, wertart, schwere, herkunft, aktiv, probelaufBis, bezugJson, standortId, bedingung, empfaenger,
                fassung, null, null, null, null, null);
    }

    /** Dieselbe Regel mit ihrer Vertretung ({@code vertretung} leer = keine) und der Frist in Sekunden. */
    public UeberwachungDto mitVertretung(List<EmpfaengerAnzeige> vertretung, int nachS) {
        return new UeberwachungDto(id, name, wertart, schwere, herkunft, aktiv, probelaufBis, bezugJson, standortId,
                bedingung, empfaenger, fassung, vertretung, nachS, nichtVerfuegbar, ereignisName, dingName);
    }

    /** Dieselbe Regel mit dem Grund, aus dem sie nie melden kann; {@code null}, wenn sie melden kann. */
    public UeberwachungDto mitNichtVerfuegbar(String grund) {
        return new UeberwachungDto(id, name, wertart, schwere, herkunft, aktiv, probelaufBis, bezugJson, standortId,
                bedingung, empfaenger, fassung, vertretung, vertretungNachS, grund, ereignisName, dingName);
    }

    /** Dieselbe Regel eines Zählers oder Ziels mit dem Ereignis und dem Namen, an dem man ihre Zeile erkennt. */
    public UeberwachungDto mitZeile(String ereignis, String ding) {
        return new UeberwachungDto(id, name, wertart, schwere, herkunft, aktiv, probelaufBis, bezugJson, standortId,
                bedingung, empfaenger, fassung, vertretung, vertretungNachS, nichtVerfuegbar, ereignis, ding);
    }

    /**
     * Die Kurzform ohne Bedingung und Empfänger - die Antwort von Anlegen und "scharf schalten", wie vor
     * Kunden-Alarmierung P3.
     */
    public UeberwachungDto(String id, String name, String wertart, String schwere, String herkunft,
            boolean aktiv, Instant probelaufBis, String bezugJson) {
        this(id, name, wertart, schwere, herkunft, aktiv, probelaufBis, bezugJson, null, null, null, null);
    }

    public record Liste(List<UeberwachungDto> ueberwachungen) {}

    /**
     * Ein Empfänger, wie die Liste "Das melden wir" ihn nennt (Kunden-Alarmierung P3): {@code person} ODER
     * {@code rolle} wie gespeichert, dazu der Anzeigename der Person ({@code null}, wenn die Person keinen hat
     * oder der Empfänger eine Rolle ist - die Rolle benennt das Portal).
     */
    public record EmpfaengerAnzeige(String person, String rolle, String name) {}

    /**
     * Eine Überwachung ändern (Kunden-Alarmierung P3, Konzept B8: "Regeln lassen sich nicht ändern"):
     * Wertart und Bezug bleiben - wer etwas anderes überwachen will, legt eine neue Regel an. {@code bedingung}
     * und {@code schwere} sind Pflicht (die ganze neue Fassung, kein Teil-Patch); {@code name} ersetzt den Namen
     * ({@code null} = ohne Namen); ohne {@code empfaenger} bleiben die gespeicherten; {@code probelauf}:
     * {@code true} startet (oder hält) die 30 Tage Mitzählen, {@code false} beendet sie, ohne Feld bleibt der Stand.
     */
    public record Aendern(JsonNode bedingung, String schwere, String name, List<EmpfaengerEintrag> empfaenger,
            Boolean probelauf) {}

    /**
     * Vertretung und Frist einer Überwachung setzen: {@code vertretung} leer oder {@code null} entfernt sie;
     * {@code nachS} ist die Frist in Sekunden (300 bis 86400), ohne Angabe bleibt die gespeicherte.
     */
    public record Vertretung(List<EmpfaengerEintrag> vertretung, Integer nachS) {}

    /** Eine Überwachung an- oder ausschalten (Kunden-Alarmierung P3, Schalter "Das melden wir"). */
    public record Schalten(Boolean aktiv) {}

    /**
     * Der Bezug im Anfragekörper - {@code anlage} ODER {@code komponente}+{@code kanal} (§6.3) ODER
     * {@code messstelle} ODER {@code kennzahl} ODER {@code energieziel} (Alerting Scheibe 5, §6.3
     * "Bezug": Messstelle, Kennzahl, Energieziel haben keine Anlage) ODER eine AUSWAHL (Alerting
     * Scheibe 4, §6.4 "Gilt für"): {@code alle} ist {@code "anlage"} oder {@code "box"}, wahlweise
     * auf einen {@code standort} eingeschränkt (sonst der ganze Kundenbereich). Genau EINE der
     * Formen ist gesetzt.
     */
    public record BezugEintrag(String anlage, String komponente, String kanal, String standort, String alle,
            String messstelle, String kennzahl, String energieziel) {
        public BezugEintrag(String anlage, String komponente, String kanal) {
            this(anlage, komponente, kanal, null, null, null, null, null);
        }

        public static BezugEintrag messstelle(String id) {
            return new BezugEintrag(null, null, null, null, null, id, null, null);
        }

        public static BezugEintrag kennzahl(String id) {
            return new BezugEintrag(null, null, null, null, null, null, id, null);
        }

        public static BezugEintrag energieziel(String id) {
            return new BezugEintrag(null, null, null, null, null, null, null, id);
        }
    }

    /** {@code person} ODER {@code rolle} (§6.4 "Mehrere Empfänger") - nie beide. */
    public record EmpfaengerEintrag(String person, String rolle) {}

    /**
     * Eine eigene Überwachung anlegen (§6.8). {@code bedingung} bleibt roh (ihre Form hängt von der
     * Bedingungsart ab, §6.4); ohne {@code empfaenger} gilt "nur ich selbst" (die anlegende Person).
     * {@code herkunft} ist optional und bleibt {@code null}/"eigen" für die normale Fläche "Vom Wert
     * zur fertigen Regel"; "steuerung" (Alerting Scheibe 6, Entscheid 10A: "In Überwachung
     * umwandeln") ist der einzige weitere Wert, den diese Route vom Client annimmt - "ab_werk" und
     * "vorschlag" bleiben serverseitige Vorgaben, nie über diese Route setzbar
     * ({@code UeberwachungAnlegenService#anlegen}). {@code probelauf} (Kunden-Alarmierung P2, KA-3 A): „Erst 30 Tage
     * mitzählen, nichts senden“ - nur {@code true} schaltet ihn ein; fehlt das Feld, meldet die Regel sofort.
     */
    public record Anlegen(String wertart, BezugEintrag bezug, JsonNode bedingung, String schwere,
            List<EmpfaengerEintrag> empfaenger, String name, String herkunft, Boolean probelauf) {
        public Anlegen(String wertart, BezugEintrag bezug, JsonNode bedingung, String schwere,
                List<EmpfaengerEintrag> empfaenger, String name) {
            this(wertart, bezug, bedingung, schwere, empfaenger, name, null, null);
        }

        public Anlegen(String wertart, BezugEintrag bezug, JsonNode bedingung, String schwere,
                List<EmpfaengerEintrag> empfaenger, String name, String herkunft) {
            this(wertart, bezug, bedingung, schwere, empfaenger, name, herkunft, null);
        }
    }
}
