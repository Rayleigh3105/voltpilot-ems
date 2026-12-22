package cloud

// The status-heartbeat WIRE SHAPE of OTA Stufe 0 (scout vp-ota-rollout-h4
// §2.3/§5), proven against a real in-process broker rather than by inspecting
// a struct: the fleet view is only as honest as the bytes that actually leave
// the device.
//
// The hole these tests nail shut: `core_version` used to ride ONLY inside the
// `flows` ack block, which the edge does not build before its first flow
// deployment - so a box on which no automation was ever rolled out reported no
// version at all and the platform could not tell "old" from "unknown".

import (
	"encoding/json"
	"sync"
	"testing"
	"time"

	mochi "github.com/mochi-mqtt/server/v2"
	"github.com/mochi-mqtt/server/v2/hooks/auth"
	"github.com/mochi-mqtt/server/v2/listeners"
	"github.com/mochi-mqtt/server/v2/packets"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/enroll"
)

const (
	testTenant = "00000000-0000-0000-0000-000000000001"
	testSite   = "00000000-0000-0000-0000-000000000002"
	testDevice = "00000000-0000-0000-0000-000000000003"
)

// statusSink is an in-process broker collecting everything the device
// publishes on its status topic.
type statusSink struct {
	server *mochi.Server
	addr   string

	mu   sync.Mutex
	msgs [][]byte
	seen int // len(msgs) when last() returned
}

func startStatusSink(t *testing.T) *statusSink {
	t.Helper()
	s := &statusSink{server: mochi.New(&mochi.Options{InlineClient: true})}
	if err := s.server.AddHook(new(auth.AllowHook), nil); err != nil {
		t.Fatal(err)
	}
	s.addr = listenLocal(t, s.server, "status-sink")
	if err := s.server.Subscribe("ems/+/+/+/status", 1,
		func(_ *mochi.Client, _ packets.Subscription, pk packets.Packet) {
			s.mu.Lock()
			s.msgs = append(s.msgs, append([]byte(nil), pk.Payload...))
			s.mu.Unlock()
		}); err != nil {
		t.Fatal(err)
	}
	go func() { _ = s.server.Serve() }()
	t.Cleanup(func() { _ = s.server.Close() })
	return s
}

