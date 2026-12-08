-- =============================================================================
-- V20261208140000 - site.ausstattung: was der Kunde zu seiner Anlage ANGIBT,
--                   ADDITIV (Konzept vp-portal-anlagenarten-konzept, P2;
--                   Entscheide AK-2 A und AK-8 A vom 08.12.2026).
-- -----------------------------------------------------------------------------
-- „Was gehört zu Ihrer Anlage?“ - eine Menge von Arten aus der geschlossenen
-- Liste in docs/contracts/anlage-ausstattung-vectors.json (Vertrag
-- anlage-ausstattung-v1.md). Die Route GET/PUT /api/v1/sites/{siteId}/ausstattung
-- schreibt sie normalisiert (jede Art einmal, in der Reihenfolge der Liste).
--
-- NULL/NULL = keine Angabe: der Bestand bekommt seine Ausstattung beim LESEN
-- aus vorhandenen Daten abgeleitet (AK-8 A); diese Migration schreibt keine
-- Zeile und füllt nichts nach. ausstattung_angegeben_am ist der Zeitpunkt der
-- letzten Änderung der Angabe - ohne ihn wäre „nichts angegeben“ nicht von
-- „nur Verbrauch“ zu unterscheiden.
--
-- Bewusst NICHT in asset: asset hat Leser ohne Typfilter
-- (AssetRepository.findForSite → Portal, BoxTauschService, DeviceRepository),
-- die jede neue Zeile sähen, und eine zurückgenommene Angabe hätte dort
-- Stammdaten (kWp, MaStR-Verknüpfung) gelöscht.
--
-- Der CHECK ist neu (keine bestehende Prüfung wird neu aufgebaut); er hält
-- die Liste der Arten wie der Vertrag. Eine neue Art baut ihn in einer neuen
-- Migration auf dem dann aktuellen Schema neu auf. Alle Bestandszeilen sind
-- NULL/NULL und erfüllen ihn.
--
-- RLS und Grants: die bestehende site-Policy und die Rechte der App-Rolle (V2)
-- decken neue Spalten ab; der Preisfassungs-Trigger auf site hört nur auf
-- seine eigenen Spalten (V20261126223000). Wiederholbar.
-- Version: nach dem höchsten ausgelieferten Stand (V20261207190000).
-- =============================================================================

ALTER TABLE site ADD COLUMN IF NOT EXISTS ausstattung TEXT[];
ALTER TABLE site ADD COLUMN IF NOT EXISTS ausstattung_angegeben_am TIMESTAMPTZ;

ALTER TABLE site DROP CONSTRAINT IF EXISTS site_ausstattung_chk;
ALTER TABLE site ADD CONSTRAINT site_ausstattung_chk CHECK (
    (ausstattung IS NULL AND ausstattung_angegeben_am IS NULL)
    OR (ausstattung IS NOT NULL
        AND ausstattung_angegeben_am IS NOT NULL
        AND array_ndims(ausstattung) = 1
        AND cardinality(ausstattung) >= 1
        AND array_position(ausstattung, NULL) IS NULL
        AND ausstattung <@ ARRAY['solar', 'bhkw', 'wind', 'wasserkraft', 'batteriespeicher', 'wallbox',
                                 'waermepumpe', 'heizstab', 'nur_verbrauch']::TEXT[]
        AND (NOT ('nur_verbrauch' = ANY (ausstattung)) OR ausstattung <@ ARRAY['nur_verbrauch']::TEXT[])));

COMMENT ON COLUMN site.ausstattung IS
    'Angegebene Ausstattung (Arten aus docs/contracts/anlage-ausstattung-vectors.json), normalisiert; NULL = keine Angabe, beim Lesen abgeleitet.';
COMMENT ON COLUMN site.ausstattung_angegeben_am IS
    'Zeitpunkt der letzten Änderung von site.ausstattung; NULL genau dann, wenn keine Angabe.';
