package com.voltpilot.api.hochlast;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/**
 * Die gemessenen Jahreslastgänge, die der Speicher-Rechner mitliefert (Viertelstunden in kW), auf die Uhrzeiten eines
 * Kalenderjahres gelegt (die Dateien zählen in Ortszeit ohne Zeitumstellung). Dateiform: Kopflänge (4 Byte), Kopf als JSON, auf 4 Byte aufgefüllt, je Reihe 35040 Int16 mal Faktor.
 */
final class GemesseneLast {
    private GemesseneLast() {}

    private static final Path DATEI = Path.of("../../frontend/speicher-rechner/daten/speicher-rechner-daten.bin");
    private static final int WERTE_JE_REIHE = 35040;

    static List<HochlastzeitenRegel.Viertelstunde> jahr(String reihe, int jahr) {
        try {
            ByteBuffer daten = ByteBuffer.wrap(Files.readAllBytes(DATEI)).order(ByteOrder.LITTLE_ENDIAN);
            int kopfLaenge = daten.getInt(0);
            JsonNode kopf = new ObjectMapper()
                    .readTree(new String(daten.array(), 4, kopfLaenge, StandardCharsets.UTF_8));
            int anfang = (4 + kopfLaenge + 3) / 4 * 4;
            JsonNode reihen = kopf.get("reihen");
            for (int i = 0; i < reihen.size(); i++) {
                if (!reihen.get(i).get(0).asText().equals(reihe)) {
                    continue;
                }
                BigDecimal faktor = reihen.get(i).get(1).decimalValue();
                var start = LocalDate.of(jahr, 1, 1).atStartOfDay();
                List<HochlastzeitenRegel.Viertelstunde> werte = new ArrayList<>(WERTE_JE_REIHE);
                for (int n = 0; n < WERTE_JE_REIHE; n++) {
                    short roh = daten.getShort(anfang + (i * WERTE_JE_REIHE + n) * 2);
                    var ortszeit = start.plus(15L * n, ChronoUnit.MINUTES);
                    var ort = ortszeit.atZone(HochlastzeitenRegel.ZONE);
                    // Die Stunde, die es bei der Umstellung im März nicht gibt, fällt weg.
                    if (ort.toLocalDateTime().equals(ortszeit)) {
                        werte.add(new HochlastzeitenRegel.Viertelstunde(ort.toInstant(),
                                faktor.multiply(BigDecimal.valueOf(roh))));
                    }
                }
                return werte;
            }
            throw new IllegalArgumentException("Reihe fehlt: " + reihe);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
