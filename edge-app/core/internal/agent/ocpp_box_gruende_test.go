package agent

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/lastmgmt"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppsim"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/core"
)

// Intent (VOE-261, p-box-gruende): the heartbeat block `chargers` carries the
// reasons as machine words beside the German sentences. 4,14 kW is the
// physical start of a three-phase wallbox: 6 A x 230 V x 3.
const startKwDreiphasig = 4.14

func heartbeatConnector(t *testing.T, a *Agent, id string, connector int) map[string]any {
	t.Helper()
	raw, err := json.Marshal(a.chargersSummary())
	if err != nil {
		t.Fatal(err)
	}
	var block struct {
		Chargers []struct {
			ID         string           `json:"id"`
			Connectors []map[string]any `json:"connectors"`
		} `json:"chargers"`
	}
	if err := json.Unmarshal(raw, &block); err != nil {
		t.Fatal(err)
	}
	for _, c := range block.Chargers {
		if c.ID != id {
			continue
		}
		for _, con := range c.Connectors {
			if int(con["id"].(float64)) == connector {
				return con
			}
		}
	}
	t.Fatalf("connector %s#%d is not in the heartbeat: %s", id, connector, raw)
	return nil
}

// ohneStandortMinimum nimmt der Anlage die Mindestleistung, damit die
// physische Schwelle der Wallbox (6 A je Phase) allein gilt.
func ohneStandortMinimum(a *Agent) {
	a.ocpp.mu.Lock()
	a.ocpp.settings.MinPowerKw = 0
	a.ocpp.mu.Unlock()
}

func nurSonneMitSteckerImStatus(t *testing.T, status core.ChargePointStatus) (*Agent, *ocppsim.Station) {
	t.Helper()
	a := ocppAgent(t, nil)
	ocppSite(t, a, 0)
	ocppPolicy(t, a, lastmgmt.PolicySolarOnly, lastmgmt.StorageBeforeCars)
	ohneStandortMinimum(a)
	s1 := ocppStation(t, a, "SAEULE-1", 1, 11)
	if err := s1.ReportStatus(1, status, core.NoError); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the box saw "+string(status), func() bool {
		con, ok := ocppConnectorOf(a, "SAEULE-1", 1)
		return ok && con.Status == string(status)
	})
	return a, s1
}

// Sun that already reaches the start is not a wait: the plug starts within a
// moment and the heartbeat must not claim otherwise.
func TestAPluggedInCarWithEnoughSunIsNotReportedAsWaiting(t *testing.T) {
	a, s1 := nurSonneMitSteckerImStatus(t, core.ChargePointStatusPreparing)
	measureSurplus(t, a, 20, 30, 0, s1) // 10 kW
	a.ocppStep(context.Background())

	con := heartbeatConnector(t, a, "SAEULE-1", 1)
	if _, has := con["reason"]; has {
		t.Fatalf("enough sun: no reason expected: %v", con)
	}
	if _, has := con["need_kw"]; has {
		t.Fatalf("enough sun: no need expected: %v", con)
	}
}

// Another lane waits for nothing: "Schnell laden" charges from the grid, so a
// Preparing plug there must keep reporting no reason at all.
func TestAPluggedInCarUnderFastChargingGetsNoSunReason(t *testing.T) {
	a := ocppAgent(t, nil)
	ocppSite(t, a, 0)
	s1 := ocppStation(t, a, "SAEULE-1", 1, 11)
	if err := s1.ReportStatus(1, core.ChargePointStatusPreparing, core.NoError); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the box saw Preparing", func() bool {
		con, ok := ocppConnectorOf(a, "SAEULE-1", 1)
		return ok && con.Status == "Preparing"
	})
	measureSurplus(t, a, 20, 20, 0, s1)
	a.ocppStep(context.Background())
	con := heartbeatConnector(t, a, "SAEULE-1", 1)
	if _, has := con["reason"]; has {
		t.Fatalf("Schnell laden waits for no sun: %v", con)
	}
	if _, has := con["need_kw"]; has {
		t.Fatalf("Schnell laden waits for no sun: %v", con)
	}
}

// A station without a note carries no code: a word without a sentence would
// read as a fault nobody can explain.
func TestACommissionedStationCarriesNoNoteCode(t *testing.T) {
	a := ocppAgent(t, nil)
	ocppSite(t, a, 0)
	ocppStation(t, a, "SAEULE-1", 1, 11)
	a.ocppStep(context.Background())
	var c cloud.ChargerEntry
	waitUntil(t, "the station is commissioned", func() bool {
		sum := a.chargersSummary()
		if sum == nil || len(sum.Chargers) != 1 || !sum.Chargers[0].Ready {
			return false
		}
		c = sum.Chargers[0]
		return true
	})
	if c.Note != "" || c.NoteCode != "" {
		t.Fatalf("note %q / code %q", c.Note, c.NoteCode)
	}
}

