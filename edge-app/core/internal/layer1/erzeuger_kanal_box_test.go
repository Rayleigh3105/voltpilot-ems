package layer1_test

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/layer1"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/measurements"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// e22Bild is case E22 of the contract vectors (erzeuger-registerbild.md §12):
// Engelhardt, the Direktvermarkter (luox) over the VoltPilot box - d_kanal 3
// "box", the binding contract wish as quelle_p 2.
func e22Bild(t *testing.T) []uint16 {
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
		if strings.HasPrefix(f.Name, "E22 ") {
			return append([]uint16(nil), f.Input.Lesungen[0].Woerter...)
		}
	}
	t.Fatal("Fall E22 fehlt")
	return nil
}

// Both box programs (vp-edge-light on the Mango, vp-edge-industrie on the WAGO
// PFC200 next to the SPS) run the same core and Layer 1 through
// internal/kernmain: the reader change for d_kanal 3 holds for both. Each box
// type reads Engelhardt's image over the real local bus and hands the
// Direktvermarkter's way on as a good value 3 - not as a foreign code without
// a value - next to quelle_p 2 and the limit of 40 kW.
func TestErzeugerBildKanalBoxJeBoxArt(t *testing.T) {
	for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
		t.Run(boxArt, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				netz := simnetz.NeuerSpeicher()
				steuerung := starteSteuerung(t, netz, e22Bild(t))
				a := startLightBox(t, netz, layer1.Options{FirstPoll: time.Hour, Poll: time.Hour,
					SourcesFirstPoll: time.Hour, SourcesPoll: time.Hour}, func(c *config.Config) { c.BoxArt = boxArt })
				if a.Cfg.BoxArt != boxArt {
					t.Fatalf("Box-Art %q, erwartet %q", a.Cfg.BoxArt, boxArt)
				}

				bus, err := layer1.DialMQTTForTest(netz, "erzeuger-kanal-box")
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(bus.Close)
				beob := &busBeobachter{}
				if err := bus.Subscribe(measurements.LocalSamplesTopic, func(topic string, p []byte) {
					beob.mu.Lock()
					beob.msgs = append(beob.msgs, struct {
						topic   string
						payload []byte
					}{topic, append([]byte(nil), p...)})
					beob.mu.Unlock()
				}); err != nil {
					t.Fatal(err)
				}
				publish := func(topic string, v any) {
					raw, _ := json.Marshal(v)
					if err := bus.Publish(topic, raw, true); err != nil {
						t.Fatal(err)
					}
				}
				publish("edge/entities/"+erzSteuerung+"/config", map[string]any{"entity_id": erzSteuerung,
					"entity_type": "anlagensteuerung", "edge_source_id": erzPin,
					"driver": map[string]any{"communication": "modbus_tcp", "data_source_id": erzDatenquelle}})
				publish(sources.TopicConfig, map[string]any{"schema_version": sources.SchemaVersion, "sources": []any{
					map[string]any{"id": erzPin, "role": sources.RolePlantController, "communication": "modbus_tcp",
						"family":     sources.FamilyErzeugerRegisterbild,
						"connection": map[string]any{"ip": "127.0.0.1", "port": steuerung.port, "unit_id": 1}}}})
				auswahl := []map[string]any{}
				for _, key := range []string{"erzeuger.dv.d_kanal", "erzeuger.dv.d_soll_w", "erzeuger.wirkung.quelle_p",
					"erzeuger.wirkung.p_grenze_w", "erzeuger.nb.n_kanal"} {
					auswahl = append(auswahl, map[string]any{"point_key": key, "cadence_s": 60, "entity_id": erzSteuerung})
				}
				publish(measurements.LocalConfigTopic, map[string]any{"schema_version": "2.0", "revision": 1,
					"catalog_version": "2026.10.21.1", "selections": auswahl,
					"erzeuger_registerbilder": []any{map[string]any{"entity_id": erzSteuerung, "basisadresse": 0,
						"funktionscode": 4, "wortfolge": "big", "te_anzahl": 1, "anlagenart": "bhkw",
						"steuerung_kennung": 100002, "veraltet_netzpunkt_s": 30}}})

				waitFor(t, 10*time.Second, "Erzeuger-Samples", func() bool { return len(beob.alle(measurements.LocalSamplesTopic)) > 0 })
				var stapel struct {
					Samples []struct {
						PointKey string   `json:"point_key"`
						Decoded  *float64 `json:"decoded"`
						Quality  string   `json:"quality"`
					} `json:"samples"`
				}
				if err := json.Unmarshal(beob.alle(measurements.LocalSamplesTopic)[0], &stapel); err != nil {
					t.Fatal(err)
				}
				werte := map[string]float64{}
				for _, s := range stapel.Samples {
					if s.Quality != "good" || s.Decoded == nil {
						t.Errorf("%s: Sample ohne guten Wert (%s)", s.PointKey, s.Quality)
						continue
					}
					werte[s.PointKey] = *s.Decoded
				}
				want := map[string]float64{"erzeuger.dv.d_kanal": 3, "erzeuger.dv.d_soll_w": 40000,
					"erzeuger.wirkung.quelle_p": 2, "erzeuger.wirkung.p_grenze_w": 40000, "erzeuger.nb.n_kanal": 3}
				for k, v := range want {
					if got, da := werte[k]; !da || got != v {
						t.Errorf("%s: %v (da: %v), erwartet %v", k, got, da, v)
					}
				}
				if g := steuerung.gelesen(); len(g) == 0 || g[0] != "FC4@0+48" {
					t.Errorf("Lesungen an der Steuerung: %v", g)
				}
			})
		})
	}
}
