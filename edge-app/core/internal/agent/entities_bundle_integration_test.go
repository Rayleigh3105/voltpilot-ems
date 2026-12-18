package agent

// Intent (VOE-158 messwerte-buendeln): the v2 readings of several entities
// that land within one round leave as ONE mqtt-telemetry-2.0 message, each
// entity with its own ts; a second reading of the same entity never shares a
// message with its predecessor; buffer slots are freed only after the broker's
// PUBACK, so an outage loses nothing of a bundle.

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
)

var bundleEntities = []string{
	"8c305f21-9e4d-4f60-c1b2-3d4e5f607101",
	"8c305f21-9e4d-4f60-c1b2-3d4e5f607102",
	"8c305f21-9e4d-4f60-c1b2-3d4e5f607103",
	"8c305f21-9e4d-4f60-c1b2-3d4e5f607104",
}

func bundleRegistryPush() []byte {
	var ents []map[string]any
	for _, id := range bundleEntities {
		ents = append(ents, map[string]any{
			"entity_id":   id,
			"entity_type": "wallbox",
			"label":       "Box " + id[len(id)-2:],
			"capabilities": map[string]any{
				"measure": []any{map[string]any{"channel": "power_kw", "unit": "kW"}},
				"actuate": []any{map[string]any{"command": "on_off"}},
			},
			"guards": map[string]any{
				"limits":   map[string]any{"max_consumption_kw": 11.0},
				"failsafe": map[string]any{"behavior": "release"},
			},
		})
	}
	raw, _ := json.Marshal(map[string]any{
		"schema_version": "1.0", "tenant_id": tTenant, "site_id": tSite, "device_id": tDevice,
		"revision": "rev-bundle-1", "published_at": time.Now().UTC().Format(time.RFC3339),
		"entities": ents,
	})
	return raw
}

type bundleMsg struct {
	Ts       string  `json:"ts"`
	Seq      float64 `json:"seq"`
	Entities map[string]struct {
		Ts       string             `json:"ts"`
		Channels map[string]float64 `json:"channels"`
	} `json:"entities"`
}

func TestV2ReadingsOfOneRoundLeaveAsOneBundle(t *testing.T) {
	if testing.Short() {
		t.Skip("integration test")
	}
	cb := startRestartablePlainBroker(t)
	cb.publishRetained(fmt.Sprintf("ems/%s/%s/%s/v2/entities", tTenant, tSite, tDevice), bundleRegistryPush())

	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	cfg.LocalMQTTAddr = fmt.Sprintf("127.0.0.1:%d", freePort(t))
	cfg.DevTenantID, cfg.DevSiteID, cfg.DevDeviceID = tTenant, tSite, tDevice
	cfg.DevCloudURL = "tcp://" + cb.addr
	cfg.SetpointInterval = time.Second
	cfg.SetpointIntervalSeconds = 1
	a, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := a.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer a.Stop()
	waitFor(t, 15*time.Second, "cloud connected", func() bool { return a.State.Get().CloudConnected })
	waitFor(t, 15*time.Second, "registry applied", func() bool {
		a.entMu.Lock()
		defer a.entMu.Unlock()
		return a.entRegistry.Find(bundleEntities[3]) != nil
	})

	pub := pahoClient(t, cfg.LocalMQTTAddr, "bundle-pub")
	publish := func(id string, ts time.Time, kw float64) {
		payload := fmt.Sprintf(`{"schema_version":"1.0","entity_id":"%s","ts":"%s","channels":{"power_kw":%g}}`,
			id, ts.UTC().Format(time.RFC3339Nano), kw)
		if tok := pub.Publish("edge/entities/"+id+"/telemetry", 1, false, []byte(payload)); tok.Wait() && tok.Error() != nil {
			t.Fatal(tok.Error())
		}
	}
	decode := func(raw string) bundleMsg {
		var m bundleMsg
		if err := json.Unmarshal([]byte(raw), &m); err != nil {
			t.Fatal(err)
		}
		return m
	}

	// Four entities within one round, then a second reading of the first one.
	base := time.Now().UTC().Truncate(time.Millisecond)
	want := map[string]time.Time{}
	for i, id := range bundleEntities {
		ts := base.Add(time.Duration(i) * 100 * time.Millisecond)
		want[id] = ts
		publish(id, ts, float64(i+1))
	}
	repeat := base.Add(time.Second)
	publish(bundleEntities[0], repeat, 9)

	waitFor(t, 20*time.Second, "bundle and the repeat reading", func() bool { return len(cb.v2Telemetry()) >= 2 })
	waitFor(t, 15*time.Second, "buffer freed after PUBACK", func() bool { return a.State.Get().BufferPending == 0 })
	msgs := cb.v2Telemetry()
	if len(msgs) != 2 {
		t.Fatalf("5 readings must leave as 2 messages (4-entity bundle + repeat), got %d: %v", len(msgs), msgs)
	}
	first, second := decode(msgs[0]), decode(msgs[1])
	if len(first.Entities) != 4 {
		t.Fatalf("first message carries %d entities, want 4: %s", len(first.Entities), msgs[0])
	}
	for id, ts := range want {
		got, ok := first.Entities[id]
		if !ok {
			t.Fatalf("entity %s missing from the bundle", id)
		}
		parsed, err := time.Parse(time.RFC3339Nano, got.Ts)
		if err != nil || !parsed.Equal(ts) {
			t.Fatalf("entity %s ts = %q, want its own %v", id, got.Ts, ts)
		}
	}
	if len(second.Entities) != 1 || second.Entities[bundleEntities[0]].Channels["power_kw"] != 9 {
		t.Fatalf("repeat reading must travel alone with its value: %s", msgs[1])
	}
	if second.Seq <= first.Seq {
		t.Fatalf("seq must grow: %v then %v", first.Seq, second.Seq)
	}

	// Outage: nothing is freed, and after reconnect the bundle arrives complete.
	cb.stop()
	waitFor(t, 15*time.Second, "outage noticed", func() bool { return !a.State.Get().CloudConnected })
	before := len(cb.v2Telemetry())
	for i, id := range bundleEntities {
		publish(id, time.Now().UTC().Add(time.Duration(i)*time.Millisecond), 20+float64(i))
	}
	waitFor(t, 10*time.Second, "buffered during outage", func() bool { return a.State.Get().BufferPending >= 4 })
	cb.start()
	waitFor(t, 60*time.Second, "replayed after reconnect", func() bool { return len(cb.v2Telemetry()) > before })
	waitFor(t, 15*time.Second, "buffer drained", func() bool { return a.State.Get().BufferPending == 0 })
	replayed := 0
	for _, raw := range cb.v2Telemetry()[before:] {
		replayed += len(decode(raw).Entities)
	}
	if replayed != 4 {
		t.Fatalf("outage replay delivered %d entity readings, want 4", replayed)
	}
}
