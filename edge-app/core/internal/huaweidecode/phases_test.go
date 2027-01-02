package huaweidecode

// VOE-597: Huawei's meter currents at 37107/09/11 and powers at 37132/34/36,
// positive = feeding in, so the sign is turned. The register layout is that of
// the maker's Solar Inverter Modbus Interface Definitions, Issue 05; the
// document has no example answer, so the figures are a house drawing 9908 W.

import "testing"

// meterBlock is the answer to PhaseRead: 37100..37137.
func meterBlock(status, meterType uint16) []Block {
	words := make([]uint16, 38)
	put := func(reg int, v int32) {
		words[reg-37100], words[reg-37100+1] = uint16(uint32(v)>>16), uint16(uint32(v))
	}
	words[0], words[25] = status, meterType
	put(37101, 2310) // V, gain 10
	put(37103, 2298)
	put(37105, 2321)
	put(37107, -1722) // A, gain 100, negative while drawing
	put(37109, -1301)
	put(37111, -1299)
	put(37113, -9908) // W total
	put(37132, -3950)
	put(37134, -2980)
	put(37136, -2978)
	return []Block{{Start: 37100, Regs: words}}
}

func TestTheSmartPowerSensorPhasesArePositiveWhileDrawing(t *testing.T) {
	g := DecodeGridPhases(meterBlock(1, 1), Options{})
	if g == nil || g.CurrentA != [3]float64{17.22, 13.01, 12.99} || g.VoltageV != [3]float64{231, 229.8, 232.1} {
		t.Fatalf("got %+v", g)
	}
	if g := DecodeGridPhases(meterBlock(1, 1), Options{InvertGridSign: true}); g == nil || g.CurrentA[0] != -17.22 {
		t.Errorf("reversed clamps: got %+v", g)
	}
}

func TestNoPhasesFromAnOfflineOrSinglePhaseSensor(t *testing.T) {
	if g := DecodeGridPhases(meterBlock(0, 1), Options{}); g != nil {
		t.Errorf("offline: got %+v", g)
	}
	if g := DecodeGridPhases(meterBlock(1, 0), Options{}); g != nil {
		t.Errorf("single phase: got %+v", g)
	}
}
