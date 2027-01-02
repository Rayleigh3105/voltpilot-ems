package lastmgmt

// The phase protection of VOE-597: the sum budget sees kW over all three
// phases, a main fuse trips on one. The site of every case is the plan's own:
// a 35 A fuse (90 % = 31.5 A), a car that takes 3 x 16 A and a cooktop on L1.

import (
	"testing"
	"time"
)

var phaseT0 = time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)

const car = "wallbox-1#1"

// idleHouse is the building with no car: 3, 2 and 4 A.
var idleHouse = [3]float64{3, 2, 4}

func plugged(current [3]float64) CarPhases {
	return CarPhases{Key: car, CurrentA: current, Known: true, Drawing: current != [3]float64{}}
}

func feedGuard(g *PhaseGuard, at time.Duration, house [3]float64, cars ...CarPhases) (urgent bool) {
	// Station phase n sits on house phase n for every car given here.
	grid := house
	for _, c := range cars {
		for p := range grid {
			grid[p] += c.CurrentA[p]
		}
	}
	urgent, _ = g.Observe(GridPhases{At: phaseT0.Add(at), CurrentA: grid}, cars)
	return urgent
}

// proven is a guard that watched one three-phase charge start.
func proven(t *testing.T) *PhaseGuard {
	t.Helper()
	g := NewPhaseGuard(PhaseMemory{})
	g.SetFuse(35)
	feedGuard(g, 0, idleHouse, plugged([3]float64{}))
	if _, ok := g.Free(phaseT0); ok {
		t.Fatal("limited before any charge start proved the clamps")
	}
	feedGuard(g, 20*time.Second, idleHouse, plugged([3]float64{16, 16, 16}))
	if !g.Active() {
		t.Fatalf("a start jump on all three phases did not prove the clamps: %+v", g.Memory())
	}
	// Long enough for the house current to be remembered.
	feedGuard(g, 30*time.Second, idleHouse, plugged([3]float64{16, 16, 16}))
	return g
}

func wantFree(t *testing.T, g *PhaseGuard, at time.Duration, want [3]float64, stage PhaseStage) {
	t.Helper()
	free, ok := g.Free(phaseT0.Add(at))
	if !ok || free.A != want || free.Stage != stage {
		t.Fatalf("free at %s = %+v (ok=%v), want %v %s", at, free, ok, want, stage)
	}
}

func TestACooktopOnL1LeavesSevenAmpsAndNeverSwitchesTheCarOff(t *testing.T) {
	g := proven(t)
	// The cooktop: L1 now carries 24 A of the house.
	if !feedGuard(g, 70*time.Second, [3]float64{24, 2, 4}, plugged([3]float64{16, 16, 16})) {
		t.Error("a step of 21 A on L1 did not ask for an immediate decision")
	}
	// 31.5 - 24 = 7.5 A, whole amps downwards.
	wantFree(t, g, 70*time.Second, [3]float64{7, 29, 27}, PhaseMeasured)
	free, _ := g.Free(phaseT0.Add(70 * time.Second))
	amps := SharePhases(free.A, []PhaseClaim{{Key: car, Phases: AllPhases, MaxA: 16}})
	if limiting := LimitingPhase(free.A, []PhaseMask{AllPhases}); amps[car] != 7 || limiting != 1 {
		t.Errorf("car gets %v A limited by L%d, want 7 A limited by L1", amps[car], limiting)
	}
}

func TestTheWorstOfTheLastMinuteCountsAndThenReleases(t *testing.T) {
	g := proven(t)
	feedGuard(g, 70*time.Second, [3]float64{24, 2, 4}, plugged([3]float64{16, 16, 16}))
	feedGuard(g, 100*time.Second, idleHouse, plugged([3]float64{7, 7, 7}))
	wantFree(t, g, 100*time.Second, [3]float64{7, 29, 27}, PhaseMeasured)
	feedGuard(g, 131*time.Second, idleHouse, plugged([3]float64{7, 7, 7}))
	// 31.5 - 3, 31.5 - 2, 31.5 - 4
	wantFree(t, g, 131*time.Second, [3]float64{28, 29, 27}, PhaseMeasured)
}

