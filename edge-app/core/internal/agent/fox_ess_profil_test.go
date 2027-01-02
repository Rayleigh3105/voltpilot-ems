package agent

// VOE-639, from VOE-612's approved plan: FOX ESS H3 Smart, P3 Smart and H3-M
// are read over their shipped profile - solar, grid, house, battery with the
// right sign and state of charge - on Edge Light and Edge Industrie, without a
// write, and stay locked for customers until a real device has been checked.
// Simulator evidence: the register words are typed from the Modbus definition
// V1.05.04.00, no reading of a real device exists.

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
)

func foxProfil(t *testing.T, model string) map[string]any {
	t.Helper()
	raw, err := os.ReadFile("../../../../services/api/src/main/resources/componenttemplates/profile/fox_ess_" + model + ".json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct{ Profile map[string]any }
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v.Profile
}

// foxSim holds the registers of the definition, I32 with the high word first.
func foxSim(t *testing.T, solarW, netzW, hausW, speicherW int32) *geraetsim.Geraet {
	t.Helper()
	sim, err := geraetsim.Start("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sim.Close() })
	i32 := func(addr uint16, v int32) {
		sim.Holding(addr, uint16(uint32(v)>>16))
		sim.Holding(addr+1, uint16(uint32(v)))
	}
	i32(39118, solarW) // kW with gain 1000, so the raw word is in W
	i32(39168, netzW)
	i32(39225, hausW)
	for addr := uint16(39227); addr < 39237; addr++ {
		sim.Holding(addr, 0) // batteries 1 and 2, inside the declared block
	}
	i32(39237, speicherW)
	sim.Holding(39423, 64)
	return sim
}

func TestFoxEssCountsInTheBalanceOnEdgeLightAndIndustrie(t *testing.T) {
	// The device counts feed-in and discharge positive; the box counts import
	// and charge positive.
	lesungen := map[string]struct {
		solarW, netzW, hausW, speicherW int32
		netzKw, ladenKw                 float64
	}{
		"mittags: Einspeisung und Laden": {6400, 3200, 1100, -2100, -3.2, 2.1},
		"abends: Bezug und Entladen":     {0, -200, 900, 700, 0.2, -0.7},
	}
	for _, model := range []string{"h3_smart", "p3_smart", "h3_m"} {
		for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
			for name, l := range lesungen {
				t.Run(model+"/"+boxArt+"/"+name, func(t *testing.T) {
					sim := foxSim(t, l.solarW, l.netzW, l.hausW, l.speicherW)
					host, portS, _ := net.SplitHostPort(sim.Addr())
					port, _ := strconv.Atoi(portS)
					driver, err := json.Marshal(map[string]any{"communication": "modbus_profil", "brand": "fox_ess", "model": model,
						"connection": map[string]any{"ip": host, "port": port, "unit_id": 247, "vergleich": "ja",
							"profil": foxProfil(t, model)}})
					if err != nil {
						t.Fatal(err)
					}
					a := gpBox(t, boxArt, portalPush("2027-01-02T12:00:00Z",
						applyEntity(gpHybrid, entities.TypeBatteryHybrid, string(driver)),
						applyEntity(gpNetz, entities.TypeGridMeter, ""),
						applyEntity(gpHaus, entities.TypeHouseLoad, "")))

					a.runGeraeteprofilPoll(context.Background(), time.Now())

					m := entnimm(t, a)
					for channel, want := range map[string]float64{"pv_power_kw": float64(l.solarW) / 1000, "power_kw": l.netzKw,
						"load_kw": float64(l.hausW) / 1000, "soc_pct": 64} {
						if got, has := m[channel]; !has || !nahe(got, want) {
							t.Errorf("%s = %v (present=%v), want %v; sample %v", channel, got, has, want, m)
						}
					}
					werte := a.syncGeraeteprofile()[0].frisch(time.Now())
					if got := werte["batterieleistung"]; !nahe(got, l.ladenKw) {
						t.Errorf("battery = %v, want %v (+ is charging)", got, l.ladenKw)
					}
					if w := sim.Geschrieben(); len(w) != 0 {
						t.Errorf("the box wrote to the inverter: %v", w)
					}
				})
			}
		}
	}
}
