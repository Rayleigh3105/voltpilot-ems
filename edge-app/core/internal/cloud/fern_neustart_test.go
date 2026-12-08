package cloud

// Fern-Neustart auf dem Link (docs/contracts/v2/mqtt-fern-neustart.md): die
// Route gibt es nur mit einem Eingang, sie reicht nie eine leere Nachricht
// weiter (der Auftrag ist nicht retained), und die Quittung geht NICHT
// retained auf .../v2/fern-neustart-quittung der eigenen Box.

import (
	"encoding/json"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/enroll"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/fernneustart"
	mochi "github.com/mochi-mqtt/server/v2"
	"github.com/mochi-mqtt/server/v2/packets"
)

func TestFernNeustartRouteNurMitEingangUndNieLeer(t *testing.T) {
	var got [][]byte
	link, err := New(Options{Identity: enroll.Identity{TenantID: testTenant, SiteID: testSite, DeviceID: testDevice},
		DevURL: "tcp://127.0.0.1:1", OnFernNeustart: func(p []byte) { got = append(got, p) }})
	if err != nil {
		t.Fatal(err)
	}
	want := link.topic("v2/fern-neustart")
	var route *downlinkRoute
	for i := range link.downlinks {
		if link.downlinks[i].topic == want {
			route = &link.downlinks[i]
		}
	}
	if route == nil {
		t.Fatalf("keine Route für %s", want)
	}
	msg := &commandAckMessage{payload: []byte(`{"schema_version":"1.0"}`)}
	route.handler(nil, msg)
	route.handler(nil, &commandAckMessage{payload: nil})
	if len(got) != 1 || msg.acks != 1 {
		t.Fatalf("Eingang sah %q (quittiert %d) - eine leere Nachricht ist kein Auftrag", got, msg.acks)
	}
	ohne, err := New(Options{Identity: enroll.Identity{TenantID: testTenant, SiteID: testSite, DeviceID: testDevice},
		DevURL: "tcp://127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range ohne.downlinks {
		if r.topic == want {
			t.Fatal("Route ohne Eingang: eine Box ohne die Stufen abonniert das Topic nie")
		}
	}
}

func TestFernNeustartQuittungNichtRetainedAufEigenemTopic(t *testing.T) {
	sink := startStatusSink(t)
	type got struct {
		topic    string
		retained bool
		payload  []byte
	}
	ch := make(chan got, 2)
	if err := sink.server.Subscribe("ems/+/+/+/v2/fern-neustart-quittung", 5,
		func(_ *mochi.Client, _ packets.Subscription, pk packets.Packet) {
			ch <- got{pk.TopicName, pk.FixedHeader.Retain, append([]byte(nil), pk.Payload...)}
		}); err != nil {
		t.Fatal(err)
	}
	link := connectedLink(t, sink, "fern-neustart-quittung")
	seit := time.Date(2026, 12, 8, 10, 0, 40, 0, time.UTC)
	q := fernneustart.Quittung{AuftragID: "44444444-4444-4444-8444-444444444444", Stufe: fernneustart.StufeBox,
		Zustand: fernneustart.Ausgefuehrt, LaeuftSeit: &seit, Ts: seit.Add(50 * time.Second)}
	if err := link.PublishFernNeustartQuittung(q); err != nil {
		t.Fatal(err)
	}
	want := "ems/" + testTenant + "/" + testSite + "/" + testDevice + "/v2/fern-neustart-quittung"
	select {
	case g := <-ch:
		var m map[string]any
		if err := json.Unmarshal(g.payload, &m); err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(m)
		expect := `{"auftrag_id":"44444444-4444-4444-8444-444444444444","device_id":"` + testDevice +
			`","laeuft_seit":"2026-12-08T10:00:40Z","schema_version":"1.0","site_id":"` + testSite +
			`","stufe":"box","tenant_id":"` + testTenant + `","ts":"2026-12-08T10:01:30Z","zustand":"ausgefuehrt"}`
		if g.topic != want || g.retained || string(raw) != expect {
			t.Fatalf("Quittung: %s retained=%v %s; erwartet %s", g.topic, g.retained, raw, expect)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Quittung kam nie an")
	}
	// Eine Quittung, die die Cloud verwürfe, baut der Link nicht.
	if err := link.PublishFernNeustartQuittung(fernneustart.Quittung{AuftragID: q.AuftragID, Stufe: "shell",
		Zustand: fernneustart.Ausgefuehrt, Ts: q.Ts}); err == nil {
		t.Fatal("unbekannte Stufe gesendet")
	}
}