func TestFeedInNeverRaisesAPhaseAboveNinetyPercent(t *testing.T) {
	g := proven(t)
	// The roof feeds 20 A into every phase.
	feedGuard(g, 2*time.Minute, [3]float64{-20, -20, -20}, plugged([3]float64{}))
	wantFree(t, g, 2*time.Minute, [3]float64{31, 31, 31}, PhaseMeasured)
}

func TestSwitchingTheFuseOffEndsEveryLimit(t *testing.T) {
	g := proven(t)
	g.SetFuse(0)
	if free, ok := g.Free(phaseT0.Add(21 * time.Second)); ok {
		t.Errorf("switched off and still limiting: %+v", free)
	}
	if urgent := feedGuard(g, 20*time.Second, [3]float64{30, 30, 30}); urgent {
		t.Error("switched off and still asking for decisions")
	}
}

func TestASilentMeterEndsAtNinetyPercentMinusTheHighestHouseCurrent(t *testing.T) {
	g := proven(t)
	feedGuard(g, 70*time.Second, [3]float64{24, 2, 4}, plugged([3]float64{7, 7, 7}))
	feedGuard(g, 100*time.Second, [3]float64{24, 2, 4}, plugged([3]float64{7, 7, 7}))
	feedGuard(g, 200*time.Second, idleHouse, plugged([3]float64{16, 16, 16}))
	const last = 200 * time.Second
	wantFree(t, g, last+30*time.Second, [3]float64{28, 29, 27}, PhaseMeasured)
	wantFree(t, g, last+90*time.Second, [3]float64{28, 29, 27}, PhaseHolding)
	// Half way down the five minutes from 28/29/27 to 7/29/27.
	wantFree(t, g, last+90*time.Second+150*time.Second, [3]float64{17, 29, 27}, PhaseContracting)
	wantFree(t, g, last+time.Hour, [3]float64{7, 29, 27}, PhaseSafe)
	if a, ok := g.SafeA(); !ok || a != 7 {
		t.Errorf("fallback = %v (ok=%v), want 7 A", a, ok)
	}
	// After a restart only the remembered house current is left.
	restarted := NewPhaseGuard(g.Memory())
	restarted.SetFuse(35)
	wantFree(t, restarted, 0, [3]float64{7, 29, 27}, PhaseSafe)
}

// A one-phase car on the station's own L1 sits on whichever house phase rose
// with its start; only that phase limits it afterwards.
func TestAOnePhaseCarIsFoundOnTheHousePhaseThatRose(t *testing.T) {
	for name, phase := range map[string]int{"L1": 0, "L2": 1} {
		t.Run(name, func(t *testing.T) {
			g := NewPhaseGuard(PhaseMemory{})
			g.SetFuse(35)
			feedGuard(g, 0, idleHouse, plugged([3]float64{}))
			grid := idleHouse
			grid[phase] += 16
			g.Observe(GridPhases{At: phaseT0.Add(20 * time.Second), CurrentA: grid}, []CarPhases{plugged([3]float64{16, 0, 0})})
			want := PhaseMask{}
			want[phase] = true
			if got := g.PhasesOf(car, PhaseMask{true, false, false}); got != want || !g.Active() {
				t.Fatalf("phases = %v active=%v, want %v active", got, g.Active(), want)
			}
			// The cooktop on L1 holds a car there to 7 A, a car on L2 not at all.
			loaded := [3]float64{24, 2, 4}
			loaded[phase] += 16
			g.Observe(GridPhases{At: phaseT0.Add(70 * time.Second), CurrentA: loaded},
				[]CarPhases{plugged([3]float64{16, 0, 0})})
			free, _ := g.Free(phaseT0.Add(70 * time.Second))
			amps := SharePhases(free.A, []PhaseClaim{{Key: car,
				Phases: g.PhasesOf(car, PhaseMask{true, false, false}), MaxA: 16}})
			if wantA := []float64{7, 16}[phase]; amps[car] != wantA {
				t.Errorf("car on %s gets %v A, want %v A (free %v)", name, amps[car], wantA, free.A)
			}
		})
	}
}

