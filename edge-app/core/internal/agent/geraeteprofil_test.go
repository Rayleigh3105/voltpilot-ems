package agent

// A device read by its Geräteprofil (docs/contracts/v2/geraeteprofil.md): the
// customer's ask was that it counts in the energy balance without manual work,
// on both box kinds, without any write, and not at all after "Nein". Simulator
// evidence, no hardware acceptance.

import (
	"context"
	"encoding/json"
	"net"
	"os"
	"strconv"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
)

const (
	gpHybrid = "5b0c1e0a-0000-4000-8000-000000000001"
	gpNetz   = "5b0c1e0a-0000-4000-8000-000000000002"
	gpHaus   = "5b0c1e0a-0000-4000-8000-000000000003"
)

// gpSim is the device of the shared vectors at its midday reading.
func gpSim(t *testing.T) (*geraetsim.Geraet, map[string]any) {
	t.Helper()
	raw, err := os.ReadFile("../../../../docs/contracts/v2/geraeteprofil-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Profile map[string]any `json:"profile"`
		Decode  []struct {
			Answers []struct {
				Kind    string
				Address uint16
				Words   []uint16
			}
		}
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	sim, err := geraetsim.Start("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sim.Close() })
	for _, answer := range v.Decode[0].Answers {
		for i, word := range answer.Words {
			if answer.Kind == "input" {
				sim.Input(answer.Address+uint16(i), word)
			} else {
				sim.Holding(answer.Address+uint16(i), word)
			}
		}
	}
	return sim, v.Profile
}

func gpPush(t *testing.T, sim *geraetsim.Geraet, profil map[string]any, vergleich string) entities.Registry {
	t.Helper()
	host, portS, _ := net.SplitHostPort(sim.Addr())
	port, _ := strconv.Atoi(portS)
	driver, err := json.Marshal(map[string]any{"communication": "modbus_profil", "brand": "sungrow", "model": "SH10RT",
		"connection": map[string]any{"ip": host, "port": port, "unit_id": 1, "vergleich": vergleich, "profil": profil}})
	if err != nil {
		t.Fatal(err)
	}
	return portalPush("2027-01-01T12:00:00Z",
		applyEntity(gpHybrid, entities.TypeBatteryHybrid, string(driver)),
		applyEntity(gpNetz, entities.TypeGridMeter, ""),
		applyEntity(gpHaus, entities.TypeHouseLoad, ""))
}

func gpBox(t *testing.T, boxArt string, reg entities.Registry) *Agent {
	t.Helper()
	a := newGateTestAgent(t)
	a.Cfg.BoxArt = boxArt
	a.Cfg.ControlEnabled, a.Cfg.ConsumerControlEnabled = false, false
	a.applyEntityRegistry(reg)
	if rec := a.componentRecord(); rec.Held != "" || rec.Refused != "" {
		t.Fatalf("Push nicht angewandt: %+v", rec)
	}
	return a
}

func TestAProfileDeviceFormsTheSiteSampleOnBothBoxKinds(t *testing.T) {
	for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtDocker} {
		t.Run(boxArt, func(t *testing.T) {
			sim, profil := gpSim(t)
			a := gpBox(t, boxArt, gpPush(t, sim, profil, "ja"))

			a.runGeraeteprofilPoll(context.Background(), time.Now())

			m := entnimm(t, a)
			for channel, want := range map[string]float64{"pv_power_kw": 6.4, "power_kw": -3.2, "load_kw": 1.1, "soc_pct": 64} {
				if got, has := m[channel]; !has || !nahe(got, want) {
					t.Errorf("%s = %v (present=%v), want %v; sample %v", channel, got, has, want, m)
				}
			}
			if w := sim.Geschrieben(); len(w) != 0 {
				t.Errorf("a profile device was written to: %v", w)
			}
		})
	}
}

// An unreadable battery leaves the house unknown - it is not 0.
func TestAProfileBatteryWithoutReadingLeavesTheHouseUnknown(t *testing.T) {
	sim, profil := gpSim(t)
	sim.Input(13021, 0xFFFF) // the profile's no-value word of the battery
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, gpPush(t, sim, profil, "ja"))

	a.runGeraeteprofilPoll(context.Background(), time.Now())

	m := entnimm(t, a)
	if load, has := m["load_kw"]; has {
		t.Errorf("load_kw = %v although the battery has no reading", load)
	}
	if !nahe(m["pv_power_kw"], 6.4) || !nahe(m["power_kw"], -3.2) {
		t.Errorf("the other values stay: %v", m)
	}
}

// "Nein": the values reach the component, never the site sample.
func TestAProfileDeviceAnsweredNeinStaysOutOfTheBalance(t *testing.T) {
	sim, profil := gpSim(t)
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, gpPush(t, sim, profil, "nein"))

	a.runGeraeteprofilPoll(context.Background(), time.Now())

	if e, ok := a.buf.Next(); ok {
		t.Fatalf("a sample was formed from values the customer rejected: %+v", e)
	}
	g := a.syncGeraeteprofile()[0]
	if got := g.frisch(time.Now())["pv"]; !nahe(got, 6.4) {
		t.Errorf("the component still shows its reading, got %v", got)
	}
}

// A profile meter at the connection point replaces the inverter's own grid
// reading, and a profile producer adds to its PV.
func TestAProfileMeterAndProducerJoinAnInvertersSample(t *testing.T) {
	sim, profil := gpSim(t)
	reg := gpPush(t, sim, profil, "ja")
	driver := string(reg.Entities[0].Driver)
	reg.Entities = []entities.Entity{
		applyEntity(gpNetz, entities.TypeGridMeter, driver),
		applyEntity(gpHybrid, entities.TypeProducer, driver),
	}
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, reg)
	a.runGeraeteprofilPoll(context.Background(), time.Now())
	for _, ok := a.buf.Next(); ok; _, ok = a.buf.Next() {
		entnimm(t, a)
	}

	inverter := map[string]float64{"pv_power_kw": 1, "power_kw": 5, "load_kw": 2}
	a.foldSiteSample(time.Now().UTC(), inverter, map[string]float64{"power_kw": 5}, nil, nil)

	m := entnimm(t, a)
	if !nahe(m["pv_power_kw"], 7.4) || !nahe(m["power_kw"], -3.2) {
		t.Errorf("PV = inverter + producer, grid = meter: %v", m)
	}
}

// The wizard's connection test shows what the device reads right now, in the
// balance's units, before anything is saved.
func TestTheConnectionTestReadsAnUnsavedProfileDevice(t *testing.T) {
	sim, profil := gpSim(t)
	reg := gpPush(t, sim, profil, "")
	var driver struct{ Connection json.RawMessage }
	if err := json.Unmarshal(reg.Entities[0].Driver, &driver); err != nil {
		t.Fatal(err)
	}
	a := newGateTestAgent(t)

	res := a.runProbeTestConnection(probe.Op{ID: "t1", Op: probe.OpTestConnection, Brand: "sungrow", Connection: driver.Connection})

	if !res.OK || res.Reading == nil {
		t.Fatalf("test failed: %+v", res)
	}
	got, _ := json.Marshal(res.Reading)
	want := `{"pv_kw":6.4,"load_kw":1.1,"grid_kw":-3.2,"soc_pct":64,"battery_kw":2.1,"temperature_c":21.5}`
	if string(got) != want {
		t.Errorf("reading = %s, want %s", got, want)
	}
}
