package suche

// The search recognises Sungrow SH, GoodWe, Victron GX and SMA with storage
// from the shipped profiles, each as itself, on both box kinds and read-only.
// Four-wire simulators, no hardware acceptance.

import (
	"context"
	"encoding/json"
	"net/netip"
	"os"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche/geraetesim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

func TestTheSearchRecognisesTheShippedHybridSeries(t *testing.T) {
	lies := func(pfad string, ziel any) {
		t.Helper()
		raw, err := os.ReadFile(pfad)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(raw, ziel); err != nil {
			t.Fatal(err)
		}
	}
	var bilder map[string]struct {
		Serial    string
		Registers []struct {
			Kind    string
			Address uint16
			Words   []uint16
		}
	}
	lies("../../geraeteprofil/testdata/hybride.json", &bilder)

	var baureihen []geraetesuche.Baureihe
	type geraet struct{ name, vorlage, ip string }
	var geraete []geraet
	sims := map[string]*geraetsim.Geraet{}
	for i, name := range []string{"sungrow_sh", "goodwe_hybrid", "victron_gx", "sma_stp_se"} {
		var v struct {
			Brand, Model string
			Profile      struct{ Detect geraeteprofil.Detect }
		}
		lies("../../../../../services/api/src/main/resources/componenttemplates/profile/"+name+".json", &v)
		vorlage := "certified:" + v.Brand + ":" + v.Model
		baureihen = append(baureihen, geraetesuche.Baureihe{Vorlage: vorlage, Hersteller: v.Brand, Modell: v.Model,
			Art: "wechselrichter", Erkennung: v.Profile.Detect})
		sim, err := geraetsim.Start("127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = sim.Close() })
		for _, r := range bilder[name].Registers {
			for j, word := range r.Words {
				if r.Kind == "input" {
					sim.Input(r.Address+uint16(j), word)
				} else {
					sim.Holding(r.Address+uint16(j), word)
				}
			}
		}
		if name == "sma_stp_se" {
			// With SunSpec switched on, the SMA recogniser claims the inverter
			// first and reads the serial the profile has no register for.
			for j, word := range []uint16{0x5375, 0x6E53, 1, 66, 0x534D, 0x4100} { // "SunS", "SMA"
				sim.Holding(40000+uint16(j), word)
			}
			for j, word := range geraetesim.Text(bilder[name].Serial, 16) {
				sim.Holding(40052+uint16(j), word)
			}
		}
		sims[name] = sim
		geraete = append(geraete, geraet{name, vorlage, netip.AddrFrom4([4]byte{10, 77, 0, byte(31 + i)}).String()})
	}

	for _, boxArt := range []string{geraetesuche.BoxArtDocker, geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
		t.Run(boxArt, func(t *testing.T) {
			n := neuesTestnetz()
			var arp []Nachbar
			for _, g := range geraete {
				n.ziele[g.ip+":502"] = sims[g.name].Addr()
				arp = append(arp, Nachbar{IP: netip.MustParseAddr(g.ip), MAC: mac("00:11:22:01:02:03"), Schnittstelle: "br-lan"})
			}
			u := Umgebung{BoxArt: boxArt, Dial: n.dial, Takt: testTakt, Baureihen: baureihen}
			if boxArt == geraetesuche.BoxArtDocker {
				u.LANHost = "10.77.0.20"
			} else {
				u.Schnittstellen = func() ([]Schnittstelle, error) {
					return []Schnittstelle{{Name: "br-lan", Prefixe: []netip.Prefix{netip.MustParsePrefix("10.77.0.20/24")}}}, nil
				}
				u.Routen = func() ([]Route, error) {
					return []Route{{Schnittstelle: "br-lan", Ziel: netip.MustParsePrefix("10.77.0.0/24")}}, nil
				}
				u.Nachbarn = func() ([]Nachbar, error) { return arp, nil }
			}
			l, grund := Neu(u, nil)
			if grund != "" {
				t.Fatal(grund)
			}
			aus := l.Suche(context.Background())

			if err := ergebnisAus(aus).Pruefe(boxArt); err != nil {
				t.Fatalf("the box would send a result the contract refuses: %v", err)
			}
			for _, g := range geraete {
				var funde []geraetesuche.Fund
				for _, f := range aus.Funde {
					if f.Verbindung.IP == g.ip {
						funde = append(funde, f)
					}
				}
				if len(funde) != 1 || funde[0].Vorlage != g.vorlage || funde[0].Anbindung != "uebernehmen" ||
					funde[0].Seriennummer != bilder[g.name].Serial {
					t.Errorf("%s: %+v", g.name, funde)
				}
				if w := sims[g.name].Geschrieben(); len(w) != 0 {
					t.Errorf("%s: the search wrote: %v", g.name, w)
				}
			}
		})
	}

	// Sungrow's protocol allows one request a second, also while searching: the
	// check and the serial number are two requests.
	t.Run("one request a second", func(t *testing.T) {
		n := neuesTestnetz()
		n.ziele["10.77.0.31:502"] = sims["sungrow_sh"].Addr()
		takt := testTakt
		takt.ProfilRuhe = 0 // the default of a real search
		l, grund := Neu(Umgebung{BoxArt: geraetesuche.BoxArtDocker, LANHost: "10.77.0.20", Dial: n.dial, Takt: takt,
			Baureihen: baureihen[:1]}, []string{geraetesuche.ErkennerProfil})
		if grund != "" {
			t.Fatal(grund)
		}
		start := time.Now()
		aus := l.Suche(context.Background())
		if dauer := time.Since(start); dauer < time.Second || len(aus.Funde) != 1 {
			t.Errorf("finds %+v after %v", aus.Funde, dauer)
		}
	})
}
