package agent

// Wallboxes without OCPP (catalog/wallboxes). The stated intent: reading comes
// from the Geräteprofil, a model that is not unlocked is never written to, the
// safe current of the load management stands in the wallbox before anything is
// steered, and only a wallbox holding it shares the load management's budget.
// Simulator evidence, no hardware acceptance.

import (
	"context"
	"encoding/json"
	"net"
	"os"
	"slices"
	"strconv"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/desired"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/lastmgmt"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/wallbox/kebasim"
)

// kebaVerbindung is the connection of the component the portal sends for the
// simulator, with the catalog's profile.
func kebaVerbindung(t *testing.T, sim *kebasim.Wallbox, extra map[string]any) json.RawMessage {
	t.Helper()
	profil, err := os.ReadFile("../../../../catalog/wallboxes/keba-p30-c/lesen.json")
	if err != nil {
		t.Fatal(err)
	}
	host, portS, _ := net.SplitHostPort(sim.Addr())
	port, _ := strconv.Atoi(portS)
	c := map[string]any{"ip": host, "port": port, "unit_id": 255, "vergleich": "ja",
		"vorlage": "certified:keba:kecontact-p30-c-series", "profil": json.RawMessage(profil)}
	for k, v := range extra {
		c[k] = v
	}
	raw, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// kebaBox is a box with the load management of wallboxSite (30 kW connection,
// 10 kW house) and one KEBA granted 11 kW. Neither stage is unlocked yet.
func kebaBox(t *testing.T, sim *kebasim.Wallbox) (*Agent, *profilGeraet, lastmgmt.Settings) {
	t.Helper()
	a := ocppAgent(t, nil)
	set := wallboxSite(t, a, lastmgmt.Wallbox{EntityID: wbEntity, RatedKw: 11, MinKw: 4.2, Rank: 1}, 0)
	driver, err := json.Marshal(map[string]any{"communication": "modbus_profil",
		"connection": kebaVerbindung(t, sim, nil)})
	if err != nil {
		t.Fatal(err)
	}
	maxKw := 11.0
	reg := entities.Registry{Revision: "rev-keba", Entities: []entities.Entity{{
		ID: wbEntity, Type: entities.TypeWallbox, Label: "Wallbox Garage", Driver: driver,
		Capabilities: entities.Capabilities{
			Measure: []entities.MeasureCap{{Channel: "power_kw", Unit: "kW"}},
			Actuate: []entities.ActuateCap{
				{Command: entities.CmdSetpointKw, Min: ptr(0), Max: ptr(11)},
				{Command: entities.CmdOnOff},
			},
		},
		Guards: entities.Guards{
			Limits:   entities.GuardLimits{MaxConsumptionKw: &maxKw},
			Failsafe: entities.Failsafe{Behavior: "release"},
		},
	}}}
	a.entMu.Lock()
	a.entRegistry = reg
	a.entMu.Unlock()
	a.arb.SetEntities(reg)
	a.arb.SubmitInternal(&desired.Desired{
		EntityID: wbEntity, RequestID: "req-keba",
		Source:   desired.Source{Kind: desired.SourceFlow, FlowID: "f1", NodeID: "n1"},
		Priority: desired.ClassFlow, TTL: time.Hour, IssuedAt: time.Now().UTC(),
		Commands: entities.Commands{SetpointKw: ptr(11)}, RequestedType: entities.CmdSetpointKw,
	})
	a.arb.Tick()
	geraete := a.syncGeraeteprofile()
	if len(geraete) != 1 || geraete[0].blatt == nil {
		t.Fatalf("the wallbox component needs its control sheet: %+v", geraete)
	}
	g := geraete[0]
	t.Cleanup(g.schliesse)
	return a, g, set
}

func kebaSim(t *testing.T) *kebasim.Wallbox {
	t.Helper()
	sim, err := kebasim.Start("127.0.0.1:0", nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sim.Close() })
	return sim
}

// paesse runs n passes of the driver, one every six seconds of its clock.
func paesse(a *Agent, g *profilGeraet, ab time.Time, n int) time.Time {
	for range n {
		ab = ab.Add(6 * time.Second)
		a.steuereWallbox(context.Background(), g, ab)
	}
	return ab
}

// geschrieben lists every write as "register=value".
func geschrieben(sim *kebasim.Wallbox) []string {
	var out []string
	for _, r := range sim.Anfragen() {
		if r.Schreiben {
			out = append(out, strconv.Itoa(int(r.Register))+"="+strconv.Itoa(int(r.Wert)))
		}
	}
	return out
}

func testeKeba(t *testing.T, a *Agent, sim *kebasim.Wallbox) probe.OpResult {
	t.Helper()
	res, ok := a.testeProfil(probe.Op{ID: "op1", Connection: kebaVerbindung(t, sim, map[string]any{"control_test": true})})
	if !ok || !res.OK {
		t.Fatalf("connection test: %+v", res)
	}
	return res
}

func TestALockedWallboxIsReadButNeverWritten(t *testing.T) {
	sim := kebaSim(t)
	a, g, set := kebaBox(t, sim)
	now := time.Now()
	a.runGeraeteprofilPoll(context.Background(), now)
	paesse(a, g, now, 3)
	g.schliesse()
	res := testeKeba(t, a, sim)

	if w := geschrieben(sim); len(w) != 0 {
		t.Fatalf("a locked model was written: %v", w)
	}
	// The car draws 32 A on three phases.
	if res.Reading == nil || res.Reading.LoadKw == nil || *res.Reading.LoadKw != 22.08 || res.Switched != nil {
		t.Fatalf("the test reads the charging power and checks no control: %+v", res)
	}
	wallboxMeasures(a, 22.08, now)
	if s := a.wallboxSessions(set, 27, now); len(s) != 0 {
		t.Fatalf("a wallbox that is only measured stays house load: %+v", s)
	}
	if n := a.safeConnectors(a.ocpp.srv.Snapshot()); n != 0 {
		t.Fatalf("it takes no share of the emergency power, got %d", n)
	}
}

