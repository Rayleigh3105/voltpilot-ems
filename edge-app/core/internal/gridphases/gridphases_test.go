package gridphases

// VOE-597: per meter the sum of the phases has to fit the meter's total,
// otherwise the values per phase count as unknown. The figures are the meter
// at the feed-in point in the example of Fronius Solar API V1, Listing 32.

import (
	"math"
	"testing"
)

var (
	amps  = [3]float64{1.43, 1.522, 1.44}
	watts = [3]float64{-261.86, -296.26, -276.01}
	volts = [3]float64{233.1, 234.4, 233.8}
)

func TestTheCurrentTakesTheDirectionOfItsPhase(t *testing.T) {
	// L2 draws while L1 and L3 feed in; some meters sign the current itself.
	g := Checked([3]float64{1.43, -1.522, -1.44}, [3]float64{-261.86, 296.26, -276.01}, -241.61, volts)
	if g == nil || g.CurrentA != [3]float64{-1.43, 1.522, -1.44} || g.VoltageV != volts {
		t.Errorf("got %+v", g)
	}
}

func TestPhasesThatDoNotAddUpToTheTotalAreUnknown(t *testing.T) {
	// The consumption meter of the same example against the feed-in total.
	if g := Checked(amps, [3]float64{-235.27, 0, 0}, -834.13, volts); g != nil {
		t.Errorf("598 W missing between phases and total: got %+v", g)
	}
	if g := Checked(amps, watts, -650, volts); g == nil {
		t.Error("184 W of rounding and timing must pass")
	}
	if g := Checked(amps, [3]float64{math.NaN(), -296.26, -276.01}, -834.13, volts); g != nil {
		t.Errorf("a phase without a figure: got %+v", g)
	}
}
