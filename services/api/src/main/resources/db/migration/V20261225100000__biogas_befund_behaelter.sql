-- =============================================================================
-- V20261225100000 - Biogas-Befunde Behälter und Antriebe (VOE-293 Teil behaelter-antriebe). ADDITIV.
-- -----------------------------------------------------------------------------
-- biogas_befund (V20261223130000, erweitert mit V20261224110000) bekommt fünf Arten und die Zahlen, die ihre Meldung nennt:
--   art           'behaelter_zu_warm' / 'behaelter_zu_kalt'  Temperatur 2 Stunden außerhalb des üblichen Bereichs der letzten 7 Tage
--                 'behaelter_fast_voll'                       ab 95 % oder voll in unter 4 Wochen (Hinweis)
--                 'antrieb_gestoert'                          Rührwerk oder Pumpe 5 Minuten in Störung
--                 'antrieb_steht_lang'                        Rührwerk oder Pumpe steht länger als sonst (Hinweis)
--   einheit_nr    bei diesen Arten die Nummer des Behälters (b) beziehungsweise des Antriebs (a) im Biogas-Bild ab 1;
--                 die Art sagt, welche. einheit_name ist der eingetragene Name, sonst Art und Nummer.
--   behaelter_nr  bei Antrieben der Behälter, in dem er arbeitet (NULL = keiner genannt).
--   temperatur_c, ueblich_von_c, ueblich_bis_c  temperatur_c ist die Temperatur der letzten Bestätigung, ueblich_von_c/_bis_c der übliche Bereich, mit dem der Befund aufging (er ändert sich sieben Tage lang nicht, danach folgt er dem gleitenden Bereich); NULL = unbekannt, nie 0.
--   dauer_min     wie lange der Antrieb steht (antrieb_steht_lang, in Minuten bis zur letzten Bestätigung), ueblich_max_min der längste Stillstand der letzten 7 Tage.
--   Der Füllstand steht in fuellstand_pct, „voll in“ in voll_in_min (Minuten; NULL = nicht zu sagen).
-- Die CHECK-Erweiterung baut auf V20261224110000 auf. Keine neue Tabelle: Rechte und RLS gelten weiter.
-- =============================================================================

ALTER TABLE biogas_befund DROP CONSTRAINT IF EXISTS biogas_befund_art_chk;
ALTER TABLE biogas_befund ADD CONSTRAINT biogas_befund_art_chk CHECK (art IN ('motor_steht', 'motor_steht_ohne_grund',
    'gasspeicher_voll', 'gasspeicher_fast_leer', 'sammelstoerung', 'ueberdruck', 'unterdruck', 'fackel',
    'gasqualitaet', 'behaelter_zu_warm', 'behaelter_zu_kalt', 'behaelter_fast_voll', 'antrieb_gestoert',
    'antrieb_steht_lang'));

ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS behaelter_nr     INTEGER;
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS temperatur_c     NUMERIC(5,1);
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS ueblich_von_c    NUMERIC(5,1);
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS ueblich_bis_c    NUMERIC(5,1);
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS dauer_min        INTEGER;
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS ueblich_max_min  INTEGER;
