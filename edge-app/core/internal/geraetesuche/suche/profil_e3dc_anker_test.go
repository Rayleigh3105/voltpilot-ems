package suche

// The device search finds E3/DC and Anker SOLIX with their shipped profiles (the
// ask that the search recognises both brands) and does not mistake one series
// for another. Simulator evidence, no hardware acceptance.

import (
	"context"
	"encoding/json"
	"net/netip"
	"os"
	"path/filepath"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

// mitgelieferteBaureihen is every shipped profile, as the portal would order the
// search with all of them released.
func mitgelieferteBaureihen(t *testing.T) []geraetesuche.Baureihe {
	t.Helper()
	dateien, err := filepath.Glob("../../../../../services/api/src/main/resources/componenttemplates/profile/*.json")
	if err != nil || len(dateien) == 0 {
		t.Fatalf("no shipped profiles: %v", err)
	}
	var out []geraetesuche.Baureihe
	for _, datei := range dateien {
		raw, err := os.ReadFile(datei)
		if err != nil {
			t.Fatal(err)
		}
		var v struct {
			Brand      string          `json:"brand"`
			Model      string          `json:"model"`
			DeviceType string          `json:"device_type"`
			Profile    json.RawMessage `json:"profile"`
		}
		if err := json.Unmarshal(raw, &v); err != nil {
			t.Fatal(err)
		}
		p, fehler := geraeteprofil.Lies(v.Profile)
		if len(fehler) > 0 {
			t.Fatalf("%s: the box refuses the profile: %v", datei, fehler)
		}
		if p.Detect == nil {
			continue
		}
		art := "wechselrichter"
		if v.DeviceType == "meter" {
			art = "zaehler"
		}
		out = append(out, geraetesuche.Baureihe{Vorlage: "certified:" + v.Brand + ":" + v.Model,
			Hersteller: v.Brand, Modell: v.Model, Art: art, Erkennung: *p.Detect})
	}
	return out
}

func woerter(s string) []uint16 {
	out := make([]uint16, (len(s)+1)/2)
	for i := range s {
		out[i/2] |= uint16(s[i]) << (8 * (1 - i%2))
	}
	return out
}

func TestTheSearchFindsE3dcAndEveryAnkerSeries(t *testing.T) {
	baureihen := mitgelieferteBaureihen(t)
	cases := []struct {
		name            string
		holding, input  map[uint16][]uint16
		vorlage, modell string
		serie           string
	}{
		{name: "E3/DC S10",
			holding: map[uint16][]uint16{40000: {0xE3DC}, 40019: woerter("S10 E PRO"), 40035: woerter("S10-740012345678")},
			vorlage: "certified:e3dc:s10", modell: "S10 E PRO", serie: "S10-740012345678"},
		{name: "Anker X1",
			input:   map[uint16][]uint16{10090: woerter("X1-H10K-T"), 10100: woerter("APC1234567890123")},
			vorlage: "certified:anker:x1", modell: "X1-H10K-T", serie: "APC1234567890123"},
		{name: "Anker Solarbank Max",
			input:   map[uint16][]uint16{32768: woerter("AE111"), 10100: woerter("APCDMY6123456789")},
			vorlage: "certified:anker:solarbank_max", modell: "AE111", serie: "APCDMY6123456789"},
		{name: "Anker XE",
			input:   map[uint16][]uint16{32768: woerter("AE113"), 10100: woerter("APCDRE4123456789")},
			vorlage: "certified:anker:solarbank_max", modell: "AE113", serie: "APCDRE4123456789"},
		{name: "Anker Solarbank Max AC",
			input:   map[uint16][]uint16{32768: woerter("A17E2"), 10100: woerter("APCDMWH123456789")},
			vorlage: "certified:anker:solarbank_max_ac", modell: "A17E2", serie: "APCDMWH123456789"},
	}
	// Edge Light searches the networks of its own interfaces, Edge Industrie the
	// one of its LAN address.
	boxen := map[string]func(Umgebung) Umgebung{
		geraetesuche.BoxArtDocker: func(u Umgebung) Umgebung {
			u.LANHost = "192.168.178.21"
			return u
		},
		geraetesuche.BoxArtEdgeLight: func(u Umgebung) Umgebung {
			u.Rundruf = &fakeRundruf{}
			u.Schnittstellen = func() ([]Schnittstelle, error) {
				return []Schnittstelle{{Name: "eth0", Prefixe: []netip.Prefix{netip.MustParsePrefix("192.168.178.21/24")}}}, nil
			}
			u.Routen = func() ([]Route, error) {
				return []Route{{Schnittstelle: "eth0", Ziel: netip.MustParsePrefix("192.168.178.0/24")}}, nil
			}
			u.Nachbarn = func() ([]Nachbar, error) {
				return []Nachbar{{IP: netip.MustParseAddr("192.168.178.72"), MAC: mac("00:27:02:00:00:72"), Schnittstelle: "eth0"}}, nil
			}
			u.Anstoss = func(context.Context, netip.Addr) error { return nil }
			u.Spur = func(context.Context, string) (func(), bool) { return func() {}, true }
			return u
		},
	}
	for _, c := range cases {
		for boxArt, box := range boxen {
			t.Run(c.name+"/"+boxArt, func(t *testing.T) {
				sim, err := geraetsim.Start("127.0.0.1:0")
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = sim.Close() })
				for from, words := range c.holding {
					for i, w := range words {
						sim.Holding(from+uint16(i), w)
					}
				}
				for from, words := range c.input {
					for i, w := range words {
						sim.Input(from+uint16(i), w)
					}
				}
				n := neuesTestnetz()
				n.ziele["192.168.178.72:502"] = sim.Addr()
				l, grund := Neu(box(Umgebung{BoxArt: boxArt, Dial: n.dial, Takt: testTakt, Baureihen: baureihen}),
					[]string{geraetesuche.ErkennerProfil})
				if grund != "" {
					t.Fatal(grund)
				}

				aus := l.Suche(context.Background())

				if len(aus.Funde) != 1 {
					t.Fatalf("finds: %+v", aus.Funde)
				}
				f := aus.Funde[0]
				if f.Vorlage != c.vorlage || f.Modell != c.modell || f.Seriennummer != c.serie {
					t.Fatalf("find: %+v", f)
				}
				if w := sim.Geschrieben(); len(w) != 0 {
					t.Fatalf("the search wrote: %v", w)
				}
			})
		}
	}
}
