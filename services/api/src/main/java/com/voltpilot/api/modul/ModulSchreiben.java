package com.voltpilot.api.modul;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Eine Schreibroute, deren Recht zur Basis gehört, deren Funktion aber zu einem Modul (VOE-156): das Recht sagt, WER darf,
 * diese Angabe, was gebucht sein muss. Rechte eines Moduls und Rechte nach Ziel brauchen sie nicht.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface ModulSchreiben {

    /** Die Kennung des Moduls im Katalog. */
    String value();
}
