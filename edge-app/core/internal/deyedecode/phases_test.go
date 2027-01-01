package deyedecode

import "testing"

// The phase protection (VOE-597) reads the external CT of the Deye 3P hybrid
// per phase out of the blocks the box already polls: voltage 598-600, current
// 613-615, power 616-618 with the high words 705-707.
func TestTheDeyeExternalCTIsReadPerPhaseWithItsDirection(t *testing.T) {
	blocks := []Block{}
	for _, b := range PlanReads("hybrid_3p") {
		regs := make([]uint16, b.Count)
		for address, value := range map[int]uint16{
			598: 2362, 599: 2371, 600: 2369, // 236.2 / 237.1 / 236.9 V
			613: 2200, 614: 950, 615: 2122, // 22 / 9.5 / 21.22 A
			616: 2918, 617: 0xF7CC, 618: 1838, // L2 = -2100 W
			706: 0xFFFF, // the sign word of L2
		} {
			if address >= b.Start && address < b.Start+b.Count {
				regs[address-b.Start] = value
			}
		}
		blocks = append(blocks, Block{Start: b.Start, Regs: regs})
	}
	got := decodeGridPhases(blocks, Config{Family: "hybrid_3p"})
	if got == nil || got.CurrentA != [3]float64{22, -9.5, 21.22} || got.VoltageV != [3]float64{236.2, 237.1, 236.9} {
		t.Fatalf("phases = %+v", got)
	}
	if turned := decodeGridPhases(blocks, Config{Family: "hybrid_3p", InvertGridSign: true}); turned == nil ||
		turned.CurrentA != [3]float64{-22, 9.5, -21.22} {
		t.Errorf("inverted grid sign: %+v", turned)
	}
}
