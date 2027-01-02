package kostalplenticore

import (
	"slices"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/gridphases"
)

// The powermeter per phase (KOSTAL Interface description MODBUS (TCP) &
// SunSpec, Rev. 2.7): each phase has current at +0, active power at +2 and
// voltage at +8, ten registers apart, all float. The total at 252 is read in
// the same block so the two belong to one moment.
//
// Register 252 and the phases describe the house instead of the connection
// point when the meter sits in "home consumption" (sensor position 1). No
// register tells the position, so the caller decides (agent.primaryPhasesAtGridPoint).
const (
	RegPowermeterCurrentL1 = 222
	powermeterPhaseStride  = 10
)

// PhaseRead is the block DecodeGridPhases needs besides register 5 and 1082.
func PhaseRead() ReadSpec { return ReadSpec{Start: RegPowermeterCurrentL1, Count: 32} }

// DecodeGridPhases is the powermeter per phase, nil without a sensor, with a
// register missing or with phases that do not add up to the total.
func DecodeGridPhases(blocks []Block, o Options) *gridphases.Phases {
	order := ResolveByteOrder(o.ByteOrder, regAt(blocks, RegByteOrder))
	sensor := regAt(blocks, RegSensorType)
	at := slices.IndexFunc(blocks, func(b Block) bool { return b.Start == RegPowermeterCurrentL1 })
	if sensor == nil || *sensor == SensorNone || at < 0 {
		return nil
	}
	// Only the phase block from here on: PlanReads fetched 252 a moment
	// earlier, and the sum check compares values of one answer.
	blocks = blocks[at : at+1]
	total := f32At(blocks, RegPowermeterTotalW, order)
	if total == nil {
		return nil
	}
	sign := 1.0
	if o.InvertGridSign {
		sign = -1
	}
	var amps, watts, volts [3]float64
	for p := range amps {
		at := RegPowermeterCurrentL1 + p*powermeterPhaseStride
		a, w := f32At(blocks, at, order), f32At(blocks, at+2, order)
		if a == nil || w == nil {
			return nil
		}
		amps[p], watts[p] = *a, sign**w
		if v := f32At(blocks, at+8, order); v != nil {
			volts[p] = *v
		}
	}
	return gridphases.Checked(amps, watts, sign**total, volts)
}
