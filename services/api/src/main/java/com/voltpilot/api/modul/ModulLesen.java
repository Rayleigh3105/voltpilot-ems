package com.voltpilot.api.modul;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Eine lesende Route (GET), die zu einem Modul gehört (VOE-156). {@code @Recht} ist auf Lesen verboten
 * ({@code RechtRoutenArchitekturTest}), darum hat Lesen diese eigene Annotation; {@code RechtInterceptor} wertet sie
 * aus, wenn die Durchsetzung an ist. {@code ModulSperreArchitekturTest} hält fest, wo sie stehen muss.
 *
 * <p>Am Typ gilt sie für jede GET-Route der Klasse, an der Methode geht sie vor.
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface ModulLesen {

    /** Die Kennung des Moduls im Katalog. */
    String value();

    /**
     * {@code true}: die Route liefert Verlauf. Er bleibt lesbar, wenn das Modul endet, aber nur bis zum letzten
     * gebuchten Tag: Werte liefert die Route dann über {@link ModulStichtag}. Ein Kunde, der das Modul nie hatte,
     * liest nichts.
     */
    boolean verlauf() default false;
}