// The meter is read every 5 s, the wallbox reports behind it: one reading shows
// the car on the grid while the wallbox still says 0 A. Recorded on the proof
// rig (grid 3/2/4 -> 19/18/20 A, go-e still 0, then 16 A).
func TestAStartTheMeterSeesBeforeTheChargePointStillProvesTheClamps(t *testing.T) {
	g := NewPhaseGuard(PhaseMemory{})
	g.SetFuse(35)
	charging := [3]float64{19, 18, 20}
	for at := time.Duration(0); at <= 25*time.Second; at += 5 * time.Second {
		feedGuard(g, at, idleHouse, plugged([3]float64{}))
	}
	g.Observe(GridPhases{At: phaseT0.Add(30 * time.Second), CurrentA: charging}, []CarPhases{plugged([3]float64{})})
	g.Observe(GridPhases{At: phaseT0.Add(35 * time.Second), CurrentA: charging},
		[]CarPhases{plugged([3]float64{16, 16, 16})})
	if !g.Active() {
		t.Fatalf("the start was lost: %+v", g.Memory())
	}
}

// The station says it charges before its first current arrives.
func TestAStartReportedBeforeItsCurrentStillProvesTheClamps(t *testing.T) {
	g := NewPhaseGuard(PhaseMemory{})
	g.SetFuse(35)
	charging := [3]float64{19, 18, 20}
	for at := time.Duration(0); at <= 25*time.Second; at += 5 * time.Second {
		feedGuard(g, at, idleHouse, plugged([3]float64{}))
	}
	g.Observe(GridPhases{At: phaseT0.Add(30 * time.Second), CurrentA: charging}, []CarPhases{plugged([3]float64{})})
	unknown := CarPhases{Key: car, Drawing: true, Unsure: true}
	for at := 35 * time.Second; at <= 50*time.Second; at += 5 * time.Second {
		g.Observe(GridPhases{At: phaseT0.Add(at), CurrentA: charging}, []CarPhases{unknown})
	}
	g.Observe(GridPhases{At: phaseT0.Add(55 * time.Second), CurrentA: charging},
		[]CarPhases{plugged([3]float64{16, 16, 16})})
	if !g.Active() {
		t.Fatalf("the start was lost: %+v", g.Memory())
	}
}

// The reading at 30 s holds the car while the wallbox still said 0 A. A restart
// right after a stop, at 6 A, must not be compared with it.
func TestAQuickRestartAtALowerCurrentKeepsTheProvenClamp(t *testing.T) {
	g := NewPhaseGuard(PhaseMemory{})
	g.SetFuse(35)
	charging := [3]float64{19, 18, 20}
	for at := time.Duration(0); at <= 25*time.Second; at += 5 * time.Second {
		feedGuard(g, at, idleHouse, plugged([3]float64{}))
	}
	g.Observe(GridPhases{At: phaseT0.Add(30 * time.Second), CurrentA: charging}, []CarPhases{plugged([3]float64{})})
	g.Observe(GridPhases{At: phaseT0.Add(35 * time.Second), CurrentA: charging},
		[]CarPhases{plugged([3]float64{16, 16, 16})})
	feedGuard(g, 40*time.Second, idleHouse, plugged([3]float64{}))
	feedGuard(g, 45*time.Second, idleHouse, plugged([3]float64{6, 6, 6}))
	if s, m := g.State(), g.Memory(); !s.Active || m.Suspect != (PhaseMask{}) || m.Reversed != (PhaseMask{}) {
		t.Fatalf("a quick restart doubted the clamps: %+v", m)
	}
}

func TestAClampTheWrongWayRoundNeverLimitsAndIsNamed(t *testing.T) {
	g := NewPhaseGuard(PhaseMemory{})
	g.SetFuse(35)
	feedGuard(g, 0, [3]float64{3, 20, 4}, plugged([3]float64{}))
	// L2 falls by the charge current: its clamp is mounted backwards.
	g.Observe(GridPhases{At: phaseT0.Add(20 * time.Second), CurrentA: [3]float64{19, 4, 20}},
		[]CarPhases{plugged([3]float64{16, 16, 16})})
	if s := g.State(); s.Reversed != (PhaseMask{false, true, false}) || s.Active {
		t.Fatalf("state = %+v, want L2 reversed and inactive", s)
	}
	if _, ok := g.Free(phaseT0.Add(20 * time.Second)); ok {
		t.Error("limits on a clamp that measures the wrong way")
	}
}

