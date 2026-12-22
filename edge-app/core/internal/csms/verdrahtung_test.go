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
func TestAmpereOnlyStationUnderNewIDNamesMissingWiringAndStaleLimitsDoNotBlock(t *testing.T) {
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
	if got := s.ControlPolicy().PhaseLimitsA; len(got) != 0 {
		t.Fatalf("limits left by a removed station must not act, got %v", got)
	}

	cp, st := connectStation(t, s, endpoint, "NEW", func() time.Time { return now })
	st.mu.Lock()
	st.config[csms.KeyAllowedChargingRateUnit] = "Current"
	st.mu.Unlock()
	if _, err := cp.StatusNotification(1, core.NoError, core.ChargePointStatusAvailable); err != nil {
		t.Fatal(err)
	}
	err := s.Commission(ctx5(t), "NEW", 11, 1, 10*time.Second)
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
	if err := s.Commission(ctx5(t), "NEW", 11, 1, 10*time.Second); err != nil {
		t.Fatalf("station with wiring of its own must commission: %v", err)
	}
	for _, station := range s.ControlStatus(true, now).Stations {
		if station.ID == "NEW" && (station.NoteCode != "" || !station.ProfilesAccepted) {
			t.Fatalf("code must clear after commissioning: %+v", station)
		}
	}
}
