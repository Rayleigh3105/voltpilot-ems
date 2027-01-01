// Package hochlast holds the time windows with their own grid-import limit that
// a plan carries days ahead (contract field grid_import_windows): the
// Hochlastzeiten of atypische Netznutzung. The windows are absolute instants,
// so the box needs neither a time zone database nor a holiday calendar.
package hochlast

import (
	"math"
	"sort"
	"time"
)

// maxWindows mirrors the contract's maxItems.
const maxWindows = 96

// Window is one half-open interval [Start, End) with its import limit.
type Window struct {
	Start   time.Time `json:"start"`
	End     time.Time `json:"end"`
	LimitKw float64   `json:"limit_kw"`
}

// Plan is the parsed field.
type Plan struct {
	Windows []Window `json:"windows"`
	// ReadySocPct is the charge level the box brings the battery to before a
	// window while it has no fresh plan; nil = no preparation.
	ReadySocPct *float64 `json:"ready_soc_pct,omitempty"`
	// CapacityKwh lets the box tell whether the charge lasts to the window end.
	CapacityKwh *float64 `json:"battery_capacity_kwh,omitempty"`
}

// Wire is the JSON shape on the schedule and plan 2.0 topics.
type Wire struct {
	ReadySocPct *float64 `json:"ready_soc_pct"`
	CapacityKwh *float64 `json:"battery_capacity_kwh"`
	Windows     []struct {
		Start   string   `json:"start"`
		End     string   `json:"end"`
		LimitKw *float64 `json:"limit_kw"`
	} `json:"windows"`
}

// FromWire keeps every usable window and drops the rest: one broken entry must
// not cost the plan, and a limit is never guessed. nil = no usable window.
func FromWire(w *Wire) *Plan {
	if w == nil {
		return nil
	}
	p := &Plan{}
	for _, in := range w.Windows {
		start, errStart := time.Parse(time.RFC3339Nano, in.Start)
		end, errEnd := time.Parse(time.RFC3339Nano, in.End)
		if errStart != nil || errEnd != nil || !end.After(start) || in.LimitKw == nil ||
			!finite(*in.LimitKw) || *in.LimitKw < 0 {
			continue
		}
		p.Windows = append(p.Windows, Window{Start: start.UTC(), End: end.UTC(), LimitKw: *in.LimitKw})
		if len(p.Windows) == maxWindows {
			break
		}
	}
	if len(p.Windows) == 0 {
		return nil
	}
	sort.Slice(p.Windows, func(i, j int) bool { return p.Windows[i].Start.Before(p.Windows[j].Start) })
	if v := w.ReadySocPct; v != nil && finite(*v) && *v >= 0 && *v <= 100 {
		ready := *v
		p.ReadySocPct = &ready
	}
	if v := w.CapacityKwh; v != nil && finite(*v) && *v > 0 {
		capacity := *v
		p.CapacityKwh = &capacity
	}
	return p
}

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

// With joins two plans; either may be nil.
func (p *Plan) With(other *Plan) *Plan {
	if p == nil {
		return other
	}
	if other == nil {
		return p
	}
	out := &Plan{Windows: append(append([]Window{}, p.Windows...), other.Windows...),
		ReadySocPct: p.ReadySocPct, CapacityKwh: p.CapacityKwh}
	sort.SliceStable(out.Windows, func(i, j int) bool { return out.Windows[i].Start.Before(out.Windows[j].Start) })
	if out.ReadySocPct == nil {
		out.ReadySocPct = other.ReadySocPct
	}
	if out.CapacityKwh == nil {
		out.CapacityKwh = other.CapacityKwh
	}
	return out
}

// Active returns the window covering now. Overlapping windows combine to the
// tightest limit and the latest end.
func (p *Plan) Active(now time.Time) (Window, bool) {
	var out Window
	found := false
	if p == nil {
		return out, false
	}
	for _, w := range p.Windows {
		if now.Before(w.Start) || !now.Before(w.End) {
			continue
		}
		if !found {
			out, found = w, true
			continue
		}
		out.LimitKw = math.Min(out.LimitKw, w.LimitKw)
		if w.End.After(out.End) {
			out.End = w.End
		}
	}
	return out, found
}

// Next returns the first window starting after now.
func (p *Plan) Next(now time.Time) (Window, bool) {
	if p != nil {
		for _, w := range p.Windows {
			if w.Start.After(now) {
				return w, true
			}
		}
	}
	return Window{}, false
}
