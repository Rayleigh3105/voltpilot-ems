// Package gridphases holds one reading of the connection point per phase, as
// the meter sources hand it to the phase protection (VOE-597).
package gridphases

import "math"

// Phases is one reading L1..L3. CurrentA is signed: + import, - feed-in.
type Phases struct {
	CurrentA [3]float64
	// VoltageV is 0 where the meter gave none.
	VoltageV [3]float64
}

// A meter rounds its total and its phases on their own, and one that updates
// its registers one by one can be read in between.
const (
	toleranceW     = 200
	toleranceShare = 0.05
)

// Checked builds a reading from a meter's three phases and its own total.
// wattW and totalW are signed (+ import); currentA counts by its magnitude and
// takes the direction of the same phase's power. nil when a value is not
// finite or the phases do not add up to the total: such phases describe
// something else than the meter's total, and unknown is never 0 A.
func Checked(currentA, wattW [3]float64, totalW float64, voltageV [3]float64) *Phases {
	var sum, magnitude float64
	for p := range wattW {
		if !finite(wattW[p]) || !finite(currentA[p]) {
			return nil
		}
		sum += wattW[p]
		magnitude += math.Abs(wattW[p])
	}
	if !finite(totalW) || math.Abs(sum-totalW) > math.Max(toleranceW, toleranceShare*magnitude) {
		return nil
	}
	out := &Phases{}
	for p := range currentA {
		out.CurrentA[p] = round3(math.Abs(currentA[p]))
		if wattW[p] < 0 {
			out.CurrentA[p] = -out.CurrentA[p]
		}
		if v := voltageV[p]; finite(v) && v > 0 {
			out.VoltageV[p] = round3(v)
		}
	}
	return out
}

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

// round3 rounds to 1 mA; a -0 is 0.
func round3(x float64) float64 {
	v := math.Floor(x*1000+0.5) / 1000
	if v == 0 {
		return 0
	}
	return v
}
