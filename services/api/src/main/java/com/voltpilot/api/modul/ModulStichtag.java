package com.voltpilot.api.modul;

import java.time.Instant;
import java.time.LocalDate;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;

/**
 * Bis wann eine Leseroute Werte zeigt, wenn sie nur noch als Verlauf läuft: der letzte gebuchte Tag
 * ({@code verlaufBis}, {@link ModulTor}). Neueres - Messwerte, Perioden, die nach diesem Tag enden, Urteile darüber -
 * zeigt sie nicht; Gespeichertes bis dahin bleibt lesbar.
 *
 * <p>Gilt nur in der Anfrage, die das Tor so durchgelassen hat. Läufer und Schreibwege haben keinen Stichtag.
 */
public final class ModulStichtag {

    /** Das Attribut der Anfrage, unter dem der letzte gebuchte Tag liegt. */
    public static final String ATTRIBUT = ModulStichtag.class.getName();

    private ModulStichtag() {
    }

    static void setzen(LocalDate letzterTag) {
        RequestContextHolder.currentRequestAttributes()
                .setAttribute(ATTRIBUT, letzterTag, RequestAttributes.SCOPE_REQUEST);
    }

    private static LocalDate letzterTag() {
        RequestAttributes anfrage = RequestContextHolder.getRequestAttributes();
        return anfrage == null ? null
                : (LocalDate) anfrage.getAttribute(ATTRIBUT, RequestAttributes.SCOPE_REQUEST);
    }

    /** Der Augenblick nach dem letzten gebuchten Tag. */
    private static Instant ende(LocalDate letzterTag) {
        return letzterTag.plusDays(1).atStartOfDay(ModulLage.BETRIEBSZEIT).toInstant();
    }

    /** Gilt für diese Anfrage ein Stichtag? */
    public static boolean gilt() {
        return letzterTag() != null;
    }

    /** {@code jetzt}, höchstens aber der Augenblick nach dem letzten gebuchten Tag. */
    public static Instant jetzt(Instant jetzt) {
        LocalDate tag = letzterTag();
        return tag == null || jetzt.isBefore(ende(tag)) ? jetzt : ende(tag);
    }

    /** {@code heute}, höchstens aber der Tag nach dem letzten gebuchten - für „der letzte volle Monat“. */
    public static LocalDate heute(LocalDate heute) {
        LocalDate tag = letzterTag();
        return tag == null || !heute.isAfter(tag) ? heute : tag.plusDays(1);
    }

    /** {@code tag}, höchstens aber der letzte gebuchte - der Tag, den eine Ansicht ohne Angabe zeigt. */
    public static LocalDate tag(LocalDate tag) {
        LocalDate letzter = letzterTag();
        return letzter == null || !tag.isAfter(letzter) ? tag : letzter;
    }

    /** Liegt dieser Messzeitpunkt nach dem letzten gebuchten Tag? */
    public static boolean nach(Instant zeitpunkt) {
        LocalDate tag = letzterTag();
        return tag != null && !zeitpunkt.isBefore(ende(tag));
    }

    /** Endet die Periode (Ende ausschließlich) erst nach dem letzten gebuchten Tag? */
    public static boolean reichtUeber(Instant periodenEnde) {
        LocalDate tag = letzterTag();
        return tag != null && periodenEnde.isAfter(ende(tag));
    }

    /** Dasselbe für eine Periode aus Tagen; {@code letzterDerPeriode} gehört dazu. */
    public static boolean reichtUeber(LocalDate letzterDerPeriode) {
        LocalDate tag = letzterTag();
        return tag != null && letzterDerPeriode.isAfter(tag);
    }
}
