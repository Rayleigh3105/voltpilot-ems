package layer1_test

import (
	"encoding/json"
	"testing"
	"testing/synctest"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/layer1"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/measurements"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// A person's limit on the wire (capability koppel_hand, koppelbild.md §15
// "Eingriff von Hand"): the very command the core publishes
// (entities.CommandPayload with grund hand, agent/koppel_hand_test.go) stands
// in the telegram as 60 000 W with reason 4 - not 3 "regel", which source
// "desired" alone would say. The same on both Go boxes.
func TestGrenzeVonHandStehtMitGrund4ImTelegramm(t *testing.T) {
	for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
		t.Run(boxArt, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				netz := simnetz.NeuerSpeicher()
				steuerung := starteKoppelSteuerung(t, netz)
				startLightBox(t, netz, layer1.Options{FirstPoll: time.Hour, Poll: time.Hour,
					SourcesFirstPoll: time.Hour, SourcesPoll: time.Hour},
					func(c *config.Config) { c.BoxArt = boxArt })
				bus, err := layer1.DialMQTTForTest(netz, "koppel-hand")
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(bus.Close)
				publish := func(topic string, raw []byte) {
					if err := bus.Publish(topic, raw, true); err != nil {
						t.Fatal(err)
					}
				}
				doc := func(v any) []byte { raw, _ := json.Marshal(v); return raw }
				publish("edge/entities/"+erzSteuerung+"/config", doc(map[string]any{"entity_id": erzSteuerung,
					"entity_type": "anlagensteuerung", "edge_source_id": erzPin,
					"driver":       map[string]any{"communication": "modbus_tcp", "data_source_id": erzDatenquelle},
					"capabilities": map[string]any{"actuate": []any{map[string]any{"command": "limit_kw", "min": 0, "max": 100, "platz": 1}}}}))
				publish(sources.TopicConfig, doc(map[string]any{"schema_version": sources.SchemaVersion, "sources": []any{
					map[string]any{"id": erzPin, "role": sources.RolePlantController, "communication": "modbus_tcp",
						"family":     sources.FamilyErzeugerRegisterbild,
						"connection": map[string]any{"ip": "127.0.0.1", "port": steuerung.port, "unit_id": 1}}}}))
				publish(measurements.LocalConfigTopic, doc(map[string]any{"schema_version": "2.0", "revision": 4,
					"catalog_version": "2026.10.21.1",
					"selections":      []any{map[string]any{"point_key": "erzeuger.a.p_erzeugung_w", "cadence_s": 60, "entity_id": erzSteuerung}},
					"erzeuger_registerbilder": []any{map[string]any{"entity_id": erzSteuerung, "basisadresse": 0,
						"funktionscode": 4, "wortfolge": "big", "te_anzahl": 3, "anlagenart": "pv",
						"steuerung_kennung": koppelSteuerungID}}}))
				waitFor(t, 15*time.Second, "erstes Telegramm", func() bool { return steuerung.letztes() != nil })

				kommando := func(source, grund string, kw float64) {
					publish("edge/entities/"+erzSteuerung+"/command",
						entities.CommandPayload(erzSteuerung, time.Now(), true, source, grund, entities.Commands{LimitKw: &kw}))
				}
				warte := func(was string, wert int32, grund uint16) {
					waitFor(t, 15*time.Second, was, func() bool {
						a, w, g := platz1(steuerung.letztes())
						return a == 1 && w == wert && g == grund
					})
				}
				kommando("desired", "", 70)
				warte("Wunsch einer Regel", 70000, 3)
				kommando("desired", entities.GrundHand, 60)
				warte("Grenze von Hand", 60000, 4)
				kommando("plan", "", 50)
				warte("wieder der Fahrplan", 50000, 1)
			})
		})
	}
}
