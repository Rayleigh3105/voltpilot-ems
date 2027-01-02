package suche

// VOE-639: the search recognises FOX ESS by the model name (39002) and the
// protocol version (39000) and refuses every device it does not know - H3 Pro
// and the older H3 share the model-name prefix. Model names as the public
// foxess_modbus integration knows them; none is read from a real device.

import (
	"context"
	"encoding/json"
	"net/netip"
	"os"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

func foxBaureihen(t *testing.T) []geraetesuche.Baureihe {
	t.Helper()
	var out []geraetesuche.Baureihe
	for _, model := range []string{"h3_smart", "p3_smart", "h3_m"} {
		raw, err := os.ReadFile("../../../../../services/api/src/main/resources/componenttemplates/profile/fox_ess_" + model + ".json")
		if err != nil {
			t.Fatal(err)
		}
		var v struct {
			ModelLabel string `json:"model_label"`
			Profile    json.RawMessage
		}
		if err := json.Unmarshal(raw, &v); err != nil {
			t.Fatal(err)
		}
		p, fehler := geraeteprofil.Lies(v.Profile)
		if len(fehler) > 0 {
			t.Fatalf("%s: %v", model, fehler)
		}
		out = append(out, geraetesuche.Baureihe{Vorlage: "certified:fox_ess:" + model, Hersteller: "fox_ess",
			Modell: v.ModelLabel, Art: "wechselrichter", Erkennung: *p.Detect})
	}
	return out
}

func TestFoxEssIsRecognisedAndUnknownDevicesAreRefused(t *testing.T) {
	for _, fall := range []struct {
		name, vorlage string
		version       uint16 // high word of 39000: major.minor
	}{
		{"H3-10.0-Smart", "certified:fox_ess:h3_smart", 0x0105},
		{"H3-12.0-SMART", "certified:fox_ess:h3_smart", 0x0101},
		{"P3-8.0-SH", "certified:fox_ess:p3_smart", 0x0105},
		{"H3-10.0-M", "certified:fox_ess:h3_m", 0x0105},
		{"H3-Pro-20.0", "", 0x0105},
		{"P3-Pro-15.0", "", 0x0105},
		{"H3-12.0-E", "", 0x0105},
		{"H1-5.0-E-G2", "", 0x0105},
		{"H3-10.0-Smart", "", 0x0200}, // a protocol the profile does not describe
	} {
		t.Run(fall.name, func(t *testing.T) {
			sim, err := geraetsim.Start("127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = sim.Close() })
			sim.Holding(39000, fall.version)
			sim.Holding(39001, 0x0300)
			for i := 0; i < 32; i += 2 { // 16 registers of model name and of serial number
				var wort uint16
				if i < len(fall.name) {
					wort = uint16(fall.name[i]) << 8
				}
				if i+1 < len(fall.name) {
					wort |= uint16(fall.name[i+1])
				}
				sim.Holding(39002+uint16(i/2), wort)
				sim.Holding(39018+uint16(i/2), 0)
			}
			for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
				n := neuesTestnetz()
				n.ziele["192.168.178.34:502"] = sim.Addr()
				n.antwortet["192.168.178.34"] = true
				l, grund := Neu(Umgebung{BoxArt: boxArt, Dial: n.dial, Takt: testTakt, Rundruf: &fakeRundruf{},
					Baureihen: foxBaureihen(t),
					Schnittstellen: func() ([]Schnittstelle, error) {
						return []Schnittstelle{{Name: "eth0", Prefixe: []netip.Prefix{netip.MustParsePrefix("192.168.178.21/24")}}}, nil
					},
					Routen: func() ([]Route, error) {
						return []Route{{Schnittstelle: "eth0", Ziel: netip.MustParsePrefix("192.168.178.0/24")}}, nil
					},
					Nachbarn: func() ([]Nachbar, error) {
						return []Nachbar{{IP: netip.MustParseAddr("192.168.178.34"), MAC: mac("00:40:ad:00:00:34"), Schnittstelle: "eth0"}}, nil
					},
					Anstoss: func(context.Context, netip.Addr) error { return nil },
					Spur:    func(context.Context, string) (func(), bool) { return func() {}, true },
				}, []string{geraetesuche.ErkennerProfil})
				if grund != "" {
					t.Fatal(grund)
				}
				var gefunden []string
				for _, f := range l.Suche(context.Background()).Funde {
					if f.Vorlage != "" {
						gefunden = append(gefunden, f.Vorlage)
						if f.Modell != fall.name || *f.Verbindung.UnitID != 247 {
							t.Errorf("find: %+v", f)
						}
					}
				}
				switch {
				case fall.vorlage == "" && len(gefunden) != 0:
					t.Errorf("unknown device taken as %v", gefunden)
				case fall.vorlage != "" && (len(gefunden) != 1 || gefunden[0] != fall.vorlage):
					t.Errorf("found %v, want %s", gefunden, fall.vorlage)
				}
				if w := sim.Geschrieben(); len(w) != 0 {
					t.Errorf("%s: the search wrote: %v", boxArt, w)
				}
			}
		})
	}
}
