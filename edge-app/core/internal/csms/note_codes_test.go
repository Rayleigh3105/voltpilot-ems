package csms

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppcontrol"
)

// Intent (VOE-261, p-box-gruende): every note the box sends beside its German
// sentence carries a machine word; the portal reads only the word. The rows are
// the real refusals of stationProfile on a station with one plug, read through
// the same recordCommission path the heartbeat's `note_code` comes from.
func TestEveryCommissionNoteCarriesItsMachineWord(t *testing.T) {
	now := time.Now().UTC()
	wired := ocppcontrol.Electrical{ChargePointID: "CP", ConnectorID: 1, VoltageV: 230, Phases: []int{1, 2, 3}, MaxCurrentA: 16}
	noVoltage := wired
	noVoltage.VoltageV = 0
	ampOnly := Capabilities{Read: true, AmpsAllowed: true}
	yes := true

	rows := []struct {
		name   string
		policy ocppcontrol.Policy
		caps   Capabilities
		phases int
		want   string
	}{
		{"Verdrahtung fehlt", ocppcontrol.Policy{}, ampOnly, 0, WiringMissingCode},
		{"Spannung fehlt", ocppcontrol.Policy{Electrical: []ocppcontrol.Electrical{noVoltage}}, ampOnly, 0, NoteVoltageMissing},
		{"nur Watt-Steuerung ohne Einheit", ocppcontrol.Policy{Electrical: []ocppcontrol.Electrical{wired}}, Capabilities{Read: true}, 0, NoteNoRateUnit},
		{"Umschaltung ohne Ampere", ocppcontrol.Policy{Electrical: []ocppcontrol.Electrical{wired}}, Capabilities{Read: true, WattsAllowed: true}, 1, NoteSwitchNeedsAmps},
		{"Umschaltung nicht gemeldet", ocppcontrol.Policy{Electrical: []ocppcontrol.Electrical{wired}}, ampOnly, 1, NoteSwitchNotReported},
		{"Umschaltung nicht freigegeben", ocppcontrol.Policy{Electrical: []ocppcontrol.Electrical{wired}}, Capabilities{Read: true, AmpsAllowed: true, PhaseSwitch: &yes}, 1, NoteSwitchNotAllowed},
	}
	for _, r := range rows {
		t.Run(r.name, func(t *testing.T) {
			s := recoveryServer(t, t.TempDir(), now)
			s.mu.Lock()
			s.chargers["CP"].Capabilities = r.caps
			s.chargers["CP"].Charger.Connectors = 1
			s.control = r.policy
			s.mu.Unlock()
			p := MaxProfile(11, now)
			p.NumberPhases = r.phases
			_, err := s.stationProfile("CP", 1, p)
			if err == nil {
				t.Fatal("the station must be refused")
			}
			s.recordCommission("CP", nil, nil, err)
			c, _ := s.Snapshot().ChargerByID("CP")
			if c.CommissionCode != r.want || c.CommissionError == "" {
				t.Fatalf("code %q (note %q), want %q", c.CommissionCode, c.CommissionError, r.want)
			}
		})
	}
}

// A refusal that has no word of its own still travels with one, and a clean
// commissioning clears both: a code without a note would be a ghost.
func TestAnUnnamedSetupFailureCarriesTheCatchAllWordAndSuccessClearsIt(t *testing.T) {
	now := time.Now().UTC()
	s := recoveryServer(t, t.TempDir(), now)
	s.recordCommission("CP", nil, nil, errCodeProbe("irgendein Fehler"))
	if c, _ := s.Snapshot().ChargerByID("CP"); c.CommissionCode != NoteOther {
		t.Fatalf("code %q, want %q", c.CommissionCode, NoteOther)
	}
	s.recordCommission("CP", nil, nil, nil)
	if c, _ := s.Snapshot().ChargerByID("CP"); c.CommissionCode != "" || c.CommissionError != "" {
		t.Fatalf("a commissioned station carries no note: %+v", c)
	}
}

type errCodeProbe string

func (e errCodeProbe) Error() string { return string(e) }

// Changing the safety settings withdraws every station's confirmation until it
// confirms again; the note says so with its own word, not with silence.
func TestANewSafetyPolicyLeavesTheUnconfirmedWordUntilTheStationConfirms(t *testing.T) {
	now := time.Now().UTC()
	s := recoveryServer(t, t.TempDir(), now)
	s.onConnect("CP")
	s.onStatus("CP", 1, StatusAvailable, "NoError", now)
	p := ocppcontrol.Policy{Revision: 1, Authorization: ocppcontrol.Authorization{Mode: "free"}, PhaseLimitsA: []float64{32, 32, 32},
		Electrical: []ocppcontrol.Electrical{{ChargePointID: "CP", ConnectorID: 1, VoltageV: 253, Phases: []int{1}, MaxCurrentA: 32}}}
	if err := s.SetControlPolicy(p); err != nil {
		t.Fatal(err)
	}
	c, _ := s.Snapshot().ChargerByID("CP")
	if c.CommissionCode != NoteUnconfirmed || c.CommissionError == "" {
		t.Fatalf("code %q (note %q), want %q", c.CommissionCode, c.CommissionError, NoteUnconfirmed)
	}
}

