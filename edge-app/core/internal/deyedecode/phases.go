package deyedecode

// GridPhases is the connection point per phase. CurrentA is signed like
// power_kw: + import, - feed-in.
type GridPhases struct {
	CurrentA [3]float64
	// VoltageV is 0 where the register did not answer.
	VoltageV [3]float64
}

// decodeGridPhases reads the external CT per phase. The current register is
// taken as a magnitude and the direction from the phase power of the same
// read. nil when the grid value does not come from the external CT (then the
// phases would describe another measuring point) or a register is missing.
func decodeGridPhases(blocks []Block, cfg Config) *GridPhases {
	fam, ok := families[cfg.Family]
	if !ok || fam.gridPhases == nil || fam.grid == nil {
		return nil
	}
	if _, ok := fieldValue(blocks, fam.grid); !ok {
		return nil
	}
	regs := fam.gridPhases
	var out GridPhases
	for p := range out.CurrentA {
		amps, okA := fieldValue(blocks, &field{addr: regs.current + p, bits: 16, signed: true, scale: 0.01})
		watts, okW := fieldValue(blocks, &field{addrs: []int{regs.power + p, regs.powerHigh + p}, bits: 32, signed: true, scale: 1})
		if !okA || !okW {
			return nil
		}
		if amps < 0 {
			amps = -amps
		}
		if (watts < 0) != (cfg.InvertGridSign && watts != 0) {
			amps = -amps
		}
		out.CurrentA[p] = round3(amps)
		if volts, ok := fieldValue(blocks, &field{addr: regs.voltage + p, bits: 16, scale: 0.1}); ok {
			out.VoltageV[p] = round3(volts)
		}
	}
	return &out
}