// A charging car whose current is unknown leaves the house current unknown:
// nothing is learned or measured from such a reading.
func TestAReadingWithoutTheCarsCurrentIsNoMeasurement(t *testing.T) {
	g := NewPhaseGuard(PhaseMemory{})
	g.SetFuse(35)
	g.Observe(GridPhases{At: phaseT0, CurrentA: [3]float64{19, 18, 20}}, []CarPhases{{Key: car, Drawing: true}})
	if s := g.State(); s.House != nil || s.Active || g.Memory().HouseMax != [3]*float64{} {
		t.Fatalf("a house current was formed without the car's: %+v %+v", s, g.Memory())
	}
}

func TestTwoWallboxesShareEachPhaseAndTheSecondPausesBelowSixAmps(t *testing.T) {
	two := []PhaseClaim{{Key: "a", Phases: AllPhases, MaxA: 16}, {Key: "b", Phases: AllPhases, MaxA: 16}}
	for _, c := range []struct {
		free   [3]float64
		claims []PhaseClaim
		a, b   float64
		phase  int
	}{
		{[3]float64{14, 29, 27}, two, 7, 7, 1},
		// 11 A: six for the first leave five, too little for the second.
		{[3]float64{11, 29, 27}, two, 11, 0, 1},
		// One car on L1 and one on L2 do not stand in each other's way.
		{[3]float64{7, 29, 27}, []PhaseClaim{
			{Key: "a", Phases: PhaseMask{true, false, false}, MaxA: 16},
			{Key: "b", Phases: PhaseMask{false, true, false}, MaxA: 16}}, 7, 16, 1},
	} {
		amps := SharePhases(c.free, c.claims)
		var held []PhaseMask
		for _, claim := range c.claims {
			if amps[claim.Key] < claim.MaxA {
				held = append(held, claim.Phases)
			}
		}
		limiting := LimitingPhase(c.free, held)
		if amps["a"] != c.a || amps["b"] != c.b || limiting != c.phase {
			t.Errorf("free %v: a=%v b=%v L%d, want a=%v b=%v L%d", c.free, amps["a"], amps["b"], limiting, c.a, c.b, c.phase)
		}
	}
}

// Until the start jump shows the phase, a one-phase car counts on the fullest
// one, and a cooktop switching on meanwhile is still seen.
func TestACooktopIsSeenWhileTheCarsPhaseIsUnknown(t *testing.T) {
	// Restarted into a running charge: no idle reading to measure a jump from.
	g := NewPhaseGuard(proven(t).Memory())
	g.SetFuse(35)
	one := plugged([3]float64{16, 0, 0})
	g.Observe(GridPhases{At: phaseT0.Add(70 * time.Second), CurrentA: [3]float64{19, 2, 4}}, []CarPhases{one})
	g.Observe(GridPhases{At: phaseT0.Add(80 * time.Second), CurrentA: [3]float64{40, 2, 4}}, []CarPhases{one})
	// 31.5 - 40 + 16 = 7.5 A for the car, on every phase.
	wantFree(t, g, 80*time.Second, [3]float64{7, 7, 7}, PhaseMeasured)
	if max := g.Memory().HouseMax; *max[0] != 3 {
		t.Errorf("house maximum L1 = %v, learned from a car nobody could place", *max[0])
	}
}

func TestAnUnreachableStationNeverRaisesTheHouseMaximum(t *testing.T) {
	g := proven(t)
	g.Observe(GridPhases{At: phaseT0.Add(70 * time.Second), CurrentA: [3]float64{19, 18, 20}},
		[]CarPhases{plugged([3]float64{}), {Key: "gone", Unsure: true}})
	for p, want := range idleHouse {
		if got := *g.Memory().HouseMax[p]; got != want {
			t.Errorf("house maximum L%d = %v, want %v", p+1, got, want)
		}
	}
}

