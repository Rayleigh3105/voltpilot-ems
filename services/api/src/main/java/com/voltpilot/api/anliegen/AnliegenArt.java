package com.voltpilot.api.anliegen;

import java.util.Arrays;
import java.util.Optional;

/**
 * Das geschlossene Vokabular der Anliegen, die der Kunde im Portal meldet (VOE-165). Die Kennung steht auch in
 * {@code kunde_anliegen_art_chk} und in {@code frontend/portal/src/anliegen.ts}; eine neue Art ändert alle drei.
 * {@code mailThema} ist der Satz, den VoltPilot in Betreff und Text liest.
 */
public enum AnliegenArt {

    SCHALTEN_FREIGABE("schalten-freigabe", "Freigabe zum Schalten"),
    DIREKTVERMARKTER("direktvermarkter", "Anderer Direktvermarkter"),
    GERAET_UEBERNEHMEN("geraet-uebernehmen", "Gerät übernehmen"),
    ANSCHRIFT_AENDERN("anschrift-aendern", "Anschrift ändern"),
    WECHSELRICHTER_STEUERN("wechselrichter-steuern", "Wechselrichter steuern"),
    HOCHLASTZEITEN("hochlastzeiten", "Hochlastzeiten besprechen");

    private final String kennung;
    private final String mailThema;

    AnliegenArt(String kennung, String mailThema) {
        this.kennung = kennung;
        this.mailThema = mailThema;
    }

    public String kennung() {
        return kennung;
    }

    public String mailThema() {
        return mailThema;
    }

    public static Optional<AnliegenArt> von(String kennung) {
        return Arrays.stream(values()).filter(a -> a.kennung.equals(kennung)).findFirst();
    }
}
