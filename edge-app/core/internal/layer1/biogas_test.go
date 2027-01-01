package layer1_test

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/layer1"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/measurements"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// The Biogas image (docs/contracts/v2/biogas-bild.md) on the Go core that
// Edge Light and Edge Industrie share: the unchanged core, the real local bus
// and a stand-in for the controller's Modbus TCP server on 127.0.0.1. The
// words are the vector case "B2 biogashof-vier-behaelter".
//
// Stand-in, no proof: what a real controller does is checked on the device.

const biogasVektoren = "../../../../docs/contracts/v2/biogas-bild-vectors.json"

// biogasBild returns the words of one vector case by address.
func biogasBild(t *testing.T, fall string) map[int]uint16 {
	t.Helper()
	raw, err := os.ReadFile(biogasVektoren)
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

// bildStandIn serves input registers by address; an address outside the
// image answers exception 0x02. The heartbeat (register herz) rises on each
// read of it, and so does each further one in weitere (a controller serving a
// second image). Every function code but 4 is recorded in andere.
type bildStandIn struct {
	herz     int
	weitere  []int
	mu       sync.Mutex
	woerter  map[int]uint16
	reads    []string
	andere   []byte
	port     int
	maxCount int
}

func starteBild(t *testing.T, netz *simnetz.Speicher, herz int, w map[int]uint16) *bildStandIn {
	t.Helper()
	ln, err := netz.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	s := &bildStandIn{herz: herz, woerter: w, port: ln.Addr().(*net.TCPAddr).Port}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go s.bediene(c)
		}
	}()
	return s
}

func (s *bildStandIn) bediene(c net.Conn) {
	defer c.Close()
	for {
		head := make([]byte, 7)
		if _, err := io.ReadFull(c, head); err != nil {
			return
		}
		pdu := make([]byte, int(binary.BigEndian.Uint16(head[4:6]))-1)
		if _, err := io.ReadFull(c, pdu); err != nil {
			return
		}
		fc, start, count := pdu[0], int(binary.BigEndian.Uint16(pdu[1:3])), int(binary.BigEndian.Uint16(pdu[3:5]))
		s.mu.Lock()
		var antwort []byte
		if fc != 4 {
			s.andere = append(s.andere, fc)
			antwort = []byte{fc | 0x80, 0x01}
		} else {
			s.reads = append(s.reads, fmt.Sprintf("%d+%d", start, count))
			if count > s.maxCount {
				s.maxCount = count
			}
			ok := true
			for a := start; a < start+count; a++ {
				if _, da := s.woerter[a]; !da {
					ok = false
				}
			}
			if !ok {
				antwort = []byte{fc | 0x80, 0x02}
			} else {
				for _, herz := range append([]int{s.herz}, s.weitere...) {
					if start <= herz && herz < start+count {
						s.woerter[herz]++
					}
				}
				antwort = []byte{fc, byte(2 * count)}
				for a := start; a < start+count; a++ {
					antwort = binary.BigEndian.AppendUint16(antwort, s.woerter[a])
				}
			}
		}
		s.mu.Unlock()
		frame := append([]byte{head[0], head[1], 0, 0}, binary.BigEndian.AppendUint16(nil, uint16(len(antwort)+1))...)
		frame = append(append(frame, head[6]), antwort...)
		if _, err := c.Write(frame); err != nil {
			return
		}
	}
}

// boxArten are the two box types that run the Go core.
func boxArten() map[string]func(t *testing.T) layer1.Options {
	// Edge Light and Edge Industrie run one program; the only difference the
	// Layer 1 sees is the direct-marketer path Edge Industrie sets.
	return map[string]func(t *testing.T) layer1.Options{
		"edge_light": func(t *testing.T) layer1.Options {
			return layer1.Options{FirstPoll: time.Hour, Poll: time.Hour, SourcesFirstPoll: time.Hour, SourcesPoll: time.Hour}
		},
		"edge_industrie": func(t *testing.T) layer1.Options {
			return layer1.Options{FirstPoll: time.Hour, Poll: time.Hour, SourcesFirstPoll: time.Hour, SourcesPoll: time.Hour,
				VermarkterPfad: t.TempDir()}
		},
	}
}

// boxMitBild starts the core with one plant controller behind port, publishes a
// measurement plan with the given points and returns what the local bus carries.
func boxMitBild(t *testing.T, netz *simnetz.Speicher, optionen layer1.Options, port int, auswahl []map[string]any,
	erzeugerbilder ...map[string]any) *busBeobachter {
	t.Helper()
	startLightBox(t, netz, optionen)
	bus, err := layer1.DialMQTTForTest(netz, "biogas-beobachter")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(bus.Close)
	beob := &busBeobachter{}
	for _, topic := range []string{measurements.LocalStatusTopic, measurements.LocalSamplesTopic, "edge/events", "edge/data-sources/poll"} {
		if err := bus.Subscribe(topic, func(topic string, p []byte) {
			beob.mu.Lock()
			beob.msgs = append(beob.msgs, struct {
				topic   string
				payload []byte
			}{topic, append([]byte(nil), p...)})
			beob.mu.Unlock()
		}); err != nil {
			t.Fatal(err)
		}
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
			"connection": map[string]any{"ip": "127.0.0.1", "port": port, "unit_id": 1}}}})
	plan := map[string]any{"schema_version": "2.0", "revision": 5, "catalog_version": "2027.01.01.1", "selections": auswahl}
	if len(erzeugerbilder) > 0 {
		plan["erzeuger_registerbilder"] = erzeugerbilder
	}
	publish(measurements.LocalConfigTopic, plan)
	return beob
}

