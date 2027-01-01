package agent

// Intent (task "Wallbox nach Marke"): where a wallbox keeps exceeding its
// charging limit, the load management counts its measured power.

import (
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/csms"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/lastmgmt"
)

func TestTheAllocatorGetsTheMeasuredDrawOfAnIgnoringWallbox(t *testing.T) {
	rt := &ocppRuntime{}
	start := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	limit, drawn := 4.1, 10.8
	byKey := map[string]ocppClaim{"CP#1": {chargerID: "CP", connectorID: 1}}
	var held *float64
	for i := 0; i <= 5; i++ {
		now := start.Add(time.Duration(i) * time.Minute)
		snap := csms.Snapshot{Chargers: []csms.ChargerState{{
			Charger: csms.Charger{ID: "CP"}, BootedAt: start,
			Connectors: []csms.Connector{{ID: 1, PowerKw: &drawn, MeteredAt: now,
				CommandedKw: &limit, CommandedChangedAt: start}},
		}}}
		sessions := []lastmgmt.Session{{Key: "CP#1"}}
		rt.watchLimits(now, snap, sessions, byKey)
		held = sessions[0].HeldKw
		if i == 0 && held != nil {
			t.Fatal("the first sample proves nothing")
		}
	}
	if held == nil || *held != drawn {
		t.Fatalf("HeldKw = %v, want the metered 10.8 kW", held)
	}
}
