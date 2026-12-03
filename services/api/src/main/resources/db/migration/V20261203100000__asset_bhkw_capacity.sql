-- =============================================================================
-- V20261203100000 - Installed electrical power of a biogas/BHKW generator on
-- `asset` (type = 'bhkw'), additive next to the PV-shaped columns from
-- V20260702010000.
-- -----------------------------------------------------------------------------
-- Direktvermarktung's reference power (DirektvermarktungRepository.referenzWp,
-- luox F6) needs the installed power of EVERY generator kind, in Watt - not
-- just the PV module peak power (pv_capacity_kwp). For a biogas/BHKW plant
-- luox confirmed (2026-12-03) the reference is the generator's installed
-- ELECTRICAL power; there was no column for that until now (the only existing
-- per-unit field, geraet_teil.nennleistung_kw, belongs to the separate,
-- optional Erzeuger-Anlagensteuerung register-control feature and is not
-- asset master data - a plant can have a biogas generator without ever
-- configuring that feature). This column follows the exact pattern of
-- pv_capacity_kwp: one row per (site, type='bhkw'), kW, nullable (no NOT NULL,
-- no invented value), manual entry today (no MaStR mapping yet - deliberately
-- not guessed, see catalog/direktvermarkter/README.md).
--
-- RLS: `asset` is already policy-scoped + granted to the app role (V2); a new
-- column inherits both, nothing security-related is needed here.
-- =============================================================================

ALTER TABLE asset ADD COLUMN IF NOT EXISTS bhkw_capacity_kw NUMERIC(10, 3)
    CHECK (bhkw_capacity_kw IS NULL OR bhkw_capacity_kw >= 0);
