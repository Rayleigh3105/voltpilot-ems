package agent

// The shipped series Sungrow SH, GoodWe, Victron GX and SMA with storage: the
// ask was solar, storage with its direction, grid with its direction, load and
// state of charge on both box kinds, with no write, and empty where a value is
// missing. The register images sit at the addresses of the makers' documents.
// Simulator evidence, no hardware acceptance.

import (
	"context"
	"encoding/json"
	"os"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

type hybridBild struct {
	Serial    string
	Registers []struct {
		Kind    string
		Address uint16
		Words   []uint16
	}
}

func hybridGeraet(t *testing.T, name string) (*geraetsim.Geraet, map[string]any) {
	t.Helper()
	lies := func(pfad string, ziel any) {
		raw, err := os.ReadFile(pfad)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(raw, ziel); err != nil {
			t.Fatal(err)
		}
	}
	var bilder map[string]hybridBild
	lies("../geraeteprofil/testdata/hybride.json", &bilder)
	var vorlage struct{ Profile map[string]any }
	lies("../../../../services/api/src/main/resources/componenttemplates/profile/"+name+".json", &vorlage)
	sim, err := geraetsim.Start("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sim.Close() })
	for _, r := range bilder[name].Registers {
		for i, word := range r.Words {
			if r.Kind == "input" {
				sim.Input(r.Address+uint16(i), word)
			} else {
				sim.Holding(r.Address+uint16(i), word)
			}
		}
	}
	return sim, vorlage.Profile
}

func TestTheShippedHybridSeriesReadSolarStorageGridLoadAndSoc(t *testing.T) {
	for _, name := range []string{"sungrow_sh", "goodwe_hybrid", "victron_gx", "sma_stp_se"} {
		for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie, geraetesuche.BoxArtDocker} {
			t.Run(name+"/"+boxArt, func(t *testing.T) {
				sim, profil := hybridGeraet(t, name)
				a := gpBox(t, boxArt, gpPush(t, sim, profil, "ja"))

				start := time.Now()
				a.runGeraeteprofilPoll(context.Background(), time.Now())
				// Sungrow's protocol allows one request a second; its profile
				// needs three.
				if name == "sungrow_sh" && time.Since(start) < 2*time.Second {
					t.Errorf("Sungrow was asked faster than once a second: %v", time.Since(start))
				}

				m := entnimm(t, a)
				for channel, want := range map[string]float64{"pv_power_kw": 6.4, "power_kw": -3.2, "load_kw": 1.1, "soc_pct": 64} {
					if got, has := m[channel]; !has || !nahe(got, want) {
						t.Errorf("%s = %v (present=%v), want %v; sample %v", channel, got, has, want, m)
					}
				}
				if b := a.profilBeitrag(time.Now(), 0).battery; b == nil || !nahe(*b, 2.1) {
					t.Errorf("battery = %v, want charging 2.1", b)
				}
				if w := sim.Geschrieben(); len(w) != 0 {
					t.Errorf("a profile device was written to: %v", w)
				}
			})
		}
	}
}

// The storage's direction and a missing reading: discharge is negative, grid
// import positive; Sungrow's and SMA's "not available" words leave the value
// out, and without it the house is not computed.
func TestTheShippedHybridSeriesKeepDirectionAndLeaveMissingValuesEmpty(t *testing.T) {
	sungrow, profil := hybridGeraet(t, "sungrow_sh")
	sungrow.Input(13000, 0x0004) // running state: discharging
	sungrow.Input(13009, 0xFFFF)
	sungrow.Input(13010, 0x7FFF) // export power not available
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, gpPush(t, sungrow, profil, "ja"))
	a.runGeraeteprofilPoll(context.Background(), time.Now())
	if b := a.profilBeitrag(time.Now(), 0).battery; b == nil || !nahe(*b, -2.1) {
		t.Errorf("battery = %v, want discharging -2.1", b)
	}
	m := entnimm(t, a)
	for _, channel := range []string{"power_kw", "load_kw"} {
		if got, has := m[channel]; has {
			t.Errorf("%s = %v without a grid reading", channel, got)
		}
	}
	if !nahe(m["pv_power_kw"], 6.4) || !nahe(m["soc_pct"], 64) {
		t.Errorf("the other values stay: %v", m)
	}

	sma, profil := hybridGeraet(t, "sma_stp_se")
	for _, w := range []struct{ address, word uint16 }{
		{30865, 0}, {30866, 800}, {30867, 0}, {30868, 0}, // drawing 800 W
		{31393, 0}, {31394, 0}, {31395, 0}, {31396, 500}, // discharging 500 W
		{30845, 0xFFFF}, {30846, 0xFFFF},
	} {
		sma.Holding(w.address, w.word)
	}
	a = gpBox(t, geraetesuche.BoxArtDocker, gpPush(t, sma, profil, "ja"))
	a.runGeraeteprofilPoll(context.Background(), time.Now())
	if b := a.profilBeitrag(time.Now(), 0).battery; b == nil || !nahe(*b, -0.5) {
		t.Errorf("battery = %v, want discharging -0.5", b)
	}
	m = entnimm(t, a)
	if !nahe(m["power_kw"], 0.8) || !nahe(m["load_kw"], 7.7) {
		t.Errorf("drawing from the grid: %v", m)
	}
	if got, has := m["soc_pct"]; has {
		t.Errorf("soc_pct = %v although the device has none", got)
	}
}

// A Victron GX reports the solar inverters on its AC side as a part of the
// plant. When one of them is read on its own as well, the plant counts it once
// and the chargers on the DC side still come from the GX.
func TestTheShippedVictronProfileCountsAnACInverterReadOnItsOwnOnce(t *testing.T) {
	sim, profil := hybridGeraet(t, "victron_gx")
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, gpPush(t, sim, profil, "ja"))
	a.runGeraeteprofilPoll(context.Background(), time.Now())

	const acInverter = 1.4 // what the GX reports at its AC output
	pv := a.profilBeitrag(time.Now(), acInverter).pv
	if pv == nil {
		t.Fatal("GX adds no solar beside the inverter")
	}
	if !nahe(*pv, 5.0) {
		t.Errorf("GX adds %v beside the inverter, want only the DC chargers 5.0", *pv)
	}
}
