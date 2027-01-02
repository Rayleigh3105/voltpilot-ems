package suche

// The device search names a FENECON FEMS (unit 1) and a SAX Power storage
// (unit 100) from the detect block of their shipped profiles, each with one
// request. Register images from the makers' public documents.

import (
	"context"
	"encoding/json"
	"os"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

func TestTheShippedProfilesAreRecognised(t *testing.T) {
	var reihen []geraetesuche.Baureihe
	for _, name := range []string{"fenecon_fems", "sax_speicher"} {
		raw, err := os.ReadFile("../../../../../services/api/src/main/resources/componenttemplates/profile/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		var v struct {
			Profile geraeteprofil.Profile `json:"profile"`
		}
		if err := json.Unmarshal(raw, &v); err != nil {
			t.Fatal(err)
		}
		reihen = append(reihen, geraetesuche.Baureihe{Vorlage: "certified:" + name, Hersteller: name,
			Modell: name, Art: "wechselrichter", Erkennung: *v.Profile.Detect})
	}

	for _, fall := range []struct {
		vorlage string
		unit    int
		address uint16
		words   []uint16
	}{
		{"certified:fenecon_fems", 1, 200, []uint16{0x5F73, 0x756D}},                     // "_sum"
		{"certified:sax_speicher", 100, 40004, []uint16{0x5341, 0x5850, 0x4F57, 0x4552}}, // "SAXPOWER"
	} {
		t.Run(fall.vorlage, func(t *testing.T) {
			sim, err := geraetsim.Start("127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = sim.Close() })
			for i, w := range fall.words {
				sim.Holding(fall.address+uint16(i), w)
			}
			n := neuesTestnetz()
			n.ziele["10.77.0.34:502"] = sim.Addr()
			l, grund := Neu(Umgebung{BoxArt: geraetesuche.BoxArtDocker, LANHost: "10.77.0.20", Dial: n.dial,
				Takt: testTakt, Baureihen: reihen}, []string{geraetesuche.ErkennerProfil})
			if grund != "" {
				t.Fatal(grund)
			}

			f := fundVon(t, l.Suche(context.Background()).Funde, "geraeteprofil:10.77.0.34:502")

			if f.Vorlage != fall.vorlage || *f.Verbindung.UnitID != fall.unit {
				t.Fatalf("find: %+v", f)
			}
			if w := sim.Geschrieben(); len(w) != 0 {
				t.Fatalf("the search wrote: %v", w)
			}
		})
	}
}
