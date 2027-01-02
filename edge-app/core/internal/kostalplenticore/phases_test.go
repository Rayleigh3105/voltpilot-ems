package kostalplenticore

// VOE-597: KOSTAL's powermeter current at 222/232/242, power at 224/234/244
// and voltage at 230/240/250, total at 252 (Interface description MODBUS (TCP)
// & SunSpec, Rev. 2.7). The document has no example answer; the figures are a
// house feeding in 1830.5 W, word order little endian (CDAB), the default.

import (
	"math"
	"testing"
)

func powermeter(sensor uint16, totalW float32) []Block {
	words := make([]uint16, 32)
	put := func(reg int, v float32) {
		b := math.Float32bits(v)
		words[reg-222], words[reg-222+1] = uint16(b), uint16(b>>16)
	}
	put(222, 2.61)
	put(224, -600)
	put(230, 230.4)
	put(232, 2.7)
	put(234, -620.5)
	put(240, 231)
	put(242, 2.65)
	put(244, -610)
	put(250, 229.8)
	put(252, totalW)
	return []Block{{Start: 5, Regs: []uint16{0}}, {Start: 1082, Regs: []uint16{sensor}}, {Start: 222, Regs: words}}
}

func TestThePowermeterGivesItsPhases(t *testing.T) {
	g := DecodeGridPhases(powermeter(3, -1830.5), Options{})
	if g == nil || g.CurrentA != [3]float64{-2.61, -2.7, -2.65} || g.VoltageV != [3]float64{230.4, 231, 229.8} {
		t.Errorf("got %+v", g)
	}
}

func TestNoPhasesWithoutASensorOrBesideItsTotal(t *testing.T) {
	if g := DecodeGridPhases(powermeter(0xff, -1830.5), Options{}); g != nil {
		t.Errorf("no sensor: got %+v", g)
	}
	if g := DecodeGridPhases(powermeter(3, -4200), Options{}); g != nil {
		t.Errorf("phases add up to -1830.5 W, total -4200 W: got %+v", g)
	}
}
