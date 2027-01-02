package suche

// A series described by a Geräteprofil is found by the search, from the
// registers its profile names (docs/contracts/v2/geraeteprofil.md).

import (
	"context"
	"slices"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

// ohneProfil is the recognisers of an order without profiles.
func ohneProfil(e []string) []string {
	return slices.DeleteFunc(slices.Clone(e), func(s string) bool { return s == geraetesuche.ErkennerProfil })
}

func TestAProfileSeriesIsRecognisedFromItsRegisters(t *testing.T) {
	sim, err := geraetsim.Start("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sim.Close() })
	sim.Input(4999, 3599)                                // device type code of the series
	for i, w := range []uint16{0x5348, 0x3130, 0x5254} { // "SH10RT"
		sim.Input(5100+uint16(i), w)
	}
	row := geraetesuche.Baureihe{Vorlage: "certified:sungrow:sh-rt", Hersteller: "sungrow", Modell: "SH-RT",
		Art: "wechselrichter", Erkennung: geraeteprofil.Detect{Port: 502, UnitID: 1,
			Checks: []geraeteprofil.Check{{Kind: "input", Address: 4999, DataType: "u16", Equals: []int64{3599}}},
			Model:  &geraeteprofil.TextRegister{Kind: "input", Address: 5100, Count: 3}}}
	other := row
	other.Vorlage = "certified:other:series"
	other.Erkennung.Checks = []geraeteprofil.Check{{Kind: "input", Address: 4999, DataType: "u16", Equals: []int64{1}}}

	n := neuesTestnetz()
	n.ziele["10.77.0.34:502"] = sim.Addr()
	l, grund := Neu(Umgebung{BoxArt: geraetesuche.BoxArtDocker, LANHost: "10.77.0.20", Dial: n.dial, Takt: testTakt,
		Baureihen: []geraetesuche.Baureihe{other, row}}, []string{geraetesuche.ErkennerProfil})
	if grund != "" {
		t.Fatal(grund)
	}
	aus := l.Suche(context.Background())

	f := fundVon(t, aus.Funde, "geraeteprofil:10.77.0.34:502")
	if f.Vorlage != row.Vorlage || f.Modell != "SH10RT" || f.Anbindung != "uebernehmen" ||
		f.Verbindung.Communication != geraeteprofil.Communication {
		t.Fatalf("find: %+v", f)
	}
	if err := ergebnisAus(aus).Pruefe(geraetesuche.BoxArtDocker); err != nil {
		t.Fatalf("the box would send a result the contract refuses: %v", err)
	}
	if w := sim.Geschrieben(); len(w) != 0 {
		t.Fatalf("the search wrote: %v", w)
	}
}
