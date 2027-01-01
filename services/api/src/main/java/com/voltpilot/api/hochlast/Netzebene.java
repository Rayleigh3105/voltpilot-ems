package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.Optional;

/**
 * Die Netzebenen der Stromrechnung mit ihrer Erheblichkeitsschwelle für die atypische Netznutzung (Festlegung
 * BK4-13-739): so viel Prozent der Jahresspitze muss die höchste Last in den Hochlastzeiten mindestens darunter
 * liegen, dazu {@link HochlastzeitenRegel#MINDEST_ABSTAND_KW}. Die Kennungen stehen auch in
 * {@code site_netzebene_chk}, {@code netz_hochlastzeit_ebene_chk} und {@code frontend/portal/src/netzebene.ts}.
 */
public enum Netzebene {
    HOES("hoes", 5),
    HOES_HS("hoes_hs", 10),
    HS("hs", 10),
    HS_MS("hs_ms", 20),
    MS("ms", 20),
    MS_NS("ms_ns", 30),
    NS("ns", 30);

    private final String kennung;
    private final int prozent;

    Netzebene(String kennung, int prozent) {
        this.kennung = kennung;
        this.prozent = prozent;
    }

    public String kennung() {
        return kennung;
    }

    public int prozent() {
        return prozent;
    }

    public BigDecimal anteil() {
        return BigDecimal.valueOf(prozent, 2);
    }

    public static Optional<Netzebene> von(String kennung) {
        return Arrays.stream(values()).filter(e -> e.kennung.equals(kennung)).findFirst();
    }

    public static boolean bekannt(String kennung) {
        return von(kennung).isPresent();
    }
}
