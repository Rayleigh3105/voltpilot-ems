package messwerte

import (
	"context"
	"encoding/json"
	"os"
	"reflect"
	"testing"
	"time"
)

// Vorgabe zum Wind-Bild: „eine ältere Box behält ihren Messplan“. Die API
// schickt allen Boxen dieselbe Katalogfassung; eine Box mit älterem Katalog
// weist den neuen Plan ab und liest nach dem angenommenen weiter.
func TestPlanAusNeuererKatalogfassungLaesstDenLaufendenPlanStehen(t *testing.T) {
	raw, err := os.ReadFile(laufzeitVektorenPfad())
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Faelle []struct {
			IO        vektorOptionen `json:"io"`
			Protokoll []struct {
				Schritt struct {
					Apply   *Konfig                    `json:"apply"`
					Options vektorOptionen             `json:"options"`
					Tick    bool                       `json:"tick"`
					Modbus  map[string]json.RawMessage `json:"modbus"`
				} `json:"schritt"`
			} `json:"protokoll"`
		} `json:"faelle"`
	}
	if err := json.Unmarshal(raw, &v); err != nil || len(v.Faelle) == 0 {
		t.Fatalf("Vektoren: %v", err)
	}
	f := v.Faelle[0]
	var konfig *Konfig
	var optionen vektorOptionen
	var register map[string]json.RawMessage
	for _, p := range f.Protokoll {
		if p.Schritt.Apply != nil && konfig == nil {
			konfig, optionen = p.Schritt.Apply, p.Schritt.Options
		}
		if p.Schritt.Tick && register == nil {
			register = p.Schritt.Modbus
		}
	}
	jetzt := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	io := &skriptIO{t: t, modbus: register}
	lz := NeueLaufzeit(io, func() time.Time { return jetzt }, func() int64 { return jetzt.UnixMilli() })
	keys := []string{}
	for _, a := range konfig.Selections {
		keys = append(keys, a.PointKey)
	}
	k, err := LadeKatalog(keys)
	if err != nil {
		t.Fatal(err)
	}
	o := f.IO.planOptionen()
	o.ByteOrder, o.ByteOrders = optionen.ByteOrder, optionen.ByteOrders
	if plan, err := lz.Apply(k, *konfig, o); err != nil || !plan.Applied {
		t.Fatalf("erster Plan: %+v %v", plan, err)
	}
	lz.Tick(context.Background())
	vorher := io.anfr
	if len(vorher) == 0 {
		t.Fatal("der angenommene Plan liest nichts")
	}

	neuer := *konfig
	revision := *konfig.Revision + 1
	neuer.Revision, neuer.CatalogVersion = &revision, "2099.01.01.1"
	plan, err := lz.Apply(k, neuer, o)
	if err != nil {
		t.Fatal(err)
	}
	if plan.Applied || len(plan.Rejected) != len(konfig.Selections) {
		t.Fatalf("neuerer Plan: %+v", plan)
	}
	for _, a := range plan.Rejected {
		if a.Reason != "unsupported_catalog" {
			t.Errorf("Grund %q für %s", a.Reason, a.PointKey)
		}
	}

	jetzt = jetzt.Add(time.Hour)
	io.anfr = nil
	lz.Tick(context.Background())
	if !reflect.DeepEqual(io.anfr, vorher) {
		t.Errorf("nach dem abgelehnten Plan liest die Box anders:\n%v\nstatt\n%v", io.anfr, vorher)
	}
}
