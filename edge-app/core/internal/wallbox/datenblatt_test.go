package wallbox_test

// Intent: one data sheet per model in two parts - reading in the format of the
// Geräteprofil, steering as its own locked record (catalog/wallboxes).

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/wallbox"
)

const katalog = "../../../../catalog/wallboxes"

func TestEveryModelReadsAsAProfileAndShipsItsLockedSheet(t *testing.T) {
	modelle, err := filepath.Glob(katalog + "/*/steuern.json")
	if err != nil || len(modelle) == 0 {
		t.Fatalf("no models: %v", err)
	}
	for _, pfad := range modelle {
		id := filepath.Base(filepath.Dir(pfad))
		t.Run(id, func(t *testing.T) {
			steuern, err := os.ReadFile(pfad)
			if err != nil {
				t.Fatal(err)
			}
			eingebaut, err := os.ReadFile("datenblatt/" + id + ".json")
			if err != nil || !bytes.Equal(steuern, eingebaut) {
				t.Fatalf("the box does not ship the catalog's sheet: %v", err)
			}
			b, err := wallbox.Lies(steuern)
			if err != nil {
				t.Fatal(err)
			}
			if b.ID != id {
				t.Fatalf("id %q", b.ID)
			}
			if b.Freigabe.Pruefen || b.Freigabe.Steuern {
				t.Fatal("a model is unlocked one by one, on the word of whoever owns the product; none is yet")
			}
			lesen, err := os.ReadFile(filepath.Join(filepath.Dir(pfad), "lesen.json"))
			if err != nil {
				t.Fatal(err)
			}
			p, fehler := geraeteprofil.Lies(lesen)
			if len(fehler) > 0 {
				t.Fatal(fehler)
			}
			if p.MinRequestGapMs < b.Anschluss.LeseAbstandMs {
				t.Fatalf("reads every %d ms, the model allows %d", p.MinRequestGapMs, b.Anschluss.LeseAbstandMs)
			}
		})
	}
}
