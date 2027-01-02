package smaemeter

import (
	"encoding/hex"
	"math"
	"testing"
)

// Intent: VOE-609 asks to read the SMA Energy Meter and Sunny Home Manager over
// SMA's public EMETER protocol. The datagram is the example telegram of SMA's
// document (EMETER-Protokoll TI-en-10, chapter 4), with the import power of
// 0 W the feeding-in meter would send beside it.
const example = "534d4100" + "000402a000000001" + "00340010" + "6069" + "010e00000102" + "0034a87d" +
	"00010800" + "000000478daca560" +
	"00020800" + "0000005d5c5a1810" +
	"00010400" + "00000000" +
	"00020400" + "00002cbb" +
	"01000000" + "00000000" + "00000000"

func TestExampleTelegram(t *testing.T) {
	raw, err := hex.DecodeString(example)
	if err != nil {
		t.Fatal(err)
	}
	got, err := Decode(raw)
	if err != nil {
		t.Fatal(err)
	}
	if got.Serial != 258 {
		t.Errorf("serial %d, want 258", got.Serial)
	}
	// 0x2CBB in steps of 0.1 W, feeding in.
	if got.PowerKw(false) != -1.145 || got.PowerKw(true) != 1.145 {
		t.Errorf("power %v / %v", got.PowerKw(false), got.PowerKw(true))
	}
	near := func(v *float64, kwh float64) bool { return v != nil && math.Abs(*v/1000-kwh) < 0.001 }
	// The document states both counters in kWh.
	if !near(got.ImportWh, 85366.55) || !near(got.ExportWh, 111383.713) {
		t.Errorf("counters %v / %v", got.ImportWh, got.ExportWh)
	}
	if got.Phases[0].HasPower || got.Phases[0].HasCurrent {
		t.Errorf("phase values invented: %+v", got.Phases[0])
	}
}

func TestRefusedTelegrams(t *testing.T) {
	raw, _ := hex.DecodeString(example)
	other := append([]byte(nil), raw...)
	other[17] = 0x81 // another Speedwire protocol
	for name, p := range map[string][]byte{
		"abgeschnitten":         raw[:40],
		"anderes Protokoll":     other,
		"ohne Wirkleistung":     append(append([]byte(nil), raw[:12]...), append([]byte{0, 12, 0, 16}, raw[16:28]...)...),
		"fremdes Rundschreiben": []byte("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\n"),
	} {
		if _, err := Decode(p); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
