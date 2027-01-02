package com.voltpilot.api.ueberwachung;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.tenant.TenantContext;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Lesen und Schreiben der Überwachung (Alerting Scheibe 1): {@code ueberwachung},
 * {@code ueberwachung_instanz}, {@code alarm}, {@code alarm_verlauf}, {@code alarm_kennzeichen_lauf}
 * (Migration V20261015130000). Läuft immer unter {@link TenantContext} über die Laufzeitrolle
 * (RLS) - nie über die BYPASSRLS-Admin-Rolle (§6.6: der Läufer selbst hat keinen Zugriffs-Kontext,
 * sieht aber ohne {@code app.zugriff}/{@code app.standort_ids} automatisch das ganze Unternehmen).
 */
@Repository
public class UeberwachungRepository {

    private static final ObjectMapper JSON = new ObjectMapper();

    public record UeberwachungZeile(UUID id, UUID standortId, int fassung, String name, String wertart,
            JsonNode bezug, JsonNode bedingung, String schwere, JsonNode empfaenger, String herkunft,
            String angelegtVon, Instant probelaufBis, JsonNode ruhezeit) {

        /** Im Probelauf (§6.4, §6.8 Entwurf 1): ausgewertet, aber ohne Versand - noch nicht scharf. */
        public boolean imProbelauf(Instant jetzt) {
            return probelaufBis != null && jetzt.isBefore(probelaufBis);
        }
    }

    public record InstanzZeile(String zustand, Instant seit, JsonNode letzterWert, Instant letzteMesszeit,
            UUID offenerAlarm, Instant ausgewertetAm, Instant gesundAm) {
        static final InstanzZeile NEU = new InstanzZeile("normal", null, null, null, null, null, null);
    }

    public record AlarmZeile(UUID id, String kennzeichen, UUID ueberwachungId, UUID standortId,
            String bezugKennung, String wertart, String schwere, Instant ausgeloestAm, String zustand,
            Instant wiederNormalAm, String gesehenVon, Instant gesehenAm, Instant erledigtAm, boolean probelauf,
            int erinnerungenGesendet, Instant letzteErinnerungAm, UUID unterdrueckDurch) {}

    /**
     * Eine Zeile des Verlaufs-CSV (Entscheid 14A, §6.4 Nr. 8): dieselben Spalten wie das Meldungs-Center,
     * dazu Name und Herkunft der Regel (die Marke "eigene Überwachung") - ein JOIN auf {@code ueberwachung},
     * damit die CSV nie eine zweite Wahrheit über eine Regel führt.
     */
    public record VerlaufZeile(String kennzeichen, String wertart, String regelName, String herkunft,
            String bezugKennung, UUID standortId, String schwere, String zustand, Instant ausgeloestAm,
            Instant wiederNormalAm, String gesehenVon, Instant gesehenAm, Instant erledigtAm) {}

    private final JdbcTemplate jdbc;

    public UeberwachungRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // --------------------------------------------------------------- Aussaat (§7 Scheibe 1, Nr. 7)

    /** Alle Anlagen mit mindestens einer angenommenen Box - die Grundlage von "box.erreichbar". */
    public List<UUID> anlagenMitAngenommenerBox() {
        return jdbc.queryForList(
                "SELECT DISTINCT site_id FROM device WHERE status = 'claimed' AND site_id IS NOT NULL",
                UUID.class);
    }

    /** Alle Anlagen mit mindestens einer gemeldeten Datenquelle - Grundlage von "datenquelle.liefert_daten". */
    public List<UUID> anlagenMitDatenquelle() {
        return jdbc.queryForList("SELECT DISTINCT site_id FROM device_data_source_status", UUID.class);
    }

    /**
     * Alle Anlagen mit mindestens einer Ladesäule - Grundlage der zwei Ladepunkt-Meldungen ab Werk
     * ("Ein Ort fürs Laden" Scheibe 4, E6 = A).
     */
    public List<UUID> anlagenMitLadepunkt() {
        return jdbc.queryForList("SELECT DISTINCT site_id FROM ocpp_station", UUID.class);
    }

    /** Anlagen mit einer scharfen Steuerlogik (Grundlage der Aussaat von {@code steuerlogik.stoerung}). */
    public List<UUID> anlagenMitScharferLogik() {
        return jdbc.queryForList("SELECT DISTINCT site_id FROM steuerlogik WHERE zustand = 'scharf'", UUID.class);
    }

    /** Anlagen, deren Leistung schon einmal jemand im Portal begrenzt hat (Aussaat von {@code erzeuger.grenze_von_hand}). */
    public List<UUID> anlagenMitGrenzeVonHand() {
        return jdbc.queryForList("SELECT DISTINCT site_id FROM grenze_von_hand", UUID.class);
    }

    /** Anlagen mit einem Direktvermarktungs-Anschluss über den Entwurf hinaus (Aussaat der §6-Alarme). */
    public List<UUID> anlagenMitDirektvermarktung() {
        return jdbc.queryForList("SELECT DISTINCT site_id FROM direktvermarktung "
                + "WHERE zustand NOT IN ('entwurf', 'beendet')", UUID.class);
    }

    /**
     * Die Empfänger einer Regel ab Werk (Kunden-Alarmierung P2, KA-5 A): Kundenadministrator und Energiemanager im
     * ganzen Unternehmen, dazu Bearbeiter und Bedienberechtigt - jeder nur für seine Standorte, das entscheidet die
     * Sicht-Prüfung beim Senden. Leser nicht. Der Bestand bekam die zwei Rollen mit {@code V20261113160000}.
     */
    static final String EMPFAENGER_AB_WERK = "[{\"rolle\":\"kundenadministrator\"},{\"rolle\":\"energiemanager\"},"
            + "{\"rolle\":\"bearbeiter\"},{\"rolle\":\"bedienberechtigt\"}]";

    /**
     * Sät die Zeile ab Werk (Entscheid 2A), idempotent (Teil-Index {@code uq_ueberwachung_ab_werk}).
     * Empfänger: {@link #EMPFAENGER_AB_WERK} als Rollen, erst beim Versand aufgelöst (§6.4 "Mehrere Empfänger") - so
     * bekommt eine neue Kollegin die Meldungen ohne Regeländerung. Mit {@code empfaengerJson} statt der Rollen ab
     * Werk eine eigene Liste ({@code null} = die Rollen ab Werk) - die Probewoche der Biogas-Meldungen nennt für
     * sieben Tage nur die Person, die die Anlage eingerichtet hat.
     */
    public void seedAbWerk(UUID anlageId, UUID standortId, WerteKatalog.Eintrag eintrag, String empfaengerJson) {
        WerteKatalog.Vorschlag v = eintrag.vorschlag();
        String bedingung = """
                {"art":"zustand","ziel":%s,"dauer_s":%d,"erholen_s":%d}
                """.formatted(toJsonArray(v.ziel()), v.dauerS(), v.erholenS());
        String bezug = "{\"anlage\":\"" + anlageId + "\"}";
        String empfaenger = empfaengerJson == null ? EMPFAENGER_AB_WERK : empfaengerJson;
        jdbc.update("""
                INSERT INTO ueberwachung (tenant_id, standort_id, name, wertart, bezug, bedingung, schwere,
                       empfaenger, herkunft, aktiv, angelegt_von)
                VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?::jsonb, 'ab_werk', true, 'system')
                ON CONFLICT DO NOTHING
                """,
                TenantContext.get(), standortId, eintrag.name(), eintrag.wertart(), bezug, bedingung,
                v.schwere(), empfaenger);
    }

    /**
     * Die schon gesäten Paare (Wertart, Bezug) der gemeinsamen Regeln ab Werk dieses Kundenbereichs; Regeln eines
     * einzelnen Dings zählen nicht. Wer hier steht, wird nicht noch einmal gesät, so spart der Takt die Anweisungen je
     * Anlage. Gelesen unter RLS (eigener Kundenbereich).
     */
    public Set<String> abWerkGesaet() {
        return new HashSet<>(jdbc.query("""
                SELECT wertart, coalesce(bezug ->> 'anlage', bezug ->> 'messstelle', bezug ->> 'energieziel')
                  FROM ueberwachung
                 WHERE tenant_id = ? AND herkunft = 'ab_werk' AND bezug ->> 'ding' IS NULL
                   AND coalesce(bezug ->> 'anlage', bezug ->> 'messstelle', bezug ->> 'energieziel') IS NOT NULL
                """, (rs, n) -> rs.getString(1) + "|" + rs.getString(2), TenantContext.get()));
    }