func TestTheSafeCurrentStandsInTheWallboxBeforeItIsSteered(t *testing.T) {
	sim := kebaSim(t)
	a, g, set := kebaBox(t, sim)
	g.blatt.Freigabe.Pruefen, g.blatt.Freigabe.Steuern = true, true
	now := time.Now()
	wallboxMeasures(a, 10, now)
	if s := a.wallboxSessions(set, 27, now); len(s) != 0 {
		t.Fatalf("no budget before the wallbox holds the failsafe: %+v", s)
	}

	at := paesse(a, g, now, 6)
	// (30 - 10) kW for one charge point = 28 A failsafe; 11 kW = 15 A.
	want := []string{"5016=28000", "5018=60", "5020=1", "5004=15000", "5014=1"}
	if w := geschrieben(sim); !slices.Equal(w, want) {
		t.Fatalf("writes = %v, want %v", w, want)
	}
	if ma := sim.Ladestrom(); ma != 15000 {
		t.Fatalf("the car draws %d mA", ma)
	}
	if s := a.wallboxSessions(set, 27, now); len(s) != 1 || s[0].Key != lastmgmt.WallboxKey(wbEntity) {
		t.Fatalf("with the failsafe in place it shares the budget: %+v", s)
	}

	// Two passes less than the sheet's five seconds apart: one write at most.
	a.arb.SetEntities(entities.Registry{})
	vorher := len(geschrieben(sim))
	a.steuereWallbox(context.Background(), g, at.Add(6*time.Second))
	a.steuereWallbox(context.Background(), g, at.Add(10*time.Second))
	if n := len(geschrieben(sim)) - vorher; n != 1 {
		t.Fatalf("%d writes within five seconds", n)
	}
	// Without a command the wallbox gets its own current back.
	if w := geschrieben(sim); w[len(w)-1] != "5004=32000" {
		t.Fatalf("release = %v", w)
	}
}

func TestAnotherSeriesOrAnOldFirmwareIsNeverWritten(t *testing.T) {
	for name, geraet := range map[string][2]uint32{
		"x-series":         {304211, 0x030A1000},
		"firmware 3.10.15": {304111, 0x030A0F00},
	} {
		t.Run(name, func(t *testing.T) {
			sim := kebaSim(t)
			sim.Geraet(geraet[0], geraet[1])
			a, g, _ := kebaBox(t, sim)
			g.blatt.Freigabe.Pruefen, g.blatt.Freigabe.Steuern = true, true
			paesse(a, g, time.Now(), 3)
			if w := geschrieben(sim); len(w) != 0 {
				t.Fatalf("written: %v", w)
			}
		})
	}
}

func TestTheControlCheckWritesTheStandingValueBack(t *testing.T) {
	sim := kebaSim(t)
	a, g, _ := kebaBox(t, sim)
	g.blatt.Freigabe.Pruefen = true
	paesse(a, g, time.Now(), 2)
	if w := geschrieben(sim); len(w) != 0 {
		t.Fatalf("checking alone does not steer: %v", w)
	}
	res := testeKeba(t, a, sim)
	if w := geschrieben(sim); !slices.Equal(w, []string{"5016=0"}) {
		t.Fatalf("writes = %v", w)
	}
	if s := res.Switched; s == nil || s.Written != 0 || s.ReadbackMatches == nil || !*s.ReadbackMatches {
		t.Fatalf("check = %+v", res.Switched)
	}
}

// The wallbox's emergency share is one charge point among the station plugs, the
// load management's allocation lowers its current, and a share below its
// minimum means it must not charge while the box is silent.
func TestAWallboxSharesTheLoadManagementWithStations(t *testing.T) {
	for name, tc := range map[string]struct {
		gridKw float64
		want   []string
	}{
		// (30 - 10) kW for two station plugs and the wallbox = 9 A each; the
		// allocation of 7 kW is 10 A.
		"allocated": {30, []string{"5016=9000", "5018=60", "5020=1", "5004=10000", "5014=1"}},
		// (20 - 10) kW / 3 = 4 A, below the wallbox's 6 A: the failsafe current
		// is 0, which the wallbox already reports, so only the timeout is set.
		"tight": {20, []string{"5018=60", "5020=1", "5004=10000", "5014=1"}},
	} {
		t.Run(name, func(t *testing.T) {
			sim := kebaSim(t)
			a, g, set := kebaBox(t, sim)
			set.GridLimitKw = tc.gridKw
			a.ocpp.mu.Lock()
			a.ocpp.settings = set
			a.ocpp.mu.Unlock()
			ocppStation(t, a, "SAEULE-1", 2, 22)
			g.blatt.Freigabe.Pruefen, g.blatt.Freigabe.Steuern = true, true
			at := time.Now()
			for range 6 {
				// The distributor's own loop replaces the allocations.
				a.noteWallboxCaps(lastmgmt.Plan{Allocations: []lastmgmt.Allocation{
					{Key: lastmgmt.WallboxKey(wbEntity), Kw: 7},
				}})
				at = paesse(a, g, at, 1)
			}
			if w := geschrieben(sim); !slices.Equal(w, tc.want) {
				t.Fatalf("writes = %v, want %v", w, tc.want)
			}
		})
	}
}