// ersteSamples waits for the first sample batch and returns its values by point.
func ersteSamples(t *testing.T, beob *busBeobachter) map[string]float64 {
	t.Helper()
	waitFor(t, 10*time.Second, "Samples", func() bool { return len(beob.alle(measurements.LocalSamplesTopic)) > 0 })
	var stapel struct {
		Samples []struct {
			PointKey string   `json:"point_key"`
			Decoded  *float64 `json:"decoded"`
			Quality  string   `json:"quality"`
			EntityID string   `json:"entity_id"`
		} `json:"samples"`
	}
	if err := json.Unmarshal(beob.alle(measurements.LocalSamplesTopic)[0], &stapel); err != nil {
		t.Fatal(err)
	}
	werte := map[string]float64{}
	for _, s := range stapel.Samples {
		if s.EntityID != erzSteuerung || s.Quality != "good" || s.Decoded == nil {
			t.Errorf("Sample %+v", s)
			continue
		}
		werte[s.PointKey] = *s.Decoded
	}
	return werte
}

// nurGelesen: function code 4 only, never more than 125 words, inside the image.
func nurGelesen(t *testing.T, s *bildStandIn, von, bis int) {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.andere) != 0 {
		t.Errorf("Schreib- oder fremde Funktionscodes: %v", s.andere)
	}
	if s.maxCount > 125 || len(s.reads) == 0 {
		t.Errorf("Lesungen %v, größte Anfrage %d Wörter", s.reads, s.maxCount)
	}
	for _, r := range s.reads {
		var start, count int
		if _, err := fmt.Sscanf(r, "%d+%d", &start, &count); err != nil || start < von || start+count > bis {
			t.Errorf("Lesung außerhalb des Bilds: %s", r)
		}
	}
}

func TestBoxReadsTheBiogasImageReadOnlyOnEdgeLightAndEdgeIndustrie(t *testing.T) {
	for name, optionen := range boxArten() {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				netz := simnetz.NeuerSpeicher()
				steuerung := starteBild(t, netz, 3008, biogasBild(t, "B2"))
				var auswahl []map[string]any
				for _, key := range []string{"biogas.gas.methan", "biogas.gas.fackel_stunden", "biogas.b[*].temperatur",
					"biogas.b[4].soll_temperatur", "biogas.m[2].fehler1", "biogas.m[3].abgas", "biogas.a[6].strom"} {
					auswahl = append(auswahl, map[string]any{"point_key": key, "cadence_s": 60, "entity_id": erzSteuerung})
				}
				beob := boxMitBild(t, netz, optionen(t), steuerung.port, auswahl)
				werte := ersteSamples(t, beob)

				// Methan 534 * 0.1, Fackelstunden 1873 * 0.1, Behälter 42.1/41.8/39.5/12.0,
				// Motor-2-Fehler 3012; Behälter 4 hat keine Soll-Temperatur und Antrieb 6
				// keine Strommessung (Gültig-Bit 0): beide ohne Sample, nie 0.
				want := map[string]float64{"biogas.gas.methan": 53.4, "biogas.gas.fackel_stunden": 187.3,
					"biogas.b[1].temperatur": 42.1, "biogas.b[2].temperatur": 41.8, "biogas.b[3].temperatur": 39.5,
					"biogas.b[4].temperatur": 12, "biogas.m[2].fehler1": 3012}
				if fmt.Sprint(werte) != fmt.Sprint(want) {
					t.Errorf("Werte %v, erwartet %v", werte, want)
				}

				var status measurements.LocalStatus
				waitFor(t, 10*time.Second, "Status mit Biogas-Punkten", func() bool {
					alle := beob.alle(measurements.LocalStatusTopic)
					if len(alle) == 0 {
						return false
					}
					status = measurements.LocalStatus{}
					_ = json.Unmarshal(alle[len(alle)-1], &status)
					return strings.Contains(strings.Join(status.Accepted, ","), "biogas.")
				})
				angenommen := append([]string(nil), status.Accepted...)
				sort.Strings(angenommen)
				if strings.Join(angenommen, ",") != "biogas.a[6].strom,biogas.b[*].temperatur,biogas.b[4].soll_temperatur,biogas.gas.fackel_stunden,biogas.gas.methan,biogas.m[2].fehler1,biogas.m[3].abgas" {
					t.Errorf("angenommen: %v", status.Accepted)
				}

				waitFor(t, 5*time.Second, "Lese-Beleg", func() bool {
					for _, raw := range beob.alle("edge/data-sources/poll") {
						if strings.Contains(string(raw), `"id":"`+erzDatenquelle+`"`) {
							return true
						}
					}
					return false
				})

				nurGelesen(t, steuerung, 3000, 3300)
			})
		})
	}
}
