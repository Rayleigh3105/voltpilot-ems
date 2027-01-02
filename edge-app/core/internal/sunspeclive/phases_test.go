package sunspeclive

// VOE-597: the three-phase meter models (203, 204, 213) give AphA..AphC; the
// walk has to read far enough into the model to hold them. Offsets are those
// of the SunSpec model definitions, the figures those of a Fronius Smart Meter
// (Solar API V1, Listing 32).

import (
	"context"
	"math"
	"testing"
	"time"
)

// meterImage is a SunSpec device with the common model and one meter model.
func meterImage(id, length int, body map[int]uint16) map[int]uint16 {
	m := map[int]uint16{40000: 0x5375, 40001: 0x6e53, 40002: 1, 40003: 66}
	for a := 40004; a < 40070; a++ {
		m[a] = 0
	}
	m[40070], m[40071] = uint16(id), uint16(length)
	for i := 0; i < length; i++ {
		m[40072+i] = body[i]
	}
	m[40072+length], m[40073+length] = 0xffff, 0
	return m
}

func intMeter() map[int]uint16 {
	n := func(v int) uint16 { return uint16(int16(v)) }
	return map[int]uint16{
		1: 143, 2: 152, 3: 144, 4: n(-2), // AphA..AphC, A_SF
		6: 2331, 7: 2344, 8: 2338, 13: n(-1), // PhVphA..C, V_SF
		16: n(-8341), 17: n(-2619), 18: n(-2963), 19: n(-2760), 20: n(-1), // W, WphA..C, W_SF
	}
}

func floatMeter() map[int]uint16 {
	m := map[int]uint16{}
	for at, v := range map[int]float32{2: 1.43, 4: 1.522, 6: 1.44, 10: 233.1, 12: 234.4, 14: 233.8,
		26: -834.13, 28: -261.86, 30: -296.26, 32: -276.01} {
		b := math.Float32bits(v)
		m[at], m[at+1] = uint16(b>>16), uint16(b)
	}
	return m
}

func readImage(t *testing.T, regs map[int]uint16) *Lesung {
	t.Helper()
	dev := &fakeDevice{regs: regs}
	l, err := Read(context.Background(), dev.dialer(), "192.0.2.10:502", 1, time.Second, time.Second, Target{})
	if err != nil || !l.Found {
		t.Fatalf("not read: %v %+v", err, l)
	}
	return l
}

func TestAThreePhaseMeterModelGivesItsPhases(t *testing.T) {
	for _, c := range []struct {
		name string
		regs map[int]uint16
		l2   float64 // the int model's A_SF of -2 rounds 1.522 A
	}{
		{"int+SF 203", meterImage(203, 105, intMeter()), -1.52},
		{"float 213", meterImage(213, 124, floatMeter()), -1.522},
	} {
		g := readImage(t, c.regs).Result.Phases
		if g == nil || g.CurrentA != [3]float64{-1.43, c.l2, -1.44} || g.VoltageV != [3]float64{233.1, 234.4, 233.8} {
			t.Errorf("%s: got %+v", c.name, g)
		}
	}
}

func TestNoPhasesFromASinglePhaseModelOrAMissingPoint(t *testing.T) {
	missing := intMeter()
	missing[2] = 0x8000 // AphB not implemented
	for name, regs := range map[string]map[int]uint16{
		"single phase model 201": meterImage(201, 105, intMeter()),
		"AphB not implemented":   meterImage(203, 105, missing),
	} {
		l := readImage(t, regs)
		if l.Result.Phases != nil {
			t.Errorf("%s: got %+v", name, l.Result.Phases)
		}
		if _, ok := l.Result.Reading["power_kw"]; !ok {
			t.Errorf("%s: the meter's sum must stay", name)
		}
	}
}
