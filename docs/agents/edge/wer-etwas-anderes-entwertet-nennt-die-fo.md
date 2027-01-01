# Wer etwas ANDERES entwertet, nennt die Folge VORHER (`static/consequences.js`)

Ausgelagert aus `edge-app/AGENTS.md` am 05.09.2026 (Abschnitt Nr. 48).


Die Nebenwirkungs-Regel des Settings-Umbaus (E3; Ist-Analyse
`firstmate/data/vp-settings-ux-konzept/report.md` §4 „Wunde 2"): ein Bedienelement,
das anderswo einen **freigegebenen, bestätigten oder aufgezeichneten** Zustand
entwertet, nennt genau diese Folge in seiner eigenen Rückfrage - vorher.
Ausgelöst hatte es die Kalibrier-Korrektur: „Steuer-Vorzeichen umkehren" nahm die
Steuerungs-Freigabe zurück (`agent/calibration.go CalibrationCorrection`:
`ResetConfirmations` + `delete(a.calCert, family)`), ohne es zu sagen - fachlich
richtig, denn nach einer Vorzeichenänderung ist der Beweis wertlos, aber der
Knopf sagte nur „umkehren", und ohne Freigabe steuert der Fahrplan diesen
Wechselrichter nicht mehr.

`static/consequences.js` (`window.VPConsequences`) ist die EINE, reine
Textschicht dafür (kein DOM, kein fetch, kein Zustand); `ask()` ist die einzige
Stelle, an der daraus eine Rückfrage wird (`window.confirm`, das Bestandsmuster
aus `sources.js`). Regeln, die halten müssen:

- **Kein Text ⇒ keine Rückfrage.** Entwertet eine Aktion nachweislich nichts,
  liefert der Builder `null` und die Aktion läuft byte-gleich wie vorher durch -
  ein Dialog ohne Folge wäre Lärm, einer mit erfundener Folge eine Lüge.
- **⚠ Die Freigabe hat ZWEI Hälften, und nur EINE wird zurückgenommen.**
  `Snapshot.Certified` ist die VEREINIGUNG aus der flottenweiten Allowlist
  (`VP_CONTROL_CERTIFIED_FAMILIES`, per Default `sunspec` - und `sunspec` IST
  kalibrierbar) und der auf diesem Gerät per First-Light erteilten Freigabe;
  Korrektur und „Freigabe zurücknehmen" entfernen nur die zweite. Jede Aussage
  über eine Rücknahme keyt deshalb auf das additive
  **`Snapshot.DeviceCertified`** (`json:"device_certified"`,
  `agent.deviceCertified`), nie auf `certified`. Live nachgemessen: mit gesetzter
  Allowlist blieb `certified` nach der Korrektur wahr - die erste Fassung des
  Dialogs hätte dort eine Rücknahme versprochen, die ausbleibt.
- **Zwei Wege an dieselben Werte, eine Regel.**
  Das Wechselrichter-Formular (`inverter.js`) ändert Vorzeichen und Leistungsskalierung ebenfalls, und die Box nimmt Freigabe, Bestätigungen und Steuerweg dort genauso zurück (`agent/calibration.go withdrawUnprovenFirstLight`).
  Maßgeblich ist `firstLightProofCovers`: Marke, Modell, Familie, `invert_control_sign`, `invert_batt_sign`, `power_scale`; `consequences.js PROOF_KEYS` ist die Anzeige-Hälfte davon, beide gemeinsam ändern.
  Der Text ist der der Korrektur-Knöpfe (`calibrationCorrectionEffects`).
  Schreib-Funktionscode, Remote Mode, Batterie-Strategie und Totmannschalter lassen die Freigabe stehen; `inverterChange` sagt dort „bleibt bestehen, nicht mehr belegt".
- **⚠ Das Formular hat kein Feld für `invert_control_sign`** und nimmt den gespeicherten Wert deshalb mit (`keepControlSign`).
  Ohne das drehte jedes Speichern die Schreibrichtung zurück.
  Auswahl und Freigabe liest es beim Öffnen und unmittelbar vor der Rückfrage frisch, weil die Kalibrier-Karte auf derselben Seite beides ändert.
- Weitere Aufrufer: `calibration.js` (drei Korrekturen + „Freigabe
  zurücknehmen"), `curtail.js` (Abregelungs-Freigabe je Einheit), `sources.js`
  (eine freigegebene Fronius-Quelle zu löschen beendet ihre Abregelung).
- **`consequences.js` muss VOR seinen Konsumenten geladen werden**
  (`einrichten.html`); `static/*` ist `//go:embed`-ed - Kern nach jeder Änderung
  neu bauen.
- Beweise: `internal/web/jstest/ui.test.js` (reine Texte inkl. der
  Zwei-Hälften-Regel PLUS Klick-Tests gegen den ECHTEN `calibration.js`- und
  `inverter.js`-Pfad: Abbrechen POSTet nichts, Bestätigen führt aus,
  nicht-entwertende Aktionen fragen nie) und `internal/web` `TestDevaluingActionsAskBeforeActing` (Struktur-Wächter:
  Modul wird ausgeliefert, Ladereihenfolge stimmt, jede entwertende Aufrufstelle
  fragt). Gegen das echte Binary nachgemessen (Deye hybrid_3p, `:8484`):
  Allowlist-Freigabe → keine Behauptung; First-Light-Freigabe → Abbrechen ändert
  am Server nichts, Bestätigen kippt das Vorzeichen UND leert
  `calibration-certified.json`.

