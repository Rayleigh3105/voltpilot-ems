package layer1_test

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"testing/synctest"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
)

// VOE-545: simulator probe of the Wind image (docs/contracts/v2/wind-bild.md)
// on Edge Light and on Edge Industrie, read only: the unchanged core, the real
// local bus and a stand-in for the controller's Modbus TCP server. The words
// are the vector cases.
//
// Stand-in, no proof: what a real controller does is checked on the device.

func windWoerter(t *testing.T, fall string) map[int]uint16 {
	t.Helper()
	raw, err := os.ReadFile("../../../../docs/contracts/v2/wind-bild-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var d struct {
		Faelle []struct {
			Name  string `json:"name"`
			Input struct {
				Segmente []struct {
					Ab      int      `json:"ab"`
					Woerter []uint16 `json:"woerter"`
				} `json:"segmente"`
			} `json:"input"`
		} `json:"faelle"`
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatal(err)
	}
	for _, f := range d.Faelle {
		if strings.HasPrefix(f.Name, fall+" ") {
			w := map[int]uint16{}
			for _, s := range f.Input.Segmente {
				for i, v := range s.Woerter {
					w[s.Ab+i] = v
				}
			}
			return w
		}
	}
	t.Fatalf("Fall %s fehlt", fall)
	return nil
}

func TestBoxReadsTheWindImageReadOnlyOnEdgeLightAndEdgeIndustrie(t *testing.T) {
	for name, optionen := range boxArten() {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				netz := simnetz.NeuerSpeicher()
				steuerung := starteBild(t, netz, 4008, windWoerter(t, "W1"))
				var auswahl []map[string]any
				for _, key := range []string{"wind.park.leistung", "wind.park.wind", "wind.park.vorgabe_netzbetreiber",
					"wind.park.energie", "wind.rad[*].zustand", "wind.rad[5].grund", "wind.rad[6].stoerung",
					"wind.rad[5].leistung", "wind.rad[7].leistung"} {
					auswahl = append(auswahl, map[string]any{"point_key": key, "cadence_s": 300, "entity_id": erzSteuerung})
				}
				beob := boxMitBild(t, netz, optionen(t), steuerung.port, auswahl)
				werte := ersteSamples(t, beob)
				// Park 7.412 MW at 7.8 m/s, limited to 60 %, 4,812,300 x 10 kWh; every
				// turbine state; turbine 5 stopped for bats and draws 12 kW; turbine 7
				// delivers no data, so no power sample at all - never 0.
				want := map[string]float64{"wind.park.leistung": 7412000, "wind.park.wind": 7.8,
					"wind.park.vorgabe_netzbetreiber": 60, "wind.park.energie": 48123000,
					"wind.rad[1].zustand": 1, "wind.rad[2].zustand": 2, "wind.rad[3].zustand": 3,
					"wind.rad[4].zustand": 4, "wind.rad[5].zustand": 5, "wind.rad[6].zustand": 6,
					"wind.rad[7].zustand": 7, "wind.rad[8].zustand": 1, "wind.rad[5].grund": 2,
					"wind.rad[6].stoerung": 3012, "wind.rad[5].leistung": -12000}
				if len(werte) != len(want) {
					t.Errorf("%d Werte %v, erwartet %d", len(werte), werte, len(want))
				}
				for k, v := range want {
					if got, da := werte[k]; !da || got != v {
						t.Errorf("%s = %v (da %v), erwartet %v", k, got, da, v)
					}
				}
				nurGelesen(t, steuerung, 4000, 4350)
			})
		})
	}
}