    /** Der Schlüssel aus {@link #abWerkGesaet()} für eine Wertart an einer Anlage. */
    public static String abWerkSchluessel(String wertart, UUID anlageId) {
        return wertart + "|" + anlageId;
    }

    /** Privatkunde (Entscheid 15C, §6.10): der Kundenbereich hat die Betriebsart {@code endkunde}. */
    public boolean istEndkunde() {
        List<String> rows = jdbc.query("SELECT betriebsart FROM tenant WHERE id = ?",
                (rs, n) -> rs.getString(1), TenantContext.get());
        return !rows.isEmpty() && "endkunde".equals(rows.get(0));
    }

    /** Alle Anlagen des Kundenbereichs (RLS-Mandantenzaun) - Grundlage der Preis-Hinweis-Aussaat (15C). */
    public List<UUID> alleAnlagen() {
        return jdbc.queryForList("SELECT id FROM site", UUID.class);
    }

    // --------------------------------------------------------------------- Auswahl (§6.4 "Gilt für", Scheibe 4)

    /**
     * Die Anlagen EINES Standorts HEUTE (Alerting Scheibe 4, §6.4 "alle Anlagen des Standorts X") -
     * wird bei JEDEM Lauf neu gelesen, damit eine neu zugeordnete Anlage sofort mitüberwacht ist
     * ("neu hinzukommende Bezüge sind sofort mit überwacht").
     */
    public List<UUID> anlagenDesStandorts(UUID standortId) {
        return jdbc.query("""
                SELECT a.site_id FROM anlage_standort a
                 WHERE a.tenant_id = ? AND a.standort_id = ? AND a.aufgehoben_am IS NULL
                   AND daterange(a.gueltig_ab, a.gueltig_bis, '[]') @> uems_zugriff_heute(a.tenant_id)
                """, (rs, n) -> rs.getObject(1, UUID.class), TenantContext.get(), standortId);
    }

    /** Wie {@link #anlagenMitAngenommenerBox()}, aber auf einen Standort eingeschränkt ("alle Boxen des Standorts"). */
    public List<UUID> anlagenDesStandortsMitBox(UUID standortId) {
        return jdbc.query("""
                SELECT DISTINCT d.site_id FROM device d
                 JOIN anlage_standort a ON a.site_id = d.site_id AND a.tenant_id = ?
                WHERE d.status = 'claimed' AND d.site_id IS NOT NULL AND a.standort_id = ?
                  AND a.aufgehoben_am IS NULL
                  AND daterange(a.gueltig_ab, a.gueltig_bis, '[]') @> uems_zugriff_heute(a.tenant_id)
                """, (rs, n) -> rs.getObject(1, UUID.class), TenantContext.get(), standortId);
    }