// The shared vectors (docs/contracts/ocpp-chargers-gruende-vectors.json) say
// which sentence goes with which word; this test makes the box produce them.
func TestEveryNoteVectorIsWhatTheBoxProduces(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "docs", "contracts", "ocpp-chargers-gruende-vectors.json"))
	if err != nil {
		t.Fatalf("Vektoren nicht lesbar: %v", err)
	}
	var v struct {
		Woerter []string `json:"woerter"`
		Noten   []struct {
			Name string `json:"name"`
			Sim  string `json:"sim"`
			Edge struct {
				Note     string `json:"note"`
				NoteCode string `json:"note_code"`
			} `json:"edge"`
		} `json:"noten"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}

	wantWords := []string{WiringMissingCode, NoteVoltageMissing, NoteCheckRunning, NoteUnconfirmed, NoteNeverReported,
		NoteCapabilitiesAbsent, NoteNoRateUnit, NotePlugCountMissing, NoteSwitchNeedsAmps, NoteSwitchNotReported,
		NoteSwitchNotAllowed, NoteCardsUnsafe, NoteStationRefused, NoteOther}
	if strings.Join(v.Woerter, ",") != strings.Join(wantWords, ",") {
		t.Fatalf("vocabulary in the vectors %v, in the box %v", v.Woerter, wantWords)
	}

	now := time.Now().UTC()
	station := func(t *testing.T) *Server {
		s, err := New(Options{Enabled: true, DataDir: t.TempDir(), Now: func() time.Time { return now }})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.Add(AddRequest{ID: "CP-GARAGE"}); err != nil {
			t.Fatal(err)
		}
		s.mu.Lock()
		s.chargers["CP-GARAGE"].Charger.Connectors = 1
		s.chargers["CP-GARAGE"].Capabilities = Capabilities{Read: true, AmpsAllowed: true}
		s.mu.Unlock()
		return s
	}
	for _, n := range v.Noten {
		if n.Sim == "never" {
			continue // the heartbeat's own row: agent.TestTheNeverReportedNoteVectorIsTheHeartbeatShape
		}
		t.Run(n.Name, func(t *testing.T) {
			s := station(t)
			switch n.Sim {
			case "wiring":
				_, err := s.stationProfile("CP-GARAGE", 1, MaxProfile(11, now))
				s.recordCommission("CP-GARAGE", nil, nil, err)
			case "voltage":
				s.mu.Lock()
				s.control = ocppcontrol.Policy{Electrical: []ocppcontrol.Electrical{{ChargePointID: "CP-GARAGE", ConnectorID: 1, Phases: []int{1, 2, 3}, MaxCurrentA: 16}}}
				s.mu.Unlock()
				_, err := s.stationProfile("CP-GARAGE", 1, MaxProfile(11, now))
				s.recordCommission("CP-GARAGE", nil, nil, err)
			case "unit":
				s.recordCommission("CP-GARAGE", nil, nil, unusableCapabilities(Capabilities{Read: true}))
			case "const":
				if n.Name == NoteCheckRunning {
					s.recordCommission("CP-GARAGE", nil, nil, commissionRunningError())
				} else {
					s.onConnect("CP-GARAGE")
					s.onStatus("CP-GARAGE", 1, StatusAvailable, "NoError", now)
					p := ocppcontrol.Policy{Revision: 1, Authorization: ocppcontrol.Authorization{Mode: "free"}, PhaseLimitsA: []float64{16, 16, 16},
						Electrical: []ocppcontrol.Electrical{{ChargePointID: "CP-GARAGE", ConnectorID: 1, VoltageV: 230, Phases: []int{1, 2, 3}, MaxCurrentA: 16}}}
					if err := s.SetControlPolicy(p); err != nil {
						t.Fatal(err)
					}
				}
			default:
				t.Fatalf("unknown sim %q", n.Sim)
			}
			c, _ := s.Snapshot().ChargerByID("CP-GARAGE")
			if c.CommissionError != n.Edge.Note || c.CommissionCode != n.Edge.NoteCode {
				t.Fatalf("box: %q / %q, vector: %q / %q", c.CommissionError, c.CommissionCode, n.Edge.Note, n.Edge.NoteCode)
			}
		})
	}
}
