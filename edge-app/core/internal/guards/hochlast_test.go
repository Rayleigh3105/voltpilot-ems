package guards

// Intent (user's ask): the battery holds the grid import under a limit inside
// the Hochlastzeiten, is charged enough before them, and the box warns before
// the limit breaks. A stricter §14a envelope stays binding.

import (
	"math"
	"testing"
)

var windowLimits = Limits{MaxChargeKw: 50, MaxDischargeKw: 50, SocMinPct: 10, SocMaxPct: 95}

func windowReading(socPct, loadKw float64) Reading {
	return Reading{SocPct: socPct, PvKw: 0, LoadKw: loadKw, GridLimitKw: Unknown()}
}

func TestHoldForWindowKeepsTheCharge(t *testing.T) {
	r := windowReading(60, 165)
	// 165 kW against 135 kW: 30 kW stay, whatever more was ordered is withheld.
	if got := HoldForWindow(-65, 135, 135, r); got != -30 {
		t.Fatalf("hold = %v, want -30", got)
	}
	// A §14a envelope of 100 kW needs 65 kW; the hold must not cut that back.
	r.GridLimitKw = 100
	if got := HoldForWindow(-65, 135, 135, r); got != -65 {
		t.Fatalf("hold under §14a = %v, want -65", got)
	}
}

func TestPrepareForWindowFillsWithoutSwinging(t *testing.T) {
	annual := 100.0
	cases := []struct {
		name      string
		soc, load float64
		charge    *float64
		in, want  float64
	}{
		{"grid charging up to the billing target, capped by the rated charge", 50, 30, &annual, -30, 50},
		{"only the headroom below the billing target", 50, 90, &annual, -30, 10},
		{"no headroom: nothing is charged, nothing discharged", 50, 120, &annual, -30, 0},
		{"grid charging not allowed: the charge is only kept", 50, 30, nil, -30, 0},
		{"at the ready level: kept, not charged", 80, 30, &annual, -30, 0},
		{"one whole percent above: still kept", 81, 30, &annual, -30, 0},
		{"well above the ready level: self-consumption", 82, 30, &annual, -30, -30},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := PrepareForWindow(c.in, 80, c.charge, windowLimits, windowReading(c.soc, c.load))
			if got != c.want {
				t.Fatalf("prepare = %v, want %v", got, c.want)
			}
		})
	}
}

func TestWindowRiskSaysBeforeTheLimitBreaks(t *testing.T) {
	capacity := 200.0
	cases := []struct {
		name      string
		soc, load float64
		want      string
	}{
		// 40 kW above 135 kW for 3 h are 120 kWh; 65 % of 200 kWh at 95 % are 123.5.
		{"the charge lasts", 75, 175, WindowHolds},
		// 62 % at 95 % are 117.8 kWh.
		{"the charge runs out before the end", 72, 175, WindowTight},
		{"more than nine tenths of the rated power", 90, 181, WindowTight},
		{"empty and the house close to the limit", 15, 110, WindowTight},
		{"empty but the house far below", 15, 100, WindowHolds},
		{"no state of charge", math.NaN(), 175, WindowUnknown},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := WindowRisk(135, 3, &capacity, windowLimits, windowReading(c.soc, c.load))
			if got != c.want {
				t.Fatalf("risk = %v, want %v", got, c.want)
			}
		})
	}
}

func TestPeakCapChargeNeverDischarges(t *testing.T) {
	for _, c := range []struct{ in, allowed, load, want float64 }{
		{20, 100, 90, 10},
		{20, 80, 90, 0},
		{-5, 100, 150, -5},
	} {
		if got := PeakCapCharge(c.in, c.allowed, windowLimits, windowReading(60, c.load)); got != c.want {
			t.Fatalf("cap(%v, %v, load %v) = %v, want %v", c.in, c.allowed, c.load, got, c.want)
		}
	}
}