// last waits for a status heartbeat that arrived after the one it returned
// before and decodes the newest. A test that publishes twice and reads after
// each publish so gets the second heartbeat, never the first one again while
// the second is still on its way.
func (s *statusSink) last(t *testing.T) map[string]any {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		s.mu.Lock()
		n := len(s.msgs)
		var raw []byte
		if n > s.seen {
			raw = s.msgs[n-1]
			s.seen = n
		}
		s.mu.Unlock()
		if raw != nil {
			var out map[string]any
			if err := json.Unmarshal(raw, &out); err != nil {
				t.Fatalf("status payload is not JSON: %v", err)
			}
			return out
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("no status heartbeat arrived")
	return nil
}

// listenLocal binds a TCP listener of s to a port the kernel picks and returns
// the bound address. Asking for a free port first and binding it afterwards
// leaves a gap in which a test process running in parallel can take the port.
func listenLocal(t *testing.T, s *mochi.Server, id string) string {
	t.Helper()
	l := listeners.NewTCP(listeners.Config{ID: id, Address: "127.0.0.1:0"})
	if err := s.AddListener(l); err != nil {
		t.Fatal(err)
	}
	return l.Address()
}

// connectedLink builds a link against the sink over the dev (plain MQTT) path
// and waits for the connection.
func connectedLink(t *testing.T, s *statusSink, version string) *Link {
	return connectedLinkWith(t, s, version, nil)
}

func connectedLinkWith(
	t *testing.T, s *statusSink, version string, network func() *NetworkSummary,
) *Link {
	t.Helper()
	return connectLink(t, Options{
		Identity: enroll.Identity{
			TenantID: testTenant, SiteID: testSite, DeviceID: testDevice,
		},
		DevURL:      "tcp://" + s.addr,
		DevClientID: "vp-status-test-" + version,
		Version:     version,
		NetworkFn:   network,
	})
}

// connectLink builds a link from o, connects it and returns once the link has
// reported itself connected through OnConnect. Connected() is true from the
// CONNACK on; the downlink subscriptions and the full-heartbeat mark of a new
// connection follow later in Paho's OnConnect goroutine. A test that goes on
// at the CONNACK loses downlinks published before the subscription and can see
// its second heartbeat full.
func connectLink(t *testing.T, o Options) *Link {
	t.Helper()
	up := make(chan struct{})
	var once sync.Once
	next := o.OnConnect
	o.OnConnect = func(connected bool) {
		if connected {
			once.Do(func() { close(up) })
		}
		if next != nil {
			next(connected)
		}
	}
	l, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(l.Close)
	l.Connect()
	select {
	case <-up:
		return l
	case <-time.After(10 * time.Second):
		t.Fatal("link did not connect to the in-process broker")
		return nil
	}
}

// TestHeartbeatCarriesTheVersionWithoutAnyFlowsBlock is the regression guard
// for OTA Stufe 0 hole 1: a device that has NEVER seen a flow deployment (so
// `flows` is nil, exactly as flowdeploy.Summary() returns before the first
// set) must still report which build it runs.
func TestHeartbeatCarriesTheVersionWithoutAnyFlowsBlock(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLink(t, sink, "edge-2026.08.0+3bf8c0380000")

	if err := link.PublishStatus("default", nil, nil, nil, nil, nil, nil, nil,
		&UpdateSummary{Backend: UpdateBackendCompose,
			Current: "edge-2026.08.0+3bf8c0380000", State: UpdateStateIdle}, nil, nil, nil); err != nil {
		t.Fatal(err)
	}

	got := sink.last(t)
	if _, ok := got["flows"]; ok {
		t.Fatal("this test is vacuous if the heartbeat carries a flows block")
	}
	if got["version"] != "edge-2026.08.0+3bf8c0380000" {
		t.Fatalf("top-level version = %v, want the build stamp", got["version"])
	}

	upd, ok := got["update"].(map[string]any)
	if !ok {
		t.Fatalf("update block missing: %v", got["update"])
	}
	if upd["backend"] != "compose" || upd["state"] != "idle" {
		t.Fatalf("update block = %v, want backend compose / state idle", upd)
	}
	if upd["current"] != "edge-2026.08.0+3bf8c0380000" {
		t.Fatalf("update.current = %v, want the stamped version VERBATIM", upd["current"])
	}
	// Everything the box cannot honestly know stays ABSENT - the cloud orders
	// releases by its register's release_seq, and a fabricated number here
	// would corrupt exactly that ordering.
	for _, absent := range []string{"current_seq", "target", "target_seq", "channel",
		"last_known_good", "reason"} {
		if _, ok := upd[absent]; ok {
			t.Fatalf("update.%s must be omitted in Stufe 0, got %v", absent, upd[absent])
		}
	}
}

// TestHeartbeatCarriesTheVersionAlongsideTheFlowsBlock proves the two paths
// coexist: the `flows` ack keeps its own core_version (an older cloud reads
// it), and the top-level field is not conditioned on it.
func TestHeartbeatCarriesTheVersionAlongsideTheFlowsBlock(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLink(t, sink, "edge-2026.08.0+3bf8c0380000")

	flows := &FlowsSummary{
		PaletteVersion: "0.3.0",
		CoreVersion:    "edge-2026.08.0+3bf8c0380000",
		Applied:        []AppliedFlow{},
	}
	if err := link.PublishStatus("schedule", nil, nil, nil, flows, nil, nil, nil,
		&UpdateSummary{Backend: UpdateBackendCompose,
			Current: "edge-2026.08.0+3bf8c0380000", State: UpdateStateIdle}, nil, nil, nil); err != nil {
		t.Fatal(err)
	}

	got := sink.last(t)
	if got["version"] != "edge-2026.08.0+3bf8c0380000" {
		t.Fatalf("top-level version = %v", got["version"])
	}
	fl, ok := got["flows"].(map[string]any)
	if !ok {
		t.Fatalf("flows block missing: %v", got["flows"])
	}
	if fl["core_version"] != "edge-2026.08.0+3bf8c0380000" {
		t.Fatalf("the flows ack must keep its core_version, got %v", fl["core_version"])
	}
}

// TestHeartbeatOmitsAnUnknownVersionInsteadOfSendingAnEmptyOne: a link built
// without a build stamp reports nothing rather than an empty string - the
// cloud must be able to tell "unbekannt" from "a version called ”".
func TestHeartbeatOmitsAnUnknownVersionInsteadOfSendingAnEmptyOne(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLink(t, sink, "")

	if err := link.PublishStatus("default", nil, nil, nil, nil, nil, nil, nil, nil, nil,
		nil, nil); err != nil {
		t.Fatal(err)
	}

	got := sink.last(t)
	if _, ok := got["version"]; ok {
		t.Fatalf("an unknown version must be omitted, got %v", got["version"])
	}
	if _, ok := got["update"]; ok {
		t.Fatalf("a nil update block must be omitted, got %v", got["update"])
	}
	// The rest of the heartbeat is untouched - an older cloud parses it exactly
	// as before.
	if got["device_id"] != testDevice || got["online"] != true {
		t.Fatalf("base heartbeat changed shape: %v", got)
	}
}

// TestPublishUpdateStateIsTheDurableTransitionReport pins the groundwork path:
// it carries identity + version + the update block and returns only after the
// QoS1 ack, so `applying` can be reported as the LAST act before the stack
// stops (scout vp-ota-rollout-h4 §5). Nothing calls it in Stufe 0.
func TestPublishUpdateStateIsTheDurableTransitionReport(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLink(t, sink, "edge-2026.08.0+3bf8c0380000")

	if err := link.PublishUpdateState(UpdateSummary{
		Backend: UpdateBackendCompose,
		Current: "edge-2026.07.2+665d59b80000",
		Target:  "edge-2026.08.0",
		State:   UpdateStateApplying,
	}); err != nil {
		t.Fatal(err)
	}

	got := sink.last(t)
	if got["device_id"] != testDevice || got["tenant_id"] != testTenant {
		t.Fatalf("identity missing from the durable report: %v", got)
	}
	if got["version"] != "edge-2026.08.0+3bf8c0380000" {
		t.Fatalf("version = %v", got["version"])
	}
	upd, ok := got["update"].(map[string]any)
	if !ok {
		t.Fatalf("update block missing: %v", got["update"])
	}
	if upd["state"] != "applying" || upd["target"] != "edge-2026.08.0" {
		t.Fatalf("update block = %v, want the applying transition", upd)
	}
}

// Der D6-Uplink: die Box meldet ihr eigenes Schreib-Audit - und eine Box, die
// nie geschrieben hat, sendet GAR KEINEN Block (ein leerer waere eine Aussage
// ueber einen Vorgang, den es nicht gab).
func TestHeartbeatCarriesTheRegisterWriteAuditOnlyWhenThereIsOne(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLink(t, sink, "edge-2026.08.1")

	if err := link.PublishStatus("default", nil, nil, nil, nil, nil, nil, nil, nil, nil,
		&RegisterWritesSummary{}, nil); err != nil {
		t.Fatal(err)
	}
	if _, ok := sink.last(t)["register_writes"]; ok {
		t.Fatal("ein leerer Block darf nicht gesendet werden")
	}

	before, after := 3300, 7000
	if err := link.PublishStatus("default", nil, nil, nil, nil, nil, nil, nil, nil, nil,
		&RegisterWritesSummary{
			ReportedAt: "2026-08-19T14:05:00Z",
			Entries: []RegisterWriteEntry{{
				RequestID: "aabbccdd11223344", At: "2026-08-19T14:02:49Z",
				Register: "0x00e7", Before: &before, Requested: 7000, After: &after,
				Result: "applied", Source: "wartungszugang",
			}},
		}, nil); err != nil {
		t.Fatal(err)
	}
	got := sink.last(t)
	block, ok := got["register_writes"].(map[string]any)
	if !ok {
		t.Fatalf("der Block fehlt: %v", got["register_writes"])
	}
	entries, ok := block["entries"].([]any)
	if !ok || len(entries) != 1 {
		t.Fatalf("genau ein Eintrag erwartet: %v", block["entries"])
	}
	e := entries[0].(map[string]any)
	if e["request_id"] != "aabbccdd11223344" || e["register"] != "0x00e7" {
		t.Fatalf("der Kreuz-Schluessel muss mitreisen: %v", e)
	}
	if e["before"].(float64) != 3300 || e["after"].(float64) != 7000 {
		t.Fatalf("Vorher/Nachher muessen mitreisen: %v", e)
	}
	if e["source"] != "wartungszugang" {
		t.Fatalf("die Herkunft muss den Trigger nennen: %v", e["source"])
	}
}

// Die eigene Adresse der Box (Anlagen-Zentrale Stufe 2, D5) reist als eigener
// Block - und zwar NUR, wenn die Box wirklich etwas weiss.
func TestHeartbeatCarriesTheBoxNetworkBlockOnlyWhenItKnowsSomething(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLinkWith(t, sink, "edge-2026.08.10", func() *NetworkSummary {
		return &NetworkSummary{
			ReportedAt: "2026-08-21T09:12:00Z",
			LANHost:    "192.168.178.42:8484",
			Host:       "192.168.254.51:8484",
			SeenAt:     "2026-08-21T09:11:44Z",
		}
	})
	if err := link.PublishStatus("default", nil, nil, nil, nil, nil, nil, nil,
		nil, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	hb := sink.last(t)
	net, ok := hb["network"].(map[string]any)
	if !ok {
		t.Fatalf("network block missing: %v", hb["network"])
	}
	if net["lan_host"] != "192.168.178.42:8484" || net["host"] != "192.168.254.51:8484" ||
		net["seen_at"] != "2026-08-21T09:11:44Z" {
		t.Fatalf("network block = %v, want customer LAN + observed address", net)
	}
	// Was die Box nicht weiss, steht nicht drin - in einem Container ist die
	// Schnittstellen-Adresse die Bridge-Adresse und damit keine Antwort.
	for _, absent := range []string{"ip", "iface"} {
		if _, ok := net[absent]; ok {
			t.Fatalf("network.%s must be omitted here, got %v", absent, net[absent])
		}
	}
}

// Ohne Wissen KEIN Block: der Herzschlag bleibt byte-gleich zu vor D5, und das
// Portal behaelt seinen ehrlichen Satz statt einer leeren Behauptung.
func TestHeartbeatOmitsTheNetworkBlockWhenTheBoxKnowsNothing(t *testing.T) {
	sink := startStatusSink(t)
	cases := map[string]func() *NetworkSummary{
		"ohne Quelle":        nil,
		"Quelle ohne Wissen": func() *NetworkSummary { return nil },
	}
	for name, fn := range cases {
		// ⚠ Ein Subtest je Fall: beide Links tragen DIESELBE Client-ID, und erst
		// das Cleanup des Subtests schliesst den ersten, bevor der zweite sich
		// verbindet. Lebten beide, nähme der Broker dem einen die Sitzung, sein
		// Reconnect dem anderen - und PublishStatus lief unter Last in eine
		// geschlossene Verbindung („broken pipe").
		t.Run(name, func(t *testing.T) {
			link := connectedLinkWith(t, sink, "edge-2026.08.10", fn)
			if err := link.PublishStatus("default", nil, nil, nil, nil, nil, nil, nil,
				nil, nil, nil, nil); err != nil {
				t.Fatal(err)
			}
			if _, ok := sink.last(t)["network"]; ok {
				t.Fatal("a box that knows nothing must send NO network block")
			}
		})
	}
}

// Konzept vp-edge-light-wlan (E1=B, Scheibe S5): wie die Box zum Router
// kommt, dazu bei WLAN das Signal - additive Felder desselben network-Blocks.
func TestHeartbeatCarriesLinkKindAndSignalWhenKnown(t *testing.T) {
	sink := startStatusSink(t)
	signal := -62
	link := connectedLinkWith(t, sink, "edge-light-2026.11.14", func() *NetworkSummary {
		return &NetworkSummary{
			ReportedAt: "2026-11-14T09:00:00Z",
			LinkKind:   "wlan",
			SignalDbm:  &signal,
		}
	})
	if err := link.PublishStatus("default", nil, nil, nil, nil, nil, nil, nil,
		nil, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	hb := sink.last(t)
	net, ok := hb["network"].(map[string]any)
	if !ok {
		t.Fatalf("network block missing: %v", hb["network"])
	}
	if net["link_kind"] != "wlan" {
		t.Fatalf("network.link_kind = %v, want wlan", net["link_kind"])
	}
	if dbm, ok := net["signal_dbm"].(float64); !ok || dbm != -62 {
		t.Fatalf("network.signal_dbm = %v, want -62", net["signal_dbm"])
	}
}

// Am Kabel gibt es kein Signal zu melden.
func TestHeartbeatOmitsSignalDbmOnCable(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLinkWith(t, sink, "edge-light-2026.11.14", func() *NetworkSummary {
		return &NetworkSummary{ReportedAt: "2026-11-14T09:00:00Z", LinkKind: "kabel"}
	})
	if err := link.PublishStatus("default", nil, nil, nil, nil, nil, nil, nil,
		nil, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	hb := sink.last(t)
	net, ok := hb["network"].(map[string]any)
	if !ok {
		t.Fatalf("network block missing: %v", hb["network"])
	}
	if net["link_kind"] != "kabel" {
		t.Fatalf("network.link_kind = %v, want kabel", net["link_kind"])
	}
	if _, ok := net["signal_dbm"]; ok {
		t.Fatalf("network.signal_dbm must be omitted on cable, got %v", net["signal_dbm"])
	}
}