// The meter reads a starting car before its charge point reports it. Those
// readings must not stay in the house maximum, which never falls again.
func TestACarTheMeterSeesFirstNeverEntersTheHouseMaximum(t *testing.T) {
	g := proven(t)
	idle := plugged([3]float64{})
	for at := 70; at <= 100; at += 5 {
		feedGuard(g, time.Duration(at)*time.Second, idleHouse, idle)
	}
	for at := 105; at <= 115; at += 5 {
		g.Observe(GridPhases{At: phaseT0.Add(time.Duration(at) * time.Second),
			CurrentA: [3]float64{19, 18, 20}}, []CarPhases{idle})
	}
	for p, want := range idleHouse {
		if got := *g.Memory().HouseMax[p]; got != want {
			t.Errorf("house maximum L%d = %v, want %v", p+1, got, want)
		}
	}
}

// Once the charge point reports the car, the readings that held it as house
// current no longer lower it, even before the car's amps are known.
func TestACarTheMeterSeesFirstIsNotLoweredForItsOwnCurrent(t *testing.T) {
	for name, reported := range map[string]CarPhases{
		"with its current":    plugged([3]float64{16, 16, 16}),
		"without its current": {Key: car, Drawing: true},
	} {
		t.Run(name, func(t *testing.T) {
			g := proven(t)
			idle := plugged([3]float64{})
			for at := 70; at <= 100; at += 5 {
				feedGuard(g, time.Duration(at)*time.Second, idleHouse, idle)
			}
			early := [3]float64{19, 18, 20}
			g.Observe(GridPhases{At: phaseT0.Add(105 * time.Second), CurrentA: early}, []CarPhases{idle})
			g.Observe(GridPhases{At: phaseT0.Add(110 * time.Second), CurrentA: early}, []CarPhases{reported})
			// 31.5 - 3, 31.5 - 2, 31.5 - 4
			wantFree(t, g, 110*time.Second, [3]float64{28, 29, 27}, PhaseMeasured)
		})
	}
}

// A hob switching off as the car starts looks like a reversed clamp once.
func TestAProvenClampIsNamedOnlyWhenTwoStartsAgree(t *testing.T) {
	g := proven(t)
	start := func(at time.Duration) {
		feedGuard(g, at, [3]float64{23, 2, 4}, plugged([3]float64{}))
		g.Observe(GridPhases{At: phaseT0.Add(at + 20*time.Second), CurrentA: [3]float64{12, 11, 13}},
			[]CarPhases{plugged([3]float64{9, 9, 9})})
	}
	start(2 * time.Minute)
	if s := g.State(); s.Reversed != (PhaseMask{}) || !s.Active {
		t.Fatalf("one coincidence turned the protection off: %+v", s)
	}
	// 31.5 - 23 = 8.5 A, the value that holds without the meter.
	wantFree(t, g, 2*time.Minute+20*time.Second, [3]float64{8, 29, 27}, PhaseSafe)
	start(4 * time.Minute)
	if s := g.State(); s.Reversed != (PhaseMask{true, false, false}) || s.Active {
		t.Fatalf("two agreeing starts did not name L1: %+v", s)
	}
}

// L1 once carried 28 A: without the meter 3 A are left, too little to charge.
// The doubt must still leave the 6 A the next start needs to settle it.
func TestADoubtedClampStillLetsTheNextStartSettleIt(t *testing.T) {
	g := proven(t)
	feedGuard(g, 40*time.Second, [3]float64{28, 2, 4}, plugged([3]float64{}))
	feedGuard(g, 70*time.Second, [3]float64{28, 2, 4}, plugged([3]float64{}))
	start := func(at time.Duration, amps float64, grid [3]float64) {
		feedGuard(g, at, [3]float64{23, 2, 4}, plugged([3]float64{}))
		g.Observe(GridPhases{At: phaseT0.Add(at + 20*time.Second), CurrentA: grid},
			[]CarPhases{plugged([3]float64{amps, amps, amps})})
	}
	start(2*time.Minute, 9, [3]float64{12, 11, 13})
	wantFree(t, g, 2*time.Minute+20*time.Second, [3]float64{6, 29, 27}, PhaseSafe)
	start(4*time.Minute, 6, [3]float64{17, 8, 10})
	if s := g.State(); s.Reversed != (PhaseMask{true, false, false}) {
		t.Fatalf("the second start at 6 A did not settle the doubt: %+v", s)
	}
}
