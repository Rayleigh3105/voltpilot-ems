package layer1

import (
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/shellyem"
)

// The phase protection (VOE-597) needs the current WITH its direction: a
// Shelly reports a magnitude, the phase's active power says which way.
func TestTheShellyPhaseCurrentTakesItsSignFromThePhasePower(t *testing.T) {
	v := func(f float64) *float64 { return &f }
	m := &shellyem.Messung{}
	// L1 imports, L2 feeds the roof's surplus in, L3 imports.
	m.Phasen[0].StromA, m.Phasen[0].LeistungW, m.Phasen[0].SpannungV = v(22.001), v(2918.1), v(236.2)
	m.Phasen[1].StromA, m.Phasen[1].LeistungW = v(9.5), v(-2100)
	m.Phasen[2].StromA, m.Phasen[2].LeistungW = v(21.225), v(1838.5)
	amps, volts, ok := shellyEMPhases(m, false)
	if !ok || amps != [3]float64{22.001, -9.5, 21.225} || volts != [3]float64{236.2, 0, 0} {
		t.Fatalf("amps %v volts %v ok %v", amps, volts, ok)
	}
	if turned, _, _ := shellyEMPhases(m, true); turned != [3]float64{-22.001, 9.5, -21.225} {
		t.Errorf("inverted clamps: %v", turned)
	}
	m.Phasen[1].StromA = nil
	if _, _, ok := shellyEMPhases(m, false); ok {
		t.Error("a missing phase was read as 0 A")
	}
}
