package com.voltpilot.api.lage;

import com.voltpilot.api.lage.AnlageFakten.Kanaele;
import com.voltpilot.api.lage.AnlageFakten.Quelle;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

/** Bausteine für die Fälle der Lage: eine Anlage am 12.12.2026 in Berliner Uhrzeit. */
final class LageFaelle {

    static final UUID ANLAGE = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
    static final UUID MANDANT = UUID.fromString("00000000-0000-0000-0000-0000000000f1");
    static final UUID BOX = UUID.fromString("00000000-0000-0000-0000-0000000000b1");
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    private LageFaelle() {
    }

    static Instant um(String uhrzeit) {
        return LocalDate.of(2026, 12, 12).atTime(LocalTime.parse(uhrzeit)).atZone(BERLIN).toInstant();
    }

    static Anlage anlage() {
        return new Anlage();
    }

    static Geraet quelle(String rolle) {
        return new Geraet(rolle);
    }

    static final class Anlage {
        private UUID id = ANLAGE;
        private int boxen = 1;
        private Instant herzschlag;
        private Instant messzeit;
        private Instant ankunft;
        private Kanaele kanaele = Kanaele.ALLE;
        private boolean speicher;
        private List<Quelle> quellen = List.of();

        Anlage id(UUID id) {
            this.id = id;
            return this;
        }

        Anlage boxen(int n) {
            boxen = n;
            return this;
        }

        Anlage werte(String gemessen, String angekommen) {
            messzeit = um(gemessen);
            ankunft = um(angekommen);
            return this;
        }

        Anlage herzschlag(String uhrzeit) {
            herzschlag = um(uhrzeit);
            return this;
        }

        Anlage kanaele(boolean pv, boolean haus, boolean netz, boolean ladestand) {
            kanaele = new Kanaele(pv, haus, netz, ladestand);
            return this;
        }

        Anlage mitSpeicher() {
            speicher = true;
            return this;
        }

        Anlage quellen(Geraet... g) {
            quellen = Arrays.stream(g).map(Geraet::bau).toList();
            return this;
        }

        AnlageFakten bau() {
            return new AnlageFakten(id, MANDANT, boxen, herzschlag, messzeit, ankunft, kanaele, speicher, quellen);
        }
    }

    /** Ohne Rolle: der Haupt-Wechselrichter. */
    static final class Geraet {
        private final String rolle;
        private String zustand = "never";
        private Instant gelesen;
        private Instant gemeldet;
        private Double pv;
        private Double netz;
        private Double haus;
        private Double soc;

        private Geraet(String rolle) {
            this.rolle = rolle;
        }

        Geraet liest(String uhrzeit) {
            return gelesen("ok", um(uhrzeit), um(uhrzeit));
        }

        Geraet stumm(String zuletzt) {
            return gelesen("stale", um(zuletzt), um("09:33"));
        }

        Geraet gelesen(String zustand, Instant gelesen, Instant gemeldet) {
            this.zustand = zustand;
            this.gelesen = gelesen;
            this.gemeldet = gemeldet;
            return this;
        }

        Geraet pv(double kw) {
            pv = kw;
            return this;
        }

        Geraet netz(double kw) {
            netz = kw;
            return this;
        }

        Geraet haus(double kw) {
            haus = kw;
            return this;
        }

        Geraet soc(double prozent) {
            soc = prozent;
            return this;
        }

        private Quelle bau() {
            return new Quelle(BOX, rolle == null ? "inverter" : rolle + "-1", rolle == null ? "primary" : "source",
                    rolle, zustand, gelesen, gemeldet, pv, netz, haus, soc);
        }
    }
}
