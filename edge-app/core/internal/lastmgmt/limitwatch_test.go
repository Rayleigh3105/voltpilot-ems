package lastmgmt

// Intent (task "Wallbox nach Marke"): the box compares the commanded charging
// limit of every OCPP wallbox with the measured power; where the wallbox keeps
// exceeding it, the portal says so and the load management counts the measured
// power.

import (
	"math"
	"testing"
	"time"
)

// An 11 kW wallbox told to charge with 4.1 kW (6 A on three phases) and
// metering every 60 s, the usual MeterValueSampleInterval.
func feed(w *LimitWatch, boot, from time.Time, limit, power float64, minutes int) (last bool) {
	for i := 0; i <= minutes; i++ {
		at := from.Add(time.Duration(i) * time.Minute)
		l, p := limit, power
		last = w.Observe("CP#1", LimitSample{BootedAt: boot, LimitKw: &l, LimitSince: from, PowerKw: &p, MeteredAt: at})
	}
	return last
}

var limitT0 = time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)

func TestAWallboxThatKeepsDrawingOverItsLimitIsNamed(t *testing.T) {
	w := &LimitWatch{}
	if feed(w, limitT0, limitT0, 4.1, 10.8, 3) {
		t.Fatal("named before three minutes of samples past the grace")
	}
	w = &LimitWatch{}
	if !feed(w, limitT0, limitT0, 4.1, 10.8, 4) || !w.Ignored("CP#1") {
		t.Fatal("10.8 kW against 4.1 kW for minutes is not kept")
	}
}

func TestMeterToleranceAndASlowVehicleAreNoBreach(t *testing.T) {
	w := &LimitWatch{}
	if feed(w, limitT0, limitT0, 11, 11.9, 10) {
		t.Fatal("11.9 kW at an 11 kW limit is a higher grid voltage, not a breach")
	}
	w = &LimitWatch{}
	// The vehicle follows the lowered limit after 45 s.
	high, low := 11.0, 4.1
	w.Observe("CP#1", LimitSample{BootedAt: limitT0, LimitKw: &high, LimitSince: limitT0, PowerKw: &high, MeteredAt: limitT0.Add(time.Minute)})
	for i := 0; i < 10; i++ {
		at := limitT0.Add(2*time.Minute + time.Duration(i)*time.Minute)
		p := low
		if i == 0 {
			p = high
		}
		if w.Observe("CP#1", LimitSample{BootedAt: limitT0, LimitKw: &low, LimitSince: limitT0.Add(75 * time.Second), PowerKw: &p, MeteredAt: at}) {
			t.Fatalf("named a wallbox that follows (sample %d)", i)
		}
	}
}

func TestOnlyAKeptBindingLimitClearsTheVerdict(t *testing.T) {
	w := &LimitWatch{}
	feed(w, limitT0, limitT0, 4.1, 10.8, 4)
	// Raised to 11 kW, the car draws 10.8 kW: proves nothing.
	if !feed(w, limitT0, limitT0.Add(5*time.Minute), 11, 10.8, 8) {
		t.Fatal("a limit above the draw is no proof of obedience")
	}
	if feed(w, limitT0, limitT0.Add(20*time.Minute), 4.1, 4.0, 6) {
		t.Fatal("a kept 4.1 kW limit clears the verdict")
	}
}

func TestARestartedWallboxIsJudgedAnew(t *testing.T) {
	w := &LimitWatch{}
	feed(w, limitT0, limitT0, 4.1, 10.8, 4)
	if feed(w, limitT0.Add(10*time.Minute), limitT0.Add(11*time.Minute), 4.1, 10.8, 0) {
		t.Fatal("after a boot the old verdict must not stand")
	}
}

// The connection is 277 kW; the reservation is what keeps the sum below it.
func TestTheOthersOnlyGetWhatAnIgnoringWallboxLeaves(t *testing.T) {
	budget := 22.0
	drawn := 10.8
	in := Input{
		Settings: Settings{GridLimitKw: 277, MinPowerKw: 4.1}.WithDefaults(),
		BudgetKw: &budget,
		Now:      limitT0,
		Sessions: []Session{
			{Key: "A#1", MinKw: 4.1, MaxKw: 11, Since: limitT0},
			{Key: "B#1", MinKw: 4.1, MaxKw: 11, Since: limitT0},
		},
	}
	both := Decide(in)
	b, _ := both.Get("B#1")
	if math.Abs(b.Kw-11) > 0.01 {
		t.Fatalf("obedient wallboxes: B = %.2f kW, want 11", b.Kw)
	}
	budget = 16
	in.Sessions[0].HeldKw = &drawn
	plan := Decide(in)
	a, _ := plan.Get("A#1")
	b, _ = plan.Get("B#1")
	if b.Kw > 16-10.8+0.01 {
		t.Fatalf("B = %.2f kW beside a wallbox drawing 10.8 kW of 16 kW", b.Kw)
	}
	if a.Kw <= 0 || a.Kw > 10.8 {
		t.Fatalf("A keeps being given a limit that tests it, got %.2f kW", a.Kw)
	}
	if plan.BudgetKw != 16 {
		t.Fatalf("the plan reports the site budget, got %.2f", plan.BudgetKw)
	}
}
