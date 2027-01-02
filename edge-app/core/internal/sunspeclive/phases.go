package sunspeclive

import "git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/gridphases"

// Body offsets of the per-phase points (SunSpec models 201-204 and 211-213);
// L1..L3 follow each other, one register each in int+SF, two in float.
var (
	phaseInt   = struct{ A, ASF, V, VSF, W, WSF int }{1, 4, 6, 13, 17, 20}
	phaseFloat = struct{ A, V, W, Total int }{2, 10, 28, 26}
)

// threePhaseMeters are the meter models with all three phases: a single or
// split phase model has no reading of the others, which is not 0 A.
var threePhaseMeters = map[int]bool{203: true, 204: true, 213: true}

// DecodeMeterPhases is the meter's connection point per phase, signed like
// DecodeMeter. nil for a meter without three phases, a point the device does
// not implement or phases that do not add up to the meter's total power.
func DecodeMeterPhases(d Discovery, img Image, invertGridSign bool) *gridphases.Phases {
	m, isInt, ok := meterModel(d)
	if !ok || !threePhaseMeters[m.ID] {
		return nil
	}
	need := phaseFloat.W + 6
	if isInt {
		need = phaseInt.WSF + 1
	}
	regs := img.words(m.BodyAddr, need)
	if regs == nil || m.Len < need {
		return nil
	}
	sign := meterSign(d, img, invertGridSign)
	var amps, watts, volts [3]float64
	var total float64
	if isInt {
		var ok bool
		if total, ok = scaledInt16(regs[metInt.W], regs[phaseInt.WSF]); !ok {
			return nil
		}
		for p := range amps {
			a, okA := scaledInt16(regs[phaseInt.A+p], regs[phaseInt.ASF])
			w, okW := scaledInt16(regs[phaseInt.W+p], regs[phaseInt.WSF])
			if !okA || !okW {
				return nil
			}
			amps[p], watts[p] = a, sign*w
			if v, ok := scaledInt16(regs[phaseInt.V+p], regs[phaseInt.VSF]); ok {
				volts[p] = v
			}
		}
	} else {
		float := func(at int) float64 { return f32(regs[at], regs[at+1]) }
		total = float(phaseFloat.Total)
		for p := range amps {
			amps[p] = float(phaseFloat.A + 2*p)
			watts[p] = sign * float(phaseFloat.W+2*p)
			volts[p] = float(phaseFloat.V + 2*p)
		}
	}
	return gridphases.Checked(amps, watts, sign*total, volts)
}
