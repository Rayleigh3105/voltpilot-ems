package agent

// Import windows (Hochlastzeiten) in the setpoint path: which limit binds, and
// what the box reports about holding it.

import (
	"encoding/json"
	"log/slog"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/guards"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/hochlast"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/plan"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/state"
)

// windowPrepareLead is how long before a window the box starts keeping and
// filling the charge. A day covers the night before a morning window, and a
// solar-only site needs that day's sun. The optimizer mirrors it
// (voltpilot_optimization.hochlast.VORBEREITUNG).
const windowPrepareLead = 24 * time.Hour

// importWindows are the windows of the v1 plan and of the v2 plan together;
// where both speak, Active takes the tighter limit.
func (a *Agent) importWindows() *hochlast.Plan {
	a.mu.Lock()
	p := a.currentPlan
	a.mu.Unlock()
	a.arbMu.Lock()
	second := a.windows2
	a.arbMu.Unlock()
	var first *hochlast.Plan
	if p != nil {
		first = p.ImportWindows
	}
	return first.With(second)
}

// windowOrPreparing is true while the charge belongs to a window.
func (a *Agent) windowOrPreparing(now time.Time, p *plan.Plan) bool {
	windows := a.importWindows()
	if _, ok := windows.Active(now); ok {
		return true
	}
	_, ok := preparesWindow(now, p, windows)
	return ok
}

// preparesWindow returns the SoC to keep ahead of the next window. A fresh plan
// with grid charging prepares it itself; without grid charging a plan cannot
// hold the charge against the deficit cover, so the box does.
func preparesWindow(now time.Time, p *plan.Plan, windows *hochlast.Plan) (float64, bool) {
	if _, ok := windows.Active(now); ok {
		return 0, false
	}
	next, ok := windows.Next(now)
	if !ok || windows.ReadySocPct == nil || next.Start.Sub(now) > windowPrepareLead ||
		(p.Fresh(now) && !p.SolarOnlyCharge()) {
		return 0, false
	}
	return *windows.ReadySocPct, true
}

// defendImport applies the site import target. In a plan with windows the
// target outside them is only a charging cap: nothing is capped there.
func defendImport(kw, allowedImportKw float64, now time.Time, windows *hochlast.Plan,
	l guards.Limits, r guards.Reading) float64 {
	if _, active := windows.Active(now); windows != nil && !active {
		return guards.PeakCapCharge(kw, allowedImportKw, l, r)
	}
	return guards.PeakShave(kw, allowedImportKw, l, r)
}

func tighterAtWindow(target *float64, windows *hochlast.Plan, now time.Time) *float64 {
	w, ok := windows.Active(now)
	if !ok || (target != nil && *target <= w.LimitKw) {
		return target
	}
	limit := w.LimitKw
	return &limit
}

// judgeWindow builds the window block of the snapshot. A broken quarter stays
// reported until its window ends: the billing value is already fixed. Without a
// fresh measurement nothing else is claimed.
func (a *Agent) judgeWindow(now time.Time, windows *hochlast.Plan, commands, fresh bool,
	limits guards.Limits, r guards.Reading) *state.HochlastInfo {
	w, active := windows.Active(now)
	if !active {
		next, ok := windows.Next(now)
		if !ok {
			return nil
		}
		return &state.HochlastInfo{State: guards.WindowWaiting, WindowStart: next.Start,
			WindowEnd: next.End, LimitKw: next.LimitKw}
	}
	info := &state.HochlastInfo{WindowStart: w.Start, WindowEnd: w.End, LimitKw: w.LimitKw}
	a.mu.Lock()
	broken := a.windowBrokenUntil.After(now)
	if !broken && a.peak.Overrun(now, w.LimitKw) {
		a.windowBrokenUntil, broken = w.End, true
		slog.Warn("import limit of the window broken", "limit_kw", w.LimitKw, "window_end", w.End)
	}
	a.mu.Unlock()
	switch {
	case broken:
		info.State = guards.WindowBroken
	case !fresh:
		info.State = guards.WindowUnknown
	case !commands:
		info.State = guards.WindowIdle
	default:
		info.State = guards.WindowRisk(w.LimitKw, w.End.Sub(now).Hours(), windows.CapacityKwh, limits, r)
	}
	a.mu.Lock()
	warn := info.State == guards.WindowTight && !a.windowTightWarned.Equal(w.End)
	if warn {
		a.windowTightWarned = w.End
	}
	a.mu.Unlock()
	if warn {
		slog.Warn("battery may not hold the window limit to its end",
			"limit_kw", w.LimitKw, "window_end", w.End, "soc_pct", r.SocPct)
	}
	return info
}

func hochlastSummary(info *state.HochlastInfo) json.RawMessage {
	if info == nil {
		return nil
	}
	raw, err := json.Marshal(info)
	if err != nil {
		return nil
	}
	return raw
}