    /** Die Gebotszone einer Anlage, oder {@code null} ohne eine (ältere Anlage ohne Preisreihe). */
    public String biddingZone(UUID anlageId) {
        List<String> rows = jdbc.query("SELECT bidding_zone FROM site WHERE id = ?",
                (rs, n) -> rs.getString(1), anlageId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Sät den Preis-Hinweis ab Werk EINGESCHALTET (Entscheid 15C, Abweichung von Empfehlung A,
     * §6.10 Punkt 4): die Schwelle kommt aus den eigenen Daten der Anlage (§6.1 Nr. 9 "Vorgaben,
     * die meistens passen"), nicht aus dem generischen {@code vorschlag}-Block des Katalogs (der
     * kennt nur Ziel-Zustände, keine Zahl) - deshalb ein eigener Säe-Weg statt {@link #seedAbWerk}.
     */
    public void seedAbWerkPreis(UUID anlageId, UUID standortId, WerteKatalog.Eintrag eintrag, double schwelle,
            double rueckkehr) {
        String bedingung = """
                {"art":"unter","schwelle":%s,"rueckkehr":%s,"dauer_s":300,"erholen_s":300}
                """.formatted(schwelle, rueckkehr);
        String bezug = "{\"anlage\":\"" + anlageId + "\"}";
        String empfaenger = "[{\"rolle\":\"kundenadministrator\"}]";
        jdbc.update("""
                INSERT INTO ueberwachung (tenant_id, standort_id, name, wertart, bezug, bedingung, schwere,
                       empfaenger, herkunft, aktiv, angelegt_von)
                VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, 'hinweis', ?::jsonb, 'ab_werk', true, 'system')
                ON CONFLICT DO NOTHING
                """,
                TenantContext.get(), standortId, eintrag.name(), eintrag.wertart(), bezug, bedingung, empfaenger);
    }

    /** Alle Anlagen mit einem hinterlegten Leistungspreis (Alerting Scheibe 4, §6.10 Punkt 3) -
     * Grundlage der Aussaat "Lastspitze droht" (Entscheid 2A). */
    public List<UUID> anlagenMitLeistungspreis() {
        return jdbc.queryForList("SELECT id FROM site WHERE leistungspreis_eur_kw IS NOT NULL", UUID.class);
    }

    /**
     * Sät "Lastspitze droht" ab Werk EINGESCHALTET (Entscheid 2A, §6.10 Punkt 3): wie {@link #seedAbWerkPreis} ein eigener Säe-Weg,
     * weil die Schwelle aus der laufenden Abrechnungsperiode der Anlage kommt, nicht aus dem
     * generischen {@code vorschlag}-Block des Katalogs.
     */
    public void seedAbWerkLastspitze(UUID anlageId, UUID standortId, WerteKatalog.Eintrag eintrag, double schwelle,
            double rueckkehr, String schwere, int dauerS) {
        String bedingung = """
                {"art":"ueber","schwelle":%s,"rueckkehr":%s,"dauer_s":%d,"erholen_s":300}
                """.formatted(schwelle, rueckkehr, dauerS);
        String bezug = "{\"anlage\":\"" + anlageId + "\"}";
        String empfaenger = EMPFAENGER_AB_WERK;
        jdbc.update("""
                INSERT INTO ueberwachung (tenant_id, standort_id, name, wertart, bezug, bedingung, schwere,
                       empfaenger, herkunft, aktiv, angelegt_von)
                VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?::jsonb, 'ab_werk', true, 'system')
                ON CONFLICT DO NOTHING
                """,
                TenantContext.get(), standortId, eintrag.name(), eintrag.wertart(), bezug, bedingung, schwere,
                empfaenger);
    }

    /**
     * Legt eine selbst angelegte Überwachung an (Alerting Scheibe 2, §6.8 "Vom Wert zur fertigen
     * Regel: drei Taps"): {@code herkunft} ist {@code 'eigen'} (additiv seit {@code V20261015140000})
     * oder, seit Scheibe 6 ({@code V20261017050000}, Entscheid 10A), {@code 'steuerung'} ("In
     * Überwachung umwandeln" einer alten {@code vp.notify.push}-Regelkarte) - die Rechte-Prüfung
     * (ueberwachung.eigene/verwalten) UND die Zulässigkeit des Herkunfts-Worts stehen in
     * {@link UeberwachungAnlegenService}, nicht hier. Ein {@code probelaufBis} ist seit Kunden-Alarmierung P2 (KA-3 A)
     * immer gewählt - die Zeile trägt das als {@code probelauf_gewaehlt}.
     */
    public UUID erstelleSelbstAngelegt(UUID standortId, String name, String wertart, String bezugJson,
            String bedingungJson, String schwere, String empfaengerJson, String herkunft, String angelegtVon,
            Instant probelaufBis) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO ueberwachung (id, tenant_id, standort_id, name, wertart, bezug, bedingung, schwere,
                       empfaenger, herkunft, aktiv, angelegt_von, probelauf_bis, probelauf_gewaehlt)
                VALUES (?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?::jsonb, ?, true, ?, ?, ?)
                """,
                id, TenantContext.get(), standortId, name, wertart, bezugJson, bedingungJson, schwere,
                empfaengerJson, herkunft, angelegtVon, ts(probelaufBis), probelaufBis != null);
        return id;
    }

    /** "Jetzt scharf schalten" (§6.8 Entwurf 1, per Tipper statt nach 30 Tagen): beendet den Probelauf sofort. */
    public boolean scharfSchalten(UUID id) {
        return jdbc.update("UPDATE ueberwachung SET probelauf_bis = NULL, geaendert_am = now() "
                + "WHERE id = ? AND probelauf_bis IS NOT NULL", id) > 0;
    }

    /**
     * Eine einzelne Regel - für die Rechte-Prüfung beim "scharf schalten"/Löschen (angelegt_von,
     * Empfänger). {@code geloescht_am IS NULL}: eine gelöschte Regel ist für jede Aktion an ihrer
     * Kennung (scharf schalten, Stummschalten, externe Empfänger) ebenso verschwunden wie aus der
     * "Überwachungen"-Liste - ihr Verlauf bleibt trotzdem über {@code alarm}/{@code alarm_verlauf}
     * erreichbar (Entscheid 3B).
     */
    public Optional<UeberwachungZeile> einzelneRegel(UUID id) {
        return jdbc.query("""
                SELECT id, standort_id, fassung, name, wertart, bezug::text AS bezug_json,
                       bedingung::text AS bedingung_json, schwere, empfaenger::text AS empfaenger_json,
                       herkunft, angelegt_von, probelauf_bis, ruhezeit::text AS ruhezeit_json
                  FROM ueberwachung WHERE id = ? AND geloescht_am IS NULL
                """, UeberwachungRepository::zeile, id).stream().findFirst();
    }

    /**
     * Löscht eine Regel (Soft-Delete, Abnahme-Befund, Entscheid 3B: Verlauf bleibt erhalten) -
     * {@code false}, wenn sie schon gelöscht ist oder nicht existiert (idempotent für den Dienst).
     * Physisch geht nicht: jeder jemals ausgelöste Alarm verweist per Fremdschlüssel auf diese Zeile.
     */
    public boolean loeschen(UUID id, String von, Instant jetzt) {
        return jdbc.update("""
                UPDATE ueberwachung SET geloescht_am = ?, geloescht_von = ?, geaendert_am = ?
                 WHERE id = ? AND geloescht_am IS NULL
                """, ts(jetzt), von, ts(jetzt), id) > 0;
    }

    private static String toJsonArray(List<String> werte) {
        if (werte == null || werte.isEmpty()) {
            return "[]";
        }
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < werte.size(); i++) {
            if (i > 0) {
                b.append(',');
            }
            b.append('"').append(werte.get(i)).append('"');
        }
        return b.append(']').toString();
    }

    // --------------------------------------------------------------------- Regel ändern und schalten (Kunden-Alarmierung P3)

    /** Eine Regel samt Schalter - die Liste "Das melden wir" zeigt auch ausgeschaltete (Kunden-Alarmierung P3). */
    public record RegelMitSchalter(UeberwachungZeile regel, boolean aktiv) {}

    /** Ob die (nicht gelöschte) Regel eingeschaltet ist; leer, wenn es sie nicht gibt oder der Zaun sie verbirgt. */
    public Optional<Boolean> aktiv(UUID id) {
        return jdbc.query("SELECT aktiv FROM ueberwachung WHERE id = ? AND geloescht_am IS NULL",
                (rs, n) -> rs.getBoolean("aktiv"), id).stream().findFirst();
    }

    /**
     * An- oder ausschalten - {@code false}, wenn die Regel schon so steht (idempotent für den Dienst). Die Fassung
     * bleibt: der Inhalt der Regel ändert sich nicht, nur ob der Läufer sie auswertet ({@link #aktive()}).
     */
    public boolean schalten(UUID id, boolean aktiv, Instant jetzt) {
        return jdbc.update("""
                UPDATE ueberwachung SET aktiv = ?, geaendert_am = ?
                 WHERE id = ? AND geloescht_am IS NULL AND aktiv <> ?
                """, aktiv, ts(jetzt), id, aktiv) > 0;
    }

    /**
     * Die neue Fassung einer Regel (Kunden-Alarmierung P3): Name, Bedingung, Schwere, Empfänger und Probelauf in
     * einem Zug, {@code fassung + 1}. Jede Meldung trägt die Fassung, mit der sie entstand ({@code alarm.fassung}).
     * Ein {@code probelaufBis} ist wie beim Anlegen immer gewählt ({@code probelauf_gewaehlt}, Kunden-Alarmierung P2).
     */
    public boolean aendern(UUID id, String name, String bedingungJson, String schwere, String empfaengerJson,
            Instant probelaufBis, Instant jetzt) {
        return jdbc.update("""
                UPDATE ueberwachung SET name = ?, bedingung = ?::jsonb, schwere = ?, empfaenger = ?::jsonb,
                       probelauf_bis = ?, probelauf_gewaehlt = ?, fassung = fassung + 1, geaendert_am = ?
                 WHERE id = ? AND geloescht_am IS NULL
                """, name, bedingungJson, schwere, empfaengerJson, ts(probelaufBis), probelaufBis != null, ts(jetzt),
                id) > 0;
    }

    /**
     * Vergisst den technischen Stand je Bezug (Dauer, Erholung) einer geänderten oder ausgeschalteten Regel - die
     * neue Fassung beginnt bei "normal", statt eine halb abgelaufene Wartezeit der alten Bedingung zu erben.
     */
    public void instanzenZuruecksetzen(UUID ueberwachungId) {
        // Dass ein Bezug schon in Ordnung war, hängt nicht an der Bedingung: ohne das ginge eine wartende Störung nach
        // einer Änderung als "bestand schon" ohne Nachricht in die Liste.
        jdbc.update("DELETE FROM ueberwachung_instanz WHERE ueberwachung_id = ? AND gesund_am IS NULL", ueberwachungId);
        jdbc.update("UPDATE ueberwachung_instanz SET zustand = 'normal', seit = NULL, letzter_wert = NULL, "
                + "letzte_messzeit = NULL, ausgewertet_am = NULL, offener_alarm = NULL WHERE ueberwachung_id = ?",
                ueberwachungId);
    }

    /**
     * Schließt einen offenen Alarm, weil seine Regel geändert oder ausgeschaltet wurde - der Grund
     * {@code regel_geaendert} steht seit {@code V20261015130000} in {@code alarm_erledigt_durch_chk}. Wie beim
     * Löschen kein {@code wieder_normal_am}: der Wert ist nicht zurückgekehrt.
     */
    public void alarmSchliessenRegelGeaendert(UUID alarmId, Instant jetzt) {
        jdbc.update("""
                UPDATE alarm SET zustand = 'erledigt', erledigt_am = ?, erledigt_durch = 'regel_geaendert'
                 WHERE id = ? AND zustand <> 'erledigt'
                """, ts(jetzt), alarmId);
    }

    /**
     * Lässt eine Regel ruhen: offene Meldungen schließen ({@code regel_geaendert}) und den Stand je Bezug vergessen,
     * damit nach der Buchung eine frische Wartezeit beginnt. Die Regel selbst bleibt unverändert. Ohne offene Meldung
     * und ohne Stand ändert der Aufruf nichts.
     */
    public void ruhenLassen(UUID ueberwachungId, Instant jetzt) {
        for (AlarmZeile alarm : offeneAlarmeDerRegel(ueberwachungId)) {
            alarmSchliessenRegelGeaendert(alarm.id(), jetzt);
            alarmVerlauf(alarm.id(), "erledigt", "system", "erledigt (Überwachung ruht)", null);
        }
        instanzenZuruecksetzen(ueberwachungId);
    }

    /** Anzeigenamen der genannten Konten dieses Kundenbereichs ({@code sub} → Name); ohne Namen kein Eintrag. */
    public java.util.Map<String, String> anzeigenamen(java.util.Collection<String> subs) {
        java.util.Map<String, String> namen = new java.util.HashMap<>();
        if (subs.isEmpty()) {
            return namen;
        }
        jdbc.query("SELECT sub, anzeigename FROM benutzer WHERE sub = ANY (?) AND NULLIF(btrim(anzeigename), '') IS NOT NULL",
                (java.sql.ResultSet rs) -> {
                    namen.put(rs.getString("sub"), rs.getString("anzeigename"));
                }, (Object) subs.toArray(new String[0]));
        return namen;
    }

    // --------------------------------------------------------------------- Regeln lesen

    /**
     * Jede nicht gelöschte Regel samt Schalter, älteste zuerst - die Liste "Das melden wir" (Kunden-Alarmierung P3)
     * zeigt auch ausgeschaltete, damit man sie wieder einschalten kann.
     */
    public List<RegelMitSchalter> alleRegeln() {
        return jdbc.query("""
                SELECT id, standort_id, fassung, name, wertart, bezug::text AS bezug_json,
                       bedingung::text AS bedingung_json, schwere, empfaenger::text AS empfaenger_json,
                       herkunft, angelegt_von, probelauf_bis, ruhezeit::text AS ruhezeit_json, aktiv
                  FROM ueberwachung WHERE geloescht_am IS NULL ORDER BY angelegt_am
                """, (rs, n) -> new RegelMitSchalter(zeile(rs, n), rs.getBoolean("aktiv")));
    }

    /** Alle aktiven Regeln des Kundenbereichs, älteste zuerst - ohne eine gelöschte (Entscheid 3B). */
    public List<UeberwachungZeile> aktive() {
        return jdbc.query("""
                SELECT id, standort_id, fassung, name, wertart, bezug::text AS bezug_json,
                       bedingung::text AS bedingung_json, schwere, empfaenger::text AS empfaenger_json,
                       herkunft, angelegt_von, probelauf_bis, ruhezeit::text AS ruhezeit_json
                  FROM ueberwachung WHERE aktiv = true AND geloescht_am IS NULL ORDER BY angelegt_am
                """, UeberwachungRepository::zeile);
    }

    /**
     * Der Verlauf je Periode für den CSV-Export (Entscheid 14A): jeder Alarm, der in {@code [von, bis)}
     * ausgelöst wurde, älteste zuerst - unabhängig vom heutigen Zustand (auch ein noch aktiver Alarm
     * aus der Periode gehört zu ihrem Verlauf).
     */
    public List<VerlaufZeile> verlaufJePeriode(Instant von, Instant bis) {
        return jdbc.query("""
                SELECT a.kennzeichen, a.wertart, u.name AS regel_name, u.herkunft, a.bezug_kennung,
                       a.standort_id, a.schwere, a.zustand, a.ausgeloest_am, a.wieder_normal_am,
                       a.gesehen_von, a.gesehen_am, a.erledigt_am
                  FROM alarm a JOIN ueberwachung u ON u.id = a.ueberwachung_id
                 WHERE a.ausgeloest_am >= ? AND a.ausgeloest_am < ?
                 ORDER BY a.ausgeloest_am
                """, UeberwachungRepository::verlaufZeile, ts(von), ts(bis));
    }

    private static VerlaufZeile verlaufZeile(ResultSet rs, int n) throws SQLException {
        return new VerlaufZeile(rs.getString("kennzeichen"), rs.getString("wertart"), rs.getString("regel_name"),
                rs.getString("herkunft"), rs.getString("bezug_kennung"), rs.getObject("standort_id", UUID.class),
                rs.getString("schwere"), rs.getString("zustand"), instant(rs.getTimestamp("ausgeloest_am")),
                instant(rs.getTimestamp("wieder_normal_am")), rs.getString("gesehen_von"),
                instant(rs.getTimestamp("gesehen_am")), instant(rs.getTimestamp("erledigt_am")));
    }

    private static UeberwachungZeile zeile(ResultSet rs, int n) throws SQLException {
        return new UeberwachungZeile(rs.getObject("id", UUID.class), rs.getObject("standort_id", UUID.class),
                rs.getInt("fassung"), rs.getString("name"), rs.getString("wertart"),
                json(rs.getString("bezug_json")), json(rs.getString("bedingung_json")), rs.getString("schwere"),
                json(rs.getString("empfaenger_json")), rs.getString("herkunft"), rs.getString("angelegt_von"),
                instant(rs.getTimestamp("probelauf_bis")), json(rs.getString("ruhezeit_json")));
    }

    private static JsonNode json(String text) {
        try {
            return text == null ? null : JSON.readTree(text);
        } catch (java.io.IOException e) {
            throw new IllegalStateException("Überwachung: ungültiges JSON '" + text + "'", e);
        }
    }

    /** Das Kurzzeichen eines Standorts (für {@code RechteAbleitung.Ziel.standort(kennzeichen)}, §6.6). */
    public String standortKurzzeichen(UUID standortId) {
        List<String> rows = jdbc.query("SELECT kurzzeichen FROM standort WHERE id = ? AND tenant_id = ?",
                (rs, n) -> rs.getString(1), standortId, TenantContext.get());
        return rows.isEmpty() ? null : rows.get(0);
    }

    /** Die Zeitzone eines Standorts (Alerting Scheibe 3, §6.4: "in der Zeitzone des Standorts"). */
    public String standortZeitzone(UUID standortId) {
        if (standortId == null) {
            return null;
        }
        List<String> rows = jdbc.query("SELECT zeitzone FROM standort WHERE id = ? AND tenant_id = ?",
                (rs, n) -> rs.getString(1), standortId, TenantContext.get());
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Die Anlage, auf die ein Alarm-Bezug zeigt - parst {@code "anlage:<id>"} direkt, löst
     * {@code "komponente:<id>;kanal=..."} über die Komponente auf (Alerting Scheibe 3, §6.4:
     * Stummschaltung einer ganzen Anlage muss auch komponentenbezogene Alarme treffen).
     */
    public UUID anlageDesAlarmBezugs(String bezugKennung) {
        String[] teile = bezugKennung.split(":", 2);
        if (teile.length != 2) {
            return null;
        }
        String id = teile[1].split(";", 2)[0];
        UUID uuid;
        try {
            uuid = UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            return null;
        }
        return "komponente".equals(teile[0]) ? anlageDerKomponente(uuid) : uuid;
    }

    /** Der Anzeigename der Anlage - für die Texte nach außen (§6.8). */
    public String anlageName(UUID anlageId) {
        List<String> rows = jdbc.query("SELECT name FROM site WHERE id = ?",
                (rs, n) -> rs.getString(1), anlageId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Die Anlage einer Komponente (Alerting Scheibe 2, Familie {@code geraet.messwert}, §6.3 Nr. 1):
     * eine Komponente IST ein Messpunkt ({@code measurement_point.id} - dieselbe Kennung, die
     * {@code telemetry_v2.entity_id} als Text trägt). {@code null}, wenn sie nicht (mehr) existiert
     * oder nicht sichtbar ist.
     */
    public UUID anlageDerKomponente(UUID komponenteId) {
        List<UUID> rows = jdbc.query("SELECT site_id FROM measurement_point WHERE id = ?",
                (rs, n) -> rs.getObject(1, UUID.class), komponenteId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    // --------------------------------------------------------------------- Standort einer Anlage

    /**
     * Der Standort, an dem die Anlage HEUTE hängt (Zeitzone des Kundenbereichs, wie
     * {@code uems_zugriff_anlage_sichtbar}) - {@code null}, wenn sie keinem gültig zugeordnet ist.
     */
    public UUID standortHeute(UUID anlageId) {
        List<UUID> rows = jdbc.query("""
                SELECT a.standort_id FROM anlage_standort a
                 WHERE a.tenant_id = ? AND a.site_id = ? AND a.aufgehoben_am IS NULL
                   AND daterange(a.gueltig_ab, a.gueltig_bis, '[]') @> uems_zugriff_heute(a.tenant_id)
                 ORDER BY a.gueltig_ab DESC LIMIT 1
                """, (rs, n) -> rs.getObject(1, UUID.class), TenantContext.get(), anlageId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    // --------------------------------------------------------------------- Je Ding

    /** Ein Kundenbereich, den es schon vor den Vorgaben je Ding gab: ihm schaltet sich nichts Neues ein. */
    public boolean istBestand() {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM meldungen_bestand WHERE tenant_id = ?)", Boolean.class,
                TenantContext.get()));
    }

    /**
     * Die Dinge mit eigener Zeile ab Werk, auch ausgeschaltete: für sie gilt die gemeinsame Regel ab Werk nicht.
     * Schlüssel {@link #dingSchluessel}.
     */
    public java.util.Map<String, Set<String>> eigeneDinge() {
        java.util.Map<String, Set<String>> out = new java.util.HashMap<>();
        jdbc.query("SELECT wertart, bezug ->> 'anlage', bedingung ->> 'art', bezug ->> 'ding' FROM ueberwachung "
                + "WHERE herkunft = 'ab_werk' AND geloescht_am IS NULL AND bezug ->> 'ding' IS NOT NULL",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> out
                        .computeIfAbsent(dingSchluessel(rs.getString(1), rs.getString(2), rs.getString(3)),
                                k -> new HashSet<>())
                        .add(rs.getString(4)));
        return out;
    }

    static String dingSchluessel(String wertart, String anlageId, String bedingungsart) {
        return wertart + "|" + anlageId + "|" + bedingungsart;
    }

    /** Die Bezug-Kennzeichen, zu denen eine Regel einen Stand hält. */
    public List<String> instanzKennungen(UUID ueberwachungId) {
        return jdbc.queryForList("SELECT bezug_kennung FROM ueberwachung_instanz WHERE ueberwachung_id = ?",
                String.class, ueberwachungId);
    }

    public void instanzLoeschen(UUID ueberwachungId, String bezugKennung) {
        jdbc.update("DELETE FROM ueberwachung_instanz WHERE ueberwachung_id = ? AND bezug_kennung = ?",
                ueberwachungId, bezugKennung);
    }

    /** Hängt eine offene Meldung samt ihrem Verlauf an das Ding, das sie weiterführt. */
    public void alarmUmhaengen(UUID alarmId, UUID ueberwachungId, String bezugKennung) {
        jdbc.update("UPDATE alarm SET ueberwachung_id = ?, bezug_kennung = ? WHERE id = ?", ueberwachungId,
                bezugKennung, alarmId);
    }

    /**
     * Die eigene Zeile eines Dings: eine Kopie der Regel der Anlage samt Vertretung, Ruhezeit, externen Empfängern und
     * laufender Stummschaltung - was für die Anlage gilt, gilt für das Ding, bis jemand es ändert.
     */
    public UUID kopiereFuerDing(UUID vorlage, String ding) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO ueberwachung (id, tenant_id, standort_id, name, wertart, bezug, bedingung, schwere,
                       empfaenger, herkunft, aktiv, angelegt_von, ruhezeit, probelauf_bis, probelauf_gewaehlt,
                       vertretung, vertretung_nach_s)
                SELECT ?, tenant_id, standort_id, name, wertart, bezug || jsonb_build_object('ding', ?::text),
                       bedingung, schwere, empfaenger, herkunft, aktiv, angelegt_von, ruhezeit, probelauf_bis,
                       probelauf_gewaehlt, vertretung, vertretung_nach_s
                  FROM ueberwachung WHERE id = ?
                """, id, ding, vorlage);
        // Nur bestätigte Adressen: eine offene Bestätigung gehört zur Regel der Anlage.
        jdbc.update("""
                INSERT INTO ueberwachung_externer_empfaenger (tenant_id, ueberwachung_id, email, bestaetigt_am,
                       abbestellen_token, aktiv, hinzugefuegt_von, erstellt_am, bezeichnung, installateur_sub)
                SELECT tenant_id, ?, email, bestaetigt_am, gen_random_uuid()::text, aktiv, hinzugefuegt_von,
                       erstellt_am, bezeichnung, installateur_sub
                  FROM ueberwachung_externer_empfaenger
                 WHERE ueberwachung_id = ? AND aktiv AND bestaetigt_am IS NOT NULL
                """, id, vorlage);
        jdbc.update("""
                INSERT INTO stummschaltung (tenant_id, standort_id, auswahl, von, bis, grund, von_wem)
                SELECT tenant_id, standort_id, jsonb_build_object('regel', ?::text), von, bis, grund, von_wem
                  FROM stummschaltung WHERE auswahl ->> 'regel' = ?::text AND bis > now()
                """, id.toString(), vorlage.toString());
        return id;
    }

    /** Merkt je abschaltbarer Prüfung, ob und seit wann sie läuft ({@code ueberwachung_pruefung}). */
    public void pruefungStand(String pruefung, boolean laeuft, Instant jetzt) {
        if (laeuft) {
            jdbc.update("UPDATE ueberwachung_pruefung SET eingeschaltet_seit = ? WHERE pruefung = ? "
                    + "AND eingeschaltet_seit IS NULL", ts(jetzt), pruefung);
        } else {
            jdbc.update("""
                    INSERT INTO ueberwachung_pruefung (tenant_id, pruefung, eingeschaltet_seit) VALUES (?, ?, NULL)
                    ON CONFLICT (tenant_id, pruefung) DO UPDATE SET eingeschaltet_seit = NULL
                     WHERE ueberwachung_pruefung.eingeschaltet_seit IS NOT NULL
                    """, TenantContext.get(), pruefung);
        }
    }

    /** Seit wann jede Prüfung läuft; kein Eintrag, wenn sie nie aus war oder gerade aus ist. */
    public java.util.Map<String, Instant> pruefungenSeit() {
        java.util.Map<String, Instant> seit = new java.util.HashMap<>();
        jdbc.query("SELECT pruefung, eingeschaltet_seit FROM ueberwachung_pruefung "
                + "WHERE eingeschaltet_seit IS NOT NULL",
                rs -> {
                    seit.put(rs.getString(1), instant(rs.getTimestamp(2)));
                });
        return seit;
    }

    /** Legt eine fertige Regel an ({@code herkunft = 'ab_werk'}); {@code null}, wenn es sie schon gibt. */
    public UUID seedEreignis(UUID standortId, String name, String wertart, String bezugJson, String bedingungJson,
            String schwere, String empfaengerJson, boolean aktiv) {
        UUID id = UUID.randomUUID();
        int n = jdbc.update("""
                INSERT INTO ueberwachung (id, tenant_id, standort_id, name, wertart, bezug, bedingung, schwere,
                       empfaenger, herkunft, aktiv, angelegt_von)
                VALUES (?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?::jsonb, 'ab_werk', ?, 'system')
                ON CONFLICT DO NOTHING
                """, id, TenantContext.get(), standortId, name, wertart, bezugJson, bedingungJson, schwere,
                empfaengerJson, aktiv);
        return n == 0 ? null : id;
    }

    public boolean wartetAufOrt(UUID messstelle) {
        return !jdbc.queryForList("SELECT 1 FROM messstelle m WHERE m.id = ? AND m.art = 'gemessen' AND NOT EXISTS "
                + "(SELECT 1 FROM messstelle_ort o WHERE o.messstelle_id = m.id AND o.aufgehoben_am IS NULL "
                + "AND daterange(o.gueltig_ab, o.gueltig_bis, '[]') @> ?::date)", Integer.class, messstelle,
                java.sql.Date.valueOf(java.time.LocalDate.now(com.voltpilot.api.history.HistoryRange.ZONE))).isEmpty();
    }

    public boolean unternehmensweit() {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT uems_zugriff_unternehmensweit()", Boolean.class));
    }

    public List<UUID> alleMessstellen() {
        return jdbc.queryForList("SELECT id FROM messstelle", UUID.class);
    }

    public List<UUID> alleEnergieziele() {
        return jdbc.queryForList("SELECT id FROM energieziel", UUID.class);
    }

    // --------------------------------------------------------------------- Instanz (§6.5)

    public InstanzZeile instanz(UUID ueberwachungId, String bezugKennung) {
        List<InstanzZeile> rows = jdbc.query("""
                SELECT zustand, seit, letzter_wert::text AS letzter_wert_json, letzte_messzeit, offener_alarm,
                       ausgewertet_am, gesund_am
                  FROM ueberwachung_instanz WHERE ueberwachung_id = ? AND bezug_kennung = ?
                """, (rs, n) -> new InstanzZeile(rs.getString("zustand"), instant(rs.getTimestamp("seit")),
                        json(rs.getString("letzter_wert_json")), instant(rs.getTimestamp("letzte_messzeit")),
                        rs.getObject("offener_alarm", UUID.class), instant(rs.getTimestamp("ausgewertet_am")),
                        instant(rs.getTimestamp("gesund_am"))),
                ueberwachungId, bezugKennung);
        return rows.isEmpty() ? InstanzZeile.NEU : rows.get(0);
    }

    public void instanzSpeichern(UUID ueberwachungId, String bezugKennung, String zustand, Instant seit,
            String letzterWertJson, Instant letzteMesszeit, UUID offenerAlarm, Instant jetzt) {
        jdbc.update("""
                INSERT INTO ueberwachung_instanz (tenant_id, ueberwachung_id, bezug_kennung, zustand, seit,
                       letzter_wert, letzte_messzeit, ausgewertet_am, offener_alarm)
                VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?)
                ON CONFLICT (tenant_id, ueberwachung_id, bezug_kennung) DO UPDATE SET
                       zustand = EXCLUDED.zustand, seit = EXCLUDED.seit, letzter_wert = EXCLUDED.letzter_wert,
                       letzte_messzeit = EXCLUDED.letzte_messzeit, ausgewertet_am = EXCLUDED.ausgewertet_am,
                       offener_alarm = EXCLUDED.offener_alarm
                """, TenantContext.get(), ueberwachungId, bezugKennung, zustand, ts(seit), letzterWertJson,
                ts(letzteMesszeit), ts(jetzt), offenerAlarm);
    }

    // --------------------------------------------------------------------- Kennzeichen (§9)

    /** AL-JJJJ-nnnnnn, nie wiederverwendet - der Zähler je Kundenbereich und Jahr, atomar erhöht. */
    public String naechstesKennzeichen(Instant jetzt) {
        int jahr = jetzt.atZone(ZoneOffset.UTC).getYear();
        Integer nr = jdbc.queryForObject("""
                INSERT INTO alarm_kennzeichen_lauf (tenant_id, jahr, naechste_nr) VALUES (?, ?, 2)
                ON CONFLICT (tenant_id, jahr) DO UPDATE SET naechste_nr = alarm_kennzeichen_lauf.naechste_nr + 1
                RETURNING naechste_nr - 1
                """, Integer.class, TenantContext.get(), jahr);
        return "AL-%d-%06d".formatted(jahr, nr);
    }

    // --------------------------------------------------------------------- Alarm (§6.5, §9)

    public UUID alarmErzeugen(UeberwachungZeile regel, String bezugKennung, UUID standortId, Instant jetzt,
            String wertJson, boolean probelauf) {
        return alarmErzeugen(regel, bezugKennung, standortId, jetzt, wertJson, probelauf, null);
    }

    /**
     * Wie oben, aber mit {@code unterdrueckDurch} (Alerting Scheibe 4, §6.4 Nr. 7 "Abhängige
     * Meldungen schweigen"): der Alarm EINER Box-/Datenquelle-Meldung derselben Anlage, unter der
     * dieser Alarm im Center steht - ausgewertet und nachweisbar (§6.5), aber ohne eigenen Versand
     * (siehe {@link UeberwachungsService#ausloesen}).
     */
    public UUID alarmErzeugen(UeberwachungZeile regel, String bezugKennung, UUID standortId, Instant jetzt,
            String wertJson, boolean probelauf, UUID unterdrueckDurch) {
        UUID id = UUID.randomUUID();
        String kennzeichen = naechstesKennzeichen(jetzt);
        jdbc.update("""
                INSERT INTO alarm (id, tenant_id, standort_id, kennzeichen, ueberwachung_id, fassung,
                       bezug_kennung, wertart, schwere, ausgeloest_am, wert_beim_ausloesen, zustand, probelauf,
                       unterdrueckt_durch)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, 'aktiv', ?, ?)
                """, id, TenantContext.get(), standortId, kennzeichen, regel.id(), regel.fassung(),
                bezugKennung, regel.wertart(), regel.schwere(), ts(jetzt), wertJson, probelauf, unterdrueckDurch);
        return id;
    }

    /** Ein offener Alarm samt seinem Bezug-Kennzeichen. */
    public record OffenerAlarm(UUID id, String bezugKennung) {}

    /**
     * Die offenen Alarme der Wertarten an einer Anlage, ob für die ganze Anlage ({@code anlage:<id>}) oder für eines
     * ihrer Dinge ({@code anlage:<id>;ding=<ding>}); der älteste zuerst.
     */
    public List<OffenerAlarm> offeneAlarmeAufAnlage(UUID anlageId, List<String> wertarten) {
        String anlage = "anlage:" + anlageId;
        return jdbc.query("""
                SELECT id, bezug_kennung FROM alarm
                 WHERE (bezug_kennung = ? OR bezug_kennung LIKE ?) AND wertart = ANY (?) AND zustand <> 'erledigt'
                 ORDER BY ausgeloest_am
                """, (rs, n) -> new OffenerAlarm(rs.getObject(1, UUID.class), rs.getString(2)), anlage, anlage + ";%",
                wertarten.toArray(String[]::new));
    }

    public void alarmVerlauf(UUID alarmId, String art, String wer, String text, String wertJson) {
        jdbc.update("""
                INSERT INTO alarm_verlauf (tenant_id, alarm_id, art, wer, wert, text)
                VALUES (?, ?, ?, ?, ?::jsonb, ?)
                """, TenantContext.get(), alarmId, art, wer, wertJson, text);
    }

    /** Jeder noch offene (nicht erledigte) Alarm EINER Regel - zum Schließen beim Löschen der Regel. */
    public List<AlarmZeile> offeneAlarmeDerRegel(UUID ueberwachungId) {
        return jdbc.query("SELECT " + ALARM_SPALTEN + " FROM alarm WHERE ueberwachung_id = ? AND zustand <> 'erledigt'",
                UeberwachungRepository::alarmZeile, ueberwachungId);
    }

    /**
     * Schließt einen Alarm, weil seine Regel gelöscht wurde (Abnahme-Befund, Entscheid 3B: der
     * Alarm selbst und sein Verlauf bleiben - nur sein Zustand wechselt, wie {@link #alarmWiederNormal}).
     * Anders als dort kein {@code wieder_normal_am}: der Wert ist nicht zurückgekehrt, die Regel
     * wurde entfernt.
     */
    public void alarmSchliessenRegelGeloescht(UUID alarmId, Instant jetzt) {
        jdbc.update("""
                UPDATE alarm SET zustand = 'erledigt', erledigt_am = ?, erledigt_durch = 'regel_geloescht'
                 WHERE id = ?
                """, ts(jetzt), alarmId);
    }

    /** Das Beobachtete ist weg: wie beim Löschen der Regel kein {@code wieder_normal_am}, nichts ist zurückgekehrt. */
    public void alarmSchliessenSichtVerloren(UUID alarmId, Instant jetzt) {
        jdbc.update("""
                UPDATE alarm SET zustand = 'erledigt', erledigt_am = ?, erledigt_durch = 'sicht_verloren'
                 WHERE id = ? AND zustand <> 'erledigt'
                """, ts(jetzt), alarmId);
    }

    public void alarmWiederNormal(UUID alarmId, Instant jetzt, boolean erledigen) {
        if (erledigen) {
            jdbc.update("""
                    UPDATE alarm SET wieder_normal_am = ?, zustand = 'erledigt', erledigt_am = ?,
                           erledigt_durch = 'wert' WHERE id = ?
                    """, ts(jetzt), ts(jetzt), alarmId);
        } else {
            jdbc.update("UPDATE alarm SET wieder_normal_am = ? WHERE id = ?", ts(jetzt), alarmId);
        }
    }

    /** "Gesehen" (3B: freiwillig, speist nur den Verlauf - keine Quittierungspflicht). */
    public boolean gesehen(UUID alarmId, String wer, Instant jetzt) {
        return jdbc.update("""
                UPDATE alarm SET gesehen_von = ?, gesehen_am = ? WHERE id = ? AND gesehen_von IS NULL
                """, wer, ts(jetzt), alarmId) > 0;
    }

    /**
     * Was der Text einer Meldung aus ihrer Regel und ihrem Auslösen braucht (Kunden-Alarmierung P1): Herkunft, Name
     * und Bedingung der Regel - auch einer inzwischen gelöschten - und der Wert beim Auslösen.
     */
    public record TextAngaben(String herkunft, String regelName, JsonNode bedingung, JsonNode wert) {}

    public java.util.Map<UUID, TextAngaben> textAngaben(java.util.Collection<UUID> alarmIds) {
        java.util.Map<UUID, TextAngaben> ergebnis = new java.util.HashMap<>();
        if (alarmIds.isEmpty()) {
            return ergebnis;
        }
        jdbc.query("""
                SELECT a.id, u.herkunft, u.name, u.bedingung::text AS bedingung_json,
                       a.wert_beim_ausloesen::text AS wert_json
                  FROM alarm a JOIN ueberwachung u ON u.id = a.ueberwachung_id AND u.tenant_id = a.tenant_id
                 WHERE a.id = ANY (?)
                """, ps -> ps.setArray(1, ps.getConnection().createArrayOf("uuid", alarmIds.toArray())), rs -> {
            ergebnis.put(rs.getObject("id", UUID.class), new TextAngaben(rs.getString("herkunft"),
                    rs.getString("name"), json(rs.getString("bedingung_json")), json(rs.getString("wert_json"))));
        });
        return ergebnis;
    }

    /**
     * {@code gesehen_von} liest den Anzeigenamen des Kontos (Kunden-Alarmierung P0: „Gesehen von 8664636f-…“ zeigte die
     * Kennung). Ältere Zeilen tragen die Kennung ({@code sub}), neuere schon den Namen; ohne Spiegel-Zeile bleibt der
     * gespeicherte Wert. Jede Abfrage mit diesen Spalten liest {@code FROM alarm} ohne Alias.
     */
    private static final String GESEHEN_VON_NAME = "COALESCE((SELECT NULLIF(btrim(b.anzeigename), '') FROM benutzer b "
            + "WHERE b.tenant_id = alarm.tenant_id AND b.sub = alarm.gesehen_von), gesehen_von) AS gesehen_von";

    private static final String ALARM_SPALTEN = "id, kennzeichen, ueberwachung_id, standort_id, bezug_kennung, "
            + "wertart, schwere, ausgeloest_am, zustand, wieder_normal_am, " + GESEHEN_VON_NAME + ", gesehen_am, erledigt_am, "
            + "probelauf, erinnerungen_gesendet, letzte_erinnerung_am, unterdrueckt_durch";

    public Optional<AlarmZeile> alarm(UUID id) {
        return jdbc.query("SELECT " + ALARM_SPALTEN + " FROM alarm WHERE id = ?",
                UeberwachungRepository::alarmZeile, id).stream().findFirst();
    }

    /** Mehrere Meldungen nach Kennung (Kunden-Alarmierung P4, Zustellstand) - was der Standort-Zaun zeigt. */
    public List<AlarmZeile> alarme(List<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbc.query("SELECT " + ALARM_SPALTEN + " FROM alarm WHERE id = ANY (?::uuid[])",
                UeberwachungRepository::alarmZeile, (Object) ids.stream().map(UUID::toString).toArray(String[]::new));
    }

    /** Welche dieser Meldungen hielt KA-4 B „höchstens einmal am Tag“ still (Verlauf-Eintrag beim Auslösen)? */
    public java.util.Set<UUID> heuteSchonGemeldet(List<UUID> ids) {
        return mitVersandVermerk(ids, UeberwachungsService.VERSAND_HEUTE_SCHON);
    }

    /** Welche dieser Meldungen ging wegen eines schon alten Ausfalls nicht hinaus? */
    public java.util.Set<UUID> nurImPortal(List<UUID> ids) {
        return mitVersandVermerk(ids, UeberwachungsService.VERSAND_NUR_PORTAL);
    }

    /** Welche dieser Meldungen ging nicht hinaus, weil ihr Zustand schon vorher bestand? */
    public java.util.Set<UUID> schonVorher(List<UUID> ids) {
        return mitVersandVermerk(ids, UeberwachungsService.VERSAND_BESTAND);
    }

    /** Merkt, dass eine Regel ihr Ding seit {@code ab} in gutem Zustand gesehen hat; schreibt nur das erste Mal. */
    public void gesundGesehen(UUID ueberwachungId, String bezugKennung, Instant ab, Instant jetzt) {
        jdbc.update("""
                INSERT INTO ueberwachung_instanz (tenant_id, ueberwachung_id, bezug_kennung, zustand, ausgewertet_am,
                       gesund_am)
                VALUES (?, ?, ?, 'normal', ?, ?)
                ON CONFLICT (tenant_id, ueberwachung_id, bezug_kennung) DO UPDATE SET gesund_am = EXCLUDED.gesund_am
                 WHERE ueberwachung_instanz.gesund_am IS NULL OR ueberwachung_instanz.gesund_am < ?
                """, TenantContext.get(), ueberwachungId, bezugKennung, ts(jetzt), ts(jetzt), ts(ab));
    }

    /** Der Stand eines Bezugs geht samt allem, was an ihm gemerkt ist, an die eigene Zeile eines Dings. */
    public void instanzKopieren(UUID vonRegel, UUID nachRegel, String bezugKennung) {
        jdbc.update("""
                INSERT INTO ueberwachung_instanz (tenant_id, ueberwachung_id, bezug_kennung, zustand, seit,
                       letzter_wert, letzte_messzeit, ausgewertet_am, offener_alarm, gesund_am)
                SELECT tenant_id, ?, bezug_kennung, zustand, seit, letzter_wert, letzte_messzeit, ausgewertet_am,
                       offener_alarm, gesund_am
                  FROM ueberwachung_instanz WHERE ueberwachung_id = ? AND bezug_kennung = ?
                """, nachRegel, vonRegel, bezugKennung);
    }

    /**
     * Seit wann es das Ding dieses Bezugs gibt; an der Anlage als Ganzes seit ihrem ersten Gerät. {@code null}, wenn es
     * nicht mehr da ist.
     */
    public Instant angelegtAm(WerteLeser.Bezug bezug, UUID anlageId) {
        String ding = bezug.ding();
        if ("komponente".equals(bezug.art())
                || ding != null && (ding.startsWith(Fertigmeldungen.WECHSELRICHTER + ":")
                        || ding.startsWith(Fertigmeldungen.SPEICHER + ":"))) {
            Object id = ding == null ? bezug.id() : UUID.fromString(Dinge.kennung(ding));
            return einZeitpunkt("SELECT created_at FROM measurement_point WHERE id = ?", id);
        }
        if (ding != null && ding.startsWith(Fertigmeldungen.MOTOR + ":")) {
            return einZeitpunkt("SELECT min(t.created_at) FROM geraet_teil t JOIN geraet g ON g.id = t.geraet_id "
                    + "WHERE g.site_id = ? AND t.te_nr = ? AND g.ausgebaut_am IS NULL AND t.ausgebaut_am IS NULL",
                    anlageId, Integer.valueOf(Dinge.kennung(ding)));
        }
        return einZeitpunkt("SELECT coalesce((SELECT min(created_at) FROM measurement_point WHERE site_id = s.id), "
                + "s.created_at) FROM site s WHERE s.id = ?", anlageId);
    }

    private Instant einZeitpunkt(String sql, Object... args) {
        return jdbc.query(sql, rs -> rs.next() ? instant(rs.getTimestamp(1)) : null, args);
    }

    /**
     * Reiner Messkunde: eine bestehende Funktion „Messen“ an einem nicht archivierten Standort und keine Teilnahme am
     * Steuern. Ohne jede Funktion ist niemand Messkunde - die Zeilen legt nur der Assistent „Steuern &amp; Optimieren“
     * oder der Start einer Funktion an, und ein neuer Kunde hat sie noch nicht.
     */
    public boolean nurMessen() {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM funktion f JOIN standort s ON s.id = f.standort_id
                                WHERE f.funktion = 'messen' AND f.zustand <> 'archiviert' AND s.archiviert_am IS NULL)
                   AND NOT EXISTS (SELECT 1 FROM funktion_teilnahme WHERE zustand <> 'archiviert')
                """, Boolean.class));
    }

    private java.util.Set<UUID> mitVersandVermerk(List<UUID> ids, String vermerk) {
        if (ids.isEmpty()) {
            return java.util.Set.of();
        }
        return new java.util.HashSet<>(jdbc.query("SELECT DISTINCT alarm_id FROM alarm_verlauf WHERE art = 'versand' "
                + "AND text = ? AND alarm_id = ANY (?::uuid[])", (rs, n) -> rs.getObject(1, UUID.class),
                vermerk, (Object) ids.stream().map(UUID::toString).toArray(String[]::new)));
    }

    /** Jetzt = nicht erledigt; Verlauf = erledigt - höchstens {@code limit}, jüngste zuerst. */
    public List<AlarmZeile> liste(boolean erledigt, int limit) {
        return jdbc.query("SELECT " + ALARM_SPALTEN + " FROM alarm WHERE (zustand = 'erledigt') = ? "
                + "ORDER BY ausgeloest_am DESC LIMIT ?", UeberwachungRepository::alarmZeile, erledigt, limit);
    }

    /** Die Zahl an der Glocke. Hinweise zählen nicht mit (Kunden-Alarmierung P2, KA-4 B): sie stehen unter „Leise“. */
    public long ungeseheneZahl() {
        Long n = jdbc.queryForObject("SELECT count(*) FROM alarm WHERE zustand <> 'erledigt' AND gesehen_von IS NULL "
                + "AND schwere <> 'hinweis'", Long.class);
        return n == null ? 0 : n;
    }

    /** Für die Farbe der Glocke (§6.8: "Mit einer dringenden Meldung trägt die Zahl die Farbe für Dringend"). */
    public boolean hatUngeseheneDringende() {
        Boolean b = jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM alarm "
                + "WHERE zustand <> 'erledigt' AND gesehen_von IS NULL AND schwere = 'dringend')", Boolean.class);
        return Boolean.TRUE.equals(b);
    }

    /** Was beim Auslösen nur ins Portal ging, geht auch später in keiner Nachricht hinaus. */
    private static final String NICHT_NUR_PORTAL = "(wert_beim_ausloesen->>'nur_portal') IS DISTINCT FROM 'true'";

    /**
     * Dringende, nicht gesehene Alarme mit noch offenen Erinnerungen (Alerting Scheibe 3, §6.5):
     * nach 1 Stunde, danach alle 4 Stunden, höchstens dreimal; endet bei "Gesehen" ODER "Erledigt"
     * (Entscheid 3B - {@code zustand = 'aktiv'} schließt beides aus).
     */
    public List<AlarmZeile> dringendOhneGesehenFuerErinnerung() {
        // Kunden-Alarmierung P2 (KA-3): nur Meldungen, die auch hinausgingen - eine Probelauf-Meldung oder eine,
        // die unter der Meldung ihrer Box steht, wurde nie gesendet und wird darum auch nicht erinnert.
        return jdbc.query("SELECT " + ALARM_SPALTEN + " FROM alarm WHERE zustand = 'aktiv' "
                + "AND schwere = 'dringend' AND gesehen_von IS NULL AND erinnerungen_gesendet < 3 "
                + "AND NOT probelauf AND unterdrueckt_durch IS NULL AND " + NICHT_NUR_PORTAL,
                UeberwachungRepository::alarmZeile);
    }

    /**
     * KA-4 B „höchstens einmal am Tag“: gab es zu dieser Regel und diesem Bezug seit {@code tagesBeginn} schon eine
     * andere Meldung (außerhalb eines Probelaufs)? Dann ging die schon hinaus, diese bleibt still.
     */
    public boolean heuteSchonAusgeloest(UUID regelId, String bezugKennung, UUID ohneAlarm, Instant tagesBeginn) {
        Boolean b = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM alarm WHERE ueberwachung_id = ? AND bezug_kennung = ? AND id <> ?
                                 AND ausgeloest_am >= ? AND NOT probelauf)
                """, Boolean.class, regelId, bezugKennung, ohneAlarm, ts(tagesBeginn));
        return Boolean.TRUE.equals(b);
    }

    /** Vertretung und Frist einer Überwachung (Spalten {@code vertretung}, {@code vertretung_nach_s}). */
    public record VertretungZeile(JsonNode vertretung, int nachS) {
        public boolean gesetzt() {
            return vertretung != null && vertretung.isArray() && !vertretung.isEmpty();
        }
    }

    public Optional<VertretungZeile> vertretung(UUID ueberwachungId) {
        return jdbc.query("SELECT vertretung::text AS v, vertretung_nach_s FROM ueberwachung "
                + "WHERE id = ? AND geloescht_am IS NULL", UeberwachungRepository::vertretungZeile, ueberwachungId)
                .stream().findFirst();
    }

    /** Vertretung und Frist aller nicht gelöschten Regeln, für die Liste "Das melden wir". */
    public java.util.Map<UUID, VertretungZeile> vertretungen() {
        java.util.Map<UUID, VertretungZeile> je = new java.util.HashMap<>();
        jdbc.query("SELECT id, vertretung::text AS v, vertretung_nach_s FROM ueberwachung WHERE geloescht_am IS NULL",
                (ResultSet rs) -> {
                    je.put(rs.getObject("id", UUID.class), vertretungZeile(rs, 0));
                });
        return je;
    }

    /**
     * Setzt Vertretung und Frist, ohne eine neue Fassung zu beginnen: offene Meldungen bleiben offen
     * (anders als {@link #aendern}) - wer die Vertretung wechselt, will keine Meldung schließen.
     */
    public boolean vertretungSetzen(UUID ueberwachungId, String vertretungJson, int nachS, Instant jetzt) {
        return jdbc.update("UPDATE ueberwachung SET vertretung = ?::jsonb, vertretung_nach_s = ?, geaendert_am = ? "
                + "WHERE id = ? AND geloescht_am IS NULL", vertretungJson, nachS, ts(jetzt), ueberwachungId) > 0;
    }

    /**
     * Dringende Meldungen, die ihre Frist ohne "Gesehen" überschritten haben und deren Überwachung eine
     * Vertretung kennt. Wie bei der Erinnerung nur, was auch hinausging (kein Probelauf, nicht unter der
     * Meldung einer Box); {@code zustand = 'aktiv'} schließt gesehene und erledigte aus.
     */
    public List<AlarmZeile> dringendFuerVertretung(Instant jetzt) {
        return jdbc.query("SELECT " + ALARM_SPALTEN + " FROM alarm WHERE zustand = 'aktiv' "
                + "AND schwere = 'dringend' AND gesehen_von IS NULL AND vertretung_am IS NULL "
                + "AND NOT probelauf AND unterdrueckt_durch IS NULL AND " + NICHT_NUR_PORTAL + " AND EXISTS ("
                + "SELECT 1 FROM ueberwachung u WHERE u.id = alarm.ueberwachung_id AND u.geloescht_am IS NULL "
                + "AND u.vertretung IS NOT NULL AND jsonb_array_length(u.vertretung) > 0 "
                + "AND alarm.ausgeloest_am + u.vertretung_nach_s * interval '1 second' <= ?)",
                UeberwachungRepository::alarmZeile, ts(jetzt));
    }

    /** {@code true} nur beim ersten Mal: die Vertretung bekommt eine Meldung höchstens einmal. */
    public boolean vertretungVermerken(UUID alarmId, Instant jetzt) {
        return jdbc.update("UPDATE alarm SET vertretung_am = ? WHERE id = ? AND vertretung_am IS NULL",
                ts(jetzt), alarmId) > 0;
    }

    private static VertretungZeile vertretungZeile(ResultSet rs, int n) throws SQLException {
        return new VertretungZeile(json(rs.getString("v")), rs.getInt("vertretung_nach_s"));
    }

    public void erinnerungVermerken(UUID alarmId, Instant jetzt) {
        jdbc.update("UPDATE alarm SET erinnerungen_gesendet = erinnerungen_gesendet + 1, letzte_erinnerung_am = ? "
                + "WHERE id = ?", ts(jetzt), alarmId);
    }

    /**
     * Für die Tages-Zusammenfassung (§6.4 Nr. 6): aktive Meldungen jeder Stufe PLUS Hinweise, die
     * heute ausgelöst wurden (ein Hinweis erledigt sich meist sofort selbst und wäre sonst nie
     * zu sehen) - "mit aktiven Meldungen und Hinweisen des Tages".
     */
    public List<AlarmZeile> fuerZusammenfassung(Instant tagBeginn) {
        return jdbc.query("SELECT " + ALARM_SPALTEN + " FROM alarm "
                + "WHERE (zustand <> 'erledigt' OR (schwere = 'hinweis' AND ausgeloest_am >= ?)) AND "
                + NICHT_NUR_PORTAL + " "
                + "ORDER BY ausgeloest_am DESC", UeberwachungRepository::alarmZeile, ts(tagBeginn));
    }

    private static AlarmZeile alarmZeile(ResultSet rs, int n) throws SQLException {
        return new AlarmZeile(rs.getObject("id", UUID.class), rs.getString("kennzeichen"),
                rs.getObject("ueberwachung_id", UUID.class), rs.getObject("standort_id", UUID.class),
                rs.getString("bezug_kennung"), rs.getString("wertart"), rs.getString("schwere"),
                instant(rs.getTimestamp("ausgeloest_am")), rs.getString("zustand"),
                instant(rs.getTimestamp("wieder_normal_am")), rs.getString("gesehen_von"),
                instant(rs.getTimestamp("gesehen_am")), instant(rs.getTimestamp("erledigt_am")),
                rs.getBoolean("probelauf"), rs.getInt("erinnerungen_gesendet"),
                instant(rs.getTimestamp("letzte_erinnerung_am")), rs.getObject("unterdrueckt_durch", UUID.class));
    }

    private static Timestamp ts(Instant i) {
        return i == null ? null : Timestamp.from(i);
    }

    private static Instant instant(Timestamp t) {
        return t == null ? null : t.toInstant();
    }
}
