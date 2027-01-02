package agent

// The shipped profiles of FENECON FEMS, Solar-Log and SAX Power: read on both
// box kinds from a device simulator, without a write, and without counting a
// value twice beside an inverter the box reads itself. Register images are
// built from the makers' public documents; no hardware acceptance.

import (
	"context"
	"encoding/json"
	"math"
	"net"
	"os"
	"strconv"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

const shippedProfiles = "../../../../services/api/src/main/resources/componenttemplates/profile/"

func shippedProfile(t *testing.T, name string) map[string]any {
	t.Helper()
	raw, err := os.ReadFile(shippedProfiles + name)
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Profile map[string]any `json:"profile"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v.Profile
}

// holding puts consecutive words into the holding registers.
func holding(sim *geraetsim.Geraet, addr uint16, words ...uint16) {
	for i, w := range words {
		sim.Holding(addr+uint16(i), w)
	}
}

func float32Words(v float32) []uint16 {
	bits := math.Float32bits(v)
	return []uint16{uint16(bits >> 16), uint16(bits)}
}

// fenecon is a FEMS at midday: 7.42 kW PV (6.1 kW of it on the storage's DC
// side), 2.3 kW feed-in, charging with 3.1 kW.
func fenecon(sim *geraetsim.Geraet) {
	holding(sim, 200, 0x5F73, 0x756D) // "_sum"
	holding(sim, 302, 71)
	holding(sim, 315, float32Words(-2300)...)
	holding(sim, 327, float32Words(7420)...)
	holding(sim, 339, float32Words(6100)...)
	holding(sim, 343, float32Words(2020)...)
	holding(sim, 415, float32Words(-3100)...)
}

// solarLog answers low word first: 12.85 kW PV, 4.3 kW consumption.
func solarLog(sim *geraetsim.Geraet) {
	for addr, w := range map[uint16]uint16{3502: 12850, 3503: 0, 3518: 4300, 3519: 0} {
		sim.Input(addr, w)
	}
}

// sax is the SunSpec image: charging with 2.5 kW, 1.23 kW from the grid, 64 %.
func sax(sim *geraetsim.Geraet) {
	holding(sim, 40000, 0x5375, 0x6E53)                 // "SunS"
	holding(sim, 40004, 0x5341, 0x5850, 0x4F57, 0x4552) // "SAXPOWER"
	holding(sim, 40029, 0xF63C, 0)
	holding(sim, 40045, 420, 1)
	holding(sim, 40072, 123)
	holding(sim, 40076, 1)
	holding(sim, 40102, 64)
	holding(sim, 40112, 0)
}

func shippedPush(t *testing.T, sim *geraetsim.Geraet, file, entityType string) entities.Registry {
	t.Helper()
	host, portS, _ := net.SplitHostPort(sim.Addr())
	port, _ := strconv.Atoi(portS)
	driver, err := json.Marshal(map[string]any{"communication": "modbus_profil", "brand": "x", "model": "x",
		"connection": map[string]any{"ip": host, "port": port, "unit_id": 1, "vergleich": "ja",
			"profil": shippedProfile(t, file)}})
	if err != nil {
		t.Fatal(err)
	}
	return portalPush("2027-01-02T12:00:00Z",
		applyEntity(gpHybrid, entityType, string(driver)),
		applyEntity(gpNetz, entities.TypeGridMeter, ""),
		applyEntity(gpHaus, entities.TypeHouseLoad, ""))
}

func TestTheShippedProfilesReadOnBothBoxKinds(t *testing.T) {
	devices := []struct {
		file, entityType string
		image            func(*geraetsim.Geraet)
		want             map[string]float64
		absent           []string
	}{
		{"fenecon_fems.json", entities.TypeBatteryHybrid, fenecon,
			map[string]float64{"pv_power_kw": 7.42, "power_kw": -2.3, "load_kw": 2.02, "soc_pct": 71}, nil},
		{"solarlog_datenlogger.json", entities.TypeProducer, solarLog,
			map[string]float64{"pv_power_kw": 12.85}, nil},
		// Without a PV reading of the site the house stays unknown.
		{"sax_speicher.json", entities.TypeBatteryHybrid, sax,
			map[string]float64{"power_kw": 1.23, "soc_pct": 64}, []string{"pv_power_kw", "load_kw"}},
	}
	for _, d := range devices {
		for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtDocker} {
			t.Run(d.file+"/"+boxArt, func(t *testing.T) {
				sim, err := geraetsim.Start("127.0.0.1:0")
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = sim.Close() })
				d.image(sim)
				a := gpBox(t, boxArt, shippedPush(t, sim, d.file, d.entityType))

				a.runGeraeteprofilPoll(context.Background(), time.Now())

				m := entnimm(t, a)
				for channel, want := range d.want {
					if got, has := m[channel]; !has || !nahe(got, want) {
						t.Errorf("%s = %v (present=%v), want %v; sample %v", channel, got, has, want, m)
					}
				}
				for _, channel := range d.absent {
					if got, has := m[channel]; has {
						t.Errorf("%s = %v although nothing measures it", channel, got)
					}
				}
				if w := sim.Geschrieben(); len(w) != 0 {
					t.Errorf("a profile device was written to: %v", w)
				}
			})
		}
	}
}

// The values each device shows on its component: power in kW with + charging
// and + import, scale factors applied. A channel without meaning keeps the
// device's unit.
func TestTheShippedProfilesDecodeTheirDevice(t *testing.T) {
	for file, d := range map[string]struct {
		image func(*geraetsim.Geraet)
		want  map[string]float64
	}{
		"fenecon_fems.json": {fenecon, map[string]float64{"pv": 7.42, "pv_dc": 6.1, "netz": -2.3,
			"batterie": 3.1, "ladestand": 71, "verbrauch": 2.02}},
		"solarlog_datenlogger.json": {solarLog, map[string]float64{"pv": 12.85, "verbrauch": 4.3}},
		"sax_speicher.json": {sax, map[string]float64{"batterie": 2.5, "netz": 1.23, "ladestand": 64,
			"pv_zaehler": 4200}},
	} {
		t.Run(file, func(t *testing.T) {
			sim, err := geraetsim.Start("127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = sim.Close() })
			d.image(sim)
			a := gpBox(t, geraetesuche.BoxArtEdgeLight, shippedPush(t, sim, file, entities.TypeBatteryHybrid))

			a.runGeraeteprofilPoll(context.Background(), time.Now())

			got := a.syncGeraeteprofile()[0].frisch(time.Now())
			for slug, want := range d.want {
				if v, has := got[slug]; !has || !nahe(v, want) {
					t.Errorf("%s = %v (present=%v), want %v", slug, v, has, want)
				}
			}
		})
	}
}
