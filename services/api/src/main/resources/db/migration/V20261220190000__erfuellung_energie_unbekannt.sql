-- Erfüllungs-Ledger: eine unbekannte Energie wird als NULL gespeichert, nie als 0.
--
-- `consumer_requirement_state.actual_energy_kwh` war seit V20260813000000 NOT NULL DEFAULT 0. Der Schreiber
-- (ConsumerRequirementLedger.actualEnergy) liefert für eine unbekannte Energie aber ausdrücklich NULL, und ein
-- ausdrückliches NULL greift den DEFAULT nicht: die Zeile wurde abgelehnt. Das traf den Alltag - Verbraucher am
-- Relais ohne Stufen vor dem ersten Lauf des Tages, jeden ohne Rückmeldekanal, jede SG-Ready-Freigabe und jede
-- reine Laufzeit-Aufgabe an einem messenden Gerät.
--
-- Der DEFAULT fällt mit: eine ausgelassene Energie ist unbekannt, keine gemessene 0.
--
-- Nur gelockert, kein Backfill: jede bestehende Zeile wurde mit einer bekannten Zahl geschrieben, keine trägt die 0
-- aus dem DEFAULT. Beide Anweisungen ändern nur den Katalog, die Tabelle wird nicht neu geschrieben.
ALTER TABLE consumer_requirement_state
    ALTER COLUMN actual_energy_kwh DROP NOT NULL,
    ALTER COLUMN actual_energy_kwh DROP DEFAULT;

COMMENT ON COLUMN consumer_requirement_state.actual_energy_kwh IS
    'Ist-Energie aus bestätigter Rückmeldung; NULL = unbekannt, nie 0 (dann ist auch energy_confirmation NULL)';
