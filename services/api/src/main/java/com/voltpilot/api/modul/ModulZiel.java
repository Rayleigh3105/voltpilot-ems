package com.voltpilot.api.modul;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Das Ziel einer Schreibroute, deren {@link com.voltpilot.api.zugriff.Recht} der Katalog {@code nach-ziel} nennt
 * (VOE-156): {@code RechtInterceptor} entscheidet damit, welches Paket die Route braucht. {@code ModulSperreArchitekturTest}
 * hält fest, dass jede solche Route sie trägt.
 *
 * <p>Fest ({@link Quelle#FEST}): die Route wirkt immer auf {@link #value()}. Sonst steht das Ziel im Pfad und wird aus
 * dem Entitätstyp gelesen - ein Verbraucher ({@link Quelle#VERBRAUCHER}) oder ein Ausgang eines Schaltmoduls
 * ({@link Quelle#IO_AUSGANG}, ohne Verbraucher am Ausgang gilt der Heizstab, denn das Anlegen eines Heizstabs prüft den
 * Ausgang vor dem Verbraucher).
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface ModulZiel {

    /** Die Zielart einer festen Route. */
    ZielArt value() default ZielArt.ANDERES;

    Quelle quelle() default Quelle.FEST;

    /** Die Pfadvariable mit der Kennung des Verbrauchers bzw. des Schaltmoduls. */
    String variable() default "";

    enum Quelle {
        FEST, VERBRAUCHER, IO_AUSGANG
    }
}
