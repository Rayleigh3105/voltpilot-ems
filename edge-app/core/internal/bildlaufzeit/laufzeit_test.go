package bildlaufzeit

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
)

// keinBild: the heartbeat rule looks at no words, so no image is needed.
type keinBild struct{}

func (keinBild) IstSchluessel(string) bool   { return false }
func (keinBild) Waehle(string) (Wahl, bool)  { return Wahl{}, false }
func (keinBild) Anfragen(int) []Anfrage      { return nil }
func (keinBild) Lies([]Segment) Gelesen[int] { return Gelesen[int]{} }

// The heartbeat sequences of the contract (biogas-bild.md §11, wind-bild.md),
// for every image read with this loop.
func TestHerzschlagFolgen(t *testing.T) {
	for _, datei := range []string{"biogas-bild-vectors.json", "wind-bild-vectors.json"} {
		t.Run(datei, func(t *testing.T) { herzschlagFolgen(t, datei) })
	}
}

func herzschlagFolgen(t *testing.T, datei string) {
	t.Helper()
	raw, err := os.ReadFile("../../../../docs/contracts/v2/" + datei)
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Folgen []struct {
			Name     string `json:"name"`
			Lesungen []struct {
				Herzschlag *int    `json:"herzschlag"`
				Urteil     *string `json:"urteil"`
				Steht      int     `json:"steht"`
				Stale      bool    `json:"stale"`
			} `json:"lesungen"`
		} `json:"folgen"`
	}
	if err := json.Unmarshal(raw, &v); err != nil || len(v.Folgen) == 0 {
		t.Fatal("keine Folgen", err)
	}
	for _, f := range v.Folgen {
		var l Laufzeit[int, keinBild]
		ziel := erzeugerbild.Ziel{Key: "source:wago", SourceID: "wago", DataSourceID: "ds-wago"}
		p := &plan{auswahl: []geplant{{ziel: ziel, entityID: "e1"}}}
		var vorher *int
		for i, lesung := range f.Lesungen {
			if lesung.Herzschlag == nil {
				continue // not readable: no observation
			}
			stale, _ := l.beobachte(ziel, p, *lesung.Herzschlag, time.Unix(int64(i)*60, 0))
			if u := erzeugerbild.HerzschlagUrteil(vorher, *lesung.Herzschlag, SchrittGrenze); lesung.Urteil == nil || u != *lesung.Urteil {
				t.Errorf("%s Lesung %d: Urteil %q, erwartet %v", f.Name, i, u, lesung.Urteil)
			}
			vorher = lesung.Herzschlag
			if got := l.stand[ziel.Key].steht; got != lesung.Steht || stale != lesung.Stale {
				t.Errorf("%s Lesung %d: steht %d stale %v, erwartet %d %v", f.Name, i, got, stale, lesung.Steht, lesung.Stale)
			}
		}
	}
}

func TestSkaliert(t *testing.T) {
	// 534 * 0.1 must not be sent as 53.400000000000006.
	if got := skaliert(534, 0.1); got != "53.4" {
		t.Fatalf("skaliert(534, 0.1) = %s", got)
	}
}
