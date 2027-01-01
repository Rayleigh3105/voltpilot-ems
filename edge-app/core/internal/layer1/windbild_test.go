package layer1_test

import (
	"encoding/json"
	"math"
	"os"
	"regexp"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/measurements"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/windbild"
)

// VOE-545: simulator probe of the Wind image (docs/contracts/v2/wind-bild.md)
// on Edge Light and on Edge Industrie, read only: the unchanged core, the real
// local bus and a stand-in for the controller's Modbus TCP server. The words
// are the vector cases.
//
// Stand-in, no proof: what a real controller does is checked on the device.

// generatorBild is the generator image of the wind park (case E23), from word 0.
func generatorBild(t *testing.T) []uint16 {
	t.Helper()
	raw, err := os.ReadFile("../../../../docs/contracts/v2/erzeuger-registerbild-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var d struct {
		Faelle []struct {
			Name  string `json:"name"`
			Input struct {
				Lesungen []struct {
					Woerter []uint16 `json:"woerter"`
				} `json:"lesungen"`
			} `json:"input"`
		} `json:"faelle"`
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatal(err)
	}
	for _, f := range d.Faelle {
		if strings.HasPrefix(f.Name, "E23 ") {
			return f.Input.Lesungen[0].Woerter
		}
	}
	t.Fatal("Fall E23 fehlt")
	return nil
}

// windErwartet is what the contract says case fall reads: every field with a
// value, already scaled.
func windErwartet(t *testing.T, fall string) map[string]float64 {
	t.Helper()
	raw, err := os.ReadFile("../../../../docs/contracts/v2/wind-bild-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var d struct {
		Felder []struct {
			Punkt string  `json:"punkt"`
			Skala float64 `json:"skala"`
		} `json:"felder"`
		Faelle []struct {
			Name     string `json:"name"`
			Expected struct {
				Werte map[string]*float64 `json:"werte"`
			} `json:"expected"`
		} `json:"faelle"`
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatal(err)
	}
	skala := map[string]float64{}
	for _, f := range d.Felder {
		skala[f.Punkt] = f.Skala
	}
	nummer := regexp.MustCompile(`\[\d+\]`)
	out := map[string]float64{}
	for _, f := range d.Faelle {
		if !strings.HasPrefix(f.Name, fall+" ") {
			continue
		}
		for punkt, roh := range f.Expected.Werte {
			if roh != nil {
				out[punkt] = math.Round(*roh*skala[nummer.ReplaceAllString(punkt, "[*]")]*1e6) / 1e6
			}
		}
	}
	if len(out) == 0 {
		t.Fatalf("Fall %s ohne Werte", fall)
	}
	return out
}

type gelesen struct {
	Wert      float64
	Qualitaet string
}

// alleSamples collects every published sample by point, the latest one winning.
func alleSamples(t *testing.T, beob *busBeobachter) map[string]gelesen {
	t.Helper()
	out := map[string]gelesen{}
	for _, raw := range beob.alle(measurements.LocalSamplesTopic) {
		var stapel struct {
			Samples []struct {
				PointKey string   `json:"point_key"`
				Decoded  *float64 `json:"decoded"`
				Quality  string   `json:"quality"`
			} `json:"samples"`
		}
		if err := json.Unmarshal(raw, &stapel); err != nil {
			t.Fatal(err)
		}
		for _, s := range stapel.Samples {
			if s.Decoded == nil {
				t.Errorf("Sample ohne Wert: %s", s.PointKey)
				continue
			}
			out[s.PointKey] = gelesen{*s.Decoded, s.Quality}
		}
	}
	return out
}

func windAuswahl(schluessel ...string) []map[string]any {
	var out []map[string]any
	for _, key := range schluessel {
		takt := 60
		if strings.HasSuffix(key, ".energie") || strings.HasSuffix(key, ".grund") {
			takt = 300
		}
		out = append(out, map[string]any{"point_key": key, "cadence_s": takt, "entity_id": erzSteuerung})
	}
	return out
}

