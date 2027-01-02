package csms_test

import (
	"strings"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/csms"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppcontrol"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/core"
)

// Audit S1: the ampere-only go-e kept its wiring on the removed ID. The new ID
// was refused for ever without a word the portal could act on.
func TestAmpereOnlyStationUnderNewIDNamesMissingWiringAndOldRowsDoNotBlockTheNextRevision(t *testing.T) {
	now := time.Now().UTC()
	s, endpoint := startServerWithClock(t, func() time.Time { return now }, "OLD")
	oldCP, _ := connectStation(t, s, endpoint, "OLD", func() time.Time { return now })
	if _, err := oldCP.StatusNotification(1, core.NoError, core.ChargePointStatusAvailable); err != nil {
		t.Fatal(err)
	}
	stale := ocppcontrol.Policy{Revision: 1, Authorization: ocppcontrol.Authorization{Mode: "free"}, PhaseLimitsA: []float64{16, 16, 16},
		Electrical: []ocppcontrol.Electrical{{ChargePointID: "OLD", ConnectorID: 1, VoltageV: 230, Phases: []int{1, 2, 3}, MaxCurrentA: 16}}}
	if err := s.SetControlPolicy(stale); err != nil {
		t.Fatal(err)
	}
	if got := s.ControlPolicy().PhaseLimitsA; len(got) != 3 {
		t.Fatalf("limits of a wired registered station must act, got %v", got)
	}
	if err := s.Remove("OLD"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Add(csms.AddRequest{ID: "NEW"}); err != nil {
		t.Fatal(err)
	}
	if got := s.ControlPolicy().PhaseLimitsA; len(got) != 3 {
		t.Fatalf("the electrician's limits act until the portal saves anew, got %v", got)
	}

	cp, st := connectStation(t, s, endpoint, "NEW", func() time.Time { return now })
	st.mu.Lock()
	st.config[csms.KeyAllowedChargingRateUnit] = "Current"
	st.mu.Unlock()
	if _, err := cp.StatusNotification(1, core.NoError, core.ChargePointStatusAvailable); err != nil {
		t.Fatal(err)
	}
	err := s.Commission(t.Context(), "NEW", 11, 1, 10*time.Second)
	if err == nil || !strings.Contains(err.Error(), "Verdrahtung fehlt") || !strings.Contains(err.Error(), "NEW") {
		t.Fatalf("commission error must name the missing wiring and the station, got %v", err)
	}
	var note csms.ControlStation
	for _, station := range s.ControlStatus(true, now).Stations {
		if station.ID == "NEW" {
			note = station
		}
	}
	if note.NoteCode != csms.WiringMissingCode || note.ProfilesAccepted {
		t.Fatalf("status must carry the code and no confirmation: %+v", note)
	}

	wired := stale
	wired.Revision = 2
	wired.Electrical = []ocppcontrol.Electrical{{ChargePointID: "NEW", ConnectorID: 1, VoltageV: 230, Phases: []int{1, 2, 3}, MaxCurrentA: 16}}
	if err := s.SetControlPolicy(wired); err != nil {
		t.Fatal(err)
	}
	if err := s.Commission(t.Context(), "NEW", 11, 1, 10*time.Second); err != nil {
		t.Fatalf("station with wiring of its own must commission: %v", err)
	}
	for _, station := range s.ControlStatus(true, now).Stations {
		if station.ID == "NEW" && (station.NoteCode != "" || !station.ProfilesAccepted) {
			t.Fatalf("code must clear after commissioning: %+v", station)
		}
	}
}

// A circuit change turned away because a plug was busy must take effect once
// the plug is free; the cloud sends the revision only once.
func TestRefusedCircuitChangeIsAppliedWhenThePlugIsFree(t *testing.T) {
	now := time.Now().UTC()
	s, endpoint := startServerWithClock(t, func() time.Time { return now }, "A")
	cp, _ := connectStation(t, s, endpoint, "A", func() time.Time { return now })
	if _, err := cp.StatusNotification(1, core.NoError, core.ChargePointStatusPreparing); err != nil {
		t.Fatal(err)
	}
	p := ocppcontrol.Policy{Revision: 1, Authorization: ocppcontrol.Authorization{Mode: "free"}, PhaseLimitsA: []float64{16, 16, 16},
		Electrical: []ocppcontrol.Electrical{{ChargePointID: "A", ConnectorID: 1, VoltageV: 230, Phases: []int{1, 2, 3}, MaxCurrentA: 16}}}
	if err := s.SetControlPolicy(p); err == nil {
		t.Fatal("a busy plug must refuse the circuit change")
	}
	if _, err := cp.StatusNotification(1, core.NoError, core.ChargePointStatusAvailable); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(hangLimit)
	for s.ControlPolicy().Revision != 1 {
		if time.Now().After(deadline) {
			t.Fatalf("refused revision never applied, policy %+v", s.ControlPolicy())
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// The wiring answer of a customer carries no circuit limits (the circuit is
// the electrician's): an ampere-only station with wiring alone commissions.
func TestWiringWithoutCircuitLimitsCommissionsAnAmpereOnlyStation(t *testing.T) {
	now := time.Now().UTC()
	s, endpoint := startServerWithClock(t, func() time.Time { return now }, "NEW")
	cp, st := connectStation(t, s, endpoint, "NEW", func() time.Time { return now })
	st.mu.Lock()
	st.config[csms.KeyAllowedChargingRateUnit] = "Current"
	st.mu.Unlock()
	if _, err := cp.StatusNotification(1, core.NoError, core.ChargePointStatusAvailable); err != nil {
		t.Fatal(err)
	}
	p := ocppcontrol.Policy{Revision: 1, Authorization: ocppcontrol.Authorization{Mode: "free"},
		Electrical: []ocppcontrol.Electrical{{ChargePointID: "NEW", ConnectorID: 1, VoltageV: 230, Phases: []int{1, 2, 3}, MaxCurrentA: 15.9}}}
	if err := s.SetControlPolicy(p); err != nil {
		t.Fatalf("wiring without phase limits must be accepted: %v", err)
	}
	if err := s.Commission(t.Context(), "NEW", 11, 1, 10*time.Second); err != nil {
		t.Fatalf("station with wiring alone must commission: %v", err)
	}
}
