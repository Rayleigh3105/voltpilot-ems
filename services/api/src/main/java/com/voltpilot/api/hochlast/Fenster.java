package com.voltpilot.api.hochlast;

/**
 * Ein Hochlastzeitfenster einer Veröffentlichung: {@code von} einschließlich, {@code bis} ausschließlich, als
 * Ortszeit {@code HH:mm} im Viertelstundenraster ({@code bis} darf {@code 24:00} sein).
 */
public record Fenster(String jahreszeit, String von, String bis) {}