// Proof scenarios of VOE-545: a park of twenty turbines and the generator image
// of the same controller, on both box types.
func TestBoxReadsTwentyTurbinesBesideTheGeneratorImage(t *testing.T) {
	for name, optionen := range boxArten() {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				netz := simnetz.NeuerSpeicher()
				woerter := windWoerter(t, "W2")
				for a, w := range generatorBild(t) {
					woerter[a] = w
				}
				steuerung := starteBild(t, netz, 4008, woerter)
				steuerung.weitere = []int{6} // the generator image's heartbeat
				var auswahl []string
				for _, f := range windbild.Felder {
					auswahl = append(auswahl, f.Vorlage())
				}
				auswahl = append(auswahl, "erzeuger.a.p_erzeugung_w", "erzeuger.te[*].t_p_ist_w")
				beob := boxMitBild(t, netz, optionen(t), steuerung.port, windAuswahl(auswahl...),
					map[string]any{"entity_id": erzSteuerung, "basisadresse": 0, "funktionscode": 4, "wortfolge": "big",
						"te_anzahl": 2, "anlagenart": "wind", "steuerung_kennung": 100002, "veraltet_netzpunkt_s": 30})

				want := windErwartet(t, "W2")
				want["erzeuger.a.p_erzeugung_w"] = 3652000
				want["erzeuger.te[1].t_p_ist_w"] = 1840000
				want["erzeuger.te[2].t_p_ist_w"] = 1812000
				waitFor(t, 5*time.Minute, "alle Werte", func() bool { return len(alleSamples(t, beob)) >= len(want) })
				werte := alleSamples(t, beob)
				if len(werte) != len(want) {
					t.Errorf("%d Punkte, erwartet %d", len(werte), len(want))
				}
				for k, v := range want {
					if got, da := werte[k]; !da || got.Wert != v || got.Qualitaet != "good" {
						t.Errorf("%s = %+v (da %v), erwartet %v", k, got, da, v)
					}
				}
				nurGelesen(t, steuerung, 0, 4350)
			})
		})
	}
}

// wind-bild.md §10: a standing heartbeat marks every value stale and is
// reported once; an image that is not a Wind image publishes nothing.
func TestBoxMarksAStandingWindImageStaleAndPublishesNothingFromAForeignOne(t *testing.T) {
	for name, optionen := range boxArten() {
		t.Run(name+"/steht", func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				netz := simnetz.NeuerSpeicher()
				steuerung := starteBild(t, netz, -1, windWoerter(t, "W1"))
				beob := boxMitBild(t, netz, optionen(t), steuerung.port, windAuswahl("wind.park.leistung"))
				waitFor(t, 5*time.Minute, "veralteter Wert", func() bool {
					return alleSamples(t, beob)["wind.park.leistung"].Qualitaet == "stale"
				})
				synctest.Sleep(3 * time.Minute)
				meldungen := 0
				for _, raw := range beob.alle("edge/events") {
					if strings.Contains(string(raw), "frozen_source") {
						meldungen++
					}
				}
				if meldungen != 1 {
					t.Errorf("%d Meldungen frozen_source, erwartet 1", meldungen)
				}
				nurGelesen(t, steuerung, 4000, 4350)
			})
		})
		t.Run(name+"/fremd", func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				netz := simnetz.NeuerSpeicher()
				steuerung := starteBild(t, netz, 4008, windWoerter(t, "W8"))
				beob := boxMitBild(t, netz, optionen(t), steuerung.port,
					windAuswahl("wind.park.leistung", "wind.rad[*].zustand"))
				synctest.Sleep(3 * time.Minute)
				if werte := alleSamples(t, beob); len(werte) != 0 {
					t.Errorf("Werte aus einem fremden Bild: %v", werte)
				}
				nurGelesen(t, steuerung, 4000, 4350)
			})
		})
	}
}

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
