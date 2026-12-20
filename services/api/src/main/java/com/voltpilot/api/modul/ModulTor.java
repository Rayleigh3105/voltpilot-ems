package com.voltpilot.api.modul;

import com.voltpilot.api.tenant.TenantContext;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;

/**
 * Das Tor einer Route zum Paket des Kunden (VOE-156): {@code RechtInterceptor} ruft es NACH der Rechte-Prüfung - wer das
 * Recht nicht hat, bekommt dessen Antwort, nie die des Pakets - und vor dem Handler. Schreibende Routen tragen
 * {@code @Recht}; welches Modul das Recht braucht, steht im Katalog, bei {@code nach-ziel} zusätzlich das Ziel aus
 * {@link ModulZiel}. Lesende Routen tragen {@link ModulLesen}.
 *
 * <p>Der Kunde ist der Kundenbereich der Anfrage ({@link TenantContext}); ohne ihn (Test-Ausschnitt, öffentliche Route)
 * gibt es nichts zu prüfen. Ist die Durchsetzung aus, antwortet {@link ModulSperre} auf jede Frage "erlaubt".
 */
@Component
public class ModulTor {

    private final ModulSperre sperre;
    private final ZielAufloeser ziele;

    public ModulTor(ModulSperre sperre, ZielAufloeser ziele) {
        this.sperre = sperre;
        this.ziele = ziele;
    }

    /** Das fehlende Modul einer Schreibroute; leer, wenn sie läuft. */
    public Optional<String> schreiben(String[] kennungen, HandlerMethod methode, Map<String, String> pfad) {
        UUID kunde = TenantContext.get();
        if (!sperre.durchsetzung() || kunde == null) {
            return Optional.empty();
        }
        ModulSchreiben pflicht = methode.getMethodAnnotation(ModulSchreiben.class);
        if (pflicht != null && !sperre.gebucht(kunde, pflicht.value())) {
            return Optional.of(pflicht.value());
        }
        ModulZiel ziel = methode.getMethodAnnotation(ModulZiel.class);
        Optional<ZielArt> art = ziel == null ? Optional.empty() : ziel(ziel, pfad);
        if (ziel != null && art.isEmpty()) {
            // Das Ziel gibt es nicht (oder nicht für diesen Kunden): die Route antwortet mit ihrer eigenen 404.
            return Optional.empty();
        }
        return sperre.fehlendesModul(kunde, kennungen, art.orElse(null));
    }

    /** Das fehlende Modul einer Leseroute; leer, wenn sie läuft oder kein Modul trägt. */
    public Optional<String> lesen(HandlerMethod methode) {
        UUID kunde = TenantContext.get();
        if (!sperre.durchsetzung() || kunde == null) {
            return Optional.empty();
        }
        ModulLesen lesen = lesen(methode.getMethod(), methode.getBeanType());
        if (lesen == null) {
            return Optional.empty();
        }
        Optional<String> fehlt = sperre.fehlendesModulLesen(kunde, lesen.value(), lesen.verlauf());
        if (fehlt.isEmpty() && lesen.verlauf()) {
            sperre.verlaufBis(kunde, lesen.value()).ifPresent(ModulStichtag::setzen);
        }
        return fehlt;
    }

    /** Die Annotation der Methode, sonst die der Klasse. */
    public static ModulLesen lesen(java.lang.reflect.Method methode, Class<?> typ) {
        ModulLesen an = AnnotatedElementUtils.findMergedAnnotation(methode, ModulLesen.class);
        return an != null ? an : AnnotatedElementUtils.findMergedAnnotation(typ, ModulLesen.class);
    }

    private Optional<ZielArt> ziel(ModulZiel ziel, Map<String, String> pfad) {
        return switch (ziel.quelle()) {
            case FEST -> Optional.of(ziel.value());
            case VERBRAUCHER -> uuid(pfad.get(ziel.variable())).flatMap(ziele::verbraucher);
            case IO_AUSGANG -> uuid(pfad.get(ziel.variable())).flatMap(
                    id -> ganzzahl(pfad.get("channel")).flatMap(k -> ziele.ioAusgang(id, k)));
        };
    }

    private static Optional<UUID> uuid(String text) {
        try {
            return text == null ? Optional.empty() : Optional.of(UUID.fromString(text));
        } catch (IllegalArgumentException e) {
            return Optional.empty();
        }
    }

    private static Optional<Integer> ganzzahl(String text) {
        try {
            return text == null ? Optional.empty() : Optional.of(Integer.parseInt(text));
        } catch (NumberFormatException e) {
            return Optional.empty();
        }
    }
}
