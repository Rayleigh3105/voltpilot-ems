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

// A state word of the device becomes the number of its meaning; a word the
// profile does not know is no reading.
func TestTheKebaStateWordsBecomeTheStateNumbers(t *testing.T) {
	raw, err := os.ReadFile(katalog + "/keba-p30-c/lesen.json")
	if err != nil {
		t.Fatal(err)
	}
	p, fehler := geraeteprofil.Lies(raw)
	if len(fehler) > 0 {
		t.Fatal(fehler)
	}
	// register word -> position in the meaning's list of words
	for register, faelle := range map[int]map[uint16]float64{
		1000: {0: 0, 3: 3, 5: 5, 9: -1},
		1004: {0: 0, 3: 1, 7: 2, 2: -1},
	} {
		for _, c := range p.Channels {
			if c.Register.Address != register {
				continue
			}
			for word, want := range faelle {
				got, ok := c.Value(geraeteprofil.Answers{
					{Kind: "holding", Address: register, Count: 2}: {0, word}})
				if ok != (want >= 0) || ok && got != want {
					t.Errorf("%s: word %d = %v (%v), want %v", c.Slug, word, got, ok, want)
				}
			}
		}
	}
}
