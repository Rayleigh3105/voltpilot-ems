package messwerte

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/wagobild"
)

// registerIO serves a register image; everything else of IO is unused here.
type registerIO struct{ bild map[int]uint16 }

func (r registerIO) lies(start, count int) []uint16 {
	out := make([]uint16, count)
	for i := range out {
		out[i] = r.bild[start+i]
	}
	return out
}
func (r registerIO) LiesRegister(_ context.Context, a Leseauftrag) ([]uint16, error) {
	return r.lies(a.Start, a.Count), nil
}
func (registerIO) LiesJSON(context.Context, JSONAuftrag) ([]any, error) { return nil, nil }
func (registerIO) Beleg(Beleg)                                          {}
func (registerIO) Status(Status)                                        {}
func (registerIO) Proben(Probenstapel)                                  {}
func (registerIO) Ereignis(wagobild.Ereignis)                           {}
func (registerIO) OcppKonfigurieren(*float64, map[string]string)        {}

// Intent: measurement points and device messages of a SunSpec device are read
// from the registers the SunSpec model definitions name (offsets count from the
// model's ID register). Same image as the Docker box's palette test.
func TestSunSpecWerteAusDenRegisternDerModelldefinition(t *testing.T) {
	var v struct {
		Register map[string]uint16 `json:"register"`
		Modelle  map[string]int    `json:"modelle"`
		Module   int               `json:"module_160"`
		Punkte   []struct {
			PointKey string  `json:"point_key"`
			Wert     float64 `json:"wert"`
		} `json:"punkte"`
	}
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(laufzeitVektorenPfad()), "sunspec-modellbeginn-vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	io := registerIO{bild: map[int]uint16{}}
	for a, w := range v.Register {
		n, err := strconv.Atoi(a)
		if err != nil {
			t.Fatal(err)
		}
		io.bild[n] = w
	}

	d, err := Erkenne(context.Background(), func(_ context.Context, start, count int) ([]uint16, error) {
		return io.lies(start, count), nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for id, base := range v.Modelle {
		n, _ := strconv.Atoi(id)
		if d.Models[n].Base != base {
			t.Errorf("Modell %s beginnt bei %d, erkannt %d", id, base, d.Models[n].Base)
		}
	}
	if d.Models[160].ModuleCount != v.Module {
		t.Errorf("Module %d, erkannt %d", v.Module, d.Models[160].ModuleCount)
	}

	var keys []string
	var auswahl []Auswahl
	for _, p := range v.Punkte {
		keys = append(keys, p.PointKey)
		auswahl = append(auswahl, Auswahl{PointKey: p.PointKey, CadenceS: 60})
	}
	k, err := LadeKatalog(keys)
	if err != nil {
		t.Fatal(err)
	}
	jetzt := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	l := NeueLaufzeit(io, func() time.Time { return jetzt }, func() int64 { return 0 })
	rev := 1.0
	plan, err := l.Apply(k, Konfig{Revision: &rev, CatalogVersion: k.Version, Selections: auswahl}, PlanOptionen{Discovery: d})
	if err != nil {
		t.Fatal(err)
	}
	if len(plan.Rejected) != 0 {
		t.Fatalf("abgelehnt: %+v", plan.Rejected)
	}
	werte := map[string]float64{}
	for _, s := range l.Tick(context.Background()) {
		if f, err := strconv.ParseFloat(Stringify(s.Decoded), 64); err == nil {
			werte[s.PointKey] = f
		}
	}
	for _, p := range v.Punkte {
		got, ok := werte[p.PointKey]
		if !ok || math.Abs(got-p.Wert) > 1e-9 {
			t.Errorf("%s: %v (gelesen: %v), Geraet liefert %v", p.PointKey, got, ok, p.Wert)
		}
	}
}
