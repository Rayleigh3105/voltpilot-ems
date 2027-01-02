package huaweidecode

import (
	"slices"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/gridphases"
)

// The Smart Power Sensor per phase, one block on top of PlanReads (Huawei
// Solar Inverter Modbus Interface Definitions, Issue 05). The Docker box has
// no twin: it reads no phases.
const (
	RegMeterStatus       = 37100 // U16: 0 offline, 1 normal
	RegMeterVoltageL1    = 37101 // I32 x3, V, gain 10
	RegMeterCurrentL1    = 37107 // I32 x3, A, gain 100
	RegMeterType         = 37125 // U16: 0 single phase, 1 three phase
	RegMeterPowerL1      = 37132 // I32 x3, W, + = feeding INTO the grid
	meterStatusNormal    = 1
	meterTypeThreePhases = 1
)

// PhaseRead is the block DecodeGridPhases needs; it holds the meter's total too.
func PhaseRead() ReadSpec { return ReadSpec{Start: RegMeterStatus, Count: 38} }

// DecodeGridPhases is the connection point per phase, nil unless a three-phase
// sensor answered and its phases add up to its total. A single-phase sensor
// would report 0 A on the two phases it does not see.
func DecodeGridPhases(blocks []Block, opts Options) *gridphases.Phases {
	// Only the phase block: PlanReads fetched 37113 a moment earlier, and the
	// sum check compares values of one answer.
	at := slices.IndexFunc(blocks, func(b Block) bool { return b.Start == RegMeterStatus })
	if at < 0 {
		return nil
	}
	blocks = blocks[at : at+1]
	status, okS := regAt(blocks, RegMeterStatus)
	typ, okT := regAt(blocks, RegMeterType)
	total, okW := i32At(blocks, RegMeterActivePowerW)
	if !okS || !okT || !okW || status != meterStatusNormal || typ != meterTypeThreePhases {
		return nil
	}
	sign := -1.0
	if opts.InvertGridSign {
		sign = 1
	}
	var amps, watts, volts [3]float64
	for p := range amps {
		a, okA := i32At(blocks, RegMeterCurrentL1+2*p)
		w, okP := i32At(blocks, RegMeterPowerL1+2*p)
		if !okA || !okP {
			return nil
		}
		amps[p], watts[p] = float64(a)/100, sign*float64(w)
		if v, ok := i32At(blocks, RegMeterVoltageL1+2*p); ok {
			volts[p] = float64(v) / 10
		}
	}
	return gridphases.Checked(amps, watts, sign*float64(total), volts)
}
