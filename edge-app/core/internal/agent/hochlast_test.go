package agent

// Intent (user's ask): the battery holds the grid import under a limit inside
// the Hochlastzeiten, also without cloud, is charged enough before them, and the
// box warns before the limit breaks.

import (
	"strings"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/guards"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/hochlast"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/plan"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/state"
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

func setWindowSite(a *Agent, now time.Time, p *plan.Plan, socPct, loadKw float64) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.currentPlan = p
	a.lastReadingAt = now
	a.lastReading = guards.Reading{SocPct: socPct, PvKw: 0, LoadKw: loadKw, GridLimitKw: guards.Unknown()}
}

func TestStalePlanStillHoldsTheWindowLimit(t *testing.T) {
	a := newWindowAgent(t)
	now := peakBase().Add(5 * time.Minute)
	setWindowSite(a, now, windowPlan(now, peakBase().Add(-time.Hour)), 90, 165)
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
	setWindowSite(a, now, windowPlan(now, peakBase()), a.Cfg.SocMinPct+15, 175)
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
	stale := func(gridCharge *bool) func(*plan.Plan) {
		return func(p *plan.Plan) {
			p.GridChargeAllowed = gridCharge
			p.GridImportLimitKw = fptr(60)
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
		// 30 kW load, 60 kW billing peak and a quarter that has run at 60 kW:
		// 30 kW are left to charge with.
		{"no plan for hours, grid charging allowed: charges under the billing peak", 3 * time.Hour,
			stale(&allowed), 30},
		{"no plan for hours, grid charging forbidden: only keeps the charge", 3 * time.Hour,
			stale(&forbidden), 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := newWindowAgent(t)
			p := windowPlan(now, now.Add(c.until))
			c.plan(p)
			setWindowSite(a, now, p, 50, 30)
			feedTrackerSteady(a, peakBase(), 5, 60)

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

func TestWindowHoldKeepsAStricter14aLimit(t *testing.T) {
	a := newWindowAgent(t)
	now := peakBase().Add(5 * time.Minute)
	setWindowSite(a, now, windowPlan(now, peakBase().Add(-time.Hour)), 90, 145)
	a.mu.Lock()
	a.lastReading.GridLimitKw = 100
	a.mu.Unlock()
	feedTrackerSteady(a, peakBase(), 5, 100)

	a.applySetpoint(now)

	if got := a.State.Get().SetpointKw; got != -45 {
		t.Fatalf("setpoint = %v, want -45 (145 kW load against the 100 kW §14a limit)", got)
	}
}

// The second write path: a manual command holds the battery through the
// arbiter. Both limits bind there too, and the box still claims the window.
func TestManualHoldInAWindowKeepsTheLimitsAndIsNotReportedIdle(t *testing.T) {
	for _, c := range []struct {
		name                  string
		para14a, importKw, kw float64
	}{
		// 136 kW load; the registry's battery is rated 2 kW.
		{"window limit", guards.Unknown(), 135, -1},
		{"stricter §14a limit", 134.5, 134.5, -1.5},
	} {
		t.Run(c.name, func(t *testing.T) {
			a := newWindowAgent(t)
			reg, skipped, err := entities.ParseRegistryPush(registryPush("rev-window", true),
				entities.Identity{TenantID: tTenant, SiteID: tSite, DeviceID: tDevice})
			if err != nil || len(skipped) != 0 {
				t.Fatalf("registry parse: skipped=%v err=%v", skipped, err)
			}
			a.applyEntityRegistry(reg)
			now := time.Now().UTC()
			setWindowSite(a, now, windowPlan(now, now.Add(-time.Hour)), 90, 136)
			a.mu.Lock()
			a.lastReading.GridLimitKw = c.para14a
			a.mu.Unlock()
			feedTrackerSteady(a, now.Add(-5*time.Minute), 5, c.importKw)

			a.arb.Submit(entBattery, manualBatteryDesired(now, 0))
			a.arb.Tick()
			a.applySetpoint(now)

			snap := a.State.Get()
			if snap.Mode != state.ModeDesired || snap.SetpointKw != c.kw {
				t.Fatalf("mode %q, %v kW; want desired, %v", snap.Mode, snap.SetpointKw, c.kw)
			}
			if snap.Hochlast == nil || snap.Hochlast.State == guards.WindowIdle {
				t.Fatalf("window block = %+v, want a claimed window", snap.Hochlast)
			}
		})
	}
}

func TestOutsideTheWindowsTheCapOnlyLimitsCharging(t *testing.T) {
	a := newWindowAgent(t)
	now := peakBase().Add(5 * time.Minute)
	// A window in two days; the plan's cap of 20 kW is far below the house.
	p := windowPlan(now, now.Add(48*time.Hour))
	p.ReceivedAt = now
	p.GridImportLimitKw = fptr(20)
	p.Slots = []plan.Slot{{Start: now.Add(-time.Minute), BatterySetpointKw: 5}}
	yes := true
	p.GridChargeAllowed = &yes
	setWindowSite(a, now, p, 50, 30)
	feedTrackerSteady(a, peakBase(), 5, 35)

	a.applySetpoint(now)

	if got := a.State.Get().SetpointKw; got != 0 {
		t.Fatalf("setpoint = %v, want 0 (charge cut, no discharge for the cap)", got)
	}
}

func TestStaleMeasurementClaimsNothingInTheWindow(t *testing.T) {
	a := newWindowAgent(t)
	now := peakBase().Add(5 * time.Minute)
	setWindowSite(a, now, windowPlan(now, peakBase().Add(-time.Hour)), 90, 165)
	a.mu.Lock()
	a.lastReadingAt = now.Add(-10 * time.Minute)
	a.mu.Unlock()

	a.applySetpoint(now)

	if got := a.State.Get().Hochlast; got == nil || got.State != guards.WindowUnknown {
		t.Fatalf("window block = %+v, want unbekannt", got)
	}
}

func TestSonneSpeicherPausesInsideAWindow(t *testing.T) {
	a := newWindowAgent(t)
	now := peakBase().Add(5 * time.Minute)
	p := windowPlan(now, peakBase().Add(-time.Hour))
	p.ReceivedAt = now
	p.Slots = []plan.Slot{{Start: now.Add(-time.Minute), BatterySetpointKw: -10}}
	setWindowSite(a, now, p, 90, 165)
	a.State.Update(func(s *state.Snapshot) {
		s.Control = &state.ControlInfo{AllMatch: true, Confirm: "held", CheckedAt: now}
	})

	a.applySetpoint(now)

	ok, observed, note := a.releaseReady.get(now, time.Minute)
	if ok || observed || !strings.Contains(note, "Hochlastzeit") {
		t.Fatalf("release = ok %v observed %v %q, want refused for the Hochlastzeit", ok, observed, note)
	}
}