// The site minimum is part of the start threshold, clamped to the wallbox's
// own rating - the same number the allocator pauses a running session at, so a
// Preparing plug and the session it becomes never name two thresholds.
func TestThePreparingThresholdIsTheOneTheAllocatorUsesForTheSession(t *testing.T) {
	preparing, s1 := nurSonneMitSteckerImStatus(t, core.ChargePointStatusPreparing)
	preparing.ocpp.mu.Lock()
	preparing.ocpp.settings.MinPowerKw = 30
	preparing.ocpp.mu.Unlock()
	measureSurplus(t, preparing, 20, 20, 0, s1)
	preparing.ocppStep(context.Background())
	got := heartbeatConnector(t, preparing, "SAEULE-1", 1)["need_kw"].(float64)

	a := ocppAgent(t, nil)
	ocppSite(t, a, 0)
	ocppPolicy(t, a, lastmgmt.PolicySolarOnly, lastmgmt.StorageBeforeCars)
	s2 := ocppStation(t, a, "SAEULE-1", 1, 11)
	if err := s2.Plug(1, ocppsim.Vehicle{DemandKw: 11, MinKw: 1.4}); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the session is known", func() bool {
		c, _ := a.ocpp.srv.Snapshot().ChargerByID("SAEULE-1")
		return len(c.ActiveConnectors()) == 1
	})
	for i := 0; i < 3; i++ {
		measureSurplus(t, a, 20, 20, 0, s2)
		a.ocppStep(context.Background())
	}
	want := heartbeatConnector(t, a, "SAEULE-1", 1)["need_kw"].(float64)
	nearKw(t, "need_kw of the Preparing plug", got, want)
	nearKw(t, "a 30 kW site minimum clamps to the 11 kW rating", got, 11)
}

type gruendeVektoren struct {
	Noten []struct {
		Name string         `json:"name"`
		Edge map[string]any `json:"edge"`
	} `json:"noten"`
	Wartet []struct {
		Name     string `json:"name"`
		Szenario struct {
			Quelle        string  `json:"quelle"`
			StandortMinKw float64 `json:"standort_min_kw"`
			HausKw        float64 `json:"haus_kw"`
			PvKw          float64 `json:"pv_kw"`
			Stecker       string  `json:"stecker"`
		} `json:"szenario"`
		Edge map[string]any `json:"edge"`
	} `json:"wartet"`
}

func ladeGruendeVektoren(t *testing.T) gruendeVektoren {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "docs", "contracts", "ocpp-chargers-gruende-vectors.json"))
	if err != nil {
		t.Fatalf("Vektoren nicht lesbar: %v", err)
	}
	var v gruendeVektoren
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

// Intent (VOE-261): `reason`, `reason_text` and `need_kw` of a waiting plug are
// exactly what docs/contracts/ocpp-chargers-gruende-vectors.json says, produced
// by the real box: a simulated station, the real allocator, the real heartbeat.
func TestTheWaitingVectorsAreWhatTheBoxReports(t *testing.T) {
	for _, f := range ladeGruendeVektoren(t).Wartet {
		t.Run(f.Name, func(t *testing.T) {
			sz := f.Szenario
			a := ocppAgent(t, nil)
			ocppSite(t, a, 0)
			if sz.Quelle == "nur_sonne" {
				ocppPolicy(t, a, lastmgmt.PolicySolarOnly, lastmgmt.StorageBeforeCars)
			}
			a.ocpp.mu.Lock()
			a.ocpp.settings.MinPowerKw = sz.StandortMinKw
			a.ocpp.mu.Unlock()
			s1 := ocppStation(t, a, "SAEULE-1", 1, 11)
			if sz.Stecker == "Preparing" {
				if err := s1.ReportStatus(1, core.ChargePointStatusPreparing, core.NoError); err != nil {
					t.Fatal(err)
				}
				waitUntil(t, "the box saw Preparing", func() bool {
					con, ok := ocppConnectorOf(a, "SAEULE-1", 1)
					return ok && con.Status == "Preparing"
				})
			} else {
				if err := s1.Plug(1, ocppsim.Vehicle{DemandKw: 11, MinKw: 1.4}); err != nil {
					t.Fatal(err)
				}
				waitUntil(t, "the session is known", func() bool {
					c, _ := a.ocpp.srv.Snapshot().ChargerByID("SAEULE-1")
					return len(c.ActiveConnectors()) == 1
				})
			}
			for i := 0; i < 3; i++ {
				measureSurplus(t, a, sz.HausKw, sz.PvKw, 0, s1)
				a.ocppStep(context.Background())
			}
			got := heartbeatConnector(t, a, "SAEULE-1", 1)
			for _, key := range []string{"status", "charging", "allocated_kw", "reason", "reason_text", "need_kw"} {
				want, wantHas := f.Edge[key]
				have, has := got[key]
				if wantHas != has {
					t.Fatalf("%s: vector has it = %v, box has it = %v (%v)", key, wantHas, has, got)
				}
				if wantHas && have != want {
					t.Fatalf("%s = %v, vector says %v", key, have, want)
				}
			}
			if sz.Stecker == "Preparing" {
				// Reporting only: the plug claims no budget and gets no limit.
				if p := a.ocpp.previousPlan(); p != nil {
					if _, ok := p.Get("SAEULE-1#1"); ok {
						t.Fatalf("a Preparing plug must not enter the allocation: %+v", p)
					}
				}
			}
		})
	}
}

// The vector's noch_nicht_gemeldet row is the heartbeat entry of a station the
// box never heard from.
func TestTheNeverReportedNoteVectorIsTheHeartbeatShape(t *testing.T) {
	var want map[string]any
	for _, n := range ladeGruendeVektoren(t).Noten {
		if n.Name == "noch_nicht_gemeldet" {
			want = n.Edge
		}
	}
	if want == nil {
		t.Fatal("the vector row noch_nicht_gemeldet is missing")
	}
	a := ocppAgent(t, nil)
	ocppSite(t, a, 0)
	if _, err := a.ocpp.srv.Add(csmsAdd("CP-GARAGE", 1, 11)); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(a.chargersSummary().Chargers[0])
	var got map[string]any
	_ = json.Unmarshal(raw, &got)
	for _, key := range []string{"id", "connected", "ready", "note", "note_code"} {
		if got[key] != want[key] {
			t.Fatalf("%s = %v, vector says %v", key, got[key], want[key])
		}
	}
}
