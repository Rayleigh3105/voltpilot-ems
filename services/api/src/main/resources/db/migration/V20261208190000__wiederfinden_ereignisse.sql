-- Wiederfinden auf portal-verwalteten Anlagen (Befund 3, Seegmüller 26.11./07.12.2026).
--
-- Die Box meldet im Herzschlag (component_apply.wiederfinden), was ihr
-- Wiederfinden gelernt hat und auf einer portal-verwalteten Anlage nicht selbst
-- schreiben darf: die MAC eines Geräts, das sie unter seiner Adresse liest, und
-- eine bestätigte neue Adresse. Das Portal übernimmt beides in die Verbindung
-- der Komponente (eine neue Fassung, wie jede Änderung) - die Adresse nur bei
-- eindeutigem MAC-Treffer - und schreibt den Wechsel ins Änderungsprotokoll der
-- Komponente: zwei neue Typen, Werte alt -> neu in from_value/to_value.
--
-- Rein additiv: der CHECK wird erweitert (fallend und neu gesetzt, auf dem
-- Stand von V20261109090000), er nimmt keinem bestehenden Eintrag etwas weg.

ALTER TABLE component_change_event DROP CONSTRAINT IF EXISTS component_change_event_event_type_check;
ALTER TABLE component_change_event ADD CONSTRAINT component_change_event_event_type_check
    CHECK (event_type IN ('edited', 'family_changed', 'rolled_back', 'device_replaced',
                          'wr_untergrenze_gelesen', 'mac_gelernt', 'adresse_wiedergefunden'));
