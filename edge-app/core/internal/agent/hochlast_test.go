package agent

// Intent (user's ask): the battery holds the grid import under a limit inside
// the Hochlastzeiten, also without cloud, is charged enough before them, and the
// box warns before the limit breaks.

import (
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/guards"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/hochlast"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/plan"
)

// windowPlan is a plan older than the staleness window that still carries one
// import window of 135 kW from start to start+3h.
func windowPlan(now, start time.Time) *plan.Plan {
	p := stalePeakPlan(now, nil, nil)
	p.ImportWindows = &hochlast.Plan{
		Windows:     []hochlast.Window{{Start: start, End: start.Add(3 * time.Hour), LimitKw: 135}},
		ReadySocPct: fptr(80),
		CapacityKwh: fptr(200),
	}
	return p
}

func newWindowAgent(t *testing.T) *Agent {
	t.Helper()
	a := newPeakAgent(t)
	a.Cfg.ControlEnabled = true
	a.Cfg.ControlCertifiedFamilies = append(a.Cfg.ControlCertifiedFamilies, a.currentFamily())
	return a
}

func setWindowSite(a *Agent, p *plan.Plan, socPct, loadKw float64) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.currentPlan = p
	a.lastReading = guards.Reading{SocPct: socPct, PvKw: 0, LoadKw: loadKw, GridLimitKw: guards.Unknown()}
}

func TestStalePlanStillHoldsTheWindowLimit(t *testing.T) {
	a := newWindowAgent(t)
	now := peakBase().Add(5 * time.Minute)
	setWindowSite(a, windowPlan(now, peakBase().Add(-time.Hour)), 90, 165)
	feedTrackerSteady(a, peakBase(), 5, 135)

	a.applySetpoint(now)

	snap := a.State.Get()
	// 165 kW load against 135 kW: only the 30 kW above the limit come from the
	// battery, the rest of the charge stays for the window.
	if snap.SetpointKw != -30 {
		t.Fatalf("setpoint = %v, want -30", snap.SetpointKw)
	}
	if snap.Hochlast == nil || snap.Hochlast.State != guards.WindowHolds || snap.Hochlast.LimitKw != 135 {
		t.Fatalf("window block = %+v, want haelt at 135", snap.Hochlast)
	}
}

func TestBoxWarnsBeforeTheWindowLimitBreaks(t *testing.T) {
	a := newWindowAgent(t)
	now := peakBase().Add(5 * time.Minute)
	// 15 % of 200 kWh cannot carry 40 kW above the limit for almost three hours.
	setWindowSite(a, windowPlan(now, peakBase()), a.Cfg.SocMinPct+15, 175)
	feedTrackerSteady(a, peakBase(), 5, 135)

	a.applySetpoint(now)

	snap := a.State.Get()
	if snap.Hochlast == nil || snap.Hochlast.State != guards.WindowTight {
		t.Fatalf("window block = %+v, want knapp", snap.Hochlast)
	}
	if snap.SetpointKw != -40 {
		t.Fatalf("setpoint = %v, want -40 (the limit is still held)", snap.SetpointKw)
	}
}

func TestChargeIsKeptAheadOfTheWindow(t *testing.T) {
	now := peakBase().Add(5 * time.Minute)
	allowed, forbidden := true, false
	fresh := func(gridCharge *bool) func(*plan.Plan) {
		return func(p *plan.Plan) {
			p.ReceivedAt = now
			p.GridChargeAllowed = gridCharge
			p.Slots = []plan.Slot{{Start: now.Add(-time.Minute), BatterySetpointKw: -10}}
		}
	}
	cases := []struct {
		name  string
		until time.Duration
		plan  func(*plan.Plan)
		want  float64
	}{
		{"no plan for hours: no discharge below the ready level", 3 * time.Hour, func(*plan.Plan) {}, 0},
		{"solar-only site with a fresh plan: the box keeps the charge", 3 * time.Hour, fresh(&forbidden), 0},
		{"fresh plan with grid charging prepares the window itself", 3 * time.Hour, fresh(&allowed), -10},
		{"window more than a day away: self-consumption as always", 30 * time.Hour, func(*plan.Plan) {}, -30},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := newWindowAgent(t)
			p := windowPlan(now, now.Add(c.until))
			c.plan(p)
			setWindowSite(a, p, 50, 30)

			a.applySetpoint(now)

			snap := a.State.Get()
			if snap.SetpointKw != c.want {
				t.Fatalf("setpoint = %v, want %v", snap.SetpointKw, c.want)
			}
			if snap.Hochlast == nil || snap.Hochlast.State != guards.WindowWaiting {
				t.Fatalf("window block = %+v, want wartet", snap.Hochlast)
			}
		})
	}
}
